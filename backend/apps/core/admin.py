from django.contrib import admin

from .models import (
    AIUsageLog,
    AuditLog,
    DNSHistory,
    DNSRecord,
    Incident,
    IncidentUpdate,
    MaintenanceWindow,
    Monitor,
    MonitorCheck,
    MonitoringJob,
    Notification,
    NotificationChannel,
    SSLCertificate,
    StatusPage,
    StatusPageComponent,
    User,
    Workspace,
    WorkspaceMember,
)

for model in (
    User,
    Workspace,
    WorkspaceMember,
    Monitor,
    MonitorCheck,
    MonitoringJob,
    Incident,
    IncidentUpdate,
    NotificationChannel,
    Notification,
    SSLCertificate,
    DNSRecord,
    DNSHistory,
    StatusPage,
    StatusPageComponent,
    MaintenanceWindow,
    AIUsageLog,
    AuditLog,
):
    admin.site.register(model)
