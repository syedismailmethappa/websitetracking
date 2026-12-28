from django.urls import include, path
from rest_framework.routers import DefaultRouter

from . import views

router = DefaultRouter()
router.register("monitors", views.MonitorViewSet, basename="monitor")
router.register("incidents", views.IncidentViewSet, basename="incident")
router.register("notifications", views.NotificationViewSet, basename="notification")
router.register("status-pages", views.StatusPageViewSet, basename="status-page")
router.register("maintenance-windows", views.MaintenanceWindowViewSet, basename="maintenance-window")

urlpatterns = [
    path("auth/register/", views.register_view),
    path("auth/login/", views.login_view),
    path("auth/refresh/", views.refresh_view),
    path("auth/logout/", views.logout_view),
    path("auth/me/", views.me_view),
    path("analytics/", views.analytics_overview_view),
    path("ai/troubleshoot/", views.ai_troubleshoot_view),
    path("audit-logs/", views.audit_logs_view),
    path("public/status/<slug:slug>/", views.public_status_page_view),
    path("notifications/status/", views.notifications_status_view),
    path("notifications/test/", views.notification_test_view),
    path("notifications/channels/<str:channel_type>/", views.notification_channel_update_view),
    path("notifications/report-settings/", views.report_settings_view),
    path("notifications/reports/", views.report_runs_list_view),
    path("notifications/reports/test/", views.report_test_view),
    path("reports/preview/", views.report_preview_view),
    path("reports/export/pdf/", views.report_export_pdf_view),
    path("reports/export/csv/", views.report_export_csv_view),
    path("reports/send-telegram/", views.report_send_telegram_pdf_view),
    path("reports/history/", views.report_history_view),
    path("automation/internal/queue-readiness/", views.automation_queue_readiness),
    path("automation/internal/claim-jobs/", views.automation_claim_jobs),
    path("automation/internal/execute-job/", views.automation_execute_job),
    path("automation/internal/run-reports/", views.automation_run_reports),
    path("", include(router.urls)),
]
