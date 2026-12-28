import base64
import hashlib
import json
import socket
import ssl
import time
from datetime import datetime, timedelta, timezone as dt_timezone
from email.message import EmailMessage
from urllib.parse import urljoin, urlparse

import dns.resolver
import httpx
from django.conf import settings
from django.db import IntegrityError, transaction
from django.utils import timezone

from .models import (
    AIUsageLog,
    DNSHistory,
    DNSRecord,
    Incident,
    IncidentUpdate,
    Monitor,
    MonitorCheck,
    Notification,
    NotificationChannel,
    SSLCertificate,
)
from .security import (
    SSRFValidationError,
    decrypt_secret,
    redact_secrets,
    sanitize_headers,
    validate_and_resolve_public_url,
)

MAX_RESPONSE_BYTES = 512 * 1024  # 512 KB cap
MAX_REDIRECTS = 5
SSL_ALERT_THRESHOLDS = (30, 14, 7, 1)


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


def execute_monitor_check(monitor: Monitor) -> MonitorCheck:
    """
    Executes a single safe outbound HTTP/HTTPS monitor check with:
    - Public IP validation (IPv4/IPv6) on every hop
    - Strict TLS certificate and hostname verification
    - Credential origin-pinning (never forwarded to redirect targets on different origins)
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
    original_origin = f"{urlparse(monitor.url).scheme}://{urlparse(monitor.url).netloc}".lower()

    base_headers = sanitize_headers(monitor.custom_headers)
    cred_header = None
    if hasattr(monitor, "credential") and monitor.credential:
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
            if cred_header and hop_origin == original_origin:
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
        checked_at=timezone.now(),
    )

    update_monitor_state_and_incidents(monitor, check, json_preview)
    return check


def update_monitor_state_and_incidents(monitor: Monitor, check: MonitorCheck, json_preview: str = "") -> None:
    """Evaluates retry/recovery thresholds and prevents duplicate open incidents."""
    now = timezone.now()
    monitor.last_checked_at = check.checked_at
    monitor.next_check_at = now + timedelta(minutes=monitor.interval_minutes)
    monitor.last_status_code = check.http_status
    monitor.last_response_ms = check.response_time_ms
    monitor.last_error_class = check.error_classification
    if json_preview:
        monitor.last_json_preview = json_preview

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
                        message=f"Healthy again after {open_inc.duration_minutes} minutes.",
                        dedupe_key=f"recovery:{open_inc.id}",
                    )
    elif check.status == Monitor.Status.DEGRADED:
        monitor.consecutive_failures = 0
        monitor.status = Monitor.Status.DEGRADED
        if monitor.notify_on_slow:
            emit_notification(
                monitor=monitor,
                ntype=Notification.Type.SLOW_RESPONSE,
                title=f"{monitor.name} response slow",
                message=check.error_classification,
                dedupe_key=f"slow:{monitor.id}",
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
                        if monitor.notify_on_down:
                            emit_notification(
                                monitor=monitor,
                                ntype=Notification.Type.DOWNTIME,
                                title=f"{monitor.name} is Offline",
                                message=check.error_classification or "Endpoint failed health checks.",
                                dedupe_key=f"down:{inc.id}",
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
        emit_notification(
            monitor=monitor,
            ntype=Notification.Type.SSL_EXPIRY,
            title=f"SSL certificate expires in {days_remaining}d ({hostname})",
            message=f"Alert threshold {triggered}d reached for {hostname}.",
            dedupe_key=f"ssl:{monitor.id}:{triggered}",
        )
    return obj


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
    """Excludes unobserved intervals from uptime calculation and reports coverage separately."""
    now = timezone.now()
    since = now - timedelta(hours=window_hours)
    qs = MonitorCheck.objects.filter(monitor=monitor, checked_at__gte=since)
    total = qs.count()
    expected_checks = max(1, int((window_hours * 60) / max(1, monitor.interval_minutes)))
    coverage = min(100.0, round((total / expected_checks) * 100.0, 2))
    if total == 0:
        return {"uptime_percent": None, "coverage_percent": 0.0, "total_checks": 0}
    healthy = qs.filter(status__in=[Monitor.Status.ONLINE, Monitor.Status.DEGRADED]).count()
    return {
        "uptime_percent": round((healthy / total) * 100.0, 2),
        "coverage_percent": coverage,
        "total_checks": total,
    }


def emit_notification(
    monitor: Monitor,
    ntype: str,
    title: str,
    message: str,
    dedupe_key: str,
    cooldown_minutes: int = 10,
) -> Notification | None:
    since = timezone.now() - timedelta(minutes=cooldown_minutes)
    if dedupe_key and Notification.objects.filter(
        workspace=monitor.workspace, dedupe_key=dedupe_key, created_at__gte=since
    ).exists():
        return None

    notif = Notification.objects.create(
        workspace=monitor.workspace,
        monitor=monitor,
        notification_type=ntype,
        channel=NotificationChannel.ChannelType.IN_APP,
        title=title[:180],
        message=redact_secrets(message),
        dedupe_key=dedupe_key[:180],
        delivered=True,
    )

    # Dispatch optional external channels cleanly without failing the check pipeline
    if getattr(settings, "TELEGRAM_BOT_TOKEN", "") and getattr(settings, "TELEGRAM_DEFAULT_CHAT_ID", ""):
        try:
            send_telegram_alert(f"[PulseWatch AI] {title}\n{redact_secrets(message)}")
        except Exception:
            pass

    if getattr(settings, "GMAIL_CLIENT_ID", "") and getattr(settings, "GMAIL_REFRESH_TOKEN", ""):
        try:
            send_gmail_alert(title, redact_secrets(message))
        except Exception:
            pass

    return notif


def send_telegram_alert(text: str) -> None:
    token = settings.TELEGRAM_BOT_TOKEN
    chat_id = settings.TELEGRAM_DEFAULT_CHAT_ID
    url = f"https://api.telegram.org/bot{token}/sendMessage"
    httpx.post(url, json={"chat_id": chat_id, "text": text[:3900]}, timeout=8.0)


def send_gmail_alert(subject: str, body: str) -> None:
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
    msg.set_content(body)
    raw = base64.urlsafe_b64encode(msg.as_bytes()).decode("utf-8")

    httpx.post(
        "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
        headers={"Authorization": f"Bearer {access_token}"},
        json={"raw": raw},
        timeout=8.0,
    ).raise_for_status()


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
