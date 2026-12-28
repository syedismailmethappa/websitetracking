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
    SSLCertificate,
    StatusPage,
    StatusPageComponent,
    User,
    Workspace,
    WorkspaceMember,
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
        ]

    def get_hasCredential(self, obj):
        return hasattr(obj, "credential") and obj.credential is not None

    def validate_url(self, value):
        try:
            normalized, _ = validate_and_resolve_public_url(value)
            return normalized
        except SSRFValidationError as exc:
            raise serializers.ValidationError(str(exc))

    def validate_custom_headers(self, value):
        return sanitize_headers(value)

    def validate_timeout_seconds(self, value):
        if value < 2 or value > 30:
            raise serializers.ValidationError("Timeout must be between 2 and 30 seconds.")
        return value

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
    class Meta:
        model = Notification
        fields = ["id", "monitor", "notification_type", "channel", "title", "message", "is_read", "delivered", "created_at"]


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
