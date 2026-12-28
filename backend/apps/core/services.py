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

import ipaddress

from .models import (
    AIUsageLog,
    DNSHistory,
    DNSRecord,
    DomainExpiryRecord,
    Incident,
    IncidentUpdate,
    Monitor,
    MonitorCheck,
    Notification,
    NotificationChannel,
    SSLCertificate,
    Workspace,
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
                        if monitor.notify_on_down:
                            emit_notification(
                                monitor=monitor,
                                ntype=Notification.Type.DOWNTIME,
                                title=f"{monitor.name} is Offline",
                                message=check.error_classification or "Endpoint failed health checks.",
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
