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
            "is_active",
            "hasCredential",
            "uptime_24h",
            "uptime_7d",
            "uptime_30d",
            "coverage_percent",
            "avg_response_ms",
            "credentialHeader",
            "credentialValue",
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
            "uptime_24h",
            "uptime_7d",
            "uptime_30d",
            "coverage_percent",
            "avg_response_ms",
        ]

    def get_hasCredential(self, obj):
        return hasattr(obj, "credential") and obj.credential is not None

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
            avg_val = obj.checks.aggregate(avg=Avg("response_time_ms"))["avg"]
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


class MonitorCheckSerializer(serializers.ModelSerializer):
    class Meta:
        model = MonitorCheck
        fields = ["id", "monitor", "status", "http_status", "response_time_ms", "dns_ms", "tls_ms", "error_classification", "checked_at"]


class IncidentUpdateSerializer(serializers.ModelSerializer):
    class Meta:
        model = IncidentUpdate
        fields = ["id", "status", "message", "created_by", "created_at"]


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
            "resolution_notes",
            "started_at",
            "resolved_at",
            "duration_minutes",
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
    status = serializers.CharField(source="monitor.status", read_only=True)

    class Meta:
        model = StatusPageComponent
        fields = ["id", "display_name", "description", "status", "sort_order"]


class StatusPageSerializer(serializers.ModelSerializer):
    components = StatusPageComponentSerializer(many=True, read_only=True)

    class Meta:
        model = StatusPage
        fields = ["id", "slug", "title", "description", "logo_label", "theme", "is_public", "components"]


class MaintenanceWindowSerializer(serializers.ModelSerializer):
    class Meta:
        model = MaintenanceWindow
        fields = ["id", "title", "description", "starts_at", "ends_at", "status"]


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
    class Meta:
        model = ReportRun
        fields = [
            "id",
            "report_type",
            "trigger_source",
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
