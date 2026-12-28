import uuid

from django.contrib.auth.models import AbstractBaseUser, BaseUserManager, PermissionsMixin
from django.db import models
from django.db.models import Q
from django.utils import timezone


class UserManager(BaseUserManager):
    def create_user(self, email: str, password: str | None = None, **extra_fields):
        if not email:
            raise ValueError("Email address is required.")
        email = self.normalize_email(email).lower()
        user = self.model(email=email, **extra_fields)
        if password:
            user.set_password(password)
        else:
            user.set_unusable_password()
        user.save(using=self._db)
        return user

    def create_superuser(self, email: str, password: str | None = None, **extra_fields):
        extra_fields.setdefault("is_staff", True)
        extra_fields.setdefault("is_superuser", True)
        extra_fields.setdefault("email_verified", True)
        return self.create_user(email, password, **extra_fields)


class User(AbstractBaseUser, PermissionsMixin):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    email = models.EmailField(unique=True, db_index=True)
    full_name = models.CharField(max_length=150)
    email_verified = models.BooleanField(default=False)
    is_active = models.BooleanField(default=True)
    is_staff = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    USERNAME_FIELD = "email"
    REQUIRED_FIELDS = ["full_name"]
    objects = UserManager()

    class Meta:
        db_table = "pw_users"

    def __str__(self):
        return self.email


class Workspace(models.Model):
    class Plan(models.TextChoices):
        FREE = "free", "Free"
        PRO = "pro", "Pro"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    name = models.CharField(max_length=120)
    slug = models.SlugField(max_length=120, unique=True)
    plan = models.CharField(max_length=16, choices=Plan.choices, default=Plan.FREE)
    monitor_limit = models.PositiveIntegerField(default=10)
    status_page_limit = models.PositiveIntegerField(default=1)
    retention_days = models.PositiveIntegerField(default=7)
    ai_monthly_quota = models.PositiveIntegerField(default=20)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "pw_workspaces"

    def __str__(self):
        return self.name


class WorkspaceMember(models.Model):
    class Role(models.TextChoices):
        OWNER = "owner", "Owner"
        ADMIN = "admin", "Admin"
        MEMBER = "member", "Member"
        VIEWER = "viewer", "Viewer"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    workspace = models.ForeignKey(Workspace, on_delete=models.CASCADE, related_name="members")
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="memberships")
    role = models.CharField(max_length=16, choices=Role.choices, default=Role.MEMBER)
    joined_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "pw_workspace_members"
        unique_together = (("workspace", "user"),)
        indexes = [models.Index(fields=["workspace", "role"])]


class Monitor(models.Model):
    class Type(models.TextChoices):
        WEBSITE = "website", "Website"
        API = "api", "API"

    class Method(models.TextChoices):
        GET = "GET", "GET"
        HEAD = "HEAD", "HEAD"

    class Status(models.TextChoices):
        ONLINE = "online", "Online"
        OFFLINE = "offline", "Offline"
        DEGRADED = "degraded", "Degraded"
        PAUSED = "paused", "Paused"
        PENDING = "pending", "Pending"
        UNKNOWN = "unknown", "Unknown"

    INTERVAL_CHOICES = [(5, "5m"), (10, "10m"), (15, "15m"), (30, "30m"), (60, "60m")]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    workspace = models.ForeignKey(Workspace, on_delete=models.CASCADE, related_name="monitors")
    name = models.CharField(max_length=140)
    url = models.URLField(max_length=500)
    monitor_type = models.CharField(max_length=16, choices=Type.choices, default=Type.WEBSITE)
    http_method = models.CharField(max_length=8, choices=Method.choices, default=Method.GET)
    expected_status_codes = models.JSONField(default=list)
    timeout_seconds = models.PositiveSmallIntegerField(default=10)
    interval_minutes = models.PositiveSmallIntegerField(choices=INTERVAL_CHOICES, default=5)
    retry_threshold = models.PositiveSmallIntegerField(default=2)
    recovery_threshold = models.PositiveSmallIntegerField(default=2)
    response_threshold_ms = models.PositiveIntegerField(default=1000)
    tags = models.JSONField(default=list)
    custom_headers = models.JSONField(default=dict)
    json_assertions = models.JSONField(default=list)
    status = models.CharField(max_length=16, choices=Status.choices, default=Status.PENDING, db_index=True)
    consecutive_failures = models.PositiveSmallIntegerField(default=0)
    consecutive_successes = models.PositiveSmallIntegerField(default=0)
    notify_on_down = models.BooleanField(default=True)
    notify_on_recovery = models.BooleanField(default=True)
    notify_on_slow = models.BooleanField(default=True)
    last_checked_at = models.DateTimeField(null=True, blank=True, db_index=True)
    next_check_at = models.DateTimeField(default=timezone.now, db_index=True)
    last_status_code = models.PositiveSmallIntegerField(null=True, blank=True)
    last_response_ms = models.PositiveIntegerField(null=True, blank=True)
    last_error_class = models.CharField(max_length=160, blank=True, default="")
    last_json_preview = models.TextField(blank=True, default="")
    baseline_started_at = models.DateTimeField(null=True, blank=True, db_index=True)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "pw_monitors"
        indexes = [
            models.Index(fields=["workspace", "status"]),
            models.Index(fields=["is_active", "next_check_at"]),
        ]

    def __str__(self):
        return f"{self.name} ({self.url})"


class MonitorCredential(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    monitor = models.OneToOneField(Monitor, on_delete=models.CASCADE, related_name="credential")
    header_name = models.CharField(max_length=80, default="Authorization")
    encrypted_value = models.TextField()
    allowed_origin = models.CharField(max_length=255)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "pw_monitor_credentials"


class MonitorCheck(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    monitor = models.ForeignKey(Monitor, on_delete=models.CASCADE, related_name="checks")
    workspace = models.ForeignKey(Workspace, on_delete=models.CASCADE, related_name="checks")
    status = models.CharField(max_length=16, choices=Monitor.Status.choices)
    http_status = models.PositiveSmallIntegerField(null=True, blank=True)
    response_time_ms = models.PositiveIntegerField(null=True, blank=True)
    dns_ms = models.PositiveIntegerField(null=True, blank=True)
    tls_ms = models.PositiveIntegerField(null=True, blank=True)
    error_classification = models.CharField(max_length=160, blank=True, default="")
    target_url_snapshot = models.CharField(max_length=500, blank=True, default="")
    checked_at = models.DateTimeField(default=timezone.now, db_index=True)

    class Meta:
        db_table = "pw_monitor_checks"
        indexes = [
            models.Index(fields=["monitor", "-checked_at"]),
            models.Index(fields=["workspace", "-checked_at"]),
        ]


class MonitoringJob(models.Model):
    class JobStatus(models.TextChoices):
        QUEUED = "queued", "Queued"
        LEASED = "leased", "Leased"
        COMPLETED = "completed", "Completed"
        FAILED = "failed", "Failed"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    monitor = models.ForeignKey(Monitor, on_delete=models.CASCADE, related_name="jobs")
    idempotency_key = models.CharField(max_length=128, unique=True)
    status = models.CharField(max_length=16, choices=JobStatus.choices, default=JobStatus.QUEUED, db_index=True)
    worker_id = models.CharField(max_length=120, blank=True, default="")
    lease_expires_at = models.DateTimeField(null=True, blank=True, db_index=True)
    attempts = models.PositiveSmallIntegerField(default=0)
    last_error = models.TextField(blank=True, default="")
    scheduled_for = models.DateTimeField(default=timezone.now, db_index=True)
    created_at = models.DateTimeField(auto_now_add=True)
    completed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "pw_monitoring_jobs"
        indexes = [models.Index(fields=["status", "lease_expires_at"])]


class Incident(models.Model):
    class Status(models.TextChoices):
        INVESTIGATING = "investigating", "Investigating"
        IDENTIFIED = "identified", "Identified"
        MONITORING = "monitoring", "Monitoring"
        RESOLVED = "resolved", "Resolved"

    class Severity(models.TextChoices):
        CRITICAL = "critical", "Critical"
        MAJOR = "major", "Major"
        MINOR = "minor", "Minor"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    workspace = models.ForeignKey(Workspace, on_delete=models.CASCADE, related_name="incidents")
    monitor = models.ForeignKey(Monitor, on_delete=models.CASCADE, related_name="incidents")
    title = models.CharField(max_length=200)
    status = models.CharField(max_length=16, choices=Status.choices, default=Status.INVESTIGATING, db_index=True)
    severity = models.CharField(max_length=16, choices=Severity.choices, default=Severity.CRITICAL)
    error_details = models.TextField(blank=True, default="")
    resolution_notes = models.TextField(blank=True, default="")
    started_at = models.DateTimeField(default=timezone.now, db_index=True)
    resolved_at = models.DateTimeField(null=True, blank=True)
    duration_minutes = models.PositiveIntegerField(null=True, blank=True)
    is_public = models.BooleanField(default=True)
    public_summary = models.TextField(blank=True, default="")
    ai_analysis_json = models.JSONField(default=dict, blank=True)
    ai_analyzed_at = models.DateTimeField(null=True, blank=True)
    ai_analysis_status = models.CharField(max_length=16, blank=True, default="")

    class Meta:
        db_table = "pw_incidents"
        constraints = [
            models.UniqueConstraint(
                fields=["monitor"],
                condition=~Q(status="resolved"),
                name="unique_open_incident_per_monitor",
            )
        ]
        indexes = [models.Index(fields=["workspace", "status", "-started_at"])]


class IncidentUpdate(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    incident = models.ForeignKey(Incident, on_delete=models.CASCADE, related_name="updates")
    status = models.CharField(max_length=16, choices=Incident.Status.choices)
    message = models.TextField()
    is_public = models.BooleanField(default=True)
    created_by = models.CharField(max_length=150)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "pw_incident_updates"
        ordering = ["created_at"]


class NotificationChannel(models.Model):
    class ChannelType(models.TextChoices):
        EMAIL = "email", "Email (Gmail API)"
        TELEGRAM = "telegram", "Telegram"
        IN_APP = "in_app", "In-App"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    workspace = models.ForeignKey(Workspace, on_delete=models.CASCADE, related_name="notification_channels")
    channel_type = models.CharField(max_length=16, choices=ChannelType.choices)
    name = models.CharField(max_length=120)
    enabled = models.BooleanField(default=True)
    cooldown_minutes = models.PositiveSmallIntegerField(default=10)
    target_encrypted = models.TextField(blank=True, default="")
    last_tested_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "pw_notification_channels"
        unique_together = (("workspace", "channel_type"),)


class Notification(models.Model):
    class Type(models.TextChoices):
        DOWNTIME = "downtime", "Downtime"
        RECOVERY = "recovery", "Recovery"
        SSL_EXPIRY = "ssl_expiry", "SSL Expiry"
        DOMAIN_EXPIRY = "domain_expiry", "Domain Expiry"
        SLOW_RESPONSE = "slow_response", "Slow Response"
        SUMMARY = "summary", "Summary"

    class DeliveryStatus(models.TextChoices):
        PENDING = "pending", "Pending"
        SENT = "sent", "Sent"
        FAILED = "failed", "Failed"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    workspace = models.ForeignKey(Workspace, on_delete=models.CASCADE, related_name="notifications")
    monitor = models.ForeignKey(Monitor, on_delete=models.SET_NULL, null=True, blank=True)
    notification_type = models.CharField(max_length=20, choices=Type.choices)
    channel = models.CharField(max_length=16, choices=NotificationChannel.ChannelType.choices, default="in_app")
    title = models.CharField(max_length=180)
    message = models.TextField()
    dedupe_key = models.CharField(max_length=180, blank=True, default="", db_index=True)
    idempotency_key = models.CharField(max_length=200, null=True, blank=True, unique=True)
    is_read = models.BooleanField(default=False)
    delivery_status = models.CharField(
        max_length=16,
        choices=DeliveryStatus.choices,
        default=DeliveryStatus.PENDING,
        db_index=True,
    )
    delivered = models.BooleanField(default=False)
    delivery_error = models.TextField(blank=True, default="")
    attempts = models.PositiveSmallIntegerField(default=0)
    last_attempt_at = models.DateTimeField(null=True, blank=True)
    delivered_at = models.DateTimeField(null=True, blank=True)
    external_message_id = models.CharField(max_length=120, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        db_table = "pw_notifications"
        indexes = [
            models.Index(fields=["workspace", "-created_at"]),
            models.Index(fields=["workspace", "delivery_status"]),
        ]


class SSLCertificate(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    workspace = models.ForeignKey(Workspace, on_delete=models.CASCADE, related_name="ssl_certificates")
    monitor = models.OneToOneField(Monitor, on_delete=models.CASCADE, related_name="ssl_certificate")
    hostname = models.CharField(max_length=255)
    issuer = models.CharField(max_length=255, blank=True, default="")
    valid_from = models.DateTimeField(null=True, blank=True)
    valid_to = models.DateTimeField(null=True, blank=True)
    days_remaining = models.IntegerField(null=True, blank=True)
    hostname_match = models.BooleanField(default=False)
    tls_error = models.TextField(blank=True, default="")
    alert_threshold_triggered = models.PositiveSmallIntegerField(null=True, blank=True)
    last_scanned_at = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "pw_ssl_certificates"


class DomainExpiryRecord(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    workspace = models.ForeignKey(Workspace, on_delete=models.CASCADE, related_name="domain_expiry_records")
    monitor = models.ForeignKey(Monitor, on_delete=models.SET_NULL, null=True, blank=True, related_name="domain_expiry_records")
    domain = models.CharField(max_length=255, db_index=True)
    registrar = models.CharField(max_length=255, blank=True, default="")
    expiry_date = models.DateTimeField(null=True, blank=True)
    days_remaining = models.IntegerField(null=True, blank=True)
    alert_threshold_triggered = models.PositiveSmallIntegerField(null=True, blank=True)
    last_error = models.TextField(blank=True, default="")
    last_checked_at = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "pw_domain_expiry_records"
        unique_together = (("workspace", "domain"),)


class DNSRecord(models.Model):
    RECORD_TYPES = [("A", "A"), ("AAAA", "AAAA"), ("CNAME", "CNAME"), ("MX", "MX"), ("TXT", "TXT"), ("NS", "NS")]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    workspace = models.ForeignKey(Workspace, on_delete=models.CASCADE, related_name="dns_records")
    domain = models.CharField(max_length=255, db_index=True)
    record_type = models.CharField(max_length=8, choices=RECORD_TYPES)
    value = models.TextField()
    ttl = models.PositiveIntegerField(default=300)
    last_verified_at = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "pw_dns_records"
        indexes = [models.Index(fields=["workspace", "domain", "record_type"])]


class DNSHistory(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    workspace = models.ForeignKey(Workspace, on_delete=models.CASCADE, related_name="dns_history")
    domain = models.CharField(max_length=255)
    record_type = models.CharField(max_length=8, choices=DNSRecord.RECORD_TYPES)
    previous_value = models.TextField(null=True, blank=True)
    new_value = models.TextField()
    detected_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        db_table = "pw_dns_history"


class StatusPage(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    workspace = models.ForeignKey(Workspace, on_delete=models.CASCADE, related_name="status_pages")
    slug = models.SlugField(max_length=120, unique=True)
    title = models.CharField(max_length=150)
    description = models.TextField(blank=True, default="")
    logo_label = models.CharField(max_length=100, default="")
    logo_url = models.URLField(max_length=500, blank=True, default="")
    accent_color = models.CharField(max_length=7, default="#6366F1")
    brand_bg_color = models.CharField(max_length=7, blank=True, default="")
    theme = models.CharField(max_length=16, default="dark")
    is_public = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "pw_status_pages"


class StatusPageComponent(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    status_page = models.ForeignKey(StatusPage, on_delete=models.CASCADE, related_name="components")
    monitor = models.ForeignKey(Monitor, on_delete=models.CASCADE)
    display_name = models.CharField(max_length=120)
    description = models.CharField(max_length=255, blank=True, default="")
    group_name = models.CharField(max_length=80, blank=True, default="Core Services")
    sort_order = models.PositiveSmallIntegerField(default=0)
    is_visible = models.BooleanField(default=True)

    class Meta:
        db_table = "pw_status_page_components"
        ordering = ["sort_order"]
        constraints = [
            models.UniqueConstraint(
                fields=["status_page", "monitor"],
                name="unique_monitor_per_status_page",
            )
        ]


class MaintenanceWindow(models.Model):
    STATUS_CHOICES = [("scheduled", "Scheduled"), ("active", "Active"), ("completed", "Completed")]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    workspace = models.ForeignKey(Workspace, on_delete=models.CASCADE, related_name="maintenance_windows")
    title = models.CharField(max_length=180)
    description = models.TextField(blank=True, default="")
    affected_monitors = models.ManyToManyField(Monitor, blank=True)
    starts_at = models.DateTimeField()
    ends_at = models.DateTimeField()
    status = models.CharField(max_length=16, choices=STATUS_CHOICES, default="scheduled")
    is_public = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "pw_maintenance_windows"


class AIUsageLog(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    workspace = models.ForeignKey(Workspace, on_delete=models.CASCADE, related_name="ai_usage_logs")
    user = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True)
    cache_key = models.CharField(max_length=64, db_index=True)
    error_category = models.CharField(max_length=64)
    model_name = models.CharField(max_length=80, default="gemini-2.5-flash")
    cached = models.BooleanField(default=False)
    response_json = models.JSONField(default=dict)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        db_table = "pw_ai_usage_logs"


class AuditLog(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    workspace = models.ForeignKey(Workspace, on_delete=models.CASCADE, related_name="audit_logs", null=True, blank=True)
    actor_email = models.CharField(max_length=255)
    action = models.CharField(max_length=120, db_index=True)
    target = models.CharField(max_length=255)
    ip_address = models.GenericIPAddressField(null=True, blank=True)
    metadata = models.JSONField(default=dict)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        db_table = "pw_audit_logs"


class WorkspaceReportSettings(models.Model):
    workspace = models.OneToOneField(Workspace, on_delete=models.CASCADE, related_name="report_settings")
    daily_report_enabled = models.BooleanField(default=True)
    weekly_report_enabled = models.BooleanField(default=True)
    report_time = models.CharField(max_length=5, default="08:00")  # HH:MM (24-hour)
    timezone = models.CharField(max_length=64, default="Asia/Kolkata")
    weekly_day = models.PositiveSmallIntegerField(default=0)  # 0 = Monday .. 6 = Sunday
    ai_incident_analysis_enabled = models.BooleanField(default=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "pw_report_settings"


class ReportRun(models.Model):
    class ReportType(models.TextChoices):
        DAILY = "daily", "Daily"
        WEEKLY = "weekly", "Weekly"
        MONTHLY = "monthly", "Monthly"
        MONITOR = "monitor", "Individual Monitor"
        INCIDENTS = "incidents", "Incident History"
        SSL_DOMAIN = "ssl_domain", "SSL & Domain Expiry"
        CUSTOM = "custom", "Custom Date Range"

    class TriggerSource(models.TextChoices):
        SCHEDULED = "scheduled", "Scheduled"
        TEST = "test", "Test"
        EXPORT = "export", "Manual Export"
        MANUAL_TELEGRAM = "manual_telegram", "Manual Telegram PDF"

    class RunStatus(models.TextChoices):
        PENDING = "pending", "Pending"
        SENT = "sent", "Sent"
        FAILED = "failed", "Failed"
        SKIPPED = "skipped", "Skipped"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    workspace = models.ForeignKey(Workspace, on_delete=models.CASCADE, related_name="report_runs")
    monitor = models.ForeignKey(
        Monitor,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="report_runs",
    )
    report_type = models.CharField(max_length=24, choices=ReportType.choices)
    trigger_source = models.CharField(max_length=24, choices=TriggerSource.choices, default=TriggerSource.SCHEDULED)
    export_format = models.CharField(max_length=16, blank=True, default="")
    requested_by = models.CharField(max_length=150, blank=True, default="")
    period_key = models.CharField(max_length=80, db_index=True)
    idempotency_key = models.CharField(max_length=200, unique=True)
    window_start = models.DateTimeField()
    window_end = models.DateTimeField()
    status = models.CharField(max_length=16, choices=RunStatus.choices, default=RunStatus.PENDING, db_index=True)
    stats_json = models.JSONField(default=dict, blank=True)
    message_text = models.TextField(blank=True, default="")
    delivery_error = models.TextField(blank=True, default="")
    attempts = models.PositiveSmallIntegerField(default=0)
    notification = models.ForeignKey(
        Notification,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="report_runs",
    )
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)
    delivered_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "pw_report_runs"
        indexes = [
            models.Index(fields=["workspace", "-created_at"], name="pw_report_r_workspa_idx"),
            models.Index(fields=["report_type", "status"], name="pw_report_r_report__idx"),
        ]
