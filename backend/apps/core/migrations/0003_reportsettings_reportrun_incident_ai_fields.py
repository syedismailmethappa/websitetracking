# Generated additive migration for WorkspaceReportSettings, ReportRun, and Incident AI fields.

import django.db.models.deletion
import uuid
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("core", "0002_domainexpiryrecord_notification_attempts_and_more"),
    ]

    operations = [
        migrations.AddField(
            model_name="incident",
            name="ai_analysis_json",
            field=models.JSONField(blank=True, default=dict),
        ),
        migrations.AddField(
            model_name="incident",
            name="ai_analysis_status",
            field=models.CharField(blank=True, default="", max_length=16),
        ),
        migrations.AddField(
            model_name="incident",
            name="ai_analyzed_at",
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.CreateModel(
            name="WorkspaceReportSettings",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("daily_report_enabled", models.BooleanField(default=True)),
                ("weekly_report_enabled", models.BooleanField(default=True)),
                ("report_time", models.CharField(default="08:00", max_length=5)),
                ("timezone", models.CharField(default="Asia/Kolkata", max_length=64)),
                ("weekly_day", models.PositiveSmallIntegerField(default=0)),
                ("ai_incident_analysis_enabled", models.BooleanField(default=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                (
                    "workspace",
                    models.OneToOneField(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="report_settings",
                        to="core.workspace",
                    ),
                ),
            ],
            options={
                "db_table": "pw_report_settings",
            },
        ),
        migrations.CreateModel(
            name="ReportRun",
            fields=[
                ("id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                (
                    "report_type",
                    models.CharField(choices=[("daily", "Daily"), ("weekly", "Weekly")], max_length=16),
                ),
                (
                    "trigger_source",
                    models.CharField(
                        choices=[("scheduled", "Scheduled"), ("test", "Test")],
                        default="scheduled",
                        max_length=16,
                    ),
                ),
                ("period_key", models.CharField(db_index=True, max_length=64)),
                ("idempotency_key", models.CharField(max_length=200, unique=True)),
                ("window_start", models.DateTimeField()),
                ("window_end", models.DateTimeField()),
                (
                    "status",
                    models.CharField(
                        choices=[
                            ("pending", "Pending"),
                            ("sent", "Sent"),
                            ("failed", "Failed"),
                            ("skipped", "Skipped"),
                        ],
                        db_index=True,
                        default="pending",
                        max_length=16,
                    ),
                ),
                ("stats_json", models.JSONField(blank=True, default=dict)),
                ("message_text", models.TextField(blank=True, default="")),
                ("delivery_error", models.TextField(blank=True, default="")),
                ("attempts", models.PositiveSmallIntegerField(default=0)),
                ("created_at", models.DateTimeField(auto_now_add=True, db_index=True)),
                ("delivered_at", models.DateTimeField(blank=True, null=True)),
                (
                    "notification",
                    models.ForeignKey(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="report_runs",
                        to="core.notification",
                    ),
                ),
                (
                    "workspace",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="report_runs",
                        to="core.workspace",
                    ),
                ),
            ],
            options={
                "db_table": "pw_report_runs",
                "indexes": [
                    models.Index(fields=["workspace", "-created_at"], name="pw_report_r_workspa_idx"),
                    models.Index(fields=["report_type", "status"], name="pw_report_r_report__idx"),
                ],
            },
        ),
    ]
