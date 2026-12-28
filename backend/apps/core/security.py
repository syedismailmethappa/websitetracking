import base64
import hashlib
import ipaddress
import re
import socket
from urllib.parse import urlparse

from cryptography.fernet import Fernet, InvalidToken
from django.conf import settings

BLOCKED_PORTS = {22, 23, 25, 110, 143, 445, 1433, 1521, 3306, 3389, 5432, 6379, 9200, 11211, 27017}
BLOCKED_HEADER_NAMES = {"host", "content-length", "transfer-encoding", "connection", "proxy-authorization", "cookie"}
CLOUD_METADATA_HOSTS = {
    "metadata.google.internal",
    "metadata.goog",
    "169.254.169.254",
    "100.100.100.200",
    "fd00:ec2::254",
}

SECRET_PATTERNS = [
    re.compile(r'("?(?:authorization|token|api[_-]?key|secret|password|cookie|x-api-key)"?\s*:\s*")([^"]+)(")', re.IGNORECASE),
    re.compile(r"(Bearer\s+)[A-Za-z0-9._~+/=-]+", re.IGNORECASE),
    re.compile(r"(bot)\d+:[A-Za-z0-9_-]{10,}", re.IGNORECASE),
]


class SSRFValidationError(ValueError):
    """Raised when an outbound monitor target violates SSRF security rules."""


def is_ip_public_and_safe(ip_str: str) -> bool:
    try:
        ip = ipaddress.ip_address(ip_str)
    except ValueError:
        return False

    # Unwrap IPv4-mapped IPv6 addresses (e.g. ::ffff:127.0.0.1)
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
        ip = ip.ipv4_mapped

    if (
        ip.is_private
        or ip.is_loopback
        or ip.is_link_local
        or ip.is_multicast
        or ip.is_reserved
        or ip.is_unspecified
    ):
        return False

    # Explicitly reject CGNAT 100.64.0.0/10
    if isinstance(ip, ipaddress.IPv4Address) and ip in ipaddress.ip_network("100.64.0.0/10"):
        return False

    return True


def validate_and_resolve_public_url(raw_url: str) -> tuple[str, list[str]]:
    """
    Validate scheme, hostname, port, and every resolved IPv4/IPv6 address.
    Returns (normalized_url, list_of_safe_ip_strings) for connection pinning.
    """
    if not raw_url or not isinstance(raw_url, str):
        raise SSRFValidationError("URL is required.")

    parsed = urlparse(raw_url.strip())
    if parsed.scheme.lower() not in ("http", "https"):
        raise SSRFValidationError("Only http and https URLs are allowed.")

    hostname = (parsed.hostname or "").strip().lower()
    if not hostname:
        raise SSRFValidationError("URL must contain a valid hostname.")

    if hostname in ("localhost", "localhost.localdomain") or hostname.endswith(".local") or hostname.endswith(".internal"):
        raise SSRFValidationError("Local and internal hostnames are blocked.")

    if hostname in CLOUD_METADATA_HOSTS:
        raise SSRFValidationError("Cloud metadata endpoints are blocked.")

    port = parsed.port or (443 if parsed.scheme.lower() == "https" else 80)
    if port in BLOCKED_PORTS or port < 1 or port > 65535:
        raise SSRFValidationError(f"Port {port} is restricted.")

    # Direct IP literal check
    try:
        ipaddress.ip_address(hostname)
        if not is_ip_public_and_safe(hostname):
            raise SSRFValidationError("Target IP address is not publicly routable.")
        return raw_url.strip(), [hostname]
    except ValueError:
        pass

    try:
        infos = socket.getaddrinfo(hostname, port, type=socket.SOCK_STREAM)
    except socket.gaierror as exc:
        raise SSRFValidationError(f"DNS resolution failed: {exc}") from exc

    resolved_ips: list[str] = []
    for info in infos:
        ip_str = info[4][0]
        if not is_ip_public_and_safe(ip_str):
            raise SSRFValidationError(f"Resolved address {ip_str} is blocked (non-public).")
        if ip_str not in resolved_ips:
            resolved_ips.append(ip_str)

    if not resolved_ips:
        raise SSRFValidationError("No public IP addresses resolved for target.")

    return raw_url.strip(), resolved_ips


def sanitize_headers(headers: dict | None) -> dict[str, str]:
    safe: dict[str, str] = {}
    if not isinstance(headers, dict):
        return safe
    for key, val in headers.items():
        k = str(key).strip()
        if not k or k.lower() in BLOCKED_HEADER_NAMES:
            continue
        if "\r" in k or "\n" in k:
            continue
        v = str(val).strip()
        if "\r" in v or "\n" in v:
            continue
        safe[k[:64]] = v[:512]
    return safe


def redact_secrets(text: str, extra_secrets: list[str] | None = None) -> str:
    if not text:
        return ""
    output = str(text)
    for pattern in SECRET_PATTERNS:
        if pattern.groups == 3:
            output = pattern.sub(r"\1[REDACTED]\3", output)
        else:
            output = pattern.sub(r"\1[REDACTED]", output)

    tg_token = (getattr(settings, "TELEGRAM_BOT_TOKEN", "") or "").strip()
    if tg_token:
        output = output.replace(tg_token, "[REDACTED]")
    tg_chat = (getattr(settings, "TELEGRAM_DEFAULT_CHAT_ID", "") or "").strip()
    if tg_chat:
        output = output.replace(tg_chat, "[REDACTED_CHAT_ID]")
    for sec in extra_secrets or ():
        if sec and len(sec) >= 4:
            output = output.replace(str(sec), "[REDACTED]")
    return output


def sanitize_telegram_error(
    status_code: int | None = None,
    description: str = "",
    exc: Exception | None = None,
    chat_id: str | None = None,
) -> str:
    """Returns a concise, safe error message guaranteed free of bot tokens and chat IDs."""
    extras = [chat_id] if chat_id else []
    if status_code == 401:
        return "Telegram API rejected credentials (HTTP 401). Verify TELEGRAM_BOT_TOKEN on the server."
    if status_code == 403:
        return "Telegram API denied delivery (HTTP 403). Ensure the bot can message the target chat."
    if status_code == 404:
        return "Telegram API endpoint rejected the bot configuration (HTTP 404)."
    if status_code == 429:
        return "Telegram API rate limit reached (HTTP 429). Retry shortly."
    if description:
        cleaned = redact_secrets(str(description), extra_secrets=extras).strip()
        prefix = f"Telegram API error (HTTP {status_code}): " if status_code else "Telegram API error: "
        return f"{prefix}{cleaned}"[:240]
    if status_code is not None:
        return f"Telegram API returned unexpected status HTTP {status_code}."
    if exc is not None:
        exc_name = type(exc).__name__
        if "timeout" in exc_name.lower():
            return "Telegram API request timed out."
        return f"Unable to reach Telegram API ({exc_name})."
    return "Telegram delivery failed."


def _get_fernet() -> Fernet:
    raw = getattr(settings, "FIELD_ENCRYPTION_KEY", "") or ""
    if raw:
        try:
            return Fernet(raw.encode("utf-8"))
        except Exception:
            pass
    # Deterministic derivation from SECRET_KEY strictly when explicit key is absent in dev
    digest = hashlib.sha256(settings.SECRET_KEY.encode("utf-8")).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def encrypt_secret(plaintext: str) -> str:
    return _get_fernet().encrypt(plaintext.encode("utf-8")).decode("utf-8")


def decrypt_secret(ciphertext: str) -> str:
    try:
        return _get_fernet().decrypt(ciphertext.encode("utf-8")).decode("utf-8")
    except InvalidToken as exc:
        raise ValueError("Unable to decrypt stored credential.") from exc
