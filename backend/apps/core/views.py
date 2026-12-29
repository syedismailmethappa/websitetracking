import uuid
from datetime import datetime, timedelta
from urllib.parse import urlparse

from django.conf import settings
from django.contrib.auth import authenticate
from django.db import connection, transaction
from django.db.models import Avg, Q
from django.http import HttpResponse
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
    MaintenanceWindow,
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
    IncidentUpdateSerializer,
    MaintenanceWindowSerializer,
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
    build_public_status_payload,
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
    sanitize_url_snapshot,
    send_telegram_document,
    send_test_notification,
    troubleshoot_with_gemini,
    update_monitor_state_and_incidents,
)
from .reports import (
    VALID_CSV_DATASETS,
    VALID_REPORT_TYPES,
    build_comprehensive_report_data,
    build_real_analytics_overview,
    render_report_csv,
    render_report_pdf,
    resolve_report_window,
    sanitize_report_filename,
)


class PublicStatusThrottle(ScopedRateThrottle):
    scope = "public_status"


class ReportExportThrottle(ScopedRateThrottle):
    scope = "report_export"


class ReportTelegramThrottle(ScopedRateThrottle):
    scope = "report_telegram_send"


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
            "access": str(refresh.access_token),
            "refresh": str(refresh),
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
            "access": str(refresh.access_token),
            "refresh": str(refresh),
        }
    )
    _set_auth_cookies(resp, refresh)
    return resp


@api_view(["POST"])
@authentication_classes([])
@permission_classes([permissions.AllowAny])
def refresh_view(request):
    """
    Validates refresh token cookie (or body fallback when third-party cookies are blocked)
    independently of any expired access cookie.
    Rotates both access and refresh cookies on success, or clears stale cookies on failure.
    """
    raw_refresh = request.COOKIES.get(settings.JWT_REFRESH_COOKIE)
    if not raw_refresh and isinstance(request.data, dict):
        raw_refresh = str(request.data.get("refresh") or "").strip()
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

    resp = Response(
        {
            "detail": "Token refreshed.",
            "access": str(new_refresh.access_token),
            "refresh": str(new_refresh),
        },
        status=status.HTTP_200_OK,
    )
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
            metadata={
                "monitor_id": str(monitor.id),
                "url": sanitize_url_snapshot(monitor.url),
                "monitor_type": monitor.monitor_type,
            },
        )

    def perform_update(self, serializer):
        instance = serializer.instance
        membership = WorkspaceMember.objects.filter(
            workspace=instance.workspace, user=self.request.user
        ).first()
        if not membership or membership.role == WorkspaceMember.Role.VIEWER:
            raise PermissionDenied("Viewer role cannot edit monitors.")

        tracked_fields = (
            "name",
            "url",
            "http_method",
            "expected_status_codes",
            "timeout_seconds",
            "interval_minutes",
            "retry_threshold",
            "recovery_threshold",
            "response_threshold_ms",
            "tags",
            "is_active",
            "notify_on_down",
            "notify_on_recovery",
            "notify_on_slow",
            "json_assertions",
            "custom_headers",
        )
        old_snapshot = {field: getattr(instance, field) for field in tracked_fields}
        old_url = (instance.url or "").strip()
        old_is_active = bool(instance.is_active)

        with transaction.atomic():
            monitor = serializer.save()
            now = timezone.now()

            changed_fields = []
            for field in tracked_fields:
                if old_snapshot[field] != getattr(monitor, field):
                    changed_fields.append(field)
            if getattr(serializer, "_credential_rotated", False):
                changed_fields.append("credential_rotated")

            new_url = (monitor.url or "").strip()
            url_changed = old_url != new_url
            update_fields = []

            if url_changed:
                # Preserve all historical MonitorCheck and Incident rows untouched.
                # Establish a new monitoring baseline so prior URL metrics never misrepresent the new target.
                monitor.baseline_started_at = now
                monitor.consecutive_failures = 0
                monitor.consecutive_successes = 0
                monitor.last_checked_at = None
                monitor.last_status_code = None
                monitor.last_response_ms = None
                monitor.last_error_class = ""
                monitor.last_json_preview = ""
                update_fields.extend([
                    "baseline_started_at",
                    "consecutive_failures",
                    "consecutive_successes",
                    "last_checked_at",
                    "last_status_code",
                    "last_response_ms",
                    "last_error_class",
                    "last_json_preview",
                ])
                if monitor.is_active and monitor.status != Monitor.Status.PAUSED:
                    monitor.status = Monitor.Status.PENDING
                    monitor.next_check_at = now
                    update_fields.extend(["status", "next_check_at"])
            else:
                if "is_active" in changed_fields:
                    if not monitor.is_active:
                        monitor.status = Monitor.Status.PAUSED
                        update_fields.append("status")
                    elif not old_is_active and monitor.status == Monitor.Status.PAUSED:
                        monitor.status = Monitor.Status.PENDING
                        monitor.consecutive_failures = 0
                        monitor.consecutive_successes = 0
                        monitor.next_check_at = now
                        update_fields.extend(["status", "consecutive_failures", "consecutive_successes", "next_check_at"])
                elif "interval_minutes" in changed_fields and monitor.is_active and monitor.status != Monitor.Status.PAUSED:
                    max_next = now + timedelta(minutes=monitor.interval_minutes)
                    if monitor.next_check_at is None or monitor.next_check_at > max_next:
                        monitor.next_check_at = max_next
                        update_fields.append("next_check_at")

            if update_fields:
                update_fields.append("updated_at")
                monitor.save(update_fields=list(dict.fromkeys(update_fields)))

            cred_mismatch = False
            if hasattr(monitor, "credential") and monitor.credential is not None:
                parsed = urlparse(monitor.url)
                current_origin = f"{parsed.scheme}://{parsed.netloc}".lower()
                cred_mismatch = (monitor.credential.allowed_origin or "").strip().lower() != current_origin

            if url_changed:
                AuditLog.objects.create(
                    workspace=monitor.workspace,
                    actor_email=self.request.user.email,
                    action="monitor.url_changed",
                    target=monitor.name,
                    ip_address=self.request.META.get("REMOTE_ADDR"),
                    metadata={
                        "monitor_id": str(monitor.id),
                        "previous_url": sanitize_url_snapshot(old_url),
                        "new_url": sanitize_url_snapshot(new_url),
                        "changed_fields": changed_fields,
                        "baseline_started_at": now.isoformat(),
                        "credential_origin_mismatch": cred_mismatch,
                    },
                )
            elif changed_fields:
                AuditLog.objects.create(
                    workspace=monitor.workspace,
                    actor_email=self.request.user.email,
                    action="monitor.updated",
                    target=monitor.name,
                    ip_address=self.request.META.get("REMOTE_ADDR"),
                    metadata={
                        "monitor_id": str(monitor.id),
                        "changed_fields": changed_fields,
                    },
                )

    def perform_destroy(self, instance):
        membership = WorkspaceMember.objects.filter(
            workspace=instance.workspace, user=self.request.user
        ).first()
        if not membership or membership.role == WorkspaceMember.Role.VIEWER:
            raise PermissionDenied("Viewer role cannot delete monitors.")
        AuditLog.objects.create(
            workspace=instance.workspace,
            actor_email=self.request.user.email,
            action="monitor.deleted",
            target=instance.name,
            ip_address=self.request.META.get("REMOTE_ADDR"),
            metadata={
                "monitor_id": str(instance.id),
                "url": sanitize_url_snapshot(instance.url),
                "monitor_type": instance.monitor_type,
            },
        )
        instance.delete()

    @action(detail=True, methods=["post"], url_path="pause")
    def pause(self, request, pk=None):
        """Pauses scheduled checks for this monitor without deleting historical data."""
        monitor = self.get_object()
        membership = WorkspaceMember.objects.filter(
            workspace=monitor.workspace, user=request.user
        ).first()
        if not membership or membership.role == WorkspaceMember.Role.VIEWER:
            raise PermissionDenied("Viewer role cannot pause monitors.")

        if monitor.is_active or monitor.status != Monitor.Status.PAUSED:
            monitor.is_active = False
            monitor.status = Monitor.Status.PAUSED
            monitor.save(update_fields=["is_active", "status", "updated_at"])
            AuditLog.objects.create(
                workspace=monitor.workspace,
                actor_email=request.user.email,
                action="monitor.paused",
                target=monitor.name,
                ip_address=request.META.get("REMOTE_ADDR"),
                metadata={"monitor_id": str(monitor.id)},
            )
        return Response(MonitorSerializer(monitor, context={"request": request}).data)

    @action(detail=True, methods=["post"], url_path="resume")
    def resume(self, request, pk=None):
        """Resumes scheduled checks for this monitor and schedules an immediate baseline check."""
        monitor = self.get_object()
        membership = WorkspaceMember.objects.filter(
            workspace=monitor.workspace, user=request.user
        ).first()
        if not membership or membership.role == WorkspaceMember.Role.VIEWER:
            raise PermissionDenied("Viewer role cannot resume monitors.")

        now = timezone.now()
        monitor.is_active = True
        monitor.status = Monitor.Status.PENDING
        monitor.consecutive_failures = 0
        monitor.consecutive_successes = 0
        monitor.next_check_at = now
        monitor.save(
            update_fields=[
                "is_active",
                "status",
                "consecutive_failures",
                "consecutive_successes",
                "next_check_at",
                "updated_at",
            ]
        )
        AuditLog.objects.create(
            workspace=monitor.workspace,
            actor_email=request.user.email,
            action="monitor.resumed",
            target=monitor.name,
            ip_address=request.META.get("REMOTE_ADDR"),
            metadata={"monitor_id": str(monitor.id)},
        )
        return Response(MonitorSerializer(monitor, context={"request": request}).data)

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
            metadata={"monitor_id": str(monitor.id)},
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
        """Returns persisted check history rows for this monitor, including pre-baseline records."""
        monitor = self.get_object()
        try:
            limit = int(request.query_params.get("limit", 50))
        except (TypeError, ValueError):
            limit = 50
        limit = max(1, min(limit, 100))
        recent = monitor.checks.select_related("monitor").order_by("-checked_at")[:limit]
        return Response(MonitorCheckSerializer(recent, many=True).data)

    @action(detail=True, methods=["get"], url_path="config-history")
    def config_history(self, request, pk=None):
        """Returns sanitized configuration change events for this monitor (never exposes secrets)."""
        monitor = self.get_object()
        logs = (
            AuditLog.objects.filter(
                workspace=monitor.workspace,
                action__in=[
                    "monitor.created",
                    "monitor.updated",
                    "monitor.url_changed",
                    "monitor.paused",
                    "monitor.resumed",
                ],
                metadata__monitor_id=str(monitor.id),
            )
            .order_by("-created_at")[:30]
        )
        return Response(
            [
                {
                    "id": str(log.id),
                    "action": log.action,
                    "actor_email": log.actor_email,
                    "metadata": log.metadata,
                    "created_at": log.created_at.isoformat(),
                }
                for log in logs
            ]
        )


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

    def perform_update(self, serializer):
        incident = serializer.instance
        membership = WorkspaceMember.objects.filter(
            workspace=incident.workspace, user=self.request.user
        ).first()
        if not membership or membership.role not in IsWorkspaceAdminOrOwner.ALLOWED_ROLES:
            raise PermissionDenied("Only workspace Owners and Admins can modify incident visibility or status.")
        updated = serializer.save()
        if updated.status == Incident.Status.RESOLVED and updated.resolved_at is None:
            now = timezone.now()
            updated.resolved_at = now
            updated.duration_minutes = max(1, int((now - updated.started_at).total_seconds() // 60))
            updated.save(update_fields=["resolved_at", "duration_minutes"])
        AuditLog.objects.create(
            workspace=updated.workspace,
            actor_email=self.request.user.email,
            action="incident.updated",
            target=f"{updated.id}:{updated.status}:public={updated.is_public}",
            ip_address=self.request.META.get("REMOTE_ADDR"),
        )

    @action(
        detail=True,
        methods=["post"],
        url_path="updates",
        permission_classes=[permissions.IsAuthenticated, IsWorkspaceMember, IsWorkspaceAdminOrOwner],
    )
    def post_update(self, request, pk=None):
        """Posts a sanitized public or internal timeline update on an incident (Owner/Admin only)."""
        incident = self.get_object()
        membership = WorkspaceMember.objects.filter(
            workspace=incident.workspace, user=request.user
        ).first()
        if not membership or membership.role not in IsWorkspaceAdminOrOwner.ALLOWED_ROLES:
            raise PermissionDenied("Only workspace Owners and Admins can post incident updates.")

        new_status = str(request.data.get("status") or incident.status).strip().lower()
        valid_statuses = {c for c, _ in Incident.Status.choices}
        if new_status not in valid_statuses:
            return Response({"detail": "Invalid incident status."}, status=status.HTTP_400_BAD_REQUEST)

        message = redact_secrets(str(request.data.get("message") or "").strip())
        if not message:
            return Response({"detail": "Update message is required."}, status=status.HTTP_400_BAD_REQUEST)
        is_public_upd = bool(request.data.get("is_public", True))

        with transaction.atomic():
            upd = IncidentUpdate.objects.create(
                incident=incident,
                status=new_status,
                message=message[:1000],
                is_public=is_public_upd,
                created_by=request.user.full_name or request.user.email,
            )
            incident.status = new_status
            if "public_summary" in request.data:
                incident.public_summary = redact_secrets(str(request.data.get("public_summary") or ""))[:1000]
            if "is_public" in request.data and is_public_upd:
                incident.is_public = True
            if new_status == Incident.Status.RESOLVED:
                now = timezone.now()
                if incident.resolved_at is None:
                    incident.resolved_at = now
                incident.duration_minutes = max(1, int((incident.resolved_at - incident.started_at).total_seconds() // 60))
                if not incident.resolution_notes and is_public_upd:
                    incident.resolution_notes = message[:1000]
            incident.save()

            AuditLog.objects.create(
                workspace=incident.workspace,
                actor_email=request.user.email,
                action="incident.update_posted",
                target=f"{incident.id}:{new_status}:public={is_public_upd}",
                ip_address=request.META.get("REMOTE_ADDR"),
            )

        return Response(
            {
                "update": IncidentUpdateSerializer(upd).data,
                "incident": IncidentSerializer(incident).data,
            },
            status=status.HTTP_201_CREATED,
        )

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


notification_test_view.cls.throttle_scope = "notification_test"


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
    throttle_scope = None
    serializer_class = StatusPageSerializer
    permission_classes = [permissions.IsAuthenticated, IsWorkspaceMember]

    def get_permissions(self):
        if self.action in ("create", "update", "partial_update", "destroy", "publish", "unpublish"):
            return [permissions.IsAuthenticated(), IsWorkspaceMember(), IsWorkspaceAdminOrOwner()]
        return [permissions.IsAuthenticated(), IsWorkspaceMember()]

    def get_queryset(self):
        ws = _get_active_workspace(self.request)
        qs = StatusPage.objects.filter(workspace__members__user=self.request.user)
        if ws:
            qs = qs.filter(workspace=ws)
        return qs.prefetch_related("components__monitor").order_by("-updated_at", "-created_at")

    def perform_create(self, serializer):
        ws = _get_active_workspace(self.request)
        if not ws:
            raise ValidationError({"detail": "No accessible workspace found for this account."})
        membership = WorkspaceMember.objects.filter(workspace=ws, user=self.request.user).first()
        if not membership or membership.role not in IsWorkspaceAdminOrOwner.ALLOWED_ROLES:
            raise PermissionDenied("Only workspace Owners and Admins can create status pages.")
        current_count = StatusPage.objects.filter(workspace=ws).count()
        if current_count >= ws.status_page_limit:
            raise PermissionDenied(f"Plan status page limit ({ws.status_page_limit}) reached.")
        page = serializer.save(workspace=ws)
        AuditLog.objects.create(
            workspace=ws,
            actor_email=self.request.user.email,
            action="status_page.created",
            target=page.slug,
            ip_address=self.request.META.get("REMOTE_ADDR"),
        )

    def perform_update(self, serializer):
        page = serializer.instance
        membership = WorkspaceMember.objects.filter(workspace=page.workspace, user=self.request.user).first()
        if not membership or membership.role not in IsWorkspaceAdminOrOwner.ALLOWED_ROLES:
            raise PermissionDenied("Only workspace Owners and Admins can edit status pages.")
        updated = serializer.save()
        AuditLog.objects.create(
            workspace=updated.workspace,
            actor_email=self.request.user.email,
            action="status_page.updated",
            target=updated.slug,
            ip_address=self.request.META.get("REMOTE_ADDR"),
        )

    def perform_destroy(self, instance):
        membership = WorkspaceMember.objects.filter(workspace=instance.workspace, user=self.request.user).first()
        if not membership or membership.role not in IsWorkspaceAdminOrOwner.ALLOWED_ROLES:
            raise PermissionDenied("Only workspace Owners and Admins can delete status pages.")
        slug = instance.slug
        ws = instance.workspace
        instance.delete()
        AuditLog.objects.create(
            workspace=ws,
            actor_email=self.request.user.email,
            action="status_page.deleted",
            target=slug,
            ip_address=self.request.META.get("REMOTE_ADDR"),
        )

    @action(detail=True, methods=["post"], url_path="publish")
    def publish(self, request, pk=None):
        page = self.get_object()
        page.is_public = True
        page.save(update_fields=["is_public", "updated_at"])
        AuditLog.objects.create(
            workspace=page.workspace,
            actor_email=request.user.email,
            action="status_page.published",
            target=page.slug,
            ip_address=request.META.get("REMOTE_ADDR"),
        )
        return Response(StatusPageSerializer(page).data, status=status.HTTP_200_OK)

    @action(detail=True, methods=["post"], url_path="unpublish")
    def unpublish(self, request, pk=None):
        page = self.get_object()
        page.is_public = False
        page.save(update_fields=["is_public", "updated_at"])
        AuditLog.objects.create(
            workspace=page.workspace,
            actor_email=request.user.email,
            action="status_page.unpublished",
            target=page.slug,
            ip_address=request.META.get("REMOTE_ADDR"),
        )
        return Response(StatusPageSerializer(page).data, status=status.HTTP_200_OK)

    @action(detail=True, methods=["get"], url_path="preview")
    def preview(self, request, pk=None):
        """Returns the exact sanitized public payload for previewing before publishing."""
        page = self.get_object()
        return Response(build_public_status_payload(page), status=status.HTTP_200_OK)


class MaintenanceWindowViewSet(viewsets.ModelViewSet):
    throttle_scope = None
    serializer_class = MaintenanceWindowSerializer
    permission_classes = [permissions.IsAuthenticated, IsWorkspaceMember]

    def get_permissions(self):
        if self.action in ("create", "update", "partial_update", "destroy"):
            return [permissions.IsAuthenticated(), IsWorkspaceMember(), IsWorkspaceAdminOrOwner()]
        return [permissions.IsAuthenticated(), IsWorkspaceMember()]

    def get_queryset(self):
        ws = _get_active_workspace(self.request)
        qs = MaintenanceWindow.objects.filter(workspace__members__user=self.request.user)
        if ws:
            qs = qs.filter(workspace=ws)
        return qs.prefetch_related("affected_monitors").order_by("-starts_at")

    def _validate_monitors_in_workspace(self, ws: Workspace, monitors):
        for mon in monitors or []:
            if mon.workspace_id != ws.id:
                raise ValidationError({"affected_monitor_ids": "Monitors must belong to the active workspace."})

    def perform_create(self, serializer):
        ws = _get_active_workspace(self.request)
        if not ws:
            raise ValidationError({"detail": "No accessible workspace found."})
        membership = WorkspaceMember.objects.filter(workspace=ws, user=self.request.user).first()
        if not membership or membership.role not in IsWorkspaceAdminOrOwner.ALLOWED_ROLES:
            raise PermissionDenied("Only workspace Owners and Admins can schedule maintenance.")
        self._validate_monitors_in_workspace(ws, serializer.validated_data.get("affected_monitors"))
        mw = serializer.save(workspace=ws)
        AuditLog.objects.create(
            workspace=ws,
            actor_email=self.request.user.email,
            action="maintenance.created",
            target=mw.title[:200],
            ip_address=self.request.META.get("REMOTE_ADDR"),
        )

    def perform_update(self, serializer):
        mw = serializer.instance
        membership = WorkspaceMember.objects.filter(workspace=mw.workspace, user=self.request.user).first()
        if not membership or membership.role not in IsWorkspaceAdminOrOwner.ALLOWED_ROLES:
            raise PermissionDenied("Only workspace Owners and Admins can update maintenance.")
        self._validate_monitors_in_workspace(mw.workspace, serializer.validated_data.get("affected_monitors"))
        serializer.save()


@api_view(["GET"])
@authentication_classes([])
@permission_classes([permissions.AllowAny])
@throttle_classes([PublicStatusThrottle])
def public_status_page_view(request, slug: str):
    """
    Public unauthenticated endpoint returning strictly allowlisted availability data.
    Unpublished or unknown slugs always return 404.
    """
    page = (
        StatusPage.objects.filter(slug=str(slug).strip().lower(), is_public=True)
        .select_related("workspace")
        .prefetch_related("components__monitor")
        .first()
    )
    if not page:
        return Response({"detail": "Status page not found."}, status=status.HTTP_404_NOT_FOUND)
    payload = build_public_status_payload(page)
    resp = Response(payload, status=status.HTTP_200_OK)
    resp["Cache-Control"] = "public, max-age=15"
    return resp


@api_view(["GET"])
def analytics_overview_view(request):
    ws = _get_active_workspace(request)
    if not ws:
        return Response({"detail": "No active workspace."}, status=400)
    return Response(build_real_analytics_overview(ws), status=status.HTTP_200_OK)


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


ai_troubleshoot_view.cls.throttle_scope = "ai"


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
        job.monitor.refresh_from_db()
        if not job.monitor.is_active or job.monitor.status == Monitor.Status.PAUSED:
            now = timezone.now()
            job.status = MonitoringJob.JobStatus.COMPLETED
            job.last_error = "Skipped: monitor paused"
            job.completed_at = now
            job.save(update_fields=["status", "last_error", "completed_at"])
            return Response(
                {
                    "job_id": str(job.id),
                    "status": "skipped_paused",
                    "notifications_emitted": 0,
                }
            )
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


report_test_view.cls.throttle_scope = "notification_test"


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


def _parse_report_params(ws: Workspace, params) -> tuple[str, tuple[datetime, datetime], Monitor | None, bool, str]:
    report_type = str(params.get("report_type") or ReportRun.ReportType.MONTHLY).strip().lower()
    if report_type not in VALID_REPORT_TYPES:
        raise ValidationError({"report_type": f"Must be one of: {', '.join(sorted(VALID_REPORT_TYPES))}."})

    settings_obj = get_or_create_report_settings(ws)
    tz_name = settings_obj.timezone or "Asia/Kolkata"

    try:
        window_start, window_end = resolve_report_window(
            report_type=report_type,
            start_date_str=params.get("start_date"),
            end_date_str=params.get("end_date"),
            tz_name=tz_name,
        )
    except ValueError as exc:
        raise ValidationError({"date_range": str(exc)}) from exc

    monitor_obj = None
    monitor_id = str(params.get("monitor_id") or "").strip()
    if monitor_id:
        try:
            uuid.UUID(monitor_id)
        except ValueError as exc:
            raise ValidationError({"monitor_id": "Invalid monitor ID."}) from exc
        monitor_obj = Monitor.objects.filter(id=monitor_id, workspace=ws).first()
        if not monitor_obj:
            raise ValidationError({"monitor_id": "Monitor not found in the active workspace."})
    elif report_type == ReportRun.ReportType.MONITOR:
        raise ValidationError({"monitor_id": "Please select a monitor for an individual service report."})

    raw_ai = str(params.get("include_ai") or "").strip().lower()
    include_ai = raw_ai in ("1", "true", "yes")
    return report_type, (window_start, window_end), monitor_obj, include_ai, tz_name


@api_view(["GET"])
@permission_classes([permissions.IsAuthenticated, IsWorkspaceMember])
@throttle_classes([UserRateThrottle, ReportExportThrottle])
def report_preview_view(request):
    """Returns real workspace-scoped report data for interactive preview."""
    ws = _get_active_workspace(request)
    if not ws:
        return Response({"detail": "No accessible workspace."}, status=status.HTTP_400_BAD_REQUEST)

    report_type, (window_start, window_end), monitor_obj, include_ai, tz_name = _parse_report_params(
        ws, request.query_params
    )
    membership = WorkspaceMember.objects.filter(workspace=ws, user=request.user).first()
    can_manage = bool(membership and membership.role in IsWorkspaceAdminOrOwner.ALLOWED_ROLES)
    tg_chat, _src, _reason = resolve_telegram_recipient(ws)

    data = build_comprehensive_report_data(
        workspace=ws,
        report_type=report_type,
        window_start=window_start,
        window_end=window_end,
        monitor=monitor_obj,
        include_ai=include_ai,
        tz_name=tz_name,
    )
    return Response(
        {
            **data,
            "canManage": can_manage,
            "geminiConfigured": bool((getattr(settings, "GEMINI_API_KEY", "") or "").strip()),
            "telegramConfigured": bool(tg_chat),
        },
        status=status.HTTP_200_OK,
    )


@api_view(["GET"])
@permission_classes([permissions.IsAuthenticated, IsWorkspaceMember])
@throttle_classes([UserRateThrottle, ReportExportThrottle])
def report_export_pdf_view(request):
    """Streams a real branded A4 PDF report generated with ReportLab."""
    ws = _get_active_workspace(request)
    if not ws:
        return Response({"detail": "No accessible workspace."}, status=status.HTTP_400_BAD_REQUEST)

    report_type, (window_start, window_end), monitor_obj, include_ai, tz_name = _parse_report_params(
        ws, request.query_params
    )
    inline = str(request.query_params.get("inline") or "").strip().lower() in ("1", "true", "yes")

    data = build_comprehensive_report_data(
        workspace=ws,
        report_type=report_type,
        window_start=window_start,
        window_end=window_end,
        monitor=monitor_obj,
        include_ai=include_ai,
        tz_name=tz_name,
    )
    try:
        pdf_bytes = render_report_pdf(data)
    except ValueError as exc:
        return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

    now = timezone.now()
    filename = sanitize_report_filename(
        f"pulsewatch-{report_type}-{ws.slug}-{now.strftime('%Y%m%d')}", "pdf"
    )
    if not inline:
        ReportRun.objects.create(
            workspace=ws,
            monitor=monitor_obj,
            report_type=report_type,
            trigger_source=ReportRun.TriggerSource.EXPORT,
            export_format="pdf",
            requested_by=request.user.email,
            period_key=f"export:pdf:{report_type}:{now.strftime('%Y-%m-%d')}",
            idempotency_key=f"{ws.id}:export:pdf:{uuid.uuid4().hex[:12]}",
            window_start=window_start,
            window_end=window_end,
            status=ReportRun.RunStatus.SENT,
            stats_json=data["summary"],
            attempts=1,
            delivered_at=now,
        )
        AuditLog.objects.create(
            workspace=ws,
            actor_email=request.user.email,
            action="reports.exported_pdf",
            target=f"{report_type}:{filename}",
            ip_address=request.META.get("REMOTE_ADDR"),
        )

    disposition = "inline" if inline else "attachment"
    resp = HttpResponse(pdf_bytes, content_type="application/pdf")
    resp["Content-Disposition"] = f'{disposition}; filename="{filename}"'
    resp["X-Content-Type-Options"] = "nosniff"
    resp["Cache-Control"] = "no-store"
    return resp


@api_view(["GET"])
@permission_classes([permissions.IsAuthenticated, IsWorkspaceMember])
@throttle_classes([UserRateThrottle, ReportExportThrottle])
def report_export_csv_view(request):
    """Streams a formula-injection-safe CSV export for monitor summaries, checks, incidents, or SSL/domain."""
    ws = _get_active_workspace(request)
    if not ws:
        return Response({"detail": "No accessible workspace."}, status=status.HTTP_400_BAD_REQUEST)

    report_type, (window_start, window_end), monitor_obj, _include_ai, tz_name = _parse_report_params(
        ws, request.query_params
    )
    dataset = str(request.query_params.get("dataset") or "").strip().lower()
    if not dataset:
        if report_type == ReportRun.ReportType.INCIDENTS:
            dataset = "incidents"
        elif report_type == ReportRun.ReportType.SSL_DOMAIN:
            dataset = "ssl_domain"
        else:
            dataset = "summary"
    if dataset not in VALID_CSV_DATASETS:
        return Response(
            {"detail": f"dataset must be one of: {', '.join(sorted(VALID_CSV_DATASETS))}."},
            status=status.HTTP_400_BAD_REQUEST,
        )

    csv_text, row_count, truncated = render_report_csv(
        workspace=ws,
        window_start=window_start,
        window_end=window_end,
        dataset=dataset,
        monitor=monitor_obj,
        tz_name=tz_name,
    )
    now = timezone.now()
    filename = sanitize_report_filename(
        f"pulsewatch-{report_type}-{dataset}-{ws.slug}-{now.strftime('%Y%m%d')}", "csv"
    )
    ReportRun.objects.create(
        workspace=ws,
        monitor=monitor_obj,
        report_type=report_type,
        trigger_source=ReportRun.TriggerSource.EXPORT,
        export_format="csv",
        requested_by=request.user.email,
        period_key=f"export:csv:{dataset}:{now.strftime('%Y-%m-%d')}",
        idempotency_key=f"{ws.id}:export:csv:{uuid.uuid4().hex[:12]}",
        window_start=window_start,
        window_end=window_end,
        status=ReportRun.RunStatus.SENT,
        stats_json={"dataset": dataset, "rowCount": row_count, "truncated": truncated},
        attempts=1,
        delivered_at=now,
    )
    AuditLog.objects.create(
        workspace=ws,
        actor_email=request.user.email,
        action="reports.exported_csv",
        target=f"{dataset}:{row_count}",
        ip_address=request.META.get("REMOTE_ADDR"),
    )

    resp = HttpResponse(csv_text.encode("utf-8"), content_type="text/csv; charset=utf-8")
    resp["Content-Disposition"] = f'attachment; filename="{filename}"'
    resp["X-Content-Type-Options"] = "nosniff"
    resp["Cache-Control"] = "no-store"
    if truncated:
        resp["X-PulseWatch-Truncated"] = "true"
    return resp


@api_view(["POST"])
@permission_classes([permissions.IsAuthenticated, IsWorkspaceMember, IsWorkspaceAdminOrOwner])
@throttle_classes([UserRateThrottle, ReportTelegramThrottle])
def report_send_telegram_pdf_view(request):
    """Owner/Admin action: generates a branded PDF and delivers it via workspace-scoped Telegram bot."""
    ws = _get_active_workspace(request)
    if not ws:
        return Response({"detail": "No accessible workspace."}, status=status.HTTP_400_BAD_REQUEST)

    membership = WorkspaceMember.objects.filter(workspace=ws, user=request.user).first()
    if not membership or membership.role not in IsWorkspaceAdminOrOwner.ALLOWED_ROLES:
        raise PermissionDenied("Only workspace Owners and Admins can send PDF reports to Telegram.")

    report_type, (window_start, window_end), monitor_obj, include_ai, tz_name = _parse_report_params(
        ws, request.data
    )
    data = build_comprehensive_report_data(
        workspace=ws,
        report_type=report_type,
        window_start=window_start,
        window_end=window_end,
        monitor=monitor_obj,
        include_ai=include_ai,
        tz_name=tz_name,
    )
    now = timezone.now()
    filename = sanitize_report_filename(
        f"pulsewatch-{report_type}-{ws.slug}-{now.strftime('%Y%m%d')}", "pdf"
    )
    run = ReportRun.objects.create(
        workspace=ws,
        monitor=monitor_obj,
        report_type=report_type,
        trigger_source=ReportRun.TriggerSource.MANUAL_TELEGRAM,
        export_format="pdf",
        requested_by=request.user.email,
        period_key=f"tg-pdf:{report_type}:{now.strftime('%Y-%m-%d-%H%M%S')}",
        idempotency_key=f"{ws.id}:tg-pdf:{uuid.uuid4().hex[:12]}",
        window_start=window_start,
        window_end=window_end,
        status=ReportRun.RunStatus.PENDING,
        stats_json=data["summary"],
        attempts=1,
    )

    tg_chat, _src, reason = resolve_telegram_recipient(ws)
    if not tg_chat:
        run.status = ReportRun.RunStatus.SKIPPED
        run.delivery_error = redact_secrets(reason)[:300]
        run.save(update_fields=["status", "delivery_error"])
        return Response(
            {**ReportRunSerializer(run).data, "detail": run.delivery_error},
            status=status.HTTP_503_SERVICE_UNAVAILABLE,
        )

    try:
        pdf_bytes = render_report_pdf(data)
    except ValueError as exc:
        run.status = ReportRun.RunStatus.FAILED
        run.delivery_error = redact_secrets(str(exc))[:300]
        run.save(update_fields=["status", "delivery_error"])
        return Response({"detail": run.delivery_error}, status=status.HTTP_400_BAD_REQUEST)

    s = data["summary"]
    up_label = f"{s['uptimePercent']:.2f}%" if s.get("uptimePercent") is not None else "Unobserved"
    caption = (
        f"[PulseWatch AI · {data['workspaceName']}]\n"
        f"{data['title']}\n"
        f"Uptime: {up_label} · Coverage: {s['coveragePercent']:.1f}% · Checks: {s['totalChecks']}"
    )
    tg_result = send_telegram_document(pdf_bytes, filename=filename, caption=caption, chat_id=tg_chat)

    if tg_result.get("ok"):
        run.status = ReportRun.RunStatus.SENT
        run.delivered_at = timezone.now()
        run.delivery_error = ""
        run.save(update_fields=["status", "delivered_at", "delivery_error"])
        AuditLog.objects.create(
            workspace=ws,
            actor_email=request.user.email,
            action="reports.telegram_pdf_sent",
            target=f"{report_type}:{filename}",
            ip_address=request.META.get("REMOTE_ADDR"),
        )
        return Response(ReportRunSerializer(run).data, status=status.HTTP_200_OK)

    run.status = ReportRun.RunStatus.FAILED
    run.delivery_error = redact_secrets(tg_result.get("error") or "Telegram PDF delivery failed.")[:300]
    run.save(update_fields=["status", "delivery_error"])
    return Response(
        {**ReportRunSerializer(run).data, "detail": run.delivery_error},
        status=status.HTTP_502_BAD_GATEWAY,
    )


@api_view(["GET"])
@permission_classes([permissions.IsAuthenticated, IsWorkspaceMember])
def report_history_view(request):
    """Returns recent scheduled, exported, and Telegram PDF report history for the active workspace."""
    ws = _get_active_workspace(request)
    if not ws:
        return Response({"detail": "No accessible workspace."}, status=status.HTTP_400_BAD_REQUEST)
    runs = (
        ReportRun.objects.filter(workspace=ws)
        .select_related("monitor")
        .order_by("-created_at")[:40]
    )
    return Response(ReportRunSerializer(runs, many=True).data, status=status.HTTP_200_OK)
