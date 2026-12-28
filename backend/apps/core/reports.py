"""
Server-side real-data report aggregation, branded A4 PDF generation (ReportLab),
and formula-safe CSV exports for PulseWatch AI.

Security guarantees:
- Strictly scoped to the authenticated workspace (and optional same-workspace monitor).
- Never exposes credentials, authorization headers, private tokens, query strings,
  or raw request/response bodies.
- Excludes unobserved periods from uptime percentages (reports None when total_checks == 0).
- Protects CSV cells against formula injection (=, +, -, @, tab, CR).
- Escapes all dynamic text before passing into ReportLab XML Paragraph elements.
"""

from __future__ import annotations

import csv
import io
import math
import re
from collections import Counter
from datetime import date, datetime, time as dt_time, timedelta, timezone as dt_timezone
from urllib.parse import urlparse, urlunparse
from xml.sax.saxutils import escape as xml_escape
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from django.db.models import Avg
from django.utils import timezone

from .models import (
    DomainExpiryRecord,
    Incident,
    Monitor,
    MonitorCheck,
    ReportRun,
    SSLCertificate,
    Workspace,
)
from .security import redact_secrets

VALID_REPORT_TYPES = {
    ReportRun.ReportType.DAILY,
    ReportRun.ReportType.WEEKLY,
    ReportRun.ReportType.MONTHLY,
    ReportRun.ReportType.MONITOR,
    ReportRun.ReportType.INCIDENTS,
    ReportRun.ReportType.SSL_DOMAIN,
    ReportRun.ReportType.CUSTOM,
}

VALID_CSV_DATASETS = {"summary", "checks", "incidents", "ssl_domain"}

REPORT_TYPE_TITLES = {
    ReportRun.ReportType.DAILY: "Daily Monitoring Report",
    ReportRun.ReportType.WEEKLY: "Weekly Performance Report",
    ReportRun.ReportType.MONTHLY: "Monthly Uptime Report",
    ReportRun.ReportType.MONITOR: "Individual Service Report",
    ReportRun.ReportType.INCIDENTS: "Incident History Report",
    ReportRun.ReportType.SSL_DOMAIN: "SSL & Domain Expiry Report",
    ReportRun.ReportType.CUSTOM: "Custom Date-Range Report",
}

MAX_RANGE_DAYS = 92
MAX_CSV_CHECK_ROWS = 5000
MAX_CSV_INCIDENT_ROWS = 1000
MAX_PDF_INCIDENT_ROWS = 40
MAX_PDF_SSL_ROWS = 40
MAX_PDF_BYTES = 10 * 1024 * 1024  # 10 MB safety ceiling (well inside Telegram limits)

_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")
_SAFE_FILENAME_RE = re.compile(r"[^a-zA-Z0-9._-]+")


def _safe_zoneinfo(tz_name: str | None) -> ZoneInfo:
    try:
        return ZoneInfo((tz_name or "Asia/Kolkata").strip() or "Asia/Kolkata")
    except (ZoneInfoNotFoundError, ValueError):
        return ZoneInfo("Asia/Kolkata")


def _format_ist(dt: datetime | None, tz_name: str = "Asia/Kolkata") -> str:
    if dt is None:
        return "—"
    tz = _safe_zoneinfo(tz_name)
    return dt.astimezone(tz).strftime("%d %b %Y, %I:%M %p IST")


def _format_duration_minutes(minutes: int | None) -> str:
    if minutes is None:
        return "—"
    mins = max(0, int(minutes))
    if mins < 60:
        return f"{mins}m"
    hours, rem = divmod(mins, 60)
    if hours < 24:
        return f"{hours}h {rem}m" if rem else f"{hours}h"
    days, rem_h = divmod(hours, 24)
    return f"{days}d {rem_h}h" if rem_h else f"{days}d"


def sanitize_target_url(raw_url: str | None) -> str:
    """Strips userinfo, query parameters, and fragments from URLs before reporting."""
    if not raw_url:
        return ""
    try:
        parsed = urlparse(str(raw_url).strip())
        if not parsed.scheme or not parsed.hostname:
            return redact_secrets(str(raw_url))[:160]
        netloc = parsed.hostname
        if parsed.port:
            netloc = f"{netloc}:{parsed.port}"
        return urlunparse((parsed.scheme, netloc, parsed.path or "/", "", "", ""))[:180]
    except Exception:
        return redact_secrets(str(raw_url))[:160]


def sanitize_csv_cell(value: object) -> str:
    """
    Neutralizes CSV formula injection (CWE-1236) and scrubs sensitive tokens.
    """
    if value is None:
        return ""
    text = redact_secrets(str(value)).replace("\r\n", " ").replace("\n", " ").replace("\r", " ")
    stripped = text.lstrip(" ")
    if text.startswith(_FORMULA_PREFIXES) or (stripped and stripped.startswith(_FORMULA_PREFIXES)):
        return f"'{text}"
    return text


def sanitize_report_filename(base: str, ext: str) -> str:
    clean_ext = ext.lstrip(".").lower()
    if clean_ext not in ("pdf", "csv"):
        clean_ext = "csv"
    stem = _SAFE_FILENAME_RE.sub("-", str(base or "pulsewatch-report")).strip(".-_")[:80]
    if not stem:
        stem = "pulsewatch-report"
    return f"{stem}.{clean_ext}"


def compute_percentile(sorted_values: list[int | float], percentile: float) -> float | None:
    """Computes real linear-interpolated percentile from observed latency samples."""
    n = len(sorted_values)
    if n == 0:
        return None
    if n == 1:
        return round(float(sorted_values[0]), 1)
    k = (n - 1) * (percentile / 100.0)
    low = math.floor(k)
    high = math.ceil(k)
    if low == high:
        return round(float(sorted_values[int(k)]), 1)
    d0 = sorted_values[low] * (high - k)
    d1 = sorted_values[high] * (k - low)
    return round(float(d0 + d1), 1)


def _parse_date_bound(raw: str | None, is_end: bool, tz: ZoneInfo) -> datetime | None:
    if not raw or not str(raw).strip():
        return None
    val = str(raw).strip()
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", val):
        d = date.fromisoformat(val)
        boundary = dt_time(23, 59, 59) if is_end else dt_time(0, 0, 0)
        return datetime.combine(d, boundary, tzinfo=tz).astimezone(dt_timezone.utc)
    try:
        parsed = datetime.fromisoformat(val.replace("Z", "+00:00"))
    except ValueError as exc:
        raise ValueError(f"Invalid date format '{val[:32]}'. Use YYYY-MM-DD or ISO 8601.") from exc
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=tz)
    return parsed.astimezone(dt_timezone.utc)


def resolve_report_window(
    report_type: str,
    start_date_str: str | None = None,
    end_date_str: str | None = None,
    tz_name: str = "Asia/Kolkata",
    now_utc: datetime | None = None,
) -> tuple[datetime, datetime]:
    """
    Resolves and validates a bounded UTC window for the requested report type.
    Raises ValueError for invalid ranges or ranges exceeding MAX_RANGE_DAYS.
    """
    if report_type not in VALID_REPORT_TYPES:
        raise ValueError(f"Unsupported report_type '{report_type}'.")

    tz = _safe_zoneinfo(tz_name)
    ref_utc = now_utc or timezone.now()

    parsed_start = _parse_date_bound(start_date_str, is_end=False, tz=tz)
    parsed_end = _parse_date_bound(end_date_str, is_end=True, tz=tz)

    if parsed_start and parsed_end:
        window_start, window_end = parsed_start, parsed_end
    elif parsed_start and not parsed_end:
        window_start = parsed_start
        window_end = ref_utc
    elif parsed_end and not parsed_start:
        window_end = parsed_end
        default_days = (
            1 if report_type == ReportRun.ReportType.DAILY
            else 7 if report_type == ReportRun.ReportType.WEEKLY
            else 30
        )
        window_start = window_end - timedelta(days=default_days)
    else:
        window_end = ref_utc
        if report_type == ReportRun.ReportType.DAILY:
            window_start = window_end - timedelta(hours=24)
        elif report_type == ReportRun.ReportType.WEEKLY:
            window_start = window_end - timedelta(days=7)
        elif report_type == ReportRun.ReportType.MONTHLY:
            window_start = window_end - timedelta(days=30)
        else:
            window_start = window_end - timedelta(days=30)

    if window_end <= window_start:
        raise ValueError("end_date must be after start_date.")
    if (window_end - window_start) > timedelta(days=MAX_RANGE_DAYS, seconds=60):
        raise ValueError(f"Report date range cannot exceed {MAX_RANGE_DAYS} days.")

    return window_start, window_end


def _incident_overlap_minutes(inc: Incident, window_start: datetime, window_end: datetime) -> int:
    start = max(inc.started_at, window_start)
    end = min(inc.resolved_at or window_end, window_end)
    if end <= start:
        return 0
    return int(round((end - start).total_seconds() / 60.0))


def build_comprehensive_report_data(
    workspace: Workspace,
    report_type: str,
    window_start: datetime,
    window_end: datetime,
    monitor: Monitor | None = None,
    include_ai: bool = False,
    tz_name: str = "Asia/Kolkata",
) -> dict:
    """
    Aggregates verified real-database metrics for any PulseWatch report type.
    Unobserved windows are strictly excluded from uptime percentages.
    """
    if report_type not in VALID_REPORT_TYPES:
        raise ValueError(f"Unsupported report_type '{report_type}'.")
    if monitor is not None and monitor.workspace_id != workspace.id:
        raise ValueError("Selected monitor does not belong to the active workspace.")

    tz = _safe_zoneinfo(tz_name)
    now_utc = timezone.now()
    window_hours = max(1.0, (window_end - window_start).total_seconds() / 3600.0)

    monitors_qs = Monitor.objects.filter(workspace=workspace).order_by("name")
    if monitor is not None:
        monitors_qs = monitors_qs.filter(id=monitor.id)
    monitors = list(monitors_qs)

    checks_qs = MonitorCheck.objects.filter(
        workspace=workspace,
        checked_at__gte=window_start,
        checked_at__lte=window_end,
    )
    if monitor is not None:
        checks_qs = checks_qs.filter(monitor=monitor)

    incidents_qs = (
        Incident.objects.filter(
            workspace=workspace,
            started_at__lte=window_end,
        )
        .filter(resolved_at__isnull=True)
        | Incident.objects.filter(
            workspace=workspace,
            started_at__lte=window_end,
            resolved_at__gte=window_start,
        )
    )
    if monitor is not None:
        incidents_qs = incidents_qs.filter(monitor=monitor)
    incidents = list(incidents_qs.select_related("monitor").order_by("-started_at")[:MAX_CSV_INCIDENT_ROWS])

    # Load bounded check tuples in memory for honest percentiles & bucketing
    check_rows = list(
        checks_qs.order_by("checked_at").values_list(
            "monitor_id", "status", "http_status", "response_time_ms", "checked_at"
        )[:MAX_CSV_CHECK_ROWS]
    )
    checks_truncated = checks_qs.count() > MAX_CSV_CHECK_ROWS

    by_monitor: dict = {m.id: [] for m in monitors}
    all_latencies: list[int] = []
    status_counter: Counter = Counter()
    total_online_or_degraded = 0
    total_checks_observed = len(check_rows)

    use_hourly = window_hours <= 48.0
    buckets: dict[str, dict] = {}

    for mon_id, chk_status, http_code, resp_ms, checked_at in check_rows:
        if mon_id in by_monitor:
            by_monitor[mon_id].append((chk_status, http_code, resp_ms, checked_at))
        if chk_status in (Monitor.Status.ONLINE, Monitor.Status.DEGRADED):
            total_online_or_degraded += 1
        if resp_ms is not None:
            all_latencies.append(int(resp_ms))
        if http_code is not None:
            status_counter[str(http_code)] += 1
        else:
            status_counter["No HTTP"] += 1

        local_ts = checked_at.astimezone(tz)
        bkey = local_ts.strftime("%d %b %H:00") if use_hourly else local_ts.strftime("%Y-%m-%d")
        blabel = local_ts.strftime("%H:00") if use_hourly else local_ts.strftime("%d %b")
        slot = buckets.setdefault(bkey, {"label": blabel, "total": 0, "healthy": 0, "lat_sum": 0, "lat_cnt": 0})
        slot["total"] += 1
        if chk_status in (Monitor.Status.ONLINE, Monitor.Status.DEGRADED):
            slot["healthy"] += 1
        if resp_ms is not None:
            slot["lat_sum"] += int(resp_ms)
            slot["lat_cnt"] += 1

    all_latencies.sort()
    overall_uptime = (
        round((total_online_or_degraded / total_checks_observed) * 100.0, 2)
        if total_checks_observed > 0
        else None
    )
    overall_avg_resp = round(sum(all_latencies) / len(all_latencies), 1) if all_latencies else None
    overall_p95 = compute_percentile(all_latencies, 95)

    # Downtime per monitor from incident overlap
    downtime_by_monitor: dict = Counter()
    active_incidents_count = 0
    resolved_incidents_count = 0
    for inc in incidents:
        overlap = _incident_overlap_minutes(inc, window_start, window_end)
        downtime_by_monitor[inc.monitor_id] += overlap
        if inc.status == Incident.Status.RESOLVED:
            resolved_incidents_count += 1
        else:
            active_incidents_count += 1

    total_downtime_minutes = sum(downtime_by_monitor.values())

    monitor_entries: list[dict] = []
    coverage_values: list[float] = []
    for m in monitors:
        m_rows = by_monitor.get(m.id, [])
        m_total = len(m_rows)
        m_expected = max(1, int((window_hours * 60.0) / max(1, m.interval_minutes)))
        m_cov = min(100.0, round((m_total / m_expected) * 100.0, 1)) if m_expected > 0 else 0.0
        coverage_values.append(m_cov)

        m_online = sum(1 for s, _, _, _ in m_rows if s == Monitor.Status.ONLINE)
        m_degraded = sum(1 for s, _, _, _ in m_rows if s == Monitor.Status.DEGRADED)
        m_offline = sum(1 for s, _, _, _ in m_rows if s == Monitor.Status.OFFLINE)
        m_healthy = m_online + m_degraded
        m_uptime = round((m_healthy / m_total) * 100.0, 2) if m_total > 0 else None
        m_lats = sorted(int(r) for _, _, r, _ in m_rows if r is not None)
        m_avg = round(sum(m_lats) / len(m_lats), 1) if m_lats else None

        monitor_entries.append({
            "id": str(m.id),
            "name": redact_secrets(m.name)[:120],
            "type": m.monitor_type,
            "target": sanitize_target_url(m.url),
            "status": m.status,
            "totalChecks": m_total,
            "onlineChecks": m_online,
            "degradedChecks": m_degraded,
            "offlineChecks": m_offline,
            "uptimePercent": m_uptime,
            "coveragePercent": m_cov,
            "avgResponseMs": m_avg,
            "p50Ms": compute_percentile(m_lats, 50),
            "p95Ms": compute_percentile(m_lats, 95),
            "p99Ms": compute_percentile(m_lats, 99),
            "downtimeMinutes": int(downtime_by_monitor.get(m.id, 0)),
            "lastCheckedAtIst": _format_ist(m.last_checked_at, tz_name),
        })

    avg_coverage = round(sum(coverage_values) / len(coverage_values), 1) if coverage_values else 0.0

    response_series = [
        {
            "bucket": key,
            "label": slot["label"],
            "avgResponseMs": round(slot["lat_sum"] / slot["lat_cnt"], 1) if slot["lat_cnt"] else None,
            "uptimePercent": round((slot["healthy"] / slot["total"]) * 100.0, 2) if slot["total"] else None,
            "checks": slot["total"],
        }
        for key, slot in buckets.items()
    ]

    status_codes = [
        {"code": code, "count": count}
        for code, count in status_counter.most_common(12)
    ]

    # Sanitized incident timeline (never raw credentials/headers/stack traces)
    incident_entries: list[dict] = []
    ai_recommendations: list[dict] = []
    for inc in incidents:
        overlap = _incident_overlap_minutes(inc, window_start, window_end)
        summary = redact_secrets(inc.public_summary or inc.resolution_notes or inc.error_details or "")[:240]
        incident_entries.append({
            "id": str(inc.id),
            "monitorName": redact_secrets(inc.monitor.name)[:100],
            "title": redact_secrets(inc.title)[:160],
            "severity": inc.severity,
            "status": inc.status,
            "summary": summary,
            "startedAtIst": _format_ist(inc.started_at, tz_name),
            "resolvedAtIst": _format_ist(inc.resolved_at, tz_name),
            "durationMinutes": inc.duration_minutes if inc.duration_minutes is not None else overlap,
            "hasAiAnalysis": bool(inc.ai_analysis_json and isinstance(inc.ai_analysis_json, dict) and inc.ai_analysis_json.get("possibleRootCause")),
        })

        if include_ai and inc.ai_analysis_json and isinstance(inc.ai_analysis_json, dict):
            ai = inc.ai_analysis_json
            if ai.get("possibleRootCause"):
                raw_steps = ai.get("recommendedSteps") or []
                steps = [redact_secrets(str(s))[:200] for s in raw_steps[:4]] if isinstance(raw_steps, list) else []
                ai_recommendations.append({
                    "incidentTitle": redact_secrets(inc.title)[:120],
                    "monitorName": redact_secrets(inc.monitor.name)[:80],
                    "errorClassification": redact_secrets(str(ai.get("errorClassification", "")))[:80],
                    "possibleRootCause": redact_secrets(str(ai.get("possibleRootCause", "")))[:300],
                    "recommendedSteps": steps,
                    "severity": str(ai.get("incidentSeverity", inc.severity))[:20],
                })

    # SSL certificates & domain expiry records
    ssl_qs = SSLCertificate.objects.filter(workspace=workspace).select_related("monitor")
    if monitor is not None:
        ssl_qs = ssl_qs.filter(monitor=monitor)
    ssl_entries = [
        {
            "hostname": redact_secrets(s.hostname)[:120],
            "monitorName": redact_secrets(s.monitor.name)[:100],
            "issuer": redact_secrets(s.issuer)[:100],
            "validToIst": _format_ist(s.valid_to, tz_name),
            "daysRemaining": s.days_remaining,
            "hostnameMatch": bool(s.hostname_match),
            "warning": (
                "Expired" if s.days_remaining is not None and s.days_remaining <= 0
                else "Critical (≤7d)" if s.days_remaining is not None and s.days_remaining <= 7
                else "Warning (≤30d)" if s.days_remaining is not None and s.days_remaining <= 30
                else "Hostname mismatch" if not s.hostname_match and not s.tls_error
                else "TLS error" if s.tls_error
                else "Healthy"
            ),
        }
        for s in sorted(ssl_qs, key=lambda r: r.days_remaining if r.days_remaining is not None else 99999)
    ]

    dom_qs = DomainExpiryRecord.objects.filter(workspace=workspace)
    if monitor is not None:
        dom_qs = dom_qs.filter(monitor=monitor)
    domain_entries = [
        {
            "domain": redact_secrets(d.domain)[:120],
            "registrar": redact_secrets(d.registrar)[:100],
            "expiryDateIst": _format_ist(d.expiry_date, tz_name),
            "daysRemaining": d.days_remaining,
            "warning": (
                "Expired" if d.days_remaining is not None and d.days_remaining <= 0
                else "Critical (≤7d)" if d.days_remaining is not None and d.days_remaining <= 7
                else "Warning (≤30d)" if d.days_remaining is not None and d.days_remaining <= 30
                else "Unavailable" if d.days_remaining is None
                else "Healthy"
            ),
        }
        for d in sorted(dom_qs, key=lambda r: r.days_remaining if r.days_remaining is not None else 99999)
    ]

    ssl_warnings_count = sum(1 for s in ssl_entries if s["warning"] != "Healthy")
    domain_warnings_count = sum(1 for d in domain_entries if d["warning"] not in ("Healthy", "Unavailable"))

    return {
        "reportType": report_type,
        "title": REPORT_TYPE_TITLES.get(report_type, "Monitoring Report"),
        "workspaceName": redact_secrets(workspace.name)[:120],
        "monitorFilterId": str(monitor.id) if monitor else None,
        "monitorFilterName": redact_secrets(monitor.name)[:120] if monitor else "All workspace services",
        "windowStart": window_start.isoformat(),
        "windowEnd": window_end.isoformat(),
        "windowStartIst": _format_ist(window_start, tz_name),
        "windowEndIst": _format_ist(window_end, tz_name),
        "generatedAtIst": _format_ist(now_utc, tz_name),
        "timezone": tz_name,
        "checksTruncated": checks_truncated,
        "summary": {
            "totalMonitors": len(monitors),
            "online": sum(1 for m in monitors if m.status == Monitor.Status.ONLINE),
            "degraded": sum(1 for m in monitors if m.status == Monitor.Status.DEGRADED),
            "offline": sum(1 for m in monitors if m.status == Monitor.Status.OFFLINE),
            "paused": sum(1 for m in monitors if m.status == Monitor.Status.PAUSED),
            "unknown": sum(1 for m in monitors if m.status in (Monitor.Status.PENDING, Monitor.Status.UNKNOWN)),
            "totalChecks": total_checks_observed,
            "uptimePercent": overall_uptime,
            "coveragePercent": avg_coverage,
            "avgResponseMs": overall_avg_resp,
            "p95ResponseMs": overall_p95,
            "downtimeMinutes": total_downtime_minutes,
            "activeIncidents": active_incidents_count,
            "resolvedIncidents": resolved_incidents_count,
            "sslWarnings": ssl_warnings_count,
            "domainWarnings": domain_warnings_count,
        },
        "monitors": monitor_entries,
        "responseSeries": response_series,
        "statusCodes": status_codes,
        "incidents": incident_entries,
        "sslCertificates": ssl_entries,
        "domainRecords": domain_entries,
        "includeAi": bool(include_ai),
        "aiRecommendations": ai_recommendations,
        "aiDisclaimer": (
            "AI-generated suggestions are based on sanitized incident metadata, "
            "not measured monitoring facts. Always verify independently before "
            "acting on these suggestions."
        ),
    }


def render_report_csv(
    workspace: Workspace,
    window_start: datetime,
    window_end: datetime,
    dataset: str = "summary",
    monitor: Monitor | None = None,
    tz_name: str = "Asia/Kolkata",
) -> tuple[str, int, bool]:
    """
    Renders a formula-injection-safe CSV export for the requested dataset.
    Returns (csv_text, row_count, truncated).
    """
    if dataset not in VALID_CSV_DATASETS:
        raise ValueError(f"Unsupported CSV dataset '{dataset}'.")
    if monitor is not None and monitor.workspace_id != workspace.id:
        raise ValueError("Selected monitor does not belong to the active workspace.")

    buf = io.StringIO()
    writer = csv.writer(buf, quoting=csv.QUOTE_MINIMAL)
    row_count = 0
    truncated = False

    if dataset == "summary":
        data = build_comprehensive_report_data(
            workspace=workspace,
            report_type=ReportRun.ReportType.CUSTOM,
            window_start=window_start,
            window_end=window_end,
            monitor=monitor,
            include_ai=False,
            tz_name=tz_name,
        )
        writer.writerow([
            "Service",
            "Type",
            "Target (Sanitized)",
            "Status",
            "Total Checks",
            "Online",
            "Degraded",
            "Offline",
            "Uptime %",
            "Coverage %",
            "Avg Response ms",
            "p50 ms",
            "p95 ms",
            "p99 ms",
            "Downtime min",
            "Last Checked (IST)",
        ])
        for m in data["monitors"]:
            writer.writerow([
                sanitize_csv_cell(m["name"]),
                sanitize_csv_cell(m["type"]),
                sanitize_csv_cell(m["target"]),
                sanitize_csv_cell(m["status"]),
                m["totalChecks"],
                m["onlineChecks"],
                m["degradedChecks"],
                m["offlineChecks"],
                f"{m['uptimePercent']:.2f}" if m["uptimePercent"] is not None else "Unobserved",
                f"{m['coveragePercent']:.1f}",
                m["avgResponseMs"] if m["avgResponseMs"] is not None else "",
                m["p50Ms"] if m["p50Ms"] is not None else "",
                m["p95Ms"] if m["p95Ms"] is not None else "",
                m["p99Ms"] if m["p99Ms"] is not None else "",
                m["downtimeMinutes"],
                sanitize_csv_cell(m["lastCheckedAtIst"]),
            ])
            row_count += 1

    elif dataset == "checks":
        qs = MonitorCheck.objects.filter(
            workspace=workspace,
            checked_at__gte=window_start,
            checked_at__lte=window_end,
        ).select_related("monitor").order_by("-checked_at")
        if monitor is not None:
            qs = qs.filter(monitor=monitor)

        total_found = qs.count()
        truncated = total_found > MAX_CSV_CHECK_ROWS
        writer.writerow([
            "Timestamp (IST)",
            "Service",
            "Status",
            "HTTP Status",
            "Response Time ms",
            "DNS ms",
            "TLS ms",
            "Error Classification",
        ])
        for chk in qs[:MAX_CSV_CHECK_ROWS]:
            writer.writerow([
                sanitize_csv_cell(_format_ist(chk.checked_at, tz_name)),
                sanitize_csv_cell(chk.monitor.name),
                sanitize_csv_cell(chk.status),
                chk.http_status if chk.http_status is not None else "",
                chk.response_time_ms if chk.response_time_ms is not None else "",
                chk.dns_ms if chk.dns_ms is not None else "",
                chk.tls_ms if chk.tls_ms is not None else "",
                sanitize_csv_cell(chk.error_classification),
            ])
            row_count += 1

    elif dataset == "incidents":
        qs = (
            Incident.objects.filter(workspace=workspace, started_at__lte=window_end)
            .filter(resolved_at__isnull=True)
            | Incident.objects.filter(
                workspace=workspace, started_at__lte=window_end, resolved_at__gte=window_start
            )
        )
        if monitor is not None:
            qs = qs.filter(monitor=monitor)
        qs = qs.select_related("monitor").order_by("-started_at")
        total_found = qs.count()
        truncated = total_found > MAX_CSV_INCIDENT_ROWS

        writer.writerow([
            "Incident ID",
            "Service",
            "Title",
            "Severity",
            "Status",
            "Started (IST)",
            "Resolved (IST)",
            "Duration min",
            "Summary (Sanitized)",
        ])
        for inc in qs[:MAX_CSV_INCIDENT_ROWS]:
            overlap = _incident_overlap_minutes(inc, window_start, window_end)
            summary = inc.public_summary or inc.resolution_notes or inc.error_details or ""
            writer.writerow([
                sanitize_csv_cell(inc.id),
                sanitize_csv_cell(inc.monitor.name),
                sanitize_csv_cell(inc.title),
                sanitize_csv_cell(inc.severity),
                sanitize_csv_cell(inc.status),
                sanitize_csv_cell(_format_ist(inc.started_at, tz_name)),
                sanitize_csv_cell(_format_ist(inc.resolved_at, tz_name)),
                inc.duration_minutes if inc.duration_minutes is not None else overlap,
                sanitize_csv_cell(summary[:300]),
            ])
            row_count += 1

    else:  # ssl_domain
        ssl_qs = SSLCertificate.objects.filter(workspace=workspace).select_related("monitor")
        dom_qs = DomainExpiryRecord.objects.filter(workspace=workspace)
        if monitor is not None:
            ssl_qs = ssl_qs.filter(monitor=monitor)
            dom_qs = dom_qs.filter(monitor=monitor)

        writer.writerow([
            "Category",
            "Hostname / Domain",
            "Service",
            "Issuer / Registrar",
            "Expiry (IST)",
            "Days Remaining",
            "Status / Warning",
        ])
        for s in ssl_qs:
            warn = (
                "Expired" if s.days_remaining is not None and s.days_remaining <= 0
                else "Critical (<=7d)" if s.days_remaining is not None and s.days_remaining <= 7
                else "Warning (<=30d)" if s.days_remaining is not None and s.days_remaining <= 30
                else "TLS error" if s.tls_error
                else "Healthy"
            )
            writer.writerow([
                "SSL Certificate",
                sanitize_csv_cell(s.hostname),
                sanitize_csv_cell(s.monitor.name),
                sanitize_csv_cell(s.issuer),
                sanitize_csv_cell(_format_ist(s.valid_to, tz_name)),
                s.days_remaining if s.days_remaining is not None else "",
                sanitize_csv_cell(warn),
            ])
            row_count += 1
        for d in dom_qs:
            warn = (
                "Expired" if d.days_remaining is not None and d.days_remaining <= 0
                else "Critical (<=7d)" if d.days_remaining is not None and d.days_remaining <= 7
                else "Warning (<=30d)" if d.days_remaining is not None and d.days_remaining <= 30
                else "Unavailable" if d.days_remaining is None
                else "Healthy"
            )
            writer.writerow([
                "Domain Expiry",
                sanitize_csv_cell(d.domain),
                "",
                sanitize_csv_cell(d.registrar),
                sanitize_csv_cell(_format_ist(d.expiry_date, tz_name)),
                d.days_remaining if d.days_remaining is not None else "",
                sanitize_csv_cell(warn),
            ])
            row_count += 1

    return buf.getvalue(), row_count, truncated


def render_report_pdf(data: dict) -> bytes:
    """
    Generates a branded A4 PDF report using ReportLab with vector response-time charts,
    styled tables, page numbers, and clearly separated optional AI recommendations.
    """
    from reportlab.graphics.charts.barcharts import VerticalBarChart
    from reportlab.graphics.shapes import Drawing, Line, Rect, String
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
    from reportlab.lib.units import mm
    from reportlab.pdfgen import canvas as pdf_canvas
    from reportlab.platypus import (
        Paragraph,
        SimpleDocTemplate,
        Spacer,
        Table,
        TableStyle,
    )

    NAVY = colors.HexColor("#0B1218")
    INDIGO = colors.HexColor("#10B981")
    CYAN = colors.HexColor("#0284C7")
    SLATE_900 = colors.HexColor("#10241D")
    SLATE_600 = colors.HexColor("#52645D")
    SLATE_400 = colors.HexColor("#94A3B8")
    SLATE_200 = colors.HexColor("#DDE7E3")
    SLATE_50 = colors.HexColor("#F4F7F6")
    EMERALD = colors.HexColor("#047857")
    AMBER = colors.HexColor("#B45309")
    AMBER_BG = colors.HexColor("#FFFBEB")
    RED = colors.HexColor("#B91C1C")
    INDIGO_SOFT = colors.HexColor("#ECFDF5")

    generated_ist = str(data.get("generatedAtIst") or "")
    workspace_name = str(data.get("workspaceName") or "PulseWatch Workspace")
    report_title = str(data.get("title") or "Monitoring Report")

    class NumberedCanvas(pdf_canvas.Canvas):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, **kwargs)
            self._saved_page_states = []

        def showPage(self):
            self._saved_page_states.append(dict(self.__dict__))
            self._startPage()

        def save(self):
            page_count = len(self._saved_page_states)
            for state in self._saved_page_states:
                self.__dict__.update(state)
                self._draw_chrome(page_count)
                super().showPage()
            super().save()

        def _draw_chrome(self, page_count: int):
            w, h = A4
            # Running header on pages 2+
            if self._pageNumber > 1:
                self.saveState()
                self.setStrokeColor(SLATE_200)
                self.setLineWidth(0.5)
                self.line(16 * mm, h - 14 * mm, w - 16 * mm, h - 14 * mm)
                self.setFont("Helvetica-Bold", 8)
                self.setFillColor(SLATE_600)
                self.drawString(16 * mm, h - 11.5 * mm, f"PulseWatch AI  ·  {workspace_name[:48]}")
                self.setFont("Helvetica", 8)
                self.drawRightString(w - 16 * mm, h - 11.5 * mm, report_title[:48])
                self.restoreState()

            # Footer on every page
            self.saveState()
            self.setStrokeColor(SLATE_200)
            self.setLineWidth(0.5)
            self.line(16 * mm, 14 * mm, w - 16 * mm, 14 * mm)
            self.setFont("Helvetica", 7.5)
            self.setFillColor(SLATE_400)
            self.drawString(
                16 * mm,
                9.5 * mm,
                f"Generated {generated_ist}  ·  Credentials & private tokens excluded",
            )
            self.setFont("Helvetica-Bold", 7.5)
            self.setFillColor(SLATE_600)
            self.drawRightString(w - 16 * mm, 9.5 * mm, f"Page {self._pageNumber} of {page_count}")
            self.restoreState()

    buffer = io.BytesIO()
    doc = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        leftMargin=16 * mm,
        rightMargin=16 * mm,
        topMargin=18 * mm,
        bottomMargin=20 * mm,
        title=f"{workspace_name} - {report_title}",
        author="PulseWatch AI",
        subject="Monitoring & Availability Report",
    )

    styles = getSampleStyleSheet()
    h2_style = ParagraphStyle(
        "SectionHeading",
        parent=styles["Heading2"],
        fontName="Helvetica-Bold",
        fontSize=11,
        textColor=SLATE_900,
        spaceBefore=12,
        spaceAfter=6,
    )
    body_style = ParagraphStyle(
        "BodyTextPW",
        parent=styles["BodyText"],
        fontName="Helvetica",
        fontSize=8.5,
        leading=12,
        textColor=SLATE_600,
    )
    cell_style = ParagraphStyle(
        "CellPW",
        parent=styles["BodyText"],
        fontName="Helvetica",
        fontSize=7.5,
        leading=10,
        textColor=SLATE_900,
    )
    cell_muted = ParagraphStyle(
        "CellMutedPW",
        parent=cell_style,
        textColor=SLATE_600,
    )
    header_cell = ParagraphStyle(
        "HeaderCellPW",
        parent=styles["BodyText"],
        fontName="Helvetica-Bold",
        fontSize=7.5,
        leading=9.5,
        textColor=colors.white,
    )

    content_w = A4[0] - 32 * mm
    story = []

    # 1. Branded header banner with vector PulseWatch logo mark
    banner = Drawing(content_w, 64)
    banner.add(Rect(0, 0, content_w, 64, rx=6, ry=6, fillColor=NAVY, strokeColor=None))
    banner.add(Rect(0, 0, content_w, 3, fillColor=INDIGO, strokeColor=None))
    # Vector logo tile + pulse line
    banner.add(Rect(14, 18, 28, 28, rx=5, ry=5, fillColor=INDIGO, strokeColor=None))
    banner.add(Line(18, 32, 23, 32, strokeColor=colors.white, strokeWidth=1.8))
    banner.add(Line(23, 32, 26, 40, strokeColor=colors.white, strokeWidth=1.8))
    banner.add(Line(26, 40, 30, 24, strokeColor=colors.white, strokeWidth=1.8))
    banner.add(Line(30, 24, 33, 32, strokeColor=colors.white, strokeWidth=1.8))
    banner.add(Line(33, 32, 38, 32, strokeColor=colors.white, strokeWidth=1.8))
    banner.add(String(52, 38, "PULSEWATCH AI", fontName="Helvetica-Bold", fontSize=8.5, fillColor=colors.HexColor("#38BDF8")))
    banner.add(String(52, 21, report_title[:60], fontName="Helvetica-Bold", fontSize=15, fillColor=colors.white))
    banner.add(String(content_w - 14, 38, workspace_name[:42], fontName="Helvetica-Bold", fontSize=9.5, fillColor=colors.white, textAnchor="end"))
    banner.add(String(content_w - 14, 24, str(data.get("monitorFilterName", ""))[:46], fontName="Helvetica", fontSize=7.5, fillColor=SLATE_400, textAnchor="end"))
    story.append(banner)
    story.append(Spacer(1, 8))

    meta_tbl = Table(
        [[
            Paragraph(f"<b>Period:</b> {xml_escape(str(data.get('windowStartIst', '')))} — {xml_escape(str(data.get('windowEndIst', '')))}", body_style),
            Paragraph(f"<b>Generated:</b> {xml_escape(generated_ist)}", ParagraphStyle("MetaRight", parent=body_style, alignment=2)),
        ]],
        colWidths=[content_w * 0.64, content_w * 0.36],
    )
    meta_tbl.setStyle(TableStyle([("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0), ("BOTTOMPADDING", (0, 0), (-1, -1), 4)]))
    story.append(meta_tbl)

    # 2. Availability summary KPIs
    s = data.get("summary") or {}
    uptime_txt = f"{s['uptimePercent']:.2f}%" if s.get("uptimePercent") is not None else "Unobserved"
    avg_resp_txt = f"{s['avgResponseMs']:.0f} ms" if s.get("avgResponseMs") is not None else "N/A"
    p95_txt = f"{s['p95ResponseMs']:.0f} ms" if s.get("p95ResponseMs") is not None else "N/A"
    cov_txt = f"{s.get('coveragePercent', 0.0):.1f}%"

    kpi_label_style = ParagraphStyle("KPIL", fontName="Helvetica", fontSize=7, textColor=SLATE_600, spaceAfter=2)
    kpi_val_style = ParagraphStyle("KPIV", fontName="Helvetica-Bold", fontSize=13, textColor=SLATE_900)
    kpi_sub_style = ParagraphStyle("KPIS", fontName="Helvetica", fontSize=6.8, textColor=SLATE_400, spaceBefore=2)

    kpi_row = [
        [Paragraph("UPTIME", kpi_label_style), Paragraph("COVERAGE", kpi_label_style), Paragraph("AVG / P95 LATENCY", kpi_label_style), Paragraph("DOWNTIME", kpi_label_style)],
        [
            Paragraph(xml_escape(uptime_txt), ParagraphStyle("KPIU", parent=kpi_val_style, textColor=EMERALD if s.get("uptimePercent") is not None and s["uptimePercent"] >= 99 else AMBER if s.get("uptimePercent") is not None and s["uptimePercent"] >= 95 else RED if s.get("uptimePercent") is not None else SLATE_600)),
            Paragraph(xml_escape(cov_txt), ParagraphStyle("KPIC", parent=kpi_val_style, textColor=CYAN)),
            Paragraph(xml_escape(f"{avg_resp_txt} / {p95_txt}"), kpi_val_style),
            Paragraph(xml_escape(_format_duration_minutes(s.get("downtimeMinutes", 0))), kpi_val_style),
        ],
        [
            Paragraph(f"{s.get('totalChecks', 0)} recorded checks", kpi_sub_style),
            Paragraph(f"{s.get('online', 0)} up · {s.get('degraded', 0)} slow · {s.get('offline', 0)} down", kpi_sub_style),
            Paragraph("From persisted check rows", kpi_sub_style),
            Paragraph(f"{s.get('activeIncidents', 0)} active · {s.get('resolvedIncidents', 0)} resolved", kpi_sub_style),
        ],
    ]
    kpi_tbl = Table(kpi_row, colWidths=[content_w / 4.0] * 4)
    kpi_tbl.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), SLATE_50),
        ("BOX", (0, 0), (-1, -1), 0.6, SLATE_200),
        ("INNERGRID", (0, 0), (-1, -1), 0.4, SLATE_200),
        ("LINEBELOW", (0, 0), (-1, 0), 0, SLATE_50),
        ("LINEBELOW", (0, 1), (-1, 1), 0, SLATE_50),
        ("TOPPADDING", (0, 0), (-1, 0), 7),
        ("BOTTOMPADDING", (0, -1), (-1, -1), 7),
        ("LEFTPADDING", (0, 0), (-1, -1), 9),
        ("RIGHTPADDING", (0, 0), (-1, -1), 9),
    ]))
    story.append(kpi_tbl)

    # 3. Response Time Chart
    story.append(Paragraph("Response Time Overview (ms)", h2_style))
    series = [pt for pt in (data.get("responseSeries") or []) if pt.get("avgResponseMs") is not None]
    if len(series) >= 1:
        chart_pts = series[-24:]
        chart_d = Drawing(content_w, 130)
        chart_d.add(Rect(0, 0, content_w, 130, rx=4, ry=4, fillColor=colors.white, strokeColor=SLATE_200, strokeWidth=0.6))
        bc = VerticalBarChart()
        bc.x = 40
        bc.y = 26
        bc.width = content_w - 56
        bc.height = 88
        bc.data = [[float(pt["avgResponseMs"]) for pt in chart_pts]]
        bc.strokeColor = None
        bc.valueAxis.valueMin = 0
        bc.valueAxis.labels.fontName = "Helvetica"
        bc.valueAxis.labels.fontSize = 6.5
        bc.valueAxis.labels.fillColor = SLATE_600
        bc.valueAxis.gridStrokeColor = SLATE_200
        bc.valueAxis.visibleGrid = True
        bc.categoryAxis.categoryNames = [str(pt["label"]) for pt in chart_pts]
        bc.categoryAxis.labels.fontName = "Helvetica"
        bc.categoryAxis.labels.fontSize = 6
        bc.categoryAxis.labels.fillColor = SLATE_600
        bc.categoryAxis.labels.angle = 30 if len(chart_pts) > 10 else 0
        bc.categoryAxis.labels.boxAnchor = "ne" if len(chart_pts) > 10 else "n"
        bc.bars[0].fillColor = INDIGO
        bc.bars[0].strokeColor = None
        chart_d.add(bc)
        story.append(chart_d)
    else:
        story.append(Paragraph("No response-time check samples recorded during this date range. Unobserved periods are excluded from uptime percentages.", body_style))

    # 4. Per-service availability & percentiles table
    story.append(Paragraph("Service Availability & Latency Percentiles", h2_style))
    monitors = data.get("monitors") or []
    if monitors:
        svc_rows = [[
            Paragraph("Service", header_cell),
            Paragraph("Status", header_cell),
            Paragraph("Uptime", header_cell),
            Paragraph("Coverage", header_cell),
            Paragraph("Avg ms", header_cell),
            Paragraph("p95 ms", header_cell),
            Paragraph("Downtime", header_cell),
        ]]
        for m in monitors:
            up_str = f"{m['uptimePercent']:.2f}%" if m["uptimePercent"] is not None else "Unobserved"
            avg_str = f"{m['avgResponseMs']:.0f}" if m["avgResponseMs"] is not None else "—"
            p95_str = f"{m['p95Ms']:.0f}" if m["p95Ms"] is not None else "—"
            svc_rows.append([
                Paragraph(f"<b>{xml_escape(m['name'])}</b><br/><font size='6.3' color='#64748b'>{xml_escape(m['target'])}</font>", cell_style),
                Paragraph(xml_escape(str(m["status"]).capitalize()), cell_muted),
                Paragraph(xml_escape(up_str), cell_style),
                Paragraph(f"{m['coveragePercent']:.1f}%", cell_muted),
                Paragraph(avg_str, cell_muted),
                Paragraph(p95_str, cell_muted),
                Paragraph(xml_escape(_format_duration_minutes(m["downtimeMinutes"])), cell_muted),
            ])
        svc_tbl = Table(
            svc_rows,
            colWidths=[content_w * 0.34, content_w * 0.11, content_w * 0.12, content_w * 0.11, content_w * 0.10, content_w * 0.10, content_w * 0.12],
            repeatRows=1,
        )
        svc_tbl.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), NAVY),
            ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, SLATE_50]),
            ("GRID", (0, 0), (-1, -1), 0.35, SLATE_200),
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ("TOPPADDING", (0, 0), (-1, -1), 5),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ("LEFTPADDING", (0, 0), (-1, -1), 6),
            ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ]))
        story.append(svc_tbl)
    else:
        story.append(Paragraph("No monitors found for this workspace or selection.", body_style))

    # 5. Incident & Recovery Timeline
    story.append(Paragraph("Incident & Recovery Timeline", h2_style))
    incidents = (data.get("incidents") or [])[:MAX_PDF_INCIDENT_ROWS]
    if incidents:
        inc_rows = [[
            Paragraph("Incident", header_cell),
            Paragraph("Service", header_cell),
            Paragraph("Severity", header_cell),
            Paragraph("Status", header_cell),
            Paragraph("Started (IST)", header_cell),
            Paragraph("Duration", header_cell),
        ]]
        for inc in incidents:
            inc_rows.append([
                Paragraph(f"<b>{xml_escape(inc['title'])}</b>", cell_style),
                Paragraph(xml_escape(inc["monitorName"]), cell_muted),
                Paragraph(xml_escape(str(inc["severity"]).capitalize()), cell_muted),
                Paragraph(xml_escape(str(inc["status"]).capitalize()), cell_muted),
                Paragraph(xml_escape(inc["startedAtIst"]), cell_muted),
                Paragraph(xml_escape(_format_duration_minutes(inc.get("durationMinutes"))), cell_muted),
            ])
        inc_tbl = Table(
            inc_rows,
            colWidths=[content_w * 0.30, content_w * 0.18, content_w * 0.10, content_w * 0.12, content_w * 0.20, content_w * 0.10],
            repeatRows=1,
        )
        inc_tbl.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), NAVY),
            ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, SLATE_50]),
            ("GRID", (0, 0), (-1, -1), 0.35, SLATE_200),
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ("TOPPADDING", (0, 0), (-1, -1), 4.5),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 4.5),
            ("LEFTPADDING", (0, 0), (-1, -1), 5),
            ("RIGHTPADDING", (0, 0), (-1, -1), 5),
        ]))
        story.append(inc_tbl)
    else:
        story.append(Paragraph("No incidents recorded during this period.", body_style))

    # 6. SSL Certificate & Domain Expiry Warnings
    ssl_list = (data.get("sslCertificates") or [])[:MAX_PDF_SSL_ROWS]
    dom_list = (data.get("domainRecords") or [])[:MAX_PDF_SSL_ROWS]
    story.append(Paragraph("SSL Certificate & Domain Expiry Warnings", h2_style))
    if ssl_list or dom_list:
        exp_rows = [[
            Paragraph("Type", header_cell),
            Paragraph("Hostname / Domain", header_cell),
            Paragraph("Issuer / Registrar", header_cell),
            Paragraph("Expiry (IST)", header_cell),
            Paragraph("Days Left", header_cell),
            Paragraph("Status", header_cell),
        ]]
        for item in ssl_list:
            exp_rows.append([
                Paragraph("SSL", cell_style),
                Paragraph(xml_escape(item["hostname"]), cell_style),
                Paragraph(xml_escape(item["issuer"] or "—"), cell_muted),
                Paragraph(xml_escape(item["validToIst"]), cell_muted),
                Paragraph(str(item["daysRemaining"]) if item["daysRemaining"] is not None else "—", cell_muted),
                Paragraph(xml_escape(item["warning"]), cell_muted),
            ])
        for item in dom_list:
            exp_rows.append([
                Paragraph("Domain", cell_style),
                Paragraph(xml_escape(item["domain"]), cell_style),
                Paragraph(xml_escape(item["registrar"] or "—"), cell_muted),
                Paragraph(xml_escape(item["expiryDateIst"]), cell_muted),
                Paragraph(str(item["daysRemaining"]) if item["daysRemaining"] is not None else "—", cell_muted),
                Paragraph(xml_escape(item["warning"]), cell_muted),
            ])
        exp_tbl = Table(
            exp_rows,
            colWidths=[content_w * 0.10, content_w * 0.25, content_w * 0.21, content_w * 0.20, content_w * 0.10, content_w * 0.14],
            repeatRows=1,
        )
        exp_tbl.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), NAVY),
            ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, SLATE_50]),
            ("GRID", (0, 0), (-1, -1), 0.35, SLATE_200),
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ("TOPPADDING", (0, 0), (-1, -1), 4.5),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 4.5),
            ("LEFTPADDING", (0, 0), (-1, -1), 5),
            ("RIGHTPADDING", (0, 0), (-1, -1), 5),
        ]))
        story.append(exp_tbl)
    else:
        story.append(Paragraph("No SSL certificates or domain expiry records tracked for this selection.", body_style))

    # 7. Optional AI Recommendations (strictly labeled as AI suggestions)
    ai_recs = data.get("aiRecommendations") or []
    if data.get("includeAi") and ai_recs:
        story.append(Paragraph("AI-Generated Troubleshooting Suggestions (Not Verified Facts)", h2_style))
        disclaimer_tbl = Table(
            [[Paragraph(xml_escape(str(data.get("aiDisclaimer") or "")), ParagraphStyle("AIDisc", parent=body_style, fontSize=7.5, textColor=AMBER))]],
            colWidths=[content_w],
        )
        disclaimer_tbl.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, -1), AMBER_BG),
            ("BOX", (0, 0), (-1, -1), 0.6, AMBER),
            ("LEFTPADDING", (0, 0), (-1, -1), 8),
            ("RIGHTPADDING", (0, 0), (-1, -1), 8),
            ("TOPPADDING", (0, 0), (-1, -1), 5),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
        ]))
        story.append(disclaimer_tbl)
        story.append(Spacer(1, 5))

        for rec in ai_recs[:8]:
            steps_html = "".join(f"• {xml_escape(st)}<br/>" for st in rec.get("recommendedSteps") or [])
            block = Table(
                [[Paragraph(
                    f"<b>[AI Suggestion] {xml_escape(rec['monitorName'])} — {xml_escape(rec['incidentTitle'])}</b> "
                    f"<font size='7' color='#475569'>({xml_escape(rec['errorClassification'] or 'Unclassified')})</font><br/>"
                    f"<b>Possible cause:</b> {xml_escape(rec['possibleRootCause'])}<br/>"
                    + (f"<b>Suggested steps:</b><br/>{steps_html}" if steps_html else ""),
                    ParagraphStyle("AIRec", parent=body_style, fontSize=7.8, leading=11, textColor=SLATE_900),
                )]],
                colWidths=[content_w],
            )
            block.setStyle(TableStyle([
                ("BACKGROUND", (0, 0), (-1, -1), INDIGO_SOFT),
                ("LINEBEFORE", (0, 0), (0, -1), 2.5, INDIGO),
                ("BOX", (0, 0), (-1, -1), 0.4, SLATE_200),
                ("LEFTPADDING", (0, 0), (-1, -1), 9),
                ("RIGHTPADDING", (0, 0), (-1, -1), 8),
                ("TOPPADDING", (0, 0), (-1, -1), 6),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
            ]))
            story.append(block)
            story.append(Spacer(1, 5))

    doc.build(story, canvasmaker=NumberedCanvas)
    pdf_bytes = buffer.getvalue()
    if len(pdf_bytes) > MAX_PDF_BYTES:
        raise ValueError("Generated PDF exceeded maximum allowed size.")
    return pdf_bytes


def build_real_analytics_overview(workspace: Workspace) -> dict:
    """
    Computes genuine workspace analytics (p50/p95/p99 latency percentiles,
    uptime 24h/7d/30d, coverage %, and HTTP status code counts) from MonitorCheck rows.
    """
    now = timezone.now()
    since_30d = now - timedelta(days=30)
    since_7d = now - timedelta(days=7)
    since_24h = now - timedelta(hours=24)

    monitors = list(Monitor.objects.filter(workspace=workspace).order_by("name"))
    checks_30d = list(
        MonitorCheck.objects.filter(workspace=workspace, checked_at__gte=since_30d).values_list(
            "monitor_id", "status", "http_status", "response_time_ms", "checked_at"
        )[:MAX_CSV_CHECK_ROWS]
    )

    status_counter: Counter = Counter()
    all_lats: list[int] = []
    by_mon_30d: dict = {m.id: [] for m in monitors}
    by_mon_7d: dict = {m.id: [] for m in monitors}
    by_mon_24h: dict = {m.id: [] for m in monitors}

    for mon_id, chk_status, http_code, resp_ms, checked_at in checks_30d:
        if mon_id in by_mon_30d:
            by_mon_30d[mon_id].append((chk_status, resp_ms))
            if checked_at >= since_7d:
                by_mon_7d[mon_id].append((chk_status, resp_ms))
            if checked_at >= since_24h:
                by_mon_24h[mon_id].append((chk_status, resp_ms))
        if resp_ms is not None:
            all_lats.append(int(resp_ms))
        if http_code is not None:
            status_counter[str(http_code)] += 1

    all_lats.sort()

    def _window_uptime(rows: list[tuple[str, int | None]]) -> float | None:
        if not rows:
            return None
        ok = sum(1 for st, _ in rows if st in (Monitor.Status.ONLINE, Monitor.Status.DEGRADED))
        return round((ok / len(rows)) * 100.0, 2)

    monitor_stats = []
    for m in monitors:
        r30 = by_mon_30d.get(m.id, [])
        r7 = by_mon_7d.get(m.id, [])
        r24 = by_mon_24h.get(m.id, [])
        lats = sorted(int(ms) for _, ms in r30 if ms is not None)
        expected_30d = max(1, int((30 * 24 * 60) / max(1, m.interval_minutes)))
        cov_30d = min(100.0, round((len(r30) / expected_30d) * 100.0, 1)) if expected_30d else 0.0
        monitor_stats.append({
            "id": str(m.id),
            "name": redact_secrets(m.name)[:120],
            "status": m.status,
            "type": m.monitor_type,
            "checks_30d": len(r30),
            "uptime_24h": _window_uptime(r24),
            "uptime_7d": _window_uptime(r7),
            "uptime_30d": _window_uptime(r30),
            "coverage_30d": cov_30d,
            "avg_response_ms": round(sum(lats) / len(lats), 1) if lats else None,
            "p50_ms": compute_percentile(lats, 50),
            "p95_ms": compute_percentile(lats, 95),
            "p99_ms": compute_percentile(lats, 99),
        })

    return {
        "total_monitors": len(monitors),
        "online": sum(1 for m in monitors if m.status == Monitor.Status.ONLINE),
        "offline": sum(1 for m in monitors if m.status == Monitor.Status.OFFLINE),
        "degraded": sum(1 for m in monitors if m.status == Monitor.Status.DEGRADED),
        "total_checks_30d": len(checks_30d),
        "average_response_ms": round(sum(all_lats) / len(all_lats), 1) if all_lats else None,
        "p95_response_ms": compute_percentile(all_lats, 95),
        "active_incidents": Incident.objects.filter(workspace=workspace).exclude(status=Incident.Status.RESOLVED).count(),
        "expiring_ssl": SSLCertificate.objects.filter(workspace=workspace, days_remaining__lte=14).count(),
        "status_distribution": [
            {"code": f"HTTP {code}", "count": count}
            for code, count in status_counter.most_common(10)
        ],
        "monitors": monitor_stats,
    }
