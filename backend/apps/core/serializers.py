from urllib.parse import urlparse

from rest_framework import serializers

from .models import (
    AuditLog,
    DNSHistory,
    DNSRecord,
    Incident,
    IncidentUpdate,
    MaintenanceWindow,
    Monitor,
    MonitorCheck,
    MonitorCredential,
    Notification,
    NotificationChannel,
    ReportRun,
    SSLCertificate,
    StatusPage,
    StatusPageComponent,
    User,
    Workspace,
    WorkspaceMember,
    WorkspaceReportSettings,
)
from .security import SSRFValidationError, encrypt_secret, redact_secrets, sanitize_headers, validate_and_resolve_public_url


class UserSerializer(serializers.ModelSerializer):
    fullName = serializers.CharField(source="full_name")
    emailVerified = serializers.BooleanField(source="email_verified")
    createdAt = serializers.DateTimeField(source="created_at")

    class Meta:
        model = User
        fields = ["id", "email", "fullName", "emailVerified", "createdAt"]


class WorkspaceSerializer(serializers.ModelSerializer):
    monitorLimit = serializers.IntegerField(source="monitor_limit", read_only=True)
    statusPageLimit = serializers.IntegerField(source="status_page_limit", read_only=True)
    retentionDays = serializers.IntegerField(source="retention_days", read_only=True)
    role = serializers.SerializerMethodField()

    class Meta:
        model = Workspace
        fields = ["id", "name", "slug", "plan", "role", "monitorLimit", "statusPageLimit", "retentionDays"]

    def get_role(self, obj):
        request = self.context.get("request")
        if request and request.user.is_authenticated:
            membership = WorkspaceMember.objects.filter(workspace=obj, user=request.user).first()
            return membership.role if membership else "viewer"
        return "viewer"


class MonitorSerializer(serializers.ModelSerializer):
    hasCredential = serializers.SerializerMethodField()
    credential_origin_mismatch = serializers.SerializerMethodField()
    historical_checks_count = serializers.SerializerMethodField()
    uptime_24h = serializers.SerializerMethodField()
    uptime_7d = serializers.SerializerMethodField()
    uptime_30d = serializers.SerializerMethodField()
    coverage_percent = serializers.SerializerMethodField()
    avg_response_ms = serializers.SerializerMethodField()
    credentialHeader = serializers.CharField(write_only=True, required=False, allow_blank=True)
    credentialValue = serializers.CharField(write_only=True, required=False, allow_blank=True)

    class Meta:
        model = Monitor
        fields = [
            "id",
            "workspace",
            "name",
            "url",
            "monitor_type",
            "http_method",
            "expected_status_codes",
            "timeout_seconds",
            "interval_minutes",
            "retry_threshold",
            "recovery_threshold",
            "response_threshold_ms",
            "tags",
            "custom_headers",
            "json_assertions",
            "status",
            "notify_on_down",
            "notify_on_recovery",
            "notify_on_slow",
            "last_checked_at",
            "last_status_code",
            "last_response_ms",
            "last_error_class",
            "last_json_preview",
            "baseline_started_at",
            "historical_checks_count",
            "is_active",
            "hasCredential",
            "credential_origin_mismatch",
            "uptime_24h",
            "uptime_7d",
            "uptime_30d",
            "coverage_percent",
            "avg_response_ms",
            "credentialHeader",
            "credentialValue",
            "created_at",
            "updated_at",
        ]
        read_only_fields = [
            "id",
            "workspace",
            "status",
            "last_checked_at",
            "last_status_code",
            "last_response_ms",
            "last_error_class",
            "last_json_preview",
            "baseline_started_at",
            "historical_checks_count",
            "credential_origin_mismatch",
            "uptime_24h",
            "uptime_7d",
            "uptime_30d",
            "coverage_percent",
            "avg_response_ms",
            "created_at",
            "updated_at",
        ]

    def get_hasCredential(self, obj):
        return hasattr(obj, "credential") and obj.credential is not None

    def get_credential_origin_mismatch(self, obj):
        if not hasattr(obj, "credential") or obj.credential is None:
            return False
        parsed = urlparse(obj.url or "")
        current_origin = f"{parsed.scheme}://{parsed.netloc}".lower()
        return (obj.credential.allowed_origin or "").strip().lower() != current_origin

    def get_historical_checks_count(self, obj):
        if not obj.baseline_started_at:
            return 0
        return obj.checks.filter(checked_at__lt=obj.baseline_started_at).count()

    def _stats_cache(self, obj):
        if not hasattr(self, "_monitor_stats"):
            self._monitor_stats = {}
        key = str(obj.id)
        if key not in self._monitor_stats:
            from django.db.models import Avg
            from .services import calculate_uptime_and_coverage

            s24 = calculate_uptime_and_coverage(obj, 24)
            s7 = calculate_uptime_and_coverage(obj, 24 * 7)
            s30 = calculate_uptime_and_coverage(obj, 24 * 30)
            avg_qs = obj.checks.all()
            if obj.baseline_started_at:
                avg_qs = avg_qs.filter(checked_at__gte=obj.baseline_started_at)
            avg_val = avg_qs.aggregate(avg=Avg("response_time_ms"))["avg"]
            self._monitor_stats[key] = {
                "uptime_24h": s24["uptime_percent"],
                "uptime_7d": s7["uptime_percent"],
                "uptime_30d": s30["uptime_percent"],
                "coverage_percent": s7["coverage_percent"],
                "avg_response_ms": round(avg_val) if avg_val is not None else obj.last_response_ms,
            }
        return self._monitor_stats[key]

    def get_uptime_24h(self, obj):
        return self._stats_cache(obj)["uptime_24h"]

    def get_uptime_7d(self, obj):
        return self._stats_cache(obj)["uptime_7d"]

    def get_uptime_30d(self, obj):
        return self._stats_cache(obj)["uptime_30d"]

    def get_coverage_percent(self, obj):
        return self._stats_cache(obj)["coverage_percent"]

    def get_avg_response_ms(self, obj):
        return self._stats_cache(obj)["avg_response_ms"]

    def validate_name(self, value):
        cleaned = str(value or "").strip()
        if not cleaned:
            raise serializers.ValidationError("Monitor name is required.")
        if len(cleaned) > 140:
            raise serializers.ValidationError("Monitor name must be 140 characters or fewer.")
        return cleaned

    def validate_interval_minutes(self, value):
        valid = {choice[0] for choice in Monitor.INTERVAL_CHOICES}
        if value not in valid:
            raise serializers.ValidationError("Interval must be one of 5, 10, 15, 30, or 60 minutes.")
        return value

    def validate_response_threshold_ms(self, value):
        if value < 100 or value > 30000:
            raise serializers.ValidationError("Slow response threshold must be between 100 and 30000 ms.")
        return value

    def validate_recovery_threshold(self, value):
        if value < 1 or value > 5:
            raise serializers.ValidationError("Recovery threshold must be between 1 and 5.")
        return value

    def validate_url(self, value):
        try:
            normalized, _ = validate_and_resolve_public_url(value)
            return normalized
        except SSRFValidationError as exc:
            raise serializers.ValidationError(str(exc))

    def validate_custom_headers(self, value):
        return sanitize_headers(value)

    def validate_expected_status_codes(self, value):
        if not isinstance(value, list) or len(value) == 0:
            raise serializers.ValidationError("Provide at least one expected HTTP status code (e.g. 200).")
        cleaned = []
        for code in value:
            try:
                num = int(code)
            except (TypeError, ValueError):
                raise serializers.ValidationError(f"Invalid HTTP status code: {code}")
            if num < 100 or num > 599:
                raise serializers.ValidationError(f"HTTP status code out of range: {num}")
            if num not in cleaned:
                cleaned.append(num)
        return cleaned

    def validate_timeout_seconds(self, value):
        if value < 2 or value > 30:
            raise serializers.ValidationError("Timeout must be between 2 and 30 seconds.")
        return value

    def validate_retry_threshold(self, value):
        if value < 1 or value > 5:
            raise serializers.ValidationError("Retry threshold must be between 1 and 5.")
        return value

    def validate_tags(self, value):
        if not isinstance(value, list):
            raise serializers.ValidationError("Tags must be a list of strings.")
        return [str(t).strip()[:40] for t in value if str(t).strip()][:15]

    def validate_json_assertions(self, value):
        if not isinstance(value, list):
            raise serializers.ValidationError("JSON assertions must be a list.")
        cleaned = []
        for item in value:
            if not isinstance(item, dict):
                continue
            field = str(item.get("field", "")).strip()[:120]
            if not field:
                continue
            cleaned.append({
                "field": field,
                "expectedValue": str(item.get("expectedValue", "")).strip()[:200] if item.get("expectedValue") is not None else "",
                "required": bool(item.get("required", True)),
            })
        return cleaned

    def to_representation(self, instance):
        data = super().to_representation(instance)
        data["last_json_preview"] = redact_secrets(data.get("last_json_preview") or "")
        return data

    def create(self, validated_data):
        cred_header = validated_data.pop("credentialHeader", "").strip()
        cred_value = validated_data.pop("credentialValue", "").strip()
        monitor = super().create(validated_data)
        if cred_value:
            parsed = urlparse(monitor.url)
            origin = f"{parsed.scheme}://{parsed.netloc}".lower()
            MonitorCredential.objects.update_or_create(
                monitor=monitor,
                defaults={
                    "header_name": cred_header or "Authorization",
                    "encrypted_value": encrypt_secret(cred_value),
                    "allowed_origin": origin,
                },
            )
        return monitor

    def update(self, instance, validated_data):
        # Never allow changing monitor_type (website vs api) on an existing monitor.
        validated_data.pop("monitor_type", None)
        cred_header = validated_data.pop("credentialHeader", "").strip()
        cred_value = validated_data.pop("credentialValue", "").strip()
        monitor = super().update(instance, validated_data)
        if cred_value:
            parsed = urlparse(monitor.url)
            origin = f"{parsed.scheme}://{parsed.netloc}".lower()
            MonitorCredential.objects.update_or_create(
                monitor=monitor,
                defaults={
                    "header_name": cred_header or "Authorization",
                    "encrypted_value": encrypt_secret(cred_value),
                    "allowed_origin": origin,
                },
            )
            self._credential_rotated = True
        return monitor


class MonitorCheckSerializer(serializers.ModelSerializer):
    is_pre_baseline = serializers.SerializerMethodField()

    class Meta:
        model = MonitorCheck
        fields = [
            "id",
            "monitor",
            "status",
            "http_status",
            "response_time_ms",
            "dns_ms",
            "tls_ms",
            "error_classification",
            "target_url_snapshot",
            "is_pre_baseline",
            "checked_at",
        ]

    def get_is_pre_baseline(self, obj):
        baseline = getattr(obj.monitor, "baseline_started_at", None)
        if not baseline:
            return False
        return obj.checked_at < baseline


class IncidentUpdateSerializer(serializers.ModelSerializer):
    class Meta:
        model = IncidentUpdate
        fields = ["id", "status", "message", "is_public", "created_by", "created_at"]
        read_only_fields = ["id", "created_by", "created_at"]


class IncidentSerializer(serializers.ModelSerializer):
    updates = IncidentUpdateSerializer(many=True, read_only=True)
    monitorName = serializers.CharField(source="monitor.name", read_only=True)

    class Meta:
        model = Incident
        fields = [
            "id",
            "monitor",
            "monitorName",
            "title",
            "status",
            "severity",
            "error_details",
            "public_summary",
            "is_public",
            "resolution_notes",
            "started_at",
            "resolved_at",
            "duration_minutes",
            "ai_analysis_json",
            "ai_analyzed_at",
            "ai_analysis_status",
            "updates",
        ]
        read_only_fields = [
            "id",
            "monitor",
            "monitorName",
            "started_at",
            "ai_analysis_json",
            "ai_analyzed_at",
            "ai_analysis_status",
            "updates",
        ]


class SSLCertificateSerializer(serializers.ModelSerializer):
    class Meta:
        model = SSLCertificate
        fields = "__all__"


class DNSRecordSerializer(serializers.ModelSerializer):
    class Meta:
        model = DNSRecord
        fields = "__all__"


class DNSHistorySerializer(serializers.ModelSerializer):
    class Meta:
        model = DNSHistory
        fields = "__all__"


class NotificationChannelSerializer(serializers.ModelSerializer):
    class Meta:
        model = NotificationChannel
        fields = ["id", "channel_type", "name", "enabled", "cooldown_minutes", "last_tested_at"]


class NotificationSerializer(serializers.ModelSerializer):
    monitorName = serializers.CharField(source="monitor.name", read_only=True, default=None)

    class Meta:
        model = Notification
        fields = [
            "id",
            "monitor",
            "monitorName",
            "notification_type",
            "channel",
            "title",
            "message",
            "is_read",
            "delivery_status",
            "delivered",
            "delivery_error",
            "attempts",
            "last_attempt_at",
            "delivered_at",
            "created_at",
        ]
        read_only_fields = fields

    def to_representation(self, instance):
        data = super().to_representation(instance)
        data["message"] = redact_secrets(data.get("message") or "")
        data["delivery_error"] = redact_secrets(data.get("delivery_error") or "")
        return data


class StatusPageComponentSerializer(serializers.ModelSerializer):
    monitor_id = serializers.UUIDField(source="monitor.id", read_only=True)
    monitor_name = serializers.CharField(source="monitor.name", read_only=True)
    status = serializers.CharField(source="monitor.status", read_only=True)

    class Meta:
        model = StatusPageComponent
        fields = [
            "id",
            "monitor_id",
            "monitor_name",
            "display_name",
            "description",
            "group_name",
            "sort_order",
            "is_visible",
            "status",
        ]


class StatusPageComponentWriteSerializer(serializers.Serializer):
    monitor_id = serializers.UUIDField()
    display_name = serializers.CharField(max_length=120)
    description = serializers.CharField(max_length=255, required=False, allow_blank=True, default="")
    group_name = serializers.CharField(max_length=80, required=False, allow_blank=True, default="Core Services")
    sort_order = serializers.IntegerField(min_value=0, max_value=999, required=False, default=0)
    is_visible = serializers.BooleanField(required=False, default=True)


def _validate_hex_color(value: str, allow_blank: bool = False) -> str:
    raw = str(value or "").strip()
    if not raw:
        if allow_blank:
            return ""
        raise serializers.ValidationError("Enter a valid 6-digit hex color (e.g. #6366F1).")
    if len(raw) != 7 or not raw.startswith("#"):
        raise serializers.ValidationError("Color must be a 6-digit hex code (e.g. #6366F1).")
    try:
        int(raw[1:], 16)
    except ValueError:
        raise serializers.ValidationError("Color must be a valid hex code (e.g. #6366F1).")
    return raw.upper()


def _validate_safe_logo_url(value: str) -> str:
    raw = str(value or "").strip()
    if not raw:
        return ""
    parsed = urlparse(raw)
    if parsed.scheme.lower() not in ("http", "https") or not parsed.netloc:
        raise serializers.ValidationError("Logo URL must start with https:// or http://.")
    return raw


class StatusPageSerializer(serializers.ModelSerializer):
    components = StatusPageComponentSerializer(many=True, read_only=True)
    component_configs = StatusPageComponentWriteSerializer(many=True, write_only=True, required=False)

    class Meta:
        model = StatusPage
        fields = [
            "id",
            "slug",
            "title",
            "description",
            "logo_label",
            "logo_url",
            "accent_color",
            "brand_bg_color",
            "theme",
            "is_public",
            "components",
            "component_configs",
            "created_at",
            "updated_at",
        ]
        read_only_fields = ["id", "created_at", "updated_at", "components"]

    def validate_slug(self, value: str) -> str:
        import re

        cleaned = str(value or "").strip().lower()
        if not re.fullmatch(r"[a-z0-9][a-z0-9-]{1,100}[a-z0-9]?", cleaned):
            raise serializers.ValidationError(
                "Slug must be 2–102 chars using lowercase letters, numbers, and hyphens only."
            )
        qs = StatusPage.objects.filter(slug=cleaned)
        if self.instance is not None:
            qs = qs.exclude(id=self.instance.id)
        if qs.exists():
            raise serializers.ValidationError("This public URL slug is already taken.")
        return cleaned

    def validate_theme(self, value: str) -> str:
        cleaned = str(value or "dark").strip().lower()
        if cleaned not in ("dark", "light", "system"):
            raise serializers.ValidationError("Theme must be 'dark', 'light', or 'system'.")
        return cleaned

    def validate_accent_color(self, value: str) -> str:
        return _validate_hex_color(value, allow_blank=False)

    def validate_brand_bg_color(self, value: str) -> str:
        return _validate_hex_color(value, allow_blank=True)

    def validate_logo_url(self, value: str) -> str:
        return _validate_safe_logo_url(value)

    def _sync_components(self, page: StatusPage, configs: list[dict]) -> None:
        workspace = page.workspace
        seen_monitors = set()
        valid_monitors = {
            str(m.id): m for m in Monitor.objects.filter(workspace=workspace)
        }
        to_create = []
        for idx, cfg in enumerate(configs):
            mon_id = str(cfg["monitor_id"])
            if mon_id not in valid_monitors:
                raise serializers.ValidationError(
                    {"component_configs": "One or more selected monitors do not belong to this workspace."}
                )
            if mon_id in seen_monitors:
                continue
            seen_monitors.add(mon_id)
            to_create.append(
                StatusPageComponent(
                    status_page=page,
                    monitor=valid_monitors[mon_id],
                    display_name=str(cfg["display_name"]).strip()[:120] or valid_monitors[mon_id].name[:120],
                    description=str(cfg.get("description") or "").strip()[:255],
                    group_name=str(cfg.get("group_name") or "Core Services").strip()[:80] or "Core Services",
                    sort_order=int(cfg.get("sort_order", idx)),
                    is_visible=bool(cfg.get("is_visible", True)),
                )
            )
        page.components.all().delete()
        if to_create:
            StatusPageComponent.objects.bulk_create(to_create)

    def create(self, validated_data):
        configs = validated_data.pop("component_configs", None)
        page = super().create(validated_data)
        if configs is not None:
            self._sync_components(page, configs)
        return page

    def update(self, instance, validated_data):
        configs = validated_data.pop("component_configs", None)
        page = super().update(instance, validated_data)
        if configs is not None:
            self._sync_components(page, configs)
        return page


class MaintenanceWindowSerializer(serializers.ModelSerializer):
    affected_monitor_ids = serializers.PrimaryKeyRelatedField(
        many=True,
        queryset=Monitor.objects.all(),
        source="affected_monitors",
        required=False,
    )

    class Meta:
        model = MaintenanceWindow
        fields = [
            "id",
            "title",
            "description",
            "starts_at",
            "ends_at",
            "status",
            "is_public",
            "affected_monitor_ids",
            "created_at",
        ]
        read_only_fields = ["id", "created_at"]

    def validate(self, attrs):
        starts_at = attrs.get("starts_at", getattr(self.instance, "starts_at", None))
        ends_at = attrs.get("ends_at", getattr(self.instance, "ends_at", None))
        if starts_at and ends_at and ends_at <= starts_at:
            raise serializers.ValidationError({"ends_at": "End time must be after start time."})
        return attrs


class AuditLogSerializer(serializers.ModelSerializer):
    class Meta:
        model = AuditLog
        fields = ["id", "actor_email", "action", "target", "ip_address", "created_at"]


class WorkspaceReportSettingsSerializer(serializers.ModelSerializer):
    class Meta:
        model = WorkspaceReportSettings
        fields = [
            "daily_report_enabled",
            "weekly_report_enabled",
            "report_time",
            "timezone",
            "weekly_day",
            "ai_incident_analysis_enabled",
            "updated_at",
        ]
        read_only_fields = ["updated_at"]

    def validate_report_time(self, value: str) -> str:
        raw = str(value or "").strip()
        parts = raw.split(":")
        if len(parts) != 2:
            raise serializers.ValidationError("Use HH:MM 24-hour format (e.g. 08:00).")
        try:
            hour = int(parts[0])
            minute = int(parts[1])
        except ValueError:
            raise serializers.ValidationError("Use HH:MM 24-hour format (e.g. 08:00).")
        if hour < 0 or hour > 23 or minute < 0 or minute > 59:
            raise serializers.ValidationError("Report time must be between 00:00 and 23:59.")
        return f"{hour:02d}:{minute:02d}"

    def validate_timezone(self, value: str) -> str:
        from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

        tz_name = str(value or "").strip()
        try:
            ZoneInfo(tz_name)
        except (ZoneInfoNotFoundError, ValueError):
            raise serializers.ValidationError(f"Invalid timezone: {tz_name}")
        return tz_name

    def validate_weekly_day(self, value: int) -> int:
        if value < 0 or value > 6:
            raise serializers.ValidationError("weekly_day must be between 0 (Monday) and 6 (Sunday).")
        return value


class ReportRunSerializer(serializers.ModelSerializer):
    monitor_name = serializers.CharField(source="monitor.name", read_only=True, default=None)

    class Meta:
        model = ReportRun
        fields = [
            "id",
            "report_type",
            "trigger_source",
            "export_format",
            "requested_by",
            "monitor",
            "monitor_name",
            "period_key",
            "window_start",
            "window_end",
            "status",
            "stats_json",
            "delivery_error",
            "attempts",
            "created_at",
            "delivered_at",
        ]
        read_only_fields = fields

    def to_representation(self, instance):
        data = super().to_representation(instance)
        data["delivery_error"] = redact_secrets(data.get("delivery_error") or "")
        return data
