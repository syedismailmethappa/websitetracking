import uuid
from datetime import timedelta
from urllib.parse import urlparse

from django.conf import settings
from django.contrib.auth import authenticate
from django.db import connection, transaction
from django.db.models import Avg, Q
from django.utils import timezone
from django.utils.text import slugify
from rest_framework import permissions, status, viewsets
from rest_framework.decorators import (
    action,
    api_view,
    authentication_classes,
    permission_classes,
    throttle_classes,
)
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle, UserRateThrottle
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.tokens import RefreshToken

from .models import (
    AuditLog,
    DNSHistory,
    DNSRecord,
    DomainExpiryRecord,
    Incident,
    IncidentUpdate,
    Monitor,
    MonitorCheck,
    MonitoringJob,
    Notification,
    NotificationChannel,
    ReportRun,
    SSLCertificate,
    StatusPage,
    User,
    Workspace,
    WorkspaceMember,
    WorkspaceReportSettings,
)
from .permissions import (
    HasWorkerServiceToken,
    IsWorkspaceAdminOrOwner,
    IsWorkspaceMember,
    IsWorkspaceWriter,
)
from .security import encrypt_secret, redact_secrets
from .serializers import (
    AuditLogSerializer,
    DNSHistorySerializer,
    DNSRecordSerializer,
    IncidentSerializer,
    MonitorCheckSerializer,
    MonitorSerializer,
    NotificationSerializer,
    ReportRunSerializer,
    SSLCertificateSerializer,
    StatusPageSerializer,
    UserSerializer,
    WorkspaceReportSettingsSerializer,
    WorkspaceSerializer,
)
from .services import (
    analyze_incident_with_gemini,
    calculate_uptime_and_coverage,
    check_domain_expiry,
    dispatch_notification,
    execute_monitor_check,
    generate_and_deliver_report,
    get_or_create_report_settings,
    get_workspace_notification_channels_status,
    inspect_ssl_certificate,
    resolve_telegram_recipient,
    run_due_reports_for_all_workspaces,
    send_test_notification,
    troubleshoot_with_gemini,
    update_monitor_state_and_incidents,
)


def _cookie_kwargs() -> dict:
    return {
        "httponly": True,
        "secure": not settings.DEBUG,
        "samesite": "None" if not settings.DEBUG else "Lax",
        "path": getattr(settings, "JWT_COOKIE_PATH", "/"),
    }


def _set_auth_cookies(response: Response, refresh: RefreshToken) -> None:
    kwargs = _cookie_kwargs()
    response.set_cookie(
        settings.JWT_ACCESS_COOKIE,
        str(refresh.access_token),
        max_age=int(settings.SIMPLE_JWT["ACCESS_TOKEN_LIFETIME"].total_seconds()),
        **kwargs,
    )
    response.set_cookie(
        settings.JWT_REFRESH_COOKIE,
        str(refresh),
        max_age=int(settings.SIMPLE_JWT["REFRESH_TOKEN_LIFETIME"].total_seconds()),
        **kwargs,
    )


def _clear_auth_cookies(response: Response) -> None:
    kwargs = _cookie_kwargs()
    response.set_cookie(
        settings.JWT_ACCESS_COOKIE,
        "",
        max_age=0,
        expires="Thu, 01 Jan 1970 00:00:00 GMT",
        **kwargs,
    )
    response.set_cookie(
        settings.JWT_REFRESH_COOKIE,
        "",
        max_age=0,
        expires="Thu, 01 Jan 1970 00:00:00 GMT",
        **kwargs,
    )


def _get_active_workspace(request) -> Workspace | None:
    ws_id = request.headers.get("X-Workspace-Id") or request.query_params.get("workspace_id")
    qs = Workspace.objects.filter(members__user=request.user)
    if ws_id:
        try:
            parsed_id = uuid.UUID(str(ws_id).strip())
        except (ValueError, TypeError, AttributeError):
            return qs.first()
        return qs.filter(id=parsed_id).first()
    return qs.first()


@api_view(["GET"])
@authentication_classes([])
@permission_classes([permissions.AllowAny])
def health_check(request):
    db_status = "ok"
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1")
    except Exception:
        db_status = "error"

    return Response(
        {
            "status": "ok" if db_status == "ok" else "degraded",
            "version": "1.0.0",
            "database": db_status,
            "gemini_configured": bool(settings.GEMINI_API_KEY),
            "gmail_configured": bool(
                settings.GMAIL_CLIENT_ID
                and settings.GMAIL_CLIENT_SECRET
                and settings.GMAIL_REFRESH_TOKEN
                and settings.GMAIL_SENDER_EMAIL
            ),
            "telegram_configured": bool(settings.TELEGRAM_BOT_TOKEN and settings.TELEGRAM_DEFAULT_CHAT_ID),
        }
    )


@api_view(["POST"])
@authentication_classes([])
@permission_classes([permissions.AllowAny])
def register_view(request):
    email = str(request.data.get("email", "")).strip().lower()
    password = str(request.data.get("password", ""))
    full_name = str(request.data.get("full_name", "")).strip() or email.split("@")[0]

    if not email or len(password) < 10:
        return Response({"detail": "Valid email and password (min 10 chars) are required."}, status=400)
    if User.objects.filter(email=email).exists():
        return Response({"detail": "An account with this email already exists."}, status=400)

    with transaction.atomic():
        user = User.objects.create_user(email=email, password=password, full_name=full_name)
        base_slug = slugify(full_name) or "workspace"
        slug = f"{base_slug}-{uuid.uuid4().hex[:6]}"
        ws = Workspace.objects.create(name=f"{full_name}'s Workspace", slug=slug, plan=Workspace.Plan.FREE)
        WorkspaceMember.objects.create(workspace=ws, user=user, role=WorkspaceMember.Role.OWNER)
        AuditLog.objects.create(
            workspace=ws,
            actor_email=user.email,
            action="auth.registered",
            target=ws.slug,
            ip_address=request.META.get("REMOTE_ADDR"),
        )

    refresh = RefreshToken.for_user(user)
    resp = Response(
        {
            "user": UserSerializer(user).data,
            "workspaces": WorkspaceSerializer([ws], many=True, context={"request": request}).data,
        },
        status=status.HTTP_201_CREATED,
    )
    _set_auth_cookies(resp, refresh)
    return resp


@api_view(["POST"])
@authentication_classes([])
@permission_classes([permissions.AllowAny])
def login_view(request):
    email = str(request.data.get("email", "")).strip().lower()
    password = str(request.data.get("password", ""))
    user = authenticate(request, username=email, password=password)
    if not user:
        return Response({"detail": "Invalid email or password."}, status=status.HTTP_401_UNAUTHORIZED)

    refresh = RefreshToken.for_user(user)
    workspaces = Workspace.objects.filter(members__user=user)
    resp = Response(
        {
            "user": UserSerializer(user).data,
            "workspaces": WorkspaceSerializer(workspaces, many=True, context={"request": request}).data,
        }
    )
    _set_auth_cookies(resp, refresh)
    return resp


@api_view(["POST"])
@authentication_classes([])
@permission_classes([permissions.AllowAny])
def refresh_view(request):
    """
    Validates refresh token cookie independently of any expired access cookie.
    Rotates both access and refresh cookies on success, or clears stale cookies on failure.
    """
    raw_refresh = request.COOKIES.get(settings.JWT_REFRESH_COOKIE)
    if not raw_refresh:
        resp = Response({"detail": "Refresh token missing. Please sign in again."}, status=status.HTTP_401_UNAUTHORIZED)
        _clear_auth_cookies(resp)
        return resp
    try:
        old_refresh = RefreshToken(raw_refresh)
        if old_refresh.get("token_type") != "refresh":
            raise TokenError("Invalid token type for refresh.")
        user_id = old_refresh.get(settings.SIMPLE_JWT.get("USER_ID_CLAIM", "user_id"))
        if not user_id:
            raise TokenError("Refresh token missing subject claim.")
        user = User.objects.get(id=user_id, is_active=True)
        new_refresh = RefreshToken.for_user(user)
    except (TokenError, User.DoesNotExist, ValueError, TypeError):
        resp = Response({"detail": "Invalid or expired refresh token. Please sign in again."}, status=status.HTTP_401_UNAUTHORIZED)
        _clear_auth_cookies(resp)
        return resp

    resp = Response({"detail": "Token refreshed."}, status=status.HTTP_200_OK)
    _set_auth_cookies(resp, new_refresh)
    return resp


@api_view(["POST"])
@authentication_classes([])
@permission_classes([permissions.AllowAny])
def logout_view(request):
    resp = Response({"detail": "Signed out."}, status=status.HTTP_200_OK)
    _clear_auth_cookies(resp)
    return resp


@api_view(["GET"])
def me_view(request):
    workspaces = Workspace.objects.filter(members__user=request.user)
    return Response(
        {
            "user": UserSerializer(request.user).data,
            "workspaces": WorkspaceSerializer(workspaces, many=True, context={"request": request}).data,
        }
    )


class MonitorViewSet(viewsets.ModelViewSet):
    throttle_scope = None
    serializer_class = MonitorSerializer
    permission_classes = [permissions.IsAuthenticated, IsWorkspaceMember, IsWorkspaceWriter]

    def get_queryset(self):
        user_workspaces = Workspace.objects.filter(members__user=self.request.user)
        ws = _get_active_workspace(self.request)
        if ws:
            qs = Monitor.objects.filter(workspace=ws)
        else:
            qs = Monitor.objects.filter(workspace__in=user_workspaces)
        monitor_type = self.request.query_params.get("monitor_type")
        if monitor_type in (Monitor.Type.WEBSITE, Monitor.Type.API):
            qs = qs.filter(monitor_type=monitor_type)
        return qs.order_by("-created_at")

    def perform_create(self, serializer):
        ws = _get_active_workspace(self.request)
        if not ws:
            raise ValidationError({"detail": "No accessible workspace found for this account."})
        current_count = Monitor.objects.filter(workspace=ws).count()
        if current_count >= ws.monitor_limit:
            raise PermissionDenied(f"Plan monitor limit ({ws.monitor_limit}) reached.")
        monitor = serializer.save(workspace=ws)
        AuditLog.objects.create(
            workspace=ws,
            actor_email=self.request.user.email,
            action="monitor.created",
            target=monitor.name,
            ip_address=self.request.META.get("REMOTE_ADDR"),
        )

    @action(
        detail=True,
        methods=["post"],
        url_path="run-check",
        throttle_classes=[UserRateThrottle, ScopedRateThrottle],
        throttle_scope="run_check",
    )
    def run_check(self, request, pk=None):
        """Executes a real outbound HTTP/API check for this monitor and persists the result."""
        monitor = self.get_object()
        membership = WorkspaceMember.objects.filter(
            workspace=monitor.workspace, user=request.user
        ).first()
        if not membership or membership.role == WorkspaceMember.Role.VIEWER:
            raise PermissionDenied("Viewer role cannot execute manual monitor checks.")

        check = execute_monitor_check(monitor)
        monitor.refresh_from_db()

        AuditLog.objects.create(
            workspace=monitor.workspace,
            actor_email=request.user.email,
            action="monitor.check_executed",
            target=f"{monitor.name} ({check.status}, HTTP {check.http_status or 'N/A'})",
            ip_address=request.META.get("REMOTE_ADDR"),
        )

        return Response(
            {
                "check": MonitorCheckSerializer(check).data,
                "monitor": MonitorSerializer(monitor, context={"request": request}).data,
            },
            status=status.HTTP_200_OK,
        )

    @action(detail=True, methods=["get"], url_path="checks")
    def checks(self, request, pk=None):
        """Returns the latest persisted check history rows for this monitor."""
        monitor = self.get_object()
        recent = monitor.checks.order_by("-checked_at")[:20]
        return Response(MonitorCheckSerializer(recent, many=True).data)


class IncidentViewSet(viewsets.ModelViewSet):
    throttle_scope = None
    serializer_class = IncidentSerializer
    permission_classes = [permissions.IsAuthenticated, IsWorkspaceMember, IsWorkspaceWriter]

    def get_queryset(self):
        ws = _get_active_workspace(self.request)
        qs = Incident.objects.filter(workspace__members__user=self.request.user)
        if ws:
            qs = qs.filter(workspace=ws)
        return qs.prefetch_related("updates").select_related("monitor").order_by("-started_at")

    @action(
        detail=True,
        methods=["post"],
        url_path="analyze",
        permission_classes=[permissions.IsAuthenticated, IsWorkspaceMember, IsWorkspaceAdminOrOwner],
        throttle_classes=[UserRateThrottle, ScopedRateThrottle],
        throttle_scope="ai",
    )
    def analyze(self, request, pk=None):
        """Runs credential-free Gemini troubleshooting on a confirmed incident."""
        incident = self.get_object()
        membership = WorkspaceMember.objects.filter(
            workspace=incident.workspace, user=request.user
        ).first()
        if not membership or membership.role not in IsWorkspaceAdminOrOwner.ALLOWED_ROLES:
            raise PermissionDenied("Only workspace Owners and Admins can trigger AI incident analysis.")
        result = analyze_incident_with_gemini(incident, user=request.user, force=True)
        http_status = status.HTTP_200_OK
        if result.get("status") == "quota_exceeded":
            http_status = status.HTTP_429_TOO_MANY_REQUESTS
        elif result.get("status") in ("unavailable", "disabled"):
            http_status = status.HTTP_503_SERVICE_UNAVAILABLE
        elif result.get("status") == "failed":
            http_status = status.HTTP_502_BAD_GATEWAY
        return Response(result, status=http_status)


class NotificationViewSet(viewsets.ReadOnlyModelViewSet):
    throttle_scope = None
    serializer_class = NotificationSerializer
    permission_classes = [permissions.IsAuthenticated, IsWorkspaceMember]

    def get_queryset(self):
        ws = _get_active_workspace(self.request)
        qs = Notification.objects.filter(workspace__members__user=self.request.user).select_related("monitor")
        if ws:
            qs = qs.filter(workspace=ws)

        channel = self.request.query_params.get("channel")
        if channel in {c for c, _ in NotificationChannel.ChannelType.choices}:
            qs = qs.filter(channel=channel)

        delivery_status = self.request.query_params.get("delivery_status")
        if delivery_status in {s for s, _ in Notification.DeliveryStatus.choices}:
            qs = qs.filter(delivery_status=delivery_status)

        ntype = self.request.query_params.get("notification_type")
        if ntype in {t for t, _ in Notification.Type.choices}:
            qs = qs.filter(notification_type=ntype)

        return qs.order_by("-created_at")

    def list(self, request, *args, **kwargs):
        queryset = self.filter_queryset(self.get_queryset())[:100]
        serializer = self.get_serializer(queryset, many=True)
        return Response(serializer.data)

    @action(detail=False, methods=["post"], url_path="mark-all-read")
    def mark_all_read(self, request):
        ws = _get_active_workspace(request)
        if not ws:
            return Response({"detail": "No accessible workspace."}, status=status.HTTP_400_BAD_REQUEST)
        updated = Notification.objects.filter(workspace=ws, is_read=False).update(is_read=True)
        return Response({"updated": updated}, status=status.HTTP_200_OK)

    @action(detail=True, methods=["post"], url_path="mark-read")
    def mark_read(self, request, pk=None):
        notif = self.get_object()
        if not notif.is_read:
            notif.is_read = True
            notif.save(update_fields=["is_read"])
        return Response(NotificationSerializer(notif).data, status=status.HTTP_200_OK)

    @action(
        detail=True,
        methods=["post"],
        url_path="retry",
        permission_classes=[permissions.IsAuthenticated, IsWorkspaceMember, IsWorkspaceAdminOrOwner],
        throttle_classes=[UserRateThrottle, ScopedRateThrottle],
        throttle_scope="notification_test",
    )
    def retry(self, request, pk=None):
        ws = _get_active_workspace(request)
        if not ws:
            return Response({"detail": "No accessible workspace."}, status=status.HTTP_400_BAD_REQUEST)

        membership = WorkspaceMember.objects.filter(workspace=ws, user=request.user).first()
        if not membership or membership.role not in IsWorkspaceAdminOrOwner.ALLOWED_ROLES:
            raise PermissionDenied("Only workspace Owners and Admins can retry notification deliveries.")

        notif = Notification.objects.filter(id=pk, workspace=ws).select_related("workspace", "monitor").first()
        if not notif:
            return Response({"detail": "Notification not found."}, status=status.HTTP_404_NOT_FOUND)
        if notif.channel == NotificationChannel.ChannelType.IN_APP:
            return Response({"detail": "In-app notifications do not require retry."}, status=status.HTTP_400_BAD_REQUEST)
        if notif.delivery_status == Notification.DeliveryStatus.SENT:
            return Response(NotificationSerializer(notif).data, status=status.HTTP_200_OK)

        dispatch_notification(notif)
        AuditLog.objects.create(
            workspace=ws,
            actor_email=request.user.email,
            action="notification.retried",
            target=f"{notif.channel}:{notif.delivery_status}",
            ip_address=request.META.get("REMOTE_ADDR"),
        )
        http_code = status.HTTP_200_OK if notif.delivery_status == Notification.DeliveryStatus.SENT else status.HTTP_502_BAD_GATEWAY
        return Response(NotificationSerializer(notif).data, status=http_code)


@api_view(["GET"])
@permission_classes([permissions.IsAuthenticated, IsWorkspaceMember])
def notifications_status_view(request):
    """Returns real server-side notification provider status for the active workspace (no secrets exposed)."""
    ws = _get_active_workspace(request)
    if not ws:
        return Response({"detail": "No accessible workspace."}, status=status.HTTP_400_BAD_REQUEST)

    membership = WorkspaceMember.objects.filter(workspace=ws, user=request.user).first()
    can_manage = bool(membership and membership.role in IsWorkspaceAdminOrOwner.ALLOWED_ROLES)
    channels = get_workspace_notification_channels_status(ws, can_send_test=can_manage)
    return Response(
        {
            "workspace_id": str(ws.id),
            "role": membership.role if membership else "viewer",
            "can_manage_channels": can_manage,
            "channels": channels,
        },
        status=status.HTTP_200_OK,
    )


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated, IsWorkspaceMember, IsWorkspaceAdminOrOwner])
@throttle_classes([UserRateThrottle, ScopedRateThrottle])
def notification_test_view(request):
    """
    Sends a real test notification for the active workspace (Owner/Admin only)
    and persists exact confirmed delivery status (Pending -> Sent / Failed).
    """
    ws = _get_active_workspace(request)
    if not ws:
        return Response({"detail": "No accessible workspace."}, status=status.HTTP_400_BAD_REQUEST)

    membership = WorkspaceMember.objects.filter(workspace=ws, user=request.user).first()
    if not membership or membership.role not in IsWorkspaceAdminOrOwner.ALLOWED_ROLES:
        raise PermissionDenied("Only workspace Owners and Admins can send test notifications.")

    channel_type = str(request.data.get("channel", NotificationChannel.ChannelType.TELEGRAM)).strip().lower()
    valid_channels = {c for c, _ in NotificationChannel.ChannelType.choices}
    if channel_type not in valid_channels:
        return Response({"detail": "Invalid notification channel."}, status=status.HTTP_400_BAD_REQUEST)

    if channel_type == NotificationChannel.ChannelType.TELEGRAM:
        chat_id, _source, reason = resolve_telegram_recipient(ws)
        if not chat_id:
            return Response(
                {
                    "detail": reason,
                    "channel": channel_type,
                    "delivery_status": Notification.DeliveryStatus.FAILED,
                    "delivered": False,
                },
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )

    if channel_type == NotificationChannel.ChannelType.EMAIL:
        gmail_ok = bool(
            settings.GMAIL_CLIENT_ID
            and settings.GMAIL_CLIENT_SECRET
            and settings.GMAIL_REFRESH_TOKEN
            and settings.GMAIL_SENDER_EMAIL
        )
        if not gmail_ok:
            return Response(
                {
                    "detail": "Gmail API environment variables are not configured on the Django server.",
                    "channel": channel_type,
                    "delivery_status": Notification.DeliveryStatus.FAILED,
                    "delivered": False,
                },
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )

    notif = send_test_notification(ws, channel_type, request.user.email)
    AuditLog.objects.create(
        workspace=ws,
        actor_email=request.user.email,
        action="notification.test_sent",
        target=f"{channel_type}:{notif.delivery_status}",
        ip_address=request.META.get("REMOTE_ADDR"),
    )

    payload = NotificationSerializer(notif).data
    if notif.delivery_status == Notification.DeliveryStatus.SENT:
        return Response(payload, status=status.HTTP_200_OK)

    return Response(
        {
            **payload,
            "detail": redact_secrets(notif.delivery_error or "Notification delivery failed."),
        },
        status=status.HTTP_502_BAD_GATEWAY,
    )


notification_test_view.throttle_scope = "notification_test"


@api_view(["PATCH"])
@permission_classes([permissions.IsAuthenticated, IsWorkspaceMember, IsWorkspaceAdminOrOwner])
def notification_channel_update_view(request, channel_type: str):
    """Owner/Admin endpoint to configure workspace channel preferences and optional encrypted Telegram chat ID."""
    ws = _get_active_workspace(request)
    if not ws:
        return Response({"detail": "No accessible workspace."}, status=status.HTTP_400_BAD_REQUEST)

    membership = WorkspaceMember.objects.filter(workspace=ws, user=request.user).first()
    if not membership or membership.role not in IsWorkspaceAdminOrOwner.ALLOWED_ROLES:
        raise PermissionDenied("Only workspace Owners and Admins can update notification settings.")

    ctype = channel_type.strip().lower()
    valid_channels = {c for c, _ in NotificationChannel.ChannelType.choices}
    if ctype not in valid_channels:
        return Response({"detail": "Invalid notification channel."}, status=status.HTTP_400_BAD_REQUEST)

    defaults = {
        "name": {
            NotificationChannel.ChannelType.IN_APP: "In-App Notification Center",
            NotificationChannel.ChannelType.TELEGRAM: "Telegram Bot Alerts",
            NotificationChannel.ChannelType.EMAIL: "Gmail API (OAuth2 Refresh Token)",
        }[ctype],
    }
    ch, _ = NotificationChannel.objects.get_or_create(workspace=ws, channel_type=ctype, defaults=defaults)

    if "enabled" in request.data:
        ch.enabled = bool(request.data["enabled"])
    if "cooldown_minutes" in request.data:
        try:
            cd = int(request.data["cooldown_minutes"])
        except (TypeError, ValueError):
            return Response({"detail": "cooldown_minutes must be an integer."}, status=status.HTTP_400_BAD_REQUEST)
        if cd < 1 or cd > 1440:
            return Response({"detail": "cooldown_minutes must be between 1 and 1440."}, status=status.HTTP_400_BAD_REQUEST)
        ch.cooldown_minutes = cd
    if ctype == NotificationChannel.ChannelType.TELEGRAM and "chat_id" in request.data:
        raw_chat = str(request.data.get("chat_id") or "").strip()
        if raw_chat == "":
            ch.target_encrypted = ""
        else:
            ch.target_encrypted = encrypt_secret(raw_chat[:64])

    ch.save()
    AuditLog.objects.create(
        workspace=ws,
        actor_email=request.user.email,
        action="notification.channel_updated",
        target=f"{ctype}:enabled={ch.enabled}:cooldown={ch.cooldown_minutes}",
        ip_address=request.META.get("REMOTE_ADDR"),
    )
    channels = get_workspace_notification_channels_status(ws, can_send_test=True)
    updated = next((item for item in channels if item["channel_type"] == ctype), None)
    return Response(updated, status=status.HTTP_200_OK)


class StatusPageViewSet(viewsets.ModelViewSet):
    serializer_class = StatusPageSerializer
    permission_classes = [permissions.IsAuthenticated, IsWorkspaceMember, IsWorkspaceWriter]

    def get_queryset(self):
        ws = _get_active_workspace(self.request)
        qs = StatusPage.objects.filter(workspace__members__user=self.request.user)
        if ws:
            qs = qs.filter(workspace=ws)
        return qs.prefetch_related("components__monitor")


@api_view(["GET"])
@authentication_classes([])
@permission_classes([permissions.AllowAny])
def public_status_page_view(request, slug: str):
    """Returns strictly public status data — never private URLs, headers, or credentials."""
    page = StatusPage.objects.filter(slug=slug, is_public=True).prefetch_related("components__monitor").first()
    if not page:
        return Response({"detail": "Status page not found."}, status=404)
    return Response(StatusPageSerializer(page).data)


@api_view(["GET"])
def analytics_overview_view(request):
    ws = _get_active_workspace(request)
    if not ws:
        return Response({"detail": "No active workspace."}, status=400)
    monitors = Monitor.objects.filter(workspace=ws)
    avg_resp = MonitorCheck.objects.filter(workspace=ws).aggregate(avg=Avg("response_time_ms"))["avg"]
    return Response(
        {
            "total_monitors": monitors.count(),
            "online": monitors.filter(status=Monitor.Status.ONLINE).count(),
            "offline": monitors.filter(status=Monitor.Status.OFFLINE).count(),
            "degraded": monitors.filter(status=Monitor.Status.DEGRADED).count(),
            "average_response_ms": round(avg_resp, 1) if avg_resp is not None else None,
            "active_incidents": Incident.objects.filter(workspace=ws).exclude(status=Incident.Status.RESOLVED).count(),
            "expiring_ssl": SSLCertificate.objects.filter(workspace=ws, days_remaining__lte=14).count(),
            "monitors": [
                {
                    "id": str(m.id),
                    "name": m.name,
                    "uptime_24h": calculate_uptime_and_coverage(m, 24),
                    "uptime_7d": calculate_uptime_and_coverage(m, 24 * 7),
                    "uptime_30d": calculate_uptime_and_coverage(m, 24 * 30),
                }
                for m in monitors
            ],
        }
    )


@api_view(["POST"])
@throttle_classes([ScopedRateThrottle])
def ai_troubleshoot_view(request):
    ws = _get_active_workspace(request)
    if not ws:
        return Response({"detail": "No active workspace."}, status=400)
    error_code = str(request.data.get("error_code", "502")).strip()[:64]
    summary = str(request.data.get("redacted_summary", "")).strip()
    try:
        data = troubleshoot_with_gemini(ws, request.user, error_code, summary)
        return Response(data)
    except ValueError as exc:
        return Response({"detail": str(exc)}, status=429)
    except RuntimeError as exc:
        return Response({"detail": str(exc)}, status=503)


ai_troubleshoot_view.throttle_scope = "ai"


@api_view(["GET"])
@permission_classes([HasWorkerServiceToken])
def automation_queue_readiness(request):
    now = timezone.now()
    due_count = Monitor.objects.filter(is_active=True, next_check_at__lte=now).exclude(status=Monitor.Status.PAUSED).count()
    stale_leases = MonitoringJob.objects.filter(status=MonitoringJob.JobStatus.LEASED, lease_expires_at__lt=now).count()
    return Response({"status": "ready", "due_monitors": due_count, "stale_leases": stale_leases, "timestamp": now.isoformat()})


@api_view(["POST"])
@permission_classes([HasWorkerServiceToken])
def automation_claim_jobs(request):
    """Atomically claims a bounded batch of due checks using expiring leases and idempotency keys."""
    worker_id = str(request.data.get("worker_id", "cf-scheduler"))[:100]
    batch_size = min(max(int(request.data.get("batch_size", 10)), 1), 25)
    now = timezone.now()
    lease_until = now + timedelta(minutes=3)

    claimed = []
    with transaction.atomic():
        # Recover expired leases
        MonitoringJob.objects.filter(
            status=MonitoringJob.JobStatus.LEASED,
            lease_expires_at__lt=now,
        ).update(status=MonitoringJob.JobStatus.QUEUED, worker_id="", lease_expires_at=None)

        due_monitors = (
            Monitor.objects.select_for_update(skip_locked=True)
            .filter(is_active=True, next_check_at__lte=now)
            .exclude(status=Monitor.Status.PAUSED)
            .order_by("next_check_at")[:batch_size]
        )

        for mon in due_monitors:
            bucket = now.strftime("%Y%m%d%H%M")
            idem_key = f"{mon.id}:{bucket}"
            job, created = MonitoringJob.objects.get_or_create(
                idempotency_key=idem_key,
                defaults={
                    "monitor": mon,
                    "status": MonitoringJob.JobStatus.LEASED,
                    "worker_id": worker_id,
                    "lease_expires_at": lease_until,
                    "attempts": 1,
                },
            )
            if created:
                mon.next_check_at = now + timedelta(minutes=mon.interval_minutes)
                mon.save(update_fields=["next_check_at"])
                claimed.append(
                    {
                        "job_id": str(job.id),
                        "monitor_id": str(mon.id),
                        "url": mon.url,
                        "method": mon.http_method,
                        "timeout_seconds": mon.timeout_seconds,
                    }
                )

    return Response({"claimed": claimed, "count": len(claimed), "lease_expires_at": lease_until.isoformat()})


@api_view(["POST"])
@permission_classes([HasWorkerServiceToken])
def automation_execute_job(request):
    """Executes a claimed job safely inside Django (keeping credentials and SSRF validation server-side)."""
    job_id = request.data.get("job_id")
    job = MonitoringJob.objects.filter(id=job_id).select_related("monitor").first()
    if not job:
        return Response({"detail": "Job not found."}, status=404)
    if job.status == MonitoringJob.JobStatus.COMPLETED:
        return Response({"detail": "Already completed (idempotent)."})

    try:
        before_count = Notification.objects.filter(workspace=job.monitor.workspace).count()
        check = execute_monitor_check(job.monitor)

        # Opportunistically run SSL & domain expiry checks once every 24h on scheduled runs
        now = timezone.now()
        stale_cutoff = now - timedelta(hours=24)
        parsed = urlparse(job.monitor.url)
        if parsed.scheme.lower() == "https" and parsed.hostname:
            ssl_rec = SSLCertificate.objects.filter(monitor=job.monitor).first()
            if not ssl_rec or ssl_rec.last_scanned_at < stale_cutoff:
                try:
                    inspect_ssl_certificate(job.monitor)
                except Exception:
                    pass
        if parsed.hostname:
            dom_rec = DomainExpiryRecord.objects.filter(
                workspace=job.monitor.workspace, domain=parsed.hostname.lower()
            ).first()
            if not dom_rec or dom_rec.last_checked_at < stale_cutoff:
                try:
                    check_domain_expiry(job.monitor.workspace, parsed.hostname, monitor=job.monitor)
                except Exception:
                    pass

        after_count = Notification.objects.filter(workspace=job.monitor.workspace).count()
        job.status = MonitoringJob.JobStatus.COMPLETED
        job.completed_at = now
        job.save(update_fields=["status", "completed_at"])
        return Response(
            {
                "job_id": str(job.id),
                "status": check.status,
                "http_status": check.http_status,
                "notifications_emitted": max(0, after_count - before_count),
            }
        )
    except Exception as exc:
        job.status = MonitoringJob.JobStatus.FAILED
        job.last_error = redact_secrets(str(exc))[:300]
        job.save(update_fields=["status", "last_error"])
        return Response({"detail": "Job execution failed."}, status=500)


@api_view(["GET", "PATCH"])
@permission_classes([permissions.IsAuthenticated, IsWorkspaceMember])
def report_settings_view(request):
    """GET returns workspace report settings + provider flags; PATCH updates settings (Owner/Admin only)."""
    ws = _get_active_workspace(request)
    if not ws:
        return Response({"detail": "No accessible workspace."}, status=status.HTTP_400_BAD_REQUEST)

    membership = WorkspaceMember.objects.filter(workspace=ws, user=request.user).first()
    can_manage = bool(membership and membership.role in IsWorkspaceAdminOrOwner.ALLOWED_ROLES)
    settings_obj = get_or_create_report_settings(ws)

    if request.method == "PATCH":
        if not can_manage:
            raise PermissionDenied("Only workspace Owners and Admins can update scheduled report settings.")
        serializer = WorkspaceReportSettingsSerializer(settings_obj, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        AuditLog.objects.create(
            workspace=ws,
            actor_email=request.user.email,
            action="reports.settings_updated",
            target=(
                f"daily={settings_obj.daily_report_enabled},"
                f"weekly={settings_obj.weekly_report_enabled},"
                f"time={settings_obj.report_time},"
                f"tz={settings_obj.timezone},"
                f"ai={settings_obj.ai_incident_analysis_enabled}"
            ),
            ip_address=request.META.get("REMOTE_ADDR"),
        )

    tg_chat, _tg_source, _tg_reason = resolve_telegram_recipient(ws)
    recent_runs = ReportRun.objects.filter(workspace=ws).order_by("-created_at")[:15]
    return Response(
        {
            "settings": WorkspaceReportSettingsSerializer(settings_obj).data,
            "gemini_configured": bool((getattr(settings, "GEMINI_API_KEY", "") or "").strip()),
            "telegram_configured": bool(tg_chat),
            "can_manage": can_manage,
            "recent_reports": ReportRunSerializer(recent_runs, many=True).data,
        },
        status=status.HTTP_200_OK,
    )


@api_view(["GET"])
@permission_classes([permissions.IsAuthenticated, IsWorkspaceMember])
def report_runs_list_view(request):
    ws = _get_active_workspace(request)
    if not ws:
        return Response({"detail": "No accessible workspace."}, status=status.HTTP_400_BAD_REQUEST)
    runs = ReportRun.objects.filter(workspace=ws).order_by("-created_at")[:25]
    return Response(ReportRunSerializer(runs, many=True).data, status=status.HTTP_200_OK)


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated, IsWorkspaceMember, IsWorkspaceAdminOrOwner])
@throttle_classes([UserRateThrottle, ScopedRateThrottle])
def report_test_view(request):
    """Generates and sends a real daily or weekly test report to Telegram for the active workspace."""
    ws = _get_active_workspace(request)
    if not ws:
        return Response({"detail": "No accessible workspace."}, status=status.HTTP_400_BAD_REQUEST)

    membership = WorkspaceMember.objects.filter(workspace=ws, user=request.user).first()
    if not membership or membership.role not in IsWorkspaceAdminOrOwner.ALLOWED_ROLES:
        raise PermissionDenied("Only workspace Owners and Admins can send test reports.")

    report_type = str(request.data.get("report_type", ReportRun.ReportType.DAILY)).strip().lower()
    if report_type not in (ReportRun.ReportType.DAILY, ReportRun.ReportType.WEEKLY):
        return Response({"detail": "report_type must be 'daily' or 'weekly'."}, status=status.HTTP_400_BAD_REQUEST)

    run = generate_and_deliver_report(
        workspace=ws,
        report_type=report_type,
        trigger_source=ReportRun.TriggerSource.TEST,
    )
    AuditLog.objects.create(
        workspace=ws,
        actor_email=request.user.email,
        action="reports.test_sent",
        target=f"{report_type}:{run.status}",
        ip_address=request.META.get("REMOTE_ADDR"),
    )
    payload = ReportRunSerializer(run).data
    if run.status == ReportRun.RunStatus.SENT:
        return Response(payload, status=status.HTTP_200_OK)
    if run.status == ReportRun.RunStatus.SKIPPED:
        return Response(
            {**payload, "detail": redact_secrets(run.delivery_error or "Telegram is not configured for this workspace.")},
            status=status.HTTP_503_SERVICE_UNAVAILABLE,
        )
    return Response(
        {**payload, "detail": redact_secrets(run.delivery_error or "Report delivery failed.")},
        status=status.HTTP_502_BAD_GATEWAY,
    )


report_test_view.throttle_scope = "notification_test"


@api_view(["POST"])
@permission_classes([HasWorkerServiceToken])
def automation_run_reports(request):
    """Worker endpoint called by the 5-minute Cloudflare cron to send due daily/weekly reports idempotently."""
    summary = run_due_reports_for_all_workspaces()
    return Response(summary, status=status.HTTP_200_OK)


@api_view(["GET"])
def audit_logs_view(request):
    ws = _get_active_workspace(request)
    if not ws:
        return Response([])
    logs = AuditLog.objects.filter(workspace=ws).order_by("-created_at")[:100]
    return Response(AuditLogSerializer(logs, many=True).data)
