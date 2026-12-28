from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("core", "0003_reportsettings_reportrun_incident_ai_fields"),
    ]

    operations = [
        migrations.AddField(
            model_name="incident",
            name="is_public",
            field=models.BooleanField(default=True),
        ),
        migrations.AddField(
            model_name="incident",
            name="public_summary",
            field=models.TextField(blank=True, default=""),
        ),
        migrations.AddField(
            model_name="incidentupdate",
            name="is_public",
            field=models.BooleanField(default=True),
        ),
        migrations.AddField(
            model_name="statuspage",
            name="accent_color",
            field=models.CharField(default="#6366F1", max_length=7),
        ),
        migrations.AddField(
            model_name="statuspage",
            name="brand_bg_color",
            field=models.CharField(blank=True, default="", max_length=7),
        ),
        migrations.AddField(
            model_name="statuspage",
            name="logo_url",
            field=models.URLField(blank=True, default="", max_length=500),
        ),
        migrations.AddField(
            model_name="statuspage",
            name="updated_at",
            field=models.DateTimeField(auto_now=True),
        ),
        migrations.AddField(
            model_name="statuspagecomponent",
            name="group_name",
            field=models.CharField(blank=True, default="Core Services", max_length=80),
        ),
        migrations.AddField(
            model_name="statuspagecomponent",
            name="is_visible",
            field=models.BooleanField(default=True),
        ),
        migrations.AddField(
            model_name="maintenancewindow",
            name="is_public",
            field=models.BooleanField(default=True),
        ),
        migrations.AddConstraint(
            model_name="statuspagecomponent",
            constraint=models.UniqueConstraint(
                fields=("status_page", "monitor"),
                name="unique_monitor_per_status_page",
            ),
        ),
    ]
