import base64
import hashlib
import json
import socket
import ssl
import time
import ipaddress
import uuid
from datetime import datetime, timedelta, timezone as dt_timezone
from email.message import EmailMessage
from urllib.parse import urljoin, urlparse, urlunparse
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import dns.resolver
import httpx
from django.conf import settings
from django.db import IntegrityError, transaction
from django.db.models import Avg
from django.utils import timezone

from .models import (
    AIUsageLog,
    DNSHistory,
    DNSRecord,
    DomainExpiryRecord,
    Incident,
    IncidentUpdate,
    MaintenanceWindow,
    Monitor,
    MonitorCheck,
    Notification,
    NotificationChannel,
    ReportRun,
    SSLCertificate,
    StatusPage,
    Workspace,
    WorkspaceReportSettings,
)
from .security import (
    SSRFValidationError,
    decrypt_secret,
    redact_secrets,
    sanitize_headers,
    sanitize_telegram_error,
    validate_and_resolve_public_url,
)

MAX_RESPONSE_BYTES = 512 * 1024  # 512 KB cap
MAX_REDIRECTS = 5
SSL_ALERT_THRESHOLDS = (30, 14, 7, 1)
DOMAIN_ALERT_THRESHOLDS = (30, 14, 7, 1)
DEFAULT_COOLDOWN_MINUTES = 10


def _extract_json_path(payload: dict | list, field_path: str):
    current = payload
    for part in field_path.split("."):
        if isinstance(current, dict) and part in current:
            current = current[part]
        else:
            return False, None
    return True, current


def validate_json_assertions(body_text: str, assertions: list[dict]) -> tuple[bool, str]:
    if not assertions:
        return True, ""
    try:
        data = json.loads(body_text)
    except ValueError:
        return False, "Response body is not valid JSON."

    for rule in assertions:
        field = str(rule.get("field", "")).strip()
        if not field:
            continue
        found, actual = _extract_json_path(data, field)
        if rule.get("required", True) and not found:
            return False, f"Missing required JSON field: {field}"
        expected = rule.get("expectedValue")
        if expected is not None and str(expected) != "" and str(actual) != str(expected):
            return False, f"JSON assertion mismatch on '{field}'"
    return True, ""


def sanitize_url_snapshot(raw_url: str | None) -> str:
    """Strips userinfo, query parameters, and fragments before persisting URL snapshots."""
    if not raw_url:
        return ""
    try:
        parsed = urlparse(str(raw_url).strip())
        if not parsed.scheme or not parsed.hostname:
            return redact_secrets(str(raw_url))[:500]
        netloc = parsed.hostname
        if parsed.port:
            netloc = f"{netloc}:{parsed.port}"
        return urlunparse((parsed.scheme, netloc, parsed.path or "/", "", "", ""))[:500]
    except Exception:
        return redact_secrets(str(raw_url))[:500]


def execute_monitor_check(monitor: Monitor) -> MonitorCheck:
    """
    Executes a single safe outbound HTTP/HTTPS monitor check with:
    - Public IP validation (IPv4/IPv6) on every hop
    - Strict TLS certificate and hostname verification
    - Credential origin-pinning (never forwarded to redirect targets or mismatched origins)
    - Bounded response size & timeouts
    """
    start_ns = time.monotonic_ns()
    dns_ms = None
    tls_ms = None
    http_status = None
    error_class = ""
    json_preview = ""
    status = Monitor.Status.OFFLINE

    current_url = monitor.url
    parsed_original = urlparse(monitor.url)
    original_origin = f"{parsed_original.scheme}://{parsed_original.netloc}".lower()

    base_headers = sanitize_headers(monitor.custom_headers)
    cred_header = None
    cred_allowed_origin = None
    if hasattr(monitor, "credential") and monitor.credential:
        cred_allowed_origin = (monitor.credential.allowed_origin or "").strip().lower()
        if cred_allowed_origin == original_origin:
            try:
                cred_header = (monitor.credential.header_name, decrypt_secret(monitor.credential.encrypted_value))
            except Exception:
                cred_header = None

    try:
        for _ in range(MAX_REDIRECTS + 1):
            t_dns = time.monotonic_ns()
            validated_url, _safe_ips = validate_and_resolve_public_url(current_url)
            if dns_ms is None:
                dns_ms = int((time.monotonic_ns() - t_dns) / 1_000_000)

            parsed = urlparse(validated_url)
            hop_origin = f"{parsed.scheme}://{parsed.netloc}".lower()

            headers = dict(base_headers)
            headers["User-Agent"] = "PulseWatchAI-Monitor/1.0"
            if cred_header and hop_origin == original_origin and hop_origin == cred_allowed_origin:
                headers[cred_header[0]] = cred_header[1]

            with httpx.Client(
                timeout=httpx.Timeout(monitor.timeout_seconds),
                follow_redirects=False,
                verify=True,
                http2=False,
            ) as client:
                with client.stream(monitor.http_method, validated_url, headers=headers) as resp:
                    http_status = resp.status_code
                    if http_status in (301, 302, 303, 307, 308):
                        location = resp.headers.get("location")
                        if not location:
                            break
                        current_url = urljoin(validated_url, location)
                        continue

                    body_chunks = bytearray()
                    for chunk in resp.iter_bytes():
                        body_chunks.extend(chunk)
                        if len(body_chunks) >= MAX_RESPONSE_BYTES:
                            break
                    body_text = body_chunks.decode("utf-8", errors="replace")

                    if monitor.monitor_type == Monitor.Type.API and body_text:
                        json_preview = redact_secrets(body_text[:4000])
                        ok, assert_err = validate_json_assertions(body_text, monitor.json_assertions or [])
                        if not ok:
                            error_class = assert_err
                            status = Monitor.Status.OFFLINE
                            break

                    expected_codes = monitor.expected_status_codes or [200]
                    elapsed_ms = int((time.monotonic_ns() - start_ns) / 1_000_000)
                    if http_status in expected_codes:
                        if elapsed_ms > monitor.response_threshold_ms:
                            status = Monitor.Status.DEGRADED
                            error_class = f"Slow response ({elapsed_ms}ms > {monitor.response_threshold_ms}ms)"
                        else:
                            status = Monitor.Status.ONLINE
                    else:
                        status = Monitor.Status.OFFLINE
                        error_class = f"Unexpected HTTP {http_status}"
                    break
    except SSRFValidationError as exc:
        status = Monitor.Status.UNKNOWN
        error_class = f"Blocked target: {exc}"[:160]
    except httpx.TimeoutException:
        status = Monitor.Status.OFFLINE
        error_class = "Connection timeout"
    except httpx.ConnectError as exc:
        if "ssl" in str(exc).lower() or "cert" in str(exc).lower():
            error_class = "TLS/SSL verification error"
        else:
            error_class = "Connection error"
        status = Monitor.Status.OFFLINE
    except Exception as exc:
        status = Monitor.Status.OFFLINE
        error_class = f"Check error: {type(exc).__name__}"[:160]

    total_ms = int((time.monotonic_ns() - start_ns) / 1_000_000)

    check = MonitorCheck.objects.create(
        monitor=monitor,
        workspace=monitor.workspace,
        status=status,
        http_status=http_status,
        response_time_ms=total_ms,
        dns_ms=dns_ms,
        tls_ms=tls_ms,
        error_classification=error_class,
        target_url_snapshot=sanitize_url_snapshot(monitor.url),
        checked_at=timezone.now(),
    )

    update_monitor_state_and_incidents(monitor, check, json_preview)
    return check


def update_monitor_state_and_incidents(monitor: Monitor, check: MonitorCheck, json_preview: str = "") -> None:
    """Evaluates retry/recovery thresholds and prevents duplicate open incidents."""
    now = timezone.now()
    monitor.last_checked_at = check.checked_at
    monitor.last_status_code = check.http_status
    monitor.last_response_ms = check.response_time_ms
    monitor.last_error_class = check.error_classification
    if json_preview:
        monitor.last_json_preview = json_preview

    # Preserve paused state on manual checks — do not unpause or emit automated alerts.
    if monitor.status == Monitor.Status.PAUSED or not monitor.is_active:
        monitor.save(
            update_fields=[
                "last_checked_at",
                "last_status_code",
                "last_response_ms",
                "last_error_class",
                "last_json_preview",
                "updated_at",
            ]
        )
        return

    monitor.next_check_at = now + timedelta(minutes=monitor.interval_minutes)
    previous_status = monitor.status
    if check.status == Monitor.Status.ONLINE:
        monitor.consecutive_failures = 0
        monitor.consecutive_successes += 1
        monitor.status = Monitor.Status.ONLINE
        if monitor.consecutive_successes >= monitor.recovery_threshold:
            open_inc = Incident.objects.filter(monitor=monitor).exclude(status=Incident.Status.RESOLVED).first()
            if open_inc:
                open_inc.status = Incident.Status.RESOLVED
                open_inc.resolved_at = now
                open_inc.duration_minutes = max(1, int((now - open_inc.started_at).total_seconds() // 60))
                open_inc.resolution_notes = "Automatically resolved after recovery threshold passed."
                open_inc.save()
                IncidentUpdate.objects.create(
                    incident=open_inc,
                    status=Incident.Status.RESOLVED,
                    message=f"Service recovered with HTTP {check.http_status} ({check.response_time_ms}ms).",
                    created_by="PulseWatch Scheduler",
                )
                if monitor.notify_on_recovery:
                    emit_notification(
                        monitor=monitor,
                        ntype=Notification.Type.RECOVERY,
                        title=f"{monitor.name} recovered",
                        message=f"Healthy again after {open_inc.duration_minutes} minutes (HTTP {check.http_status}, {check.response_time_ms}ms).",
                        dedupe_key=f"recovery:{open_inc.id}",
                        idempotent_once=True,
                    )
    elif check.status == Monitor.Status.DEGRADED:
        monitor.consecutive_failures = 0
        monitor.status = Monitor.Status.DEGRADED
        if monitor.notify_on_slow:
            # Fire immediately on transition into degraded, otherwise respect channel cooldown
            cooldown = _get_channel_cooldown(monitor.workspace, NotificationChannel.ChannelType.TELEGRAM)
            emit_notification(
                monitor=monitor,
                ntype=Notification.Type.SLOW_RESPONSE,
                title=f"{monitor.name} response slow",
                message=check.error_classification or f"Response time exceeded {monitor.response_threshold_ms}ms threshold.",
                dedupe_key=f"slow:{monitor.id}",
                cooldown_minutes=0 if previous_status != Monitor.Status.DEGRADED else cooldown,
            )
    elif check.status == Monitor.Status.OFFLINE:
        monitor.consecutive_successes = 0
        monitor.consecutive_failures += 1
        if monitor.consecutive_failures >= monitor.retry_threshold:
            monitor.status = Monitor.Status.OFFLINE
            try:
                with transaction.atomic():
                    inc, created = Incident.objects.get_or_create(
                        monitor=monitor,
                        status__in=[
                            Incident.Status.INVESTIGATING,
                            Incident.Status.IDENTIFIED,
                            Incident.Status.MONITORING,
                        ],
                        defaults={
                            "workspace": monitor.workspace,
                            "title": check.error_classification or f"{monitor.name} unreachable",
                            "status": Incident.Status.INVESTIGATING,
                            "severity": Incident.Severity.CRITICAL,
                            "error_details": check.error_classification,
                        },
                    )
                    if created:
                        IncidentUpdate.objects.create(
                            incident=inc,
                            status=Incident.Status.INVESTIGATING,
                            message=f"Opened after {monitor.consecutive_failures} consecutive failed checks.",
                            created_by="PulseWatch Scheduler",
                        )
                        ai_note = ""
                        try:
                            ai_res = analyze_incident_with_gemini(inc)
                            if ai_res.get("status") == "completed":
                                suggestions = ai_res.get("aiSuggestions") or {}
                                cause = str(suggestions.get("possibleRootCause") or "").strip()
                                err_cls = str(suggestions.get("errorClassification") or "").strip()
                                if cause or err_cls:
                                    summary_bits = [b for b in (err_cls, cause) if b]
                                    ai_note = (
                                        "\n\n[AI Suggestion - verify before acting] "
                                        + redact_secrets(" — ".join(summary_bits))[:400]
                                    )
                        except Exception:
                            ai_note = ""
                        if monitor.notify_on_down:
                            base_msg = check.error_classification or "Endpoint failed health checks."
                            emit_notification(
                                monitor=monitor,
                                ntype=Notification.Type.DOWNTIME,
                                title=f"{monitor.name} is Offline",
                                message=f"{base_msg}{ai_note}",
                                dedupe_key=f"down:{inc.id}",
                                idempotent_once=True,
                            )
            except IntegrityError:
                pass  # Partial unique constraint prevented duplicate open incident
    elif check.status == Monitor.Status.UNKNOWN:
        monitor.status = Monitor.Status.UNKNOWN

    monitor.save()


def inspect_ssl_certificate(monitor: Monitor) -> SSLCertificate | None:
    parsed = urlparse(monitor.url)
    if parsed.scheme.lower() != "https" or not parsed.hostname:
        return None
    hostname = parsed.hostname
    port = parsed.port or 443

    validate_and_resolve_public_url(monitor.url)

    context = ssl.create_default_context()
    tls_error = ""
    issuer = ""
    valid_from = None
    valid_to = None
    days_remaining = None
    hostname_match = False

    try:
        with socket.create_connection((hostname, port), timeout=10) as sock:
            with context.wrap_socket(sock, server_hostname=hostname) as ssock:
                cert = ssock.getpeercert()
                hostname_match = True
                issuer_parts = dict(x[0] for x in cert.get("issuer", ()))
                issuer = issuer_parts.get("organizationName") or issuer_parts.get("commonName") or "Unknown CA"
                if cert.get("notBefore"):
                    valid_from = datetime.strptime(cert["notBefore"], "%b %d %H:%M:%S %Y %Z").replace(tzinfo=dt_timezone.utc)
                if cert.get("notAfter"):
                    valid_to = datetime.strptime(cert["notAfter"], "%b %d %H:%M:%S %Y %Z").replace(tzinfo=dt_timezone.utc)
                    days_remaining = (valid_to - datetime.now(dt_timezone.utc)).days
    except Exception as exc:
        tls_error = str(exc)[:300]

    triggered = None
    if days_remaining is not None:
        for threshold in sorted(SSL_ALERT_THRESHOLDS):
            if days_remaining <= threshold:
                triggered = threshold
                break

    obj, _ = SSLCertificate.objects.update_or_create(
        monitor=monitor,
        defaults={
            "workspace": monitor.workspace,
            "hostname": hostname,
            "issuer": issuer,
            "valid_from": valid_from,
            "valid_to": valid_to,
            "days_remaining": days_remaining,
            "hostname_match": hostname_match,
            "tls_error": tls_error,
            "alert_threshold_triggered": triggered,
            "last_scanned_at": timezone.now(),
        },
    )

    if triggered is not None:
        valid_tag = valid_to.strftime("%Y%m%d") if valid_to else "unknown"
        emit_notification(
            monitor=monitor,
            ntype=Notification.Type.SSL_EXPIRY,
            title=f"SSL certificate expires in {days_remaining}d ({hostname})",
            message=f"Alert threshold {triggered}d reached for {hostname}.",
            dedupe_key=f"ssl:{monitor.id}:{triggered}:{valid_tag}",
            cooldown_minutes=24 * 60,
            idempotent_once=True,
        )
    return obj


def _normalize_public_domain(raw_domain: str) -> str | None:
    cleaned = (raw_domain or "").strip().lower().rstrip(".")
    if not cleaned or cleaned in ("localhost", "localhost.localdomain"):
        return None
    if cleaned.endswith(".local") or cleaned.endswith(".internal"):
        return None
    try:
        ipaddress.ip_address(cleaned)
        return None
    except ValueError:
        pass
    if "." not in cleaned or len(cleaned) > 253:
        return None
    return cleaned


def _parse_iso_datetime(value: str | None) -> datetime | None:
    if not value or not isinstance(value, str):
        return None
    normalized = value.strip()
    if normalized.endswith("Z"):
        normalized = normalized[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(normalized)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=dt_timezone.utc)
        return dt
    except ValueError:
        return None


def check_domain_expiry(
    workspace: Workspace,
    domain: str,
    monitor: Monitor | None = None,
    expiry_date: datetime | None = None,
    registrar: str = "",
) -> DomainExpiryRecord | None:
    """
    Checks domain expiry via safe RDAP HTTPS lookup (or an explicitly supplied expiry_date)
    and emits deduplicated domain_expiry alerts when crossing 30/14/7/1-day thresholds.
    """
    normalized = _normalize_public_domain(domain)
    if not normalized:
        return None

    last_error = ""
    resolved_expiry = expiry_date
    resolved_registrar = registrar

    if resolved_expiry is None:
        try:
            resp = httpx.get(
                f"https://rdap.org/domain/{normalized}",
                headers={"Accept": "application/rdap+json, application/json"},
                timeout=6.0,
                follow_redirects=True,
            )
            if resp.status_code == 200:
                payload = resp.json()
                for event in payload.get("events", []) or []:
                    if str(event.get("eventAction", "")).lower() == "expiration":
                        resolved_expiry = _parse_iso_datetime(event.get("eventDate"))
                        break
                for ent in payload.get("entities", []) or []:
                    roles = [str(r).lower() for r in (ent.get("roles") or [])]
                    if "registrar" in roles:
                        vcard = ent.get("vcardArray") or []
                        if len(vcard) == 2 and isinstance(vcard[1], list):
                            for entry in vcard[1]:
                                if isinstance(entry, list) and len(entry) >= 4 and entry[0] == "fn":
                                    resolved_registrar = str(entry[3])[:255]
                                    break
                        if not resolved_registrar and ent.get("handle"):
                            resolved_registrar = str(ent.get("handle"))[:255]
                        break
            else:
                last_error = f"RDAP lookup returned HTTP {resp.status_code}."
        except Exception as exc:
            last_error = f"RDAP lookup failed ({type(exc).__name__})."

    days_remaining = None
    triggered = None
    if resolved_expiry is not None:
        if resolved_expiry.tzinfo is None:
            resolved_expiry = resolved_expiry.replace(tzinfo=dt_timezone.utc)
        days_remaining = (resolved_expiry - datetime.now(dt_timezone.utc)).days
        for threshold in sorted(DOMAIN_ALERT_THRESHOLDS):
            if days_remaining <= threshold:
                triggered = threshold
                break

    record, _ = DomainExpiryRecord.objects.update_or_create(
        workspace=workspace,
        domain=normalized,
        defaults={
            "monitor": monitor,
            "registrar": resolved_registrar[:255],
            "expiry_date": resolved_expiry,
            "days_remaining": days_remaining,
            "alert_threshold_triggered": triggered,
            "last_error": last_error[:300],
            "last_checked_at": timezone.now(),
        },
    )

    if triggered is not None and resolved_expiry is not None:
        expiry_tag = resolved_expiry.strftime("%Y%m%d")
        label = "expired" if days_remaining is not None and days_remaining < 0 else f"expires in {days_remaining}d"
        emit_notification(
            monitor=monitor,
            workspace=workspace,
            ntype=Notification.Type.DOMAIN_EXPIRY,
            title=f"Domain {normalized} {label}",
            message=f"Alert threshold {triggered}d reached for domain {normalized} (expiry: {resolved_expiry.strftime('%Y-%m-%d')}).",
            dedupe_key=f"domain:{workspace.id}:{normalized}:{triggered}:{expiry_tag}",
            cooldown_minutes=24 * 60,
            idempotent_once=True,
        )
    return record


def check_dns_records(workspace, domain: str) -> list[DNSRecord]:
    resolver = dns.resolver.Resolver()
    resolver.lifetime = 5.0
    updated: list[DNSRecord] = []

    for rtype in ("A", "AAAA", "CNAME", "MX", "TXT", "NS"):
        try:
            answers = resolver.resolve(domain, rtype)
            values = sorted(str(r) for r in answers)
            joined = "; ".join(values)
            existing = DNSRecord.objects.filter(workspace=workspace, domain=domain, record_type=rtype).first()
            if existing and existing.value != joined:
                DNSHistory.objects.create(
                    workspace=workspace,
                    domain=domain,
                    record_type=rtype,
                    previous_value=existing.value,
                    new_value=joined,
                )
            rec, _ = DNSRecord.objects.update_or_create(
                workspace=workspace,
                domain=domain,
                record_type=rtype,
                defaults={
                    "value": joined,
                    "ttl": int(getattr(answers.rrset, "ttl", 300)),
                    "last_verified_at": timezone.now(),
                },
            )
            updated.append(rec)
        except Exception:
            continue
    return updated


def calculate_uptime_and_coverage(monitor: Monitor, window_hours: int) -> dict:
    """
    Excludes unobserved intervals from uptime calculation and reports coverage separately.
    When monitor.baseline_started_at is set (after a URL change), only checks recorded on
    or after the new baseline count toward current uptime so historical records are never
    misrepresented as belonging to the new target URL.
    """
    now = timezone.now()
    since = now - timedelta(hours=window_hours)
    if monitor.baseline_started_at and monitor.baseline_started_at > since:
        since = monitor.baseline_started_at
    qs = MonitorCheck.objects.filter(monitor=monitor, checked_at__gte=since)
    total = qs.count()
    effective_minutes = max(1.0, (now - since).total_seconds() / 60.0)
    expected_checks = max(1, int(effective_minutes / max(1, monitor.interval_minutes)))
    coverage = min(100.0, round((total / expected_checks) * 100.0, 2))
    if total == 0:
        return {"uptime_percent": None, "coverage_percent": 0.0, "total_checks": 0}
    healthy = qs.filter(status__in=[Monitor.Status.ONLINE, Monitor.Status.DEGRADED]).count()
    return {
        "uptime_percent": round((healthy / total) * 100.0, 2),
        "coverage_percent": coverage,
        "total_checks": total,
    }


def _get_channel_cooldown(workspace: Workspace, channel_type: str) -> int:
    ch = NotificationChannel.objects.filter(workspace=workspace, channel_type=channel_type).first()
    if ch and ch.cooldown_minutes:
        return int(ch.cooldown_minutes)
    return DEFAULT_COOLDOWN_MINUTES


def _is_channel_enabled(workspace: Workspace, channel_type: str) -> bool:
    ch = NotificationChannel.objects.filter(workspace=workspace, channel_type=channel_type).first()
    if ch is None:
        return True
    return bool(ch.enabled)


def _is_gmail_configured() -> bool:
    return bool(
        (getattr(settings, "GMAIL_CLIENT_ID", "") or "").strip()
        and (getattr(settings, "GMAIL_CLIENT_SECRET", "") or "").strip()
        and (getattr(settings, "GMAIL_REFRESH_TOKEN", "") or "").strip()
        and (getattr(settings, "GMAIL_SENDER_EMAIL", "") or "").strip()
    )


def resolve_telegram_recipient(workspace: Workspace) -> tuple[str | None, str, str]:
    """
    Safely resolves the Telegram chat ID for a specific workspace.
    Returns (chat_id, source, reason) where source is 'workspace' | 'server_default' | 'none'.
    Prevents default server chat IDs from leaking events across unrelated workspaces.
    """
    bot_token = (getattr(settings, "TELEGRAM_BOT_TOKEN", "") or "").strip()
    if not bot_token:
        return None, "none", "Server secret TELEGRAM_BOT_TOKEN is not configured."

    channel = NotificationChannel.objects.filter(
        workspace=workspace,
        channel_type=NotificationChannel.ChannelType.TELEGRAM,
    ).first()
    if channel and channel.target_encrypted:
        try:
            workspace_chat = decrypt_secret(channel.target_encrypted).strip()
            if workspace_chat:
                return workspace_chat, "workspace", "Configured for this workspace."
        except Exception:
            return None, "none", "Saved workspace Telegram recipient could not be decrypted."

    default_chat = (getattr(settings, "TELEGRAM_DEFAULT_CHAT_ID", "") or "").strip()
    if not default_chat:
        return None, "none", "Server secret TELEGRAM_DEFAULT_CHAT_ID is not configured."

    designated_ws = (getattr(settings, "TELEGRAM_DEFAULT_WORKSPACE_ID", "") or "").strip()
    if designated_ws:
        if str(workspace.id) == designated_ws or workspace.slug == designated_ws:
            return default_chat, "server_default", "Configured via server environment variables for this workspace."
        return (
            None,
            "none",
            "Default server Telegram chat is scoped to another workspace. Configure a workspace-specific recipient to avoid leaking alerts.",
        )

    if Workspace.objects.count() <= 1:
        return default_chat, "server_default", "Configured via server environment variables."

    return (
        None,
        "none",
        "Multiple workspaces exist. Set TELEGRAM_DEFAULT_WORKSPACE_ID or a workspace-specific chat ID to prevent cross-workspace alert leakage.",
    )


def get_workspace_notification_channels_status(workspace: Workspace, can_send_test: bool = False) -> list[dict]:
    """Returns real server-side configuration status for every channel without leaking secrets or chat IDs."""
    existing = {
        ch.channel_type: ch
        for ch in NotificationChannel.objects.filter(workspace=workspace)
    }

    in_app_ch = existing.get(NotificationChannel.ChannelType.IN_APP)
    tg_ch = existing.get(NotificationChannel.ChannelType.TELEGRAM)
    email_ch = existing.get(NotificationChannel.ChannelType.EMAIL)

    tg_chat, tg_source, tg_reason = resolve_telegram_recipient(workspace)
    tg_configured = bool(tg_chat)
    gmail_ok = _is_gmail_configured()

    return [
        {
            "id": str(in_app_ch.id) if in_app_ch else "in_app",
            "channel_type": NotificationChannel.ChannelType.IN_APP,
            "name": in_app_ch.name if in_app_ch else "In-App Notification Center",
            "enabled": in_app_ch.enabled if in_app_ch else True,
            "configured": True,
            "source": "builtin",
            "reason": "Persisted in workspace database.",
            "cooldown_minutes": in_app_ch.cooldown_minutes if in_app_ch else 5,
            "last_tested_at": in_app_ch.last_tested_at.isoformat() if in_app_ch and in_app_ch.last_tested_at else None,
            "has_workspace_recipient": False,
            "can_send_test": can_send_test,
        },
        {
            "id": str(tg_ch.id) if tg_ch else "telegram",
            "channel_type": NotificationChannel.ChannelType.TELEGRAM,
            "name": tg_ch.name if tg_ch else "Telegram Bot Alerts",
            "enabled": tg_ch.enabled if tg_ch else True,
            "configured": tg_configured,
            "source": tg_source,
            "reason": tg_reason,
            "cooldown_minutes": tg_ch.cooldown_minutes if tg_ch else DEFAULT_COOLDOWN_MINUTES,
            "last_tested_at": tg_ch.last_tested_at.isoformat() if tg_ch and tg_ch.last_tested_at else None,
            "has_workspace_recipient": bool(tg_ch and tg_ch.target_encrypted),
            "can_send_test": can_send_test and tg_configured and (tg_ch.enabled if tg_ch else True),
        },
        {
            "id": str(email_ch.id) if email_ch else "email",
            "channel_type": NotificationChannel.ChannelType.EMAIL,
            "name": email_ch.name if email_ch else "Gmail API (OAuth2 Refresh Token)",
            "enabled": email_ch.enabled if email_ch else True,
            "configured": gmail_ok,
            "source": "server_default" if gmail_ok else "none",
            "reason": (
                "Configured via server environment variables."
                if gmail_ok
                else "Requires GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN, and GMAIL_SENDER_EMAIL."
            ),
            "cooldown_minutes": email_ch.cooldown_minutes if email_ch else 15,
            "last_tested_at": email_ch.last_tested_at.isoformat() if email_ch and email_ch.last_tested_at else None,
            "has_workspace_recipient": bool(email_ch and email_ch.target_encrypted),
            "can_send_test": can_send_test and gmail_ok and (email_ch.enabled if email_ch else True),
        },
    ]


def _format_alert_text(title: str, message: str, workspace_name: str = "") -> str:
    header = f"[PulseWatch AI · {workspace_name}]" if workspace_name else "[PulseWatch AI]"
    return f"{header} {title}\n{redact_secrets(message)}"


def send_telegram_alert(text: str, chat_id: str | None = None) -> dict:
    """
    Sends a real Telegram message via Bot API.
    Returns {"ok": bool, "message_id": str, "error": str} without ever exposing tokens or chat IDs.
    """
    token = (getattr(settings, "TELEGRAM_BOT_TOKEN", "") or "").strip()
    target_chat = (chat_id if chat_id is not None else (getattr(settings, "TELEGRAM_DEFAULT_CHAT_ID", "") or "")).strip()

    if not token:
        return {"ok": False, "message_id": "", "error": "Server secret TELEGRAM_BOT_TOKEN is not configured."}
    if not target_chat:
        return {"ok": False, "message_id": "", "error": "Telegram recipient chat ID is not configured for this workspace."}

    safe_text = redact_secrets(text, extra_secrets=[target_chat])[:3900]
    url = f"https://api.telegram.org/bot{token}/sendMessage"

    try:
        resp = httpx.post(
            url,
            json={
                "chat_id": target_chat,
                "text": safe_text,
                "disable_web_page_preview": True,
            },
            timeout=8.0,
        )
    except Exception as exc:
        return {
            "ok": False,
            "message_id": "",
            "error": sanitize_telegram_error(exc=exc, chat_id=target_chat),
        }

    try:
        payload = resp.json()
    except ValueError:
        payload = {}

    if resp.status_code == 200 and isinstance(payload, dict) and payload.get("ok") is True:
        result_obj = payload.get("result") or {}
        message_id = str(result_obj.get("message_id", "")) if isinstance(result_obj, dict) else ""
        return {"ok": True, "message_id": message_id, "error": ""}

    description = str(payload.get("description", "")) if isinstance(payload, dict) else ""
    return {
        "ok": False,
        "message_id": "",
        "error": sanitize_telegram_error(
            status_code=resp.status_code,
            description=description,
            chat_id=target_chat,
        ),
    }


def send_telegram_document(
    document_bytes: bytes,
    filename: str,
    caption: str = "",
    chat_id: str | None = None,
) -> dict:
    """
    Sends a PDF document via Telegram Bot API sendDocument without ever exposing secrets.
    Returns {"ok": bool, "message_id": str, "error": str}.
    """
    token = (getattr(settings, "TELEGRAM_BOT_TOKEN", "") or "").strip()
    target_chat = (chat_id if chat_id is not None else (getattr(settings, "TELEGRAM_DEFAULT_CHAT_ID", "") or "")).strip()

    if not token:
        return {"ok": False, "message_id": "", "error": "Server secret TELEGRAM_BOT_TOKEN is not configured."}
    if not target_chat:
        return {"ok": False, "message_id": "", "error": "Telegram recipient chat ID is not configured for this workspace."}
    if not document_bytes:
        return {"ok": False, "message_id": "", "error": "Report PDF content is empty."}

    safe_name = "".join(c if c.isalnum() or c in "._-" else "-" for c in (filename or "pulsewatch-report.pdf"))[:80]
    if not safe_name.lower().endswith(".pdf"):
        safe_name = f"{safe_name}.pdf"
    safe_caption = redact_secrets(caption, extra_secrets=[target_chat])[:900]
    url = f"https://api.telegram.org/bot{token}/sendDocument"

    try:
        resp = httpx.post(
            url,
            data={"chat_id": target_chat, "caption": safe_caption},
            files={"document": (safe_name, document_bytes, "application/pdf")},
            timeout=15.0,
        )
    except Exception as exc:
        return {
            "ok": False,
            "message_id": "",
            "error": sanitize_telegram_error(exc=exc, chat_id=target_chat),
        }

    try:
        payload = resp.json()
    except ValueError:
        payload = {}

    if resp.status_code == 200 and isinstance(payload, dict) and payload.get("ok") is True:
        result_obj = payload.get("result") or {}
        message_id = str(result_obj.get("message_id", "")) if isinstance(result_obj, dict) else ""
        return {"ok": True, "message_id": message_id, "error": ""}

    description = str(payload.get("description", "")) if isinstance(payload, dict) else ""
    return {
        "ok": False,
        "message_id": "",
        "error": sanitize_telegram_error(
            status_code=resp.status_code,
            description=description,
            chat_id=target_chat,
        ),
    }


def send_gmail_alert(subject: str, body: str) -> dict:
    if not _is_gmail_configured():
        return {"ok": False, "message_id": "", "error": "Gmail API environment variables are not configured."}

    try:
        token_resp = httpx.post(
            "https://oauth2.googleapis.com/token",
            data={
                "client_id": settings.GMAIL_CLIENT_ID,
                "client_secret": settings.GMAIL_CLIENT_SECRET,
                "refresh_token": settings.GMAIL_REFRESH_TOKEN,
                "grant_type": "refresh_token",
            },
            timeout=8.0,
        )
        token_resp.raise_for_status()
        access_token = token_resp.json()["access_token"]

        msg = EmailMessage()
        msg["To"] = settings.GMAIL_SENDER_EMAIL
        msg["From"] = settings.GMAIL_SENDER_EMAIL
        msg["Subject"] = f"[PulseWatch AI] {subject}"
        msg.set_content(redact_secrets(body))
        raw = base64.urlsafe_b64encode(msg.as_bytes()).decode("utf-8")

        send_resp = httpx.post(
            "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
            headers={"Authorization": f"Bearer {access_token}"},
            json={"raw": raw},
            timeout=8.0,
        )
        if send_resp.status_code not in (200, 201):
            return {"ok": False, "message_id": "", "error": f"Gmail API returned HTTP {send_resp.status_code}."}
        data = send_resp.json() if send_resp.content else {}
        return {"ok": True, "message_id": str(data.get("id", "")), "error": ""}
    except Exception as exc:
        return {"ok": False, "message_id": "", "error": f"Gmail delivery failed ({type(exc).__name__})."}


def dispatch_notification(notif: Notification) -> Notification:
    """Attempts real delivery for a pending/failed Notification and persists exact confirmed status."""
    now = timezone.now()
    notif.attempts += 1
    notif.last_attempt_at = now

    if notif.channel == NotificationChannel.ChannelType.IN_APP:
        notif.delivery_status = Notification.DeliveryStatus.SENT
        notif.delivered = True
        notif.delivered_at = now
        notif.delivery_error = ""
        notif.save(update_fields=["attempts", "last_attempt_at", "delivery_status", "delivered", "delivered_at", "delivery_error"])
        return notif

    if notif.channel == NotificationChannel.ChannelType.TELEGRAM:
        if not _is_channel_enabled(notif.workspace, NotificationChannel.ChannelType.TELEGRAM):
            result = {"ok": False, "message_id": "", "error": "Telegram notifications are disabled for this workspace."}
        else:
            chat_id, _source, reason = resolve_telegram_recipient(notif.workspace)
            if not chat_id:
                result = {"ok": False, "message_id": "", "error": reason}
            else:
                text = _format_alert_text(notif.title, notif.message, notif.workspace.name)
                result = send_telegram_alert(text, chat_id=chat_id)
    elif notif.channel == NotificationChannel.ChannelType.EMAIL:
        if not _is_channel_enabled(notif.workspace, NotificationChannel.ChannelType.EMAIL):
            result = {"ok": False, "message_id": "", "error": "Email notifications are disabled for this workspace."}
        else:
            result = send_gmail_alert(notif.title, notif.message)
    else:
        result = {"ok": False, "message_id": "", "error": f"Unsupported channel: {notif.channel}"}

    if result["ok"]:
        notif.delivery_status = Notification.DeliveryStatus.SENT
        notif.delivered = True
        notif.delivered_at = now
        notif.delivery_error = ""
        notif.external_message_id = result["message_id"][:120]
    else:
        notif.delivery_status = Notification.DeliveryStatus.FAILED
        notif.delivered = False
        notif.delivery_error = redact_secrets(result["error"])[:300]

    notif.save(
        update_fields=[
            "attempts",
            "last_attempt_at",
            "delivery_status",
            "delivered",
            "delivered_at",
            "delivery_error",
            "external_message_id",
        ]
    )
    return notif


def send_test_notification(workspace: Workspace, channel_type: str, actor_email: str) -> Notification:
    """Creates a pending test Notification row and dispatches it immediately against the real provider."""
    now = timezone.now()
    title = "Test notification"
    message = f"Test alert triggered by {actor_email} for workspace \"{workspace.name}\" at {now.strftime('%Y-%m-%d %H:%M UTC')}."
    notif = Notification.objects.create(
        workspace=workspace,
        monitor=None,
        notification_type=Notification.Type.SUMMARY,
        channel=channel_type,
        title=title,
        message=redact_secrets(message),
        delivery_status=Notification.DeliveryStatus.PENDING,
        delivered=False,
    )
    dispatch_notification(notif)

    if notif.delivery_status == Notification.DeliveryStatus.SENT:
        NotificationChannel.objects.update_or_create(
            workspace=workspace,
            channel_type=channel_type,
            defaults={
                "name": {
                    NotificationChannel.ChannelType.IN_APP: "In-App Notification Center",
                    NotificationChannel.ChannelType.TELEGRAM: "Telegram Bot Alerts",
                    NotificationChannel.ChannelType.EMAIL: "Gmail API (OAuth2 Refresh Token)",
                }.get(channel_type, channel_type),
                "last_tested_at": now,
            },
        )
    return notif


def _build_idempotency_key(channel: str, dedupe_key: str, cooldown_minutes: int, idempotent_once: bool) -> str | None:
    if not dedupe_key:
        return None
    if idempotent_once:
        return f"{channel}:{dedupe_key}"[:200]
    bucket_size = max(1, cooldown_minutes)
    epoch_minute = int(timezone.now().timestamp() // 60)
    bucket = epoch_minute // bucket_size
    return f"{channel}:{dedupe_key}:{bucket}"[:200]


def emit_notification(
    monitor: Monitor | None,
    ntype: str,
    title: str,
    message: str,
    dedupe_key: str,
    cooldown_minutes: int = DEFAULT_COOLDOWN_MINUTES,
    workspace: Workspace | None = None,
    idempotent_once: bool = False,
) -> Notification | None:
    """
    Creates deduplicated workspace notification records and dispatches configured external channels
    (Telegram, Gmail) with accurate pending/sent/failed delivery tracking and workspace isolation.
    """
    target_ws = workspace or (monitor.workspace if monitor else None)
    if target_ws is None:
        return None

    now = timezone.now()
    safe_title = redact_secrets(title)[:180]
    safe_message = redact_secrets(message)

    # Deduplicate on recent cooldown window or permanent idempotency key
    if dedupe_key:
        existing_qs = Notification.objects.filter(
            workspace=target_ws,
            channel=NotificationChannel.ChannelType.IN_APP,
            dedupe_key=dedupe_key[:180],
        )
        if not idempotent_once and cooldown_minutes > 0:
            existing_qs = existing_qs.filter(created_at__gte=now - timedelta(minutes=cooldown_minutes))
        elif not idempotent_once and cooldown_minutes == 0:
            # Transition alerts suppress only if the exact same key fired within the last 60s
            existing_qs = existing_qs.filter(created_at__gte=now - timedelta(seconds=60))
        if existing_qs.exists():
            return None

    in_app_idem = _build_idempotency_key(
        NotificationChannel.ChannelType.IN_APP, dedupe_key, max(1, cooldown_minutes), idempotent_once
    )

    try:
        notif = Notification.objects.create(
            workspace=target_ws,
            monitor=monitor,
            notification_type=ntype,
            channel=NotificationChannel.ChannelType.IN_APP,
            title=safe_title,
            message=safe_message,
            dedupe_key=dedupe_key[:180],
            idempotency_key=in_app_idem,
            delivery_status=Notification.DeliveryStatus.SENT,
            delivered=True,
            attempts=1,
            last_attempt_at=now,
            delivered_at=now,
        )
    except IntegrityError:
        return None

    # Dispatch Telegram when enabled and a workspace-safe recipient exists
    if _is_channel_enabled(target_ws, NotificationChannel.ChannelType.TELEGRAM):
        tg_chat, _tg_source, _tg_reason = resolve_telegram_recipient(target_ws)
        if tg_chat:
            tg_cooldown = _get_channel_cooldown(target_ws, NotificationChannel.ChannelType.TELEGRAM)
            tg_idem = _build_idempotency_key(
                NotificationChannel.ChannelType.TELEGRAM, dedupe_key, max(1, tg_cooldown), idempotent_once
            )
            try:
                tg_notif = Notification.objects.create(
                    workspace=target_ws,
                    monitor=monitor,
                    notification_type=ntype,
                    channel=NotificationChannel.ChannelType.TELEGRAM,
                    title=safe_title,
                    message=safe_message,
                    dedupe_key=dedupe_key[:180],
                    idempotency_key=tg_idem,
                    delivery_status=Notification.DeliveryStatus.PENDING,
                    delivered=False,
                )
                dispatch_notification(tg_notif)
            except IntegrityError:
                pass

    # Dispatch Gmail API when configured and enabled
    if _is_gmail_configured() and _is_channel_enabled(target_ws, NotificationChannel.ChannelType.EMAIL):
        email_cooldown = _get_channel_cooldown(target_ws, NotificationChannel.ChannelType.EMAIL)
        email_idem = _build_idempotency_key(
            NotificationChannel.ChannelType.EMAIL, dedupe_key, max(1, email_cooldown), idempotent_once
        )
        try:
            email_notif = Notification.objects.create(
                workspace=target_ws,
                monitor=monitor,
                notification_type=ntype,
                channel=NotificationChannel.ChannelType.EMAIL,
                title=safe_title,
                message=safe_message,
                dedupe_key=dedupe_key[:180],
                idempotency_key=email_idem,
                delivery_status=Notification.DeliveryStatus.PENDING,
                delivered=False,
            )
            dispatch_notification(email_notif)
        except IntegrityError:
            pass

    return notif


def troubleshoot_with_gemini(workspace, user, error_code: str, redacted_summary: str) -> dict:
    """
    Server-side Gemini troubleshooting with caching, secret scrubbing, and monthly workspace quota enforcement.
    """
    clean_summary = redact_secrets(redacted_summary)[:800]
    cache_key = hashlib.sha256(f"{error_code}:{clean_summary}".encode("utf-8")).hexdigest()

    cached = AIUsageLog.objects.filter(workspace=workspace, cache_key=cache_key).order_by("-created_at").first()
    if cached and cached.response_json:
        return {**cached.response_json, "cached": True, "source": "gemini"}

    month_start = timezone.now().replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    used_count = AIUsageLog.objects.filter(workspace=workspace, created_at__gte=month_start, cached=False).count()
    if used_count >= workspace.ai_monthly_quota:
        raise ValueError("Workspace monthly AI troubleshooting quota exceeded.")

    api_key = getattr(settings, "GEMINI_API_KEY", "")
    if not api_key:
        raise RuntimeError("GEMINI_API_KEY is not configured on the Django server.")

    from google import genai

    client = genai.Client(api_key=api_key)
    prompt = (
        "Return strict JSON with keys: observedFacts (string[]), possibleCauses (string[]), "
        "diagnosticSteps (string[]), suggestedFixes (string[]), preventionTips (string[]). "
        f"Error category: {error_code}. Redacted summary: {clean_summary}. "
        "Clearly separate recorded facts from AI hypotheses."
    )
    resp = client.models.generate_content(model="gemini-2.5-flash", contents=prompt)
    text = (resp.text or "{}").strip().removeprefix("```json").removesuffix("```").strip()
    parsed = json.loads(text)

    AIUsageLog.objects.create(
        workspace=workspace,
        user=user,
        cache_key=cache_key,
        error_category=error_code[:64],
        cached=False,
        response_json=parsed,
    )
    return {
        "errorCode": error_code,
        "observedFacts": parsed.get("observedFacts", []),
        "possibleCauses": parsed.get("possibleCauses", []),
        "diagnosticSteps": parsed.get("diagnosticSteps", []),
        "suggestedFixes": parsed.get("suggestedFixes", []),
        "preventionTips": parsed.get("preventionTips", []),
        "cached": False,
        "source": "gemini",
    }


def _strip_url_sensitive_parts(raw_url: str) -> str:
    """Returns scheme://host[:port]/path with userinfo, query string, and fragment stripped."""
    try:
        parsed = urlparse(raw_url or "")
        host = parsed.hostname or ""
        if not host:
            return ""
        netloc = f"{host}:{parsed.port}" if parsed.port else host
        return urlunparse((parsed.scheme, netloc, parsed.path or "/", "", "", ""))
    except Exception:
        return ""


def _build_safe_incident_facts(incident: Incident) -> dict:
    """Builds strictly credential-free verified facts from DB fields only."""
    mon = incident.monitor
    return {
        "monitorName": str(mon.name or ""),
        "safeUrl": _strip_url_sensitive_parts(mon.url),
        "httpMethod": str(mon.http_method or "GET"),
        "expectedStatusCodes": list(mon.expected_status_codes or [200]),
        "lastHttpStatus": mon.last_status_code,
        "lastResponseTimeMs": mon.last_response_ms,
        "retryThreshold": int(mon.retry_threshold or 1),
        "consecutiveFailures": int(mon.consecutive_failures or 0),
        "errorClassification": redact_secrets(incident.error_details or mon.last_error_class or "Unknown error")[:240],
        "severity": str(incident.severity or Incident.Severity.CRITICAL),
        "startedAt": incident.started_at.isoformat() if incident.started_at else "",
    }


def analyze_incident_with_gemini(incident: Incident, user=None, force: bool = False) -> dict:
    """
    Performs Gemini-powered troubleshooting on a confirmed incident using ONLY verified,
    credential-free facts. Never reads MonitorCredential, custom_headers, cookies, or query params.
    Persists result on Incident and clearly separates verifiedFacts from aiSuggestions.
    """
    if not force and incident.ai_analysis_status == "completed" and incident.ai_analysis_json:
        return incident.ai_analysis_json

    workspace = incident.workspace
    report_settings = get_or_create_report_settings(workspace)
    verified_facts = _build_safe_incident_facts(incident)

    if not report_settings.ai_incident_analysis_enabled:
        payload = {
            "status": "disabled",
            "reason": "AI incident analysis is disabled in workspace settings.",
            "verifiedFacts": verified_facts,
            "aiSuggestions": None,
            "source": "none",
        }
        incident.ai_analysis_status = "disabled"
        incident.ai_analysis_json = payload
        incident.save(update_fields=["ai_analysis_status", "ai_analysis_json"])
        return payload

    api_key = (getattr(settings, "GEMINI_API_KEY", "") or "").strip()
    if not api_key:
        payload = {
            "status": "unavailable",
            "reason": "GEMINI_API_KEY is not configured on the Django server.",
            "verifiedFacts": verified_facts,
            "aiSuggestions": None,
            "source": "none",
        }
        incident.ai_analysis_status = "unavailable"
        incident.ai_analysis_json = payload
        incident.save(update_fields=["ai_analysis_status", "ai_analysis_json"])
        return payload

    facts_json_str = json.dumps(verified_facts, sort_keys=True)
    cache_key = hashlib.sha256(f"incident:{incident.workspace_id}:{facts_json_str}".encode("utf-8")).hexdigest()

    if not force:
        cached = AIUsageLog.objects.filter(workspace=workspace, cache_key=cache_key).order_by("-created_at").first()
        if cached and cached.response_json:
            payload = {
                "status": "completed",
                "cached": True,
                "source": "gemini",
                "model": cached.model_name,
                "disclaimer": "AI suggestions are hypotheses based on verified monitor telemetry. Confirm before applying changes.",
                "verifiedFacts": verified_facts,
                "aiSuggestions": cached.response_json,
            }
            incident.ai_analysis_status = "completed"
            incident.ai_analysis_json = payload
            incident.ai_analyzed_at = timezone.now()
            incident.save(update_fields=["ai_analysis_status", "ai_analysis_json", "ai_analyzed_at"])
            return payload

    month_start = timezone.now().replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    used_count = AIUsageLog.objects.filter(workspace=workspace, created_at__gte=month_start, cached=False).count()
    if used_count >= workspace.ai_monthly_quota:
        payload = {
            "status": "quota_exceeded",
            "reason": "Workspace monthly AI analysis quota exceeded.",
            "verifiedFacts": verified_facts,
            "aiSuggestions": None,
            "source": "none",
        }
        incident.ai_analysis_status = "quota_exceeded"
        incident.ai_analysis_json = payload
        incident.save(update_fields=["ai_analysis_status", "ai_analysis_json"])
        return payload

    try:
        from google import genai

        client = genai.Client(api_key=api_key)
        prompt = (
            "You are an SRE incident analyst. Analyze ONLY the verified telemetry facts below. "
            "Do NOT invent facts not present in the payload. "
            "Return strict JSON with keys: "
            "possibleRootCause (string), "
            "errorClassification (string), "
            "recommendedSteps (string[]), "
            "incidentSeverity (one of: 'critical', 'major', 'minor'). "
            f"Verified facts JSON: {facts_json_str}"
        )
        resp = client.models.generate_content(model="gemini-2.5-flash", contents=prompt)
        raw_text = (resp.text or "{}").strip()
        raw_text = raw_text.removeprefix("```json").removeprefix("```").removesuffix("```").strip()
        parsed = json.loads(raw_text)
        if not isinstance(parsed, dict):
            parsed = {}

        severity_val = str(parsed.get("incidentSeverity") or incident.severity).lower()
        if severity_val not in ("critical", "major", "minor"):
            severity_val = incident.severity

        suggestions = {
            "possibleRootCause": redact_secrets(str(parsed.get("possibleRootCause") or "Unable to determine root cause from current telemetry."))[:500],
            "errorClassification": redact_secrets(str(parsed.get("errorClassification") or verified_facts["errorClassification"]))[:160],
            "recommendedSteps": [redact_secrets(str(s))[:240] for s in (parsed.get("recommendedSteps") or [])[:6]],
            "incidentSeverity": severity_val,
        }

        AIUsageLog.objects.create(
            workspace=workspace,
            user=user,
            cache_key=cache_key,
            error_category=str(verified_facts["errorClassification"])[:64],
            model_name="gemini-2.5-flash",
            cached=False,
            response_json=suggestions,
        )

        payload = {
            "status": "completed",
            "cached": False,
            "source": "gemini",
            "model": "gemini-2.5-flash",
            "disclaimer": "AI suggestions are hypotheses based on verified monitor telemetry. Confirm before applying changes.",
            "verifiedFacts": verified_facts,
            "aiSuggestions": suggestions,
        }
        incident.ai_analysis_status = "completed"
        incident.ai_analysis_json = payload
        incident.ai_analyzed_at = timezone.now()
        incident.save(update_fields=["ai_analysis_status", "ai_analysis_json", "ai_analyzed_at"])
        return payload
    except Exception as exc:
        err_msg = redact_secrets(f"AI analysis failed ({type(exc).__name__}).")[:240]
        payload = {
            "status": "failed",
            "reason": err_msg,
            "verifiedFacts": verified_facts,
            "aiSuggestions": None,
            "source": "none",
        }
        incident.ai_analysis_status = "failed"
        incident.ai_analysis_json = payload
        incident.save(update_fields=["ai_analysis_status", "ai_analysis_json"])
        return payload


# ---------------------------------------------------------------------------
# Scheduled Daily & Weekly Telegram Reports
# ---------------------------------------------------------------------------

def get_or_create_report_settings(workspace: Workspace) -> WorkspaceReportSettings:
    obj, _ = WorkspaceReportSettings.objects.get_or_create(
        workspace=workspace,
        defaults={
            "daily_report_enabled": True,
            "weekly_report_enabled": True,
            "report_time": "08:00",
            "timezone": "Asia/Kolkata",
            "weekly_day": 0,  # Monday
            "ai_incident_analysis_enabled": True,
        },
    )
    return obj


def _safe_zoneinfo(tz_name: str) -> ZoneInfo:
    try:
        return ZoneInfo(tz_name or "Asia/Kolkata")
    except (ZoneInfoNotFoundError, ValueError):
        return ZoneInfo("Asia/Kolkata")


def _parse_report_hhmm(report_time: str) -> tuple[int, int]:
    try:
        parts = str(report_time or "08:00").strip().split(":")
        h, m = int(parts[0]), int(parts[1])
        if 0 <= h <= 23 and 0 <= m <= 59:
            return h, m
    except Exception:
        pass
    return 8, 0


def is_report_due(
    settings_obj: WorkspaceReportSettings,
    report_type: str,
    now_utc: datetime | None = None,
) -> tuple[bool, str, datetime, datetime]:
    """
    Evaluates whether a daily or weekly report is due right now in the workspace's configured timezone.
    Returns (is_due, period_key, window_start_utc, window_end_utc).
    """
    ref_utc = now_utc or timezone.now()
    if ref_utc.tzinfo is None:
        ref_utc = ref_utc.replace(tzinfo=dt_timezone.utc)

    tz = _safe_zoneinfo(settings_obj.timezone)
    local_now = ref_utc.astimezone(tz)
    hour, minute = _parse_report_hhmm(settings_obj.report_time)

    target_local = local_now.replace(hour=hour, minute=minute, second=0, microsecond=0)

    if report_type == ReportRun.ReportType.DAILY:
        period_key = f"daily:{local_now.strftime('%Y-%m-%d')}"
        window_end_utc = target_local.astimezone(dt_timezone.utc)
        window_start_utc = (target_local - timedelta(hours=24)).astimezone(dt_timezone.utc)
        due = bool(settings_obj.daily_report_enabled) and local_now >= target_local
        return due, period_key, window_start_utc, window_end_utc

    # Weekly report
    iso_year, iso_week, _ = local_now.isocalendar()
    period_key = f"weekly:{iso_year}-W{iso_week:02d}"
    window_end_utc = target_local.astimezone(dt_timezone.utc)
    window_start_utc = (target_local - timedelta(days=7)).astimezone(dt_timezone.utc)
    due = (
        bool(settings_obj.weekly_report_enabled)
        and local_now.weekday() == int(settings_obj.weekly_day)
        and local_now >= target_local
    )
    return due, period_key, window_start_utc, window_end_utc


def _incident_overlap_minutes(inc: Incident, window_start: datetime, window_end: datetime) -> int:
    end_ref = inc.resolved_at or window_end
    start = max(inc.started_at, window_start)
    end = min(end_ref, window_end)
    if end <= start:
        return 0
    return max(0, int((end - start).total_seconds() // 60))


def build_period_stats(
    workspace: Workspace,
    window_start: datetime,
    window_end: datetime,
    tz_name: str = "Asia/Kolkata",
) -> dict:
    """Computes real DB monitoring statistics for [window_start, window_end)."""
    monitors_qs = Monitor.objects.filter(workspace=workspace, is_active=True)
    monitors = list(monitors_qs)
    total_monitors = len(monitors)
    online = sum(1 for m in monitors if m.status == Monitor.Status.ONLINE)
    offline = sum(1 for m in monitors if m.status == Monitor.Status.OFFLINE)
    degraded = sum(1 for m in monitors if m.status == Monitor.Status.DEGRADED)

    checks_qs = MonitorCheck.objects.filter(
        workspace=workspace,
        checked_at__gte=window_start,
        checked_at__lt=window_end,
    )
    total_checks = checks_qs.count()
    healthy_checks = checks_qs.filter(status__in=[Monitor.Status.ONLINE, Monitor.Status.DEGRADED]).count()
    uptime_pct = round((healthy_checks / total_checks) * 100.0, 2) if total_checks > 0 else None

    window_minutes = max(1, (window_end - window_start).total_seconds() / 60.0)
    expected_checks = sum(max(1, int(window_minutes / max(1, m.interval_minutes))) for m in monitors)
    coverage_pct = min(100.0, round((total_checks / expected_checks) * 100.0, 2)) if expected_checks > 0 else 0.0

    avg_resp = checks_qs.filter(response_time_ms__isnull=False).aggregate(avg=Avg("response_time_ms"))["avg"]
    avg_response_ms = round(float(avg_resp), 1) if avg_resp is not None else None

    # Incidents overlapping or active during the window
    active_incidents_count = Incident.objects.filter(workspace=workspace).exclude(
        status=Incident.Status.RESOLVED
    ).count()
    resolved_incidents_count = Incident.objects.filter(
        workspace=workspace,
        status=Incident.Status.RESOLVED,
        resolved_at__gte=window_start,
        resolved_at__lt=window_end,
    ).count()

    overlapping_incidents = Incident.objects.filter(
        workspace=workspace,
        started_at__lt=window_end,
    ).exclude(resolved_at__lt=window_start)
    downtime_minutes = sum(_incident_overlap_minutes(inc, window_start, window_end) for inc in overlapping_incidents)

    # SSL and domain expiry warnings (<= 30 days)
    ssl_warnings = list(
        SSLCertificate.objects.filter(
            workspace=workspace,
            days_remaining__isnull=False,
            days_remaining__lte=30,
        )
        .order_by("days_remaining")
        .values("hostname", "days_remaining")[:5]
    )
    domain_warnings = list(
        DomainExpiryRecord.objects.filter(
            workspace=workspace,
            days_remaining__isnull=False,
            days_remaining__lte=30,
        )
        .order_by("days_remaining")
        .values("domain", "days_remaining")[:5]
    )

    return {
        "total_monitors": total_monitors,
        "online": online,
        "offline": offline,
        "degraded": degraded,
        "total_checks": total_checks,
        "uptime_percent": uptime_pct,
        "coverage_percent": coverage_pct,
        "avg_response_ms": avg_response_ms,
        "downtime_minutes": downtime_minutes,
        "active_incidents": active_incidents_count,
        "resolved_incidents": resolved_incidents_count,
        "ssl_warnings": ssl_warnings,
        "domain_warnings": domain_warnings,
        "timezone": tz_name,
    }


def build_report_stats(
    workspace: Workspace,
    report_type: str,
    window_start: datetime,
    window_end: datetime,
    tz_name: str = "Asia/Kolkata",
) -> dict:
    base = build_period_stats(workspace, window_start, window_end, tz_name=tz_name)
    if report_type != ReportRun.ReportType.WEEKLY:
        return base

    # Previous week comparison
    prev_start = window_start - timedelta(days=7)
    prev_end = window_start
    prev = build_period_stats(workspace, prev_start, prev_end, tz_name=tz_name)

    uptime_delta = None
    if base["uptime_percent"] is not None and prev["uptime_percent"] is not None:
        uptime_delta = round(base["uptime_percent"] - prev["uptime_percent"], 2)

    resp_delta = None
    if base["avg_response_ms"] is not None and prev["avg_response_ms"] is not None:
        resp_delta = round(base["avg_response_ms"] - prev["avg_response_ms"], 1)

    downtime_delta = base["downtime_minutes"] - prev["downtime_minutes"]

    # Day-by-day availability trend across the 7-day window in workspace timezone
    tz = _safe_zoneinfo(tz_name)
    availability_trends: list[dict] = []
    for day_idx in range(7):
        d_start = window_start + timedelta(days=day_idx)
        d_end = min(window_end, d_start + timedelta(days=1))
        d_qs = MonitorCheck.objects.filter(workspace=workspace, checked_at__gte=d_start, checked_at__lt=d_end)
        d_total = d_qs.count()
        d_ok = d_qs.filter(status__in=[Monitor.Status.ONLINE, Monitor.Status.DEGRADED]).count()
        availability_trends.append(
            {
                "date": d_start.astimezone(tz).strftime("%Y-%m-%d"),
                "uptime_percent": round((d_ok / d_total) * 100.0, 2) if d_total > 0 else None,
                "total_checks": d_total,
            }
        )

    # Top 5 slowest services
    slowest_rows = (
        MonitorCheck.objects.filter(
            workspace=workspace,
            checked_at__gte=window_start,
            checked_at__lt=window_end,
            response_time_ms__isnull=False,
        )
        .values("monitor_id", "monitor__name")
        .annotate(avg_ms=Avg("response_time_ms"))
        .order_by("-avg_ms")[:5]
    )
    slowest_services = [
        {"name": row["monitor__name"], "avg_response_ms": round(float(row["avg_ms"]), 1)}
        for row in slowest_rows
    ]

    return {
        **base,
        "previous_week": {
            "uptime_percent": prev["uptime_percent"],
            "avg_response_ms": prev["avg_response_ms"],
            "downtime_minutes": prev["downtime_minutes"],
            "resolved_incidents": prev["resolved_incidents"],
        },
        "comparison": {
            "uptime_delta_percent": uptime_delta,
            "avg_response_delta_ms": resp_delta,
            "downtime_delta_minutes": downtime_delta,
        },
        "availability_trends": availability_trends,
        "slowest_services": slowest_services,
    }


def _fmt_duration(minutes: int) -> str:
    if minutes < 60:
        return f"{minutes}m"
    hours, rem = divmod(minutes, 60)
    return f"{hours}h {rem}m" if rem else f"{hours}h"


def format_report_telegram_message(
    workspace: Workspace,
    report_type: str,
    stats: dict,
    window_start: datetime,
    window_end: datetime,
    tz_name: str = "Asia/Kolkata",
    is_test: bool = False,
) -> str:
    tz = _safe_zoneinfo(tz_name)
    start_local = window_start.astimezone(tz)
    end_local = window_end.astimezone(tz)
    label = "Weekly" if report_type == ReportRun.ReportType.WEEKLY else "Daily"
    prefix = f"[TEST] {label} Status Report" if is_test else f"{label} Status Report"

    uptime_str = f"{stats['uptime_percent']:.2f}%" if stats.get("uptime_percent") is not None else "No checks recorded"
    avg_ms_str = f"{stats['avg_response_ms']:.1f}ms" if stats.get("avg_response_ms") is not None else "N/A"
    coverage_str = f"{stats['coverage_percent']:.1f}%"

    lines = [
        f"{prefix} — {workspace.name}",
        f"Window: {start_local.strftime('%d %b %H:%M')} – {end_local.strftime('%d %b %Y %H:%M')} ({tz_name})",
        "",
        f"Services: {stats['total_monitors']} total ({stats['online']} online, {stats['offline']} offline, {stats['degraded']} degraded)",
        f"Uptime: {uptime_str} (Coverage: {coverage_str}, Checks: {stats['total_checks']})",
        f"Avg Response: {avg_ms_str}",
        f"Downtime: {_fmt_duration(int(stats.get('downtime_minutes') or 0))}",
        f"Incidents: {stats['active_incidents']} active, {stats['resolved_incidents']} resolved",
    ]

    ssl_warnings = stats.get("ssl_warnings") or []
    dom_warnings = stats.get("domain_warnings") or []
    if ssl_warnings or dom_warnings:
        lines.append("")
        lines.append("Expiry Warnings:")
        for item in ssl_warnings:
            lines.append(f"- SSL {item['hostname']}: {item['days_remaining']}d remaining")
        for item in dom_warnings:
            lines.append(f"- Domain {item['domain']}: {item['days_remaining']}d remaining")
    else:
        lines.append("Expiry Warnings: None (<=30d)")

    if report_type == ReportRun.ReportType.WEEKLY:
        comp = stats.get("comparison") or {}
        u_delta = comp.get("uptime_delta_percent")
        r_delta = comp.get("avg_response_delta_ms")
        d_delta = comp.get("downtime_delta_minutes")
        lines.append("")
        lines.append("vs Previous Week:")
        lines.append(
            f"- Uptime: {f'{u_delta:+.2f}pp' if u_delta is not None else 'N/A'}"
        )
        lines.append(
            f"- Avg Response: {f'{r_delta:+.1f}ms' if r_delta is not None else 'N/A'}"
        )
        lines.append(f"- Downtime: {d_delta:+d}m" if d_delta is not None else "- Downtime: N/A")

        trends = stats.get("availability_trends") or []
        if trends:
            lines.append("")
            lines.append("7-Day Trend:")
            for day in trends:
                u_day = f"{day['uptime_percent']:.1f}%" if day["uptime_percent"] is not None else "n/a"
                lines.append(f"- {day['date']}: {u_day} ({day['total_checks']} checks)")

        slowest = stats.get("slowest_services") or []
        if slowest:
            lines.append("")
            lines.append("Slowest Services:")
            for svc in slowest:
                lines.append(f"- {svc['name']}: {svc['avg_response_ms']:.1f}ms")

    return redact_secrets("\n".join(lines))[:3800]


def generate_and_deliver_report(
    workspace: Workspace,
    report_type: str,
    period_key: str | None = None,
    window_start: datetime | None = None,
    window_end: datetime | None = None,
    trigger_source: str = ReportRun.TriggerSource.SCHEDULED,
) -> ReportRun:
    """
    Atomically generates and delivers a daily or weekly report via Telegram (and in-app summary).
    Uses unique idempotency_key on scheduled runs to guarantee zero duplicates under retries or concurrency.
    """
    now = timezone.now()
    settings_obj = get_or_create_report_settings(workspace)
    tz_name = settings_obj.timezone or "Asia/Kolkata"

    if window_end is None:
        window_end = now
    if window_start is None:
        window_start = window_end - (timedelta(days=7) if report_type == ReportRun.ReportType.WEEKLY else timedelta(hours=24))
    if not period_key:
        if trigger_source == ReportRun.TriggerSource.TEST:
            period_key = f"test:{report_type}:{now.strftime('%Y-%m-%d-%H%M%S')}"
        else:
            _, period_key, _, _ = is_report_due(settings_obj, report_type, now_utc=now)

    if trigger_source == ReportRun.TriggerSource.TEST:
        idem_key = f"{workspace.id}:{period_key}:{uuid.uuid4().hex[:8]}"
    else:
        idem_key = f"{workspace.id}:{period_key}"

    # Concurrency-safe idempotent claim for scheduled runs inside an inner savepoint
    # so an IntegrityError never poisons an enclosing transaction (PostgreSQL / TestCase).
    # External Telegram delivery always executes outside this transaction.
    if trigger_source == ReportRun.TriggerSource.SCHEDULED:
        try:
            with transaction.atomic():
                run, created = ReportRun.objects.get_or_create(
                    idempotency_key=idem_key,
                    defaults={
                        "workspace": workspace,
                        "report_type": report_type,
                        "trigger_source": trigger_source,
                        "period_key": period_key,
                        "window_start": window_start,
                        "window_end": window_end,
                        "status": ReportRun.RunStatus.PENDING,
                    },
                )
        except IntegrityError:
            return ReportRun.objects.get(idempotency_key=idem_key, workspace=workspace)

        if not created:
            if run.status == ReportRun.RunStatus.FAILED:
                claimed = ReportRun.objects.filter(
                    pk=run.pk,
                    workspace=workspace,
                    status=ReportRun.RunStatus.FAILED,
                ).update(status=ReportRun.RunStatus.PENDING)
                if not claimed:
                    run.refresh_from_db()
                    return run
                run.status = ReportRun.RunStatus.PENDING
            else:
                return run
    else:
        run = ReportRun.objects.create(
            workspace=workspace,
            report_type=report_type,
            trigger_source=trigger_source,
            period_key=period_key,
            idempotency_key=idem_key,
            window_start=window_start,
            window_end=window_end,
            status=ReportRun.RunStatus.PENDING,
        )

    stats = build_report_stats(workspace, report_type, window_start, window_end, tz_name=tz_name)
    message_text = format_report_telegram_message(
        workspace,
        report_type,
        stats,
        window_start,
        window_end,
        tz_name=tz_name,
        is_test=(trigger_source == ReportRun.TriggerSource.TEST),
    )

    run.stats_json = stats
    run.message_text = message_text
    run.attempts += 1

    # Record deduplicated in-app summary notification on scheduled runs
    if trigger_source == ReportRun.TriggerSource.SCHEDULED:
        in_app_key = f"in_app:report:{run.idempotency_key}"[:200]
        try:
            Notification.objects.get_or_create(
                idempotency_key=in_app_key,
                defaults={
                    "workspace": workspace,
                    "monitor": None,
                    "notification_type": Notification.Type.SUMMARY,
                    "channel": NotificationChannel.ChannelType.IN_APP,
                    "title": f"{'Weekly' if report_type == 'weekly' else 'Daily'} Status Report",
                    "message": redact_secrets(message_text)[:1000],
                    "dedupe_key": f"report:{period_key}"[:180],
                    "delivery_status": Notification.DeliveryStatus.SENT,
                    "delivered": True,
                    "attempts": 1,
                    "last_attempt_at": now,
                    "delivered_at": now,
                },
            )
        except IntegrityError:
            pass

    # Check if Telegram is enabled & has a workspace-safe recipient
    if not _is_channel_enabled(workspace, NotificationChannel.ChannelType.TELEGRAM):
        run.status = ReportRun.RunStatus.SKIPPED
        run.delivery_error = "Telegram notifications are disabled for this workspace."
        run.save(update_fields=["stats_json", "message_text", "attempts", "status", "delivery_error"])
        return run

    tg_chat, _src, reason = resolve_telegram_recipient(workspace)
    if not tg_chat:
        run.status = ReportRun.RunStatus.SKIPPED
        run.delivery_error = redact_secrets(reason)[:300]
        run.save(update_fields=["stats_json", "message_text", "attempts", "status", "delivery_error"])
        return run

    notif_idem = (
        f"telegram:report:{run.idempotency_key}"[:200]
        if trigger_source == ReportRun.TriggerSource.SCHEDULED
        else f"telegram:report-test:{uuid.uuid4().hex[:16]}"
    )
    notif = run.notification
    if notif is None:
        notif = Notification.objects.create(
            workspace=workspace,
            monitor=None,
            notification_type=Notification.Type.SUMMARY,
            channel=NotificationChannel.ChannelType.TELEGRAM,
            title=f"{'[TEST] ' if trigger_source == ReportRun.TriggerSource.TEST else ''}{'Weekly' if report_type == 'weekly' else 'Daily'} Status Report",
            message=message_text,
            dedupe_key=f"report:{period_key}"[:180],
            idempotency_key=notif_idem,
            delivery_status=Notification.DeliveryStatus.PENDING,
            delivered=False,
        )
        run.notification = notif
    else:
        notif.message = message_text
        notif.save(update_fields=["message"])

    dispatch_notification(notif)

    if notif.delivery_status == Notification.DeliveryStatus.SENT and notif.delivered:
        run.status = ReportRun.RunStatus.SENT
        run.delivered_at = notif.delivered_at or timezone.now()
        run.delivery_error = ""
    else:
        run.status = ReportRun.RunStatus.FAILED
        run.delivery_error = redact_secrets(notif.delivery_error or "Telegram delivery failed.")[:300]

    run.save(
        update_fields=[
            "stats_json",
            "message_text",
            "attempts",
            "notification",
            "status",
            "delivered_at",
            "delivery_error",
        ]
    )
    return run


def run_due_reports_for_all_workspaces(now_utc: datetime | None = None) -> dict:
    """Evaluates daily & weekly report schedules across all workspaces and delivers due reports idempotently."""
    ref_utc = now_utc or timezone.now()
    summary = {"checked": 0, "sent": 0, "failed": 0, "skipped": 0, "duplicates_prevented": 0}

    for workspace in Workspace.objects.all().iterator():
        settings_obj = get_or_create_report_settings(workspace)
        for report_type in (ReportRun.ReportType.DAILY, ReportRun.ReportType.WEEKLY):
            summary["checked"] += 1
            due, period_key, win_start, win_end = is_report_due(settings_obj, report_type, now_utc=ref_utc)
            if not due:
                continue

            idem_key = f"{workspace.id}:{period_key}"
            existing = ReportRun.objects.filter(idempotency_key=idem_key).first()
            if existing and existing.status in (ReportRun.RunStatus.SENT, ReportRun.RunStatus.PENDING):
                summary["duplicates_prevented"] += 1
                continue

            run = generate_and_deliver_report(
                workspace=workspace,
                report_type=report_type,
                period_key=period_key,
                window_start=win_start,
                window_end=win_end,
                trigger_source=ReportRun.TriggerSource.SCHEDULED,
            )
            if run.status == ReportRun.RunStatus.SENT:
                summary["sent"] += 1
            elif run.status == ReportRun.RunStatus.FAILED:
                summary["failed"] += 1
            elif run.status == ReportRun.RunStatus.SKIPPED:
                summary["skipped"] += 1

    return summary


# ---------------------------------------------------------------------------
# Public Status Page Aggregation (strictly privacy-safe & honest data)
# ---------------------------------------------------------------------------

def _sanitize_public_text(raw: str, max_len: int = 400) -> str:
    """Scrubs secrets, bearer tokens, and URLs with credentials/query strings before public display."""
    cleaned = redact_secrets(str(raw or "")).strip()
    return cleaned[:max_len]


def compute_public_daily_bars(monitor: Monitor, days: int = 90, tz_name: str = "Asia/Kolkata") -> list[dict]:
    """
    Builds exact day-by-day availability bars from persisted MonitorCheck rows only.
    Any day with zero recorded checks is explicitly marked 'unknown' (never assumed operational).
    """
    tz = _safe_zoneinfo(tz_name)
    now_local = timezone.now().astimezone(tz)
    today_start_local = now_local.replace(hour=0, minute=0, second=0, microsecond=0)
    window_start_local = today_start_local - timedelta(days=max(1, days) - 1)
    window_start_utc = window_start_local.astimezone(dt_timezone.utc)

    effective_start = window_start_utc
    if monitor.baseline_started_at and monitor.baseline_started_at > effective_start:
        effective_start = monitor.baseline_started_at

    rows = (
        MonitorCheck.objects.filter(
            monitor=monitor,
            checked_at__gte=effective_start,
        )
        .values_list("checked_at", "status")
    )

    buckets: dict[str, dict[str, int]] = {}
    for checked_at, check_status in rows:
        day_key = checked_at.astimezone(tz).strftime("%Y-%m-%d")
        slot = buckets.setdefault(day_key, {"total": 0, "online": 0, "degraded": 0, "offline": 0})
        slot["total"] += 1
        if check_status == Monitor.Status.ONLINE:
            slot["online"] += 1
        elif check_status == Monitor.Status.DEGRADED:
            slot["degraded"] += 1
        elif check_status == Monitor.Status.OFFLINE:
            slot["offline"] += 1

    bars: list[dict] = []
    for offset in range(days):
        day_dt = window_start_local + timedelta(days=offset)
        day_key = day_dt.strftime("%Y-%m-%d")
        slot = buckets.get(day_key)
        if not slot or slot["total"] == 0:
            bars.append({
                "date": day_key,
                "status": "unknown",
                "uptimePercent": None,
                "checks": 0,
            })
            continue
        healthy = slot["online"] + slot["degraded"]
        uptime_pct = round((healthy / slot["total"]) * 100.0, 2)
        if slot["offline"] > 0:
            bar_status = "down"
        elif slot["degraded"] > 0:
            bar_status = "degraded"
        else:
            bar_status = "up"
        bars.append({
            "date": day_key,
            "status": bar_status,
            "uptimePercent": uptime_pct,
            "checks": slot["total"],
        })
    return bars


def compute_public_window_stats(monitor: Monitor, window_days: int) -> dict:
    """Computes honest availability, response time, and coverage for a public component."""
    now = timezone.now()
    since = now - timedelta(days=window_days)
    if monitor.baseline_started_at and monitor.baseline_started_at > since:
        since = monitor.baseline_started_at
    qs = MonitorCheck.objects.filter(monitor=monitor, checked_at__gte=since)
    total = qs.count()
    effective_minutes = max(1.0, (now - since).total_seconds() / 60.0)
    expected = max(1, int(effective_minutes / max(1, monitor.interval_minutes)))
    coverage = min(100.0, round((total / expected) * 100.0, 2))
    if total == 0:
        return {
            "uptimePercent": None,
            "coveragePercent": 0.0,
            "totalChecks": 0,
            "avgResponseMs": None,
            "hasSufficientData": False,
        }
    healthy = qs.filter(status__in=[Monitor.Status.ONLINE, Monitor.Status.DEGRADED]).count()
    avg_resp = qs.filter(response_time_ms__isnull=False).aggregate(avg=Avg("response_time_ms"))["avg"]
    return {
        "uptimePercent": round((healthy / total) * 100.0, 2),
        "coveragePercent": coverage,
        "totalChecks": total,
        "avgResponseMs": round(float(avg_resp), 1) if avg_resp is not None else None,
        "hasSufficientData": total >= 1,
    }


def _map_public_component_status(monitor: Monitor, has_checks: bool) -> str:
    if not has_checks and monitor.status in (Monitor.Status.PENDING, Monitor.Status.UNKNOWN):
        return "insufficient_data"
    if monitor.status == Monitor.Status.OFFLINE:
        return "major_outage"
    if monitor.status == Monitor.Status.DEGRADED:
        return "degraded"
    if monitor.status == Monitor.Status.ONLINE:
        return "operational"
    if monitor.status == Monitor.Status.PAUSED:
        return "maintenance"
    return "insufficient_data"


def compute_overall_public_status(components: list[dict]) -> str:
    if not components:
        return "insufficient_data"
    statuses = [c["status"] for c in components]
    monitored = [s for s in statuses if s != "maintenance"]
    if not monitored:
        return "insufficient_data"
    observed = [s for s in monitored if s != "insufficient_data"]
    if not observed:
        return "insufficient_data"
    offline_count = sum(1 for s in observed if s == "major_outage")
    if offline_count > 0:
        if offline_count == len(monitored):
            return "major_outage"
        return "partial_outage"
    if any(s == "degraded" for s in observed):
        return "degraded"
    if len(observed) < len(monitored):
        return "operational_partial_data"
    return "operational"


def build_public_status_payload(page: StatusPage) -> dict:
    """
    Produces a strictly allowlisted public status response.
    NEVER exposes URLs, IP addresses, credentials, headers, workspace IDs,
    internal error logs, or raw AI troubleshooting output.
    """
    now = timezone.now()
    tz_ist = _safe_zoneinfo("Asia/Kolkata")
    visible_components = list(
        page.components.filter(is_visible=True)
        .select_related("monitor")
        .order_by("group_name", "sort_order", "id")
    )

    public_components: list[dict] = []
    public_monitor_ids: list = []
    latest_check_ts = None

    for comp in visible_components:
        mon = comp.monitor
        public_monitor_ids.append(mon.id)
        stats_30d = compute_public_window_stats(mon, 30)
        stats_90d = compute_public_window_stats(mon, 90)
        daily_bars_90d = compute_public_daily_bars(mon, days=90, tz_name="Asia/Kolkata")
        has_checks = stats_90d["totalChecks"] > 0 or mon.last_checked_at is not None
        if mon.last_checked_at and (latest_check_ts is None or mon.last_checked_at > latest_check_ts):
            latest_check_ts = mon.last_checked_at

        public_components.append({
            "id": str(comp.id),
            "name": _sanitize_public_text(comp.display_name, 120),
            "description": _sanitize_public_text(comp.description, 255),
            "groupName": _sanitize_public_text(comp.group_name or "Core Services", 80),
            "sortOrder": int(comp.sort_order or 0),
            "status": _map_public_component_status(mon, has_checks),
            "uptime30d": stats_30d["uptimePercent"],
            "coverage30d": stats_30d["coveragePercent"],
            "uptime90d": stats_90d["uptimePercent"],
            "coverage90d": stats_90d["coveragePercent"],
            "avgResponseMs": stats_30d["avgResponseMs"] if stats_30d["avgResponseMs"] is not None else stats_90d["avgResponseMs"],
            "lastResponseMs": mon.last_response_ms if has_checks else None,
            "hasSufficientData": stats_90d["hasSufficientData"],
            "lastCheckedAt": mon.last_checked_at.isoformat() if mon.last_checked_at else None,
            "dailyBars90d": daily_bars_90d,
        })

    # Re-map component display order strictly preserving group then sortOrder
    overall_status = compute_overall_public_status(public_components)

    # Strictly public incidents for ONLY selected visible monitors (never raw AI or error_details)
    public_incidents_qs = (
        Incident.objects.filter(
            workspace=page.workspace,
            monitor_id__in=public_monitor_ids,
            is_public=True,
        )
        .select_related("monitor")
        .prefetch_related("updates")
        .order_by("-started_at")[:30]
    )

    comp_name_by_monitor = {c.monitor_id: _sanitize_public_text(c.display_name, 120) for c in visible_components}

    active_incidents: list[dict] = []
    resolved_incidents: list[dict] = []
    for inc in public_incidents_qs:
        pub_updates = [
            {
                "id": str(u.id),
                "status": u.status,
                "message": _sanitize_public_text(u.message, 600),
                "createdAt": u.created_at.isoformat(),
            }
            for u in inc.updates.all()
            if u.is_public
        ]
        # Safe public summary: only explicit sanitized public_summary or generic message
        summary_text = _sanitize_public_text(inc.public_summary, 600) if inc.public_summary else ""
        entry = {
            "id": str(inc.id),
            "componentName": comp_name_by_monitor.get(inc.monitor_id, "Service"),
            "title": _sanitize_public_text(inc.title, 180),
            "status": inc.status,
            "severity": inc.severity,
            "summary": summary_text,
            "startedAt": inc.started_at.isoformat(),
            "resolvedAt": inc.resolved_at.isoformat() if inc.resolved_at else None,
            "durationMinutes": inc.duration_minutes,
            "updates": pub_updates,
        }
        if inc.status == Incident.Status.RESOLVED:
            resolved_incidents.append(entry)
        else:
            active_incidents.append(entry)

    # Strictly public maintenance windows
    pub_mw_qs = MaintenanceWindow.objects.filter(
        workspace=page.workspace,
        is_public=True,
        ends_at__gte=now - timedelta(days=7),
    ).order_by("starts_at")[:10]

    maintenance_list = [
        {
            "id": str(mw.id),
            "title": _sanitize_public_text(mw.title, 180),
            "description": _sanitize_public_text(mw.description, 600),
            "startsAt": mw.starts_at.isoformat(),
            "endsAt": mw.ends_at.isoformat(),
            "status": mw.status,
        }
        for mw in pub_mw_qs
    ]

    last_updated = latest_check_ts or page.updated_at or now
    last_updated_ist = last_updated.astimezone(tz_ist).strftime("%d %b %Y, %I:%M %p IST")

    return {
        "slug": page.slug,
        "title": _sanitize_public_text(page.title, 150),
        "description": _sanitize_public_text(page.description, 500),
        "logoLabel": _sanitize_public_text(page.logo_label or page.title, 100),
        "logoUrl": page.logo_url or "",
        "accentColor": page.accent_color or "#6366F1",
        "brandBgColor": page.brand_bg_color or "",
        "theme": page.theme if page.theme in ("dark", "light", "system") else "dark",
        "isPublic": bool(page.is_public),
        "overallStatus": overall_status,
        "lastUpdatedAt": last_updated.isoformat(),
        "lastUpdatedIst": last_updated_ist,
        "components": public_components,
        "activeIncidents": active_incidents,
        "resolvedIncidents": resolved_incidents,
        "maintenanceWindows": maintenance_list,
    }


