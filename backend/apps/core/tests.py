from datetime import timedelta
from unittest.mock import patch

from django.conf import settings
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient
from rest_framework.throttling import ScopedRateThrottle, UserRateThrottle
from rest_framework_simplejwt.tokens import AccessToken, RefreshToken

from apps.core.models import (
    AuditLog,
    Incident,
    IncidentUpdate,
    Monitor,
    MonitorCheck,
    MonitoringJob,
    Notification,
    User,
    Workspace,
    WorkspaceMember,
)
from apps.core.security import (
    SSRFValidationError,
    decrypt_secret,
    encrypt_secret,
    is_ip_public_and_safe,
    redact_secrets,
    sanitize_headers,
    validate_and_resolve_public_url,
)
from apps.core.services import (
    calculate_uptime_and_coverage,
    emit_notification,
    execute_monitor_check,
    update_monitor_state_and_incidents,
    validate_json_assertions,
)


class SSRFSecurityTests(TestCase):
    def test_blocks_private_loopback_link_local_and_metadata_ips(self):
        blocked_ips = [
            "127.0.0.1",
            "10.0.0.5",
            "172.16.0.10",
            "192.168.1.1",
            "169.254.169.254",
            "100.64.0.1",
            "::1",
            "::ffff:127.0.0.1",
        ]
        for ip in blocked_ips:
            self.assertFalse(is_ip_public_and_safe(ip), f"Should block {ip}")

    def test_allows_public_ip(self):
        self.assertTrue(is_ip_public_and_safe("93.184.216.34"))
        self.assertTrue(is_ip_public_and_safe("2606:2800:220:1:248:1893:25c8:1946"))

    def test_blocks_invalid_scheme_localhost_and_dangerous_ports(self):
        for bad_url in [
            "file:///etc/passwd",
            "ftp://example.com/file",
            "http://localhost:8000/admin",
            "http://169.254.169.254/latest/meta-data/",
            "http://93.184.216.34:5432/",
            "http://metadata.google.internal/",
        ]:
            with self.assertRaises(SSRFValidationError):
                validate_and_resolve_public_url(bad_url)

    def test_header_sanitization_and_secret_redaction(self):
        cleaned = sanitize_headers({"Host": "evil.com", "Accept": "application/json", "X-Bad": "a\nb"})
        self.assertNotIn("Host", cleaned)
        self.assertNotIn("X-Bad", cleaned)
        self.assertEqual(cleaned["Accept"], "application/json")

        raw = '{"status":"ok","token":"super-secret-value","authorization":"Bearer abc.def.ghi"}'
        redacted = redact_secrets(raw)
        self.assertNotIn("super-secret-value", redacted)
        self.assertNotIn("abc.def.ghi", redacted)
        self.assertIn("[REDACTED]", redacted)

    def test_credential_encryption_roundtrip(self):
        ciphertext = encrypt_secret("Bearer test-token-123")
        self.assertNotIn("test-token-123", ciphertext)
        self.assertEqual(decrypt_secret(ciphertext), "Bearer test-token-123")


class WorkspaceIsolationAndPlanLimitTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.user_a = User.objects.create_user(email="alice@example.com", password="StrongPassword123!", full_name="Alice")
        self.user_b = User.objects.create_user(email="bob@example.com", password="StrongPassword123!", full_name="Bob")

        self.ws_a = Workspace.objects.create(name="WS A", slug="ws-a", monitor_limit=1)
        self.ws_b = Workspace.objects.create(name="WS B", slug="ws-b", monitor_limit=10)
        WorkspaceMember.objects.create(workspace=self.ws_a, user=self.user_a, role=WorkspaceMember.Role.OWNER)
        WorkspaceMember.objects.create(workspace=self.ws_b, user=self.user_b, role=WorkspaceMember.Role.OWNER)

        self.mon_a = Monitor.objects.create(workspace=self.ws_a, name="Alice Site", url="https://93.184.216.34")
        self.mon_b = Monitor.objects.create(workspace=self.ws_b, name="Bob Site", url="https://93.184.216.34")

    def test_workspace_isolation_blocks_cross_tenant_read(self):
        self.client.force_authenticate(user=self.user_a)
        res = self.client.get("/api/v1/monitors/")
        self.assertEqual(res.status_code, 200)
        names = [m["name"] for m in res.json()]
        self.assertIn("Alice Site", names)
        self.assertNotIn("Bob Site", names)

    def test_plan_monitor_limit_enforced_server_side(self):
        self.client.force_authenticate(user=self.user_a)
        with patch("apps.core.serializers.validate_and_resolve_public_url", return_value=("https://example.com", ["93.184.216.34"])):
            res = self.client.post(
                "/api/v1/monitors/",
                {"name": "Second Site", "url": "https://example.com", "http_method": "GET"},
                HTTP_X_WORKSPACE_ID=str(self.ws_a.id),
                format="json",
            )
        self.assertEqual(res.status_code, 403)

    def test_create_monitor_persists_in_workspace(self):
        self.client.force_authenticate(user=self.user_b)
        with patch("apps.core.serializers.validate_and_resolve_public_url", return_value=("https://example.org/health", ["93.184.216.34"])):
            res = self.client.post(
                "/api/v1/monitors/",
                {
                    "name": "Example Org Health",
                    "url": "https://example.org/health",
                    "monitor_type": "website",
                    "http_method": "GET",
                    "expected_status_codes": [200],
                    "timeout_seconds": 10,
                    "interval_minutes": 5,
                    "retry_threshold": 2,
                    "tags": ["prod"],
                },
                HTTP_X_WORKSPACE_ID=str(self.ws_b.id),
                format="json",
            )
        self.assertEqual(res.status_code, 201)
        data = res.json()
        self.assertEqual(data["name"], "Example Org Health")
        self.assertTrue(Monitor.objects.filter(id=data["id"], workspace=self.ws_b).exists())

    def test_run_check_persists_real_check_and_updates_monitor(self):
        self.client.force_authenticate(user=self.user_b)

        def fake_execute(mon):
            chk = MonitorCheck.objects.create(
                monitor=mon,
                workspace=mon.workspace,
                status=Monitor.Status.ONLINE,
                http_status=200,
                response_time_ms=142,
                dns_ms=12,
            )
            update_monitor_state_and_incidents(mon, chk)
            return chk

        with patch("apps.core.views.execute_monitor_check", side_effect=fake_execute):
            res = self.client.post(
                f"/api/v1/monitors/{self.mon_b.id}/run-check/",
                HTTP_X_WORKSPACE_ID=str(self.ws_b.id),
            )
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["check"]["http_status"], 200)
        self.assertEqual(body["check"]["response_time_ms"], 142)
        self.assertEqual(body["monitor"]["last_status_code"], 200)
        self.assertEqual(body["monitor"]["status"], "online")

        # Persisted check is returned by /checks/
        hist_res = self.client.get(
            f"/api/v1/monitors/{self.mon_b.id}/checks/",
            HTTP_X_WORKSPACE_ID=str(self.ws_b.id),
        )
        self.assertEqual(hist_res.status_code, 200)
        self.assertEqual(len(hist_res.json()), 1)

    def test_run_check_enforces_workspace_isolation_and_viewer_role(self):
        # Cross-workspace denied
        self.client.force_authenticate(user=self.user_a)
        res = self.client.post(
            f"/api/v1/monitors/{self.mon_b.id}/run-check/",
            HTTP_X_WORKSPACE_ID=str(self.ws_a.id),
        )
        self.assertEqual(res.status_code, 404)

        # Viewer role denied
        viewer = User.objects.create_user(email="viewer@example.com", password="StrongPassword123!", full_name="Viewer")
        WorkspaceMember.objects.create(workspace=self.ws_b, user=viewer, role=WorkspaceMember.Role.VIEWER)
        self.client.force_authenticate(user=viewer)
        res_viewer = self.client.post(
            f"/api/v1/monitors/{self.mon_b.id}/run-check/",
            HTTP_X_WORKSPACE_ID=str(self.ws_b.id),
        )
        self.assertEqual(res_viewer.status_code, 403)



class MonitoringLogicTests(TestCase):
    def setUp(self):
        self.ws = Workspace.objects.create(name="Ops", slug="ops")
        self.mon = Monitor.objects.create(
            workspace=self.ws,
            name="Core API",
            url="https://93.184.216.34/health",
            monitor_type=Monitor.Type.API,
            retry_threshold=2,
            recovery_threshold=2,
            interval_minutes=5,
        )

    def test_json_assertions_validation(self):
        ok, err = validate_json_assertions('{"status":"healthy","db":{"ok":true}}', [{"field": "status", "expectedValue": "healthy"}])
        self.assertTrue(ok)
        self.assertEqual(err, "")

        ok2, err2 = validate_json_assertions('{"status":"error"}', [{"field": "status", "expectedValue": "healthy"}])
        self.assertFalse(ok2)
        self.assertIn("mismatch", err2)

    def test_incident_deduplication_and_auto_recovery(self):
        # First failure should not open incident (threshold=2)
        chk1 = MonitorCheck.objects.create(monitor=self.mon, workspace=self.ws, status=Monitor.Status.OFFLINE, http_status=502, error_classification="HTTP 502")
        update_monitor_state_and_incidents(self.mon, chk1)
        self.assertEqual(Incident.objects.count(), 0)

        # Second and third failure open only ONE incident
        for _ in range(2):
            chk = MonitorCheck.objects.create(monitor=self.mon, workspace=self.ws, status=Monitor.Status.OFFLINE, http_status=502, error_classification="HTTP 502")
            update_monitor_state_and_incidents(self.mon, chk)
        self.assertEqual(Incident.objects.filter(monitor=self.mon).exclude(status=Incident.Status.RESOLVED).count(), 1)

        # Two consecutive successes auto-resolve the incident
        for _ in range(2):
            ok_chk = MonitorCheck.objects.create(monitor=self.mon, workspace=self.ws, status=Monitor.Status.ONLINE, http_status=200, response_time_ms=150)
            update_monitor_state_and_incidents(self.mon, ok_chk)
        self.assertEqual(Incident.objects.filter(monitor=self.mon, status=Incident.Status.RESOLVED).count(), 1)

    def test_notification_cooldown_deduplicates(self):
        n1 = emit_notification(self.mon, Notification.Type.DOWNTIME, "Down", "HTTP 502", dedupe_key="same-key", cooldown_minutes=10)
        n2 = emit_notification(self.mon, Notification.Type.DOWNTIME, "Down", "HTTP 502", dedupe_key="same-key", cooldown_minutes=10)
        self.assertIsNotNone(n1)
        self.assertIsNone(n2)

    def test_uptime_excludes_unobserved_time_and_reports_coverage(self):
        empty = calculate_uptime_and_coverage(self.mon, window_hours=1)
        self.assertIsNone(empty["uptime_percent"])
        self.assertEqual(empty["coverage_percent"], 0.0)

        MonitorCheck.objects.create(monitor=self.mon, workspace=self.ws, status=Monitor.Status.ONLINE, checked_at=timezone.now())
        MonitorCheck.objects.create(monitor=self.mon, workspace=self.ws, status=Monitor.Status.OFFLINE, checked_at=timezone.now() - timedelta(minutes=5))
        res = calculate_uptime_and_coverage(self.mon, window_hours=1)
        self.assertEqual(res["uptime_percent"], 50.0)
        self.assertGreater(res["coverage_percent"], 0.0)

    def test_scheduler_token_required(self):
        client = APIClient()
        res = client.get("/api/v1/automation/internal/queue-readiness/")
        self.assertIn(res.status_code, (401, 403))

    def test_monitoring_job_idempotency(self):
        MonitoringJob.objects.create(monitor=self.mon, idempotency_key="unique-job-1")
        with self.assertRaises(Exception):
            MonitoringJob.objects.create(monitor=self.mon, idempotency_key="unique-job-1")


class JWTAuthenticationFlowTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.user = User.objects.create_user(
            email="jwt-user@example.com",
            password="StrongPassword123!",
            full_name="JWT User",
        )
        self.other_user = User.objects.create_user(
            email="other-user@example.com",
            password="StrongPassword123!",
            full_name="Other User",
        )
        self.ws_primary = Workspace.objects.create(name="Primary WS", slug="primary-ws", monitor_limit=10)
        self.ws_secondary = Workspace.objects.create(name="Secondary WS", slug="secondary-ws", monitor_limit=10)
        self.ws_foreign = Workspace.objects.create(name="Foreign WS", slug="foreign-ws", monitor_limit=10)

        WorkspaceMember.objects.create(
            workspace=self.ws_primary, user=self.user, role=WorkspaceMember.Role.OWNER
        )
        WorkspaceMember.objects.create(
            workspace=self.ws_secondary, user=self.user, role=WorkspaceMember.Role.OWNER
        )
        WorkspaceMember.objects.create(
            workspace=self.ws_foreign, user=self.other_user, role=WorkspaceMember.Role.OWNER
        )

        Monitor.objects.create(workspace=self.ws_primary, name="Primary Monitor", url="https://93.184.216.34")
        Monitor.objects.create(workspace=self.ws_secondary, name="Secondary Monitor", url="https://93.184.216.34")
        Monitor.objects.create(workspace=self.ws_foreign, name="Foreign Monitor", url="https://93.184.216.34")

    def _make_expired_access_token(self) -> str:
        token = AccessToken.for_user(self.user)
        token.set_exp(from_time=timezone.now() - timedelta(hours=2), lifetime=timedelta(minutes=15))
        return str(token)

    def _make_expired_refresh_token(self) -> str:
        token = RefreshToken.for_user(self.user)
        token.set_exp(from_time=timezone.now() - timedelta(days=10), lifetime=timedelta(days=7))
        return str(token)

    def test_health_endpoint_is_public_even_with_invalid_credentials(self):
        self.client.cookies[settings.JWT_ACCESS_COOKIE] = self._make_expired_access_token()
        res = self.client.get("/api/health/", HTTP_AUTHORIZATION="Bearer totally-invalid-token")
        self.assertEqual(res.status_code, 200)
        self.assertIn(res.json()["status"], ("ok", "degraded"))

    def test_login_sets_httponly_cookies_and_replaces_stale_credentials(self):
        self.client.cookies[settings.JWT_ACCESS_COOKIE] = "stale.invalid.access"
        self.client.cookies[settings.JWT_REFRESH_COOKIE] = "stale.invalid.refresh"

        res = self.client.post(
            "/api/v1/auth/login/",
            {"email": "jwt-user@example.com", "password": "StrongPassword123!"},
            HTTP_AUTHORIZATION="Bearer stale-token",
            format="json",
        )
        self.assertEqual(res.status_code, 200)
        self.assertIn(settings.JWT_ACCESS_COOKIE, res.cookies)
        self.assertIn(settings.JWT_REFRESH_COOKIE, res.cookies)

        access_cookie = res.cookies[settings.JWT_ACCESS_COOKIE]
        refresh_cookie = res.cookies[settings.JWT_REFRESH_COOKIE]
        self.assertTrue(access_cookie["httponly"])
        self.assertTrue(refresh_cookie["httponly"])
        self.assertEqual(access_cookie["path"], "/")
        self.assertEqual(refresh_cookie["path"], "/")
        self.assertNotEqual(access_cookie.value, "stale.invalid.access")
        self.assertNotEqual(refresh_cookie.value, "stale.invalid.refresh")

        body = res.json()
        self.assertEqual(body["user"]["email"], "jwt-user@example.com")
        self.assertEqual(len(body["workspaces"]), 2)

    def test_protected_endpoints_reject_missing_invalid_and_expired_tokens(self):
        for endpoint in ("/api/v1/auth/me/", "/api/v1/monitors/"):
            # Missing cookie
            self.client.cookies.clear()
            self.assertEqual(self.client.get(endpoint).status_code, 401)

            # Malformed cookie
            self.client.cookies[settings.JWT_ACCESS_COOKIE] = "not-a-valid-jwt"
            self.assertEqual(self.client.get(endpoint).status_code, 401)

            # Expired access cookie
            self.client.cookies[settings.JWT_ACCESS_COOKIE] = self._make_expired_access_token()
            self.assertEqual(self.client.get(endpoint).status_code, 401)

            # Refresh token mistakenly used as access cookie
            self.client.cookies[settings.JWT_ACCESS_COOKIE] = str(RefreshToken.for_user(self.user))
            self.assertEqual(self.client.get(endpoint).status_code, 401)

    def test_refresh_rotates_cookies_independently_of_expired_access_token(self):
        expired_access = self._make_expired_access_token()
        valid_refresh = str(RefreshToken.for_user(self.user))

        self.client.cookies[settings.JWT_ACCESS_COOKIE] = expired_access
        self.client.cookies[settings.JWT_REFRESH_COOKIE] = valid_refresh

        # Initial protected call returns 401 because access token expired
        first_res = self.client.get("/api/v1/monitors/")
        self.assertEqual(first_res.status_code, 401)

        # Refresh succeeds even while expired access cookie & stale Authorization header are present
        refresh_res = self.client.post(
            "/api/v1/auth/refresh/",
            HTTP_AUTHORIZATION=f"Bearer {expired_access}",
        )
        self.assertEqual(refresh_res.status_code, 200)
        new_access = refresh_res.cookies[settings.JWT_ACCESS_COOKIE].value
        new_refresh = refresh_res.cookies[settings.JWT_REFRESH_COOKIE].value
        self.assertTrue(new_access)
        self.assertTrue(new_refresh)
        self.assertNotEqual(new_access, expired_access)

        # Retry protected call with rotated cookies succeeds
        self.client.cookies[settings.JWT_ACCESS_COOKIE] = new_access
        self.client.cookies[settings.JWT_REFRESH_COOKIE] = new_refresh
        retry_res = self.client.get("/api/v1/monitors/", HTTP_X_WORKSPACE_ID=str(self.ws_primary.id))
        self.assertEqual(retry_res.status_code, 200)
        self.assertEqual([m["name"] for m in retry_res.json()], ["Primary Monitor"])

    def test_refresh_rejects_access_token_invalid_or_expired_and_clears_cookies(self):
        bad_refresh_values = [
            "",
            "corrupted-token",
            str(AccessToken.for_user(self.user)),
            self._make_expired_refresh_token(),
        ]
        for bad_val in bad_refresh_values:
            self.client.cookies.clear()
            if bad_val:
                self.client.cookies[settings.JWT_REFRESH_COOKIE] = bad_val
            self.client.cookies[settings.JWT_ACCESS_COOKIE] = self._make_expired_access_token()

            res = self.client.post("/api/v1/auth/refresh/")
            self.assertEqual(res.status_code, 401)
            self.assertEqual(res.cookies[settings.JWT_ACCESS_COOKIE].value, "")
            self.assertEqual(str(res.cookies[settings.JWT_ACCESS_COOKIE]["max-age"]), "0")
            self.assertEqual(res.cookies[settings.JWT_REFRESH_COOKIE].value, "")
            self.assertEqual(str(res.cookies[settings.JWT_REFRESH_COOKIE]["max-age"]), "0")

    def test_logout_clears_cookies_even_when_expired(self):
        self.client.cookies[settings.JWT_ACCESS_COOKIE] = self._make_expired_access_token()
        self.client.cookies[settings.JWT_REFRESH_COOKIE] = self._make_expired_refresh_token()
        res = self.client.post("/api/v1/auth/logout/")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.cookies[settings.JWT_ACCESS_COOKIE].value, "")
        self.assertEqual(str(res.cookies[settings.JWT_ACCESS_COOKIE]["max-age"]), "0")
        self.assertEqual(res.cookies[settings.JWT_REFRESH_COOKIE].value, "")
        self.assertEqual(str(res.cookies[settings.JWT_REFRESH_COOKIE]["max-age"]), "0")

    def test_workspace_selection_and_isolation_with_jwt_cookie(self):
        login_res = self.client.post(
            "/api/v1/auth/login/",
            {"email": "jwt-user@example.com", "password": "StrongPassword123!"},
            format="json",
        )
        self.assertEqual(login_res.status_code, 200)

        # Select primary workspace
        res_primary = self.client.get("/api/v1/monitors/", HTTP_X_WORKSPACE_ID=str(self.ws_primary.id))
        self.assertEqual(res_primary.status_code, 200)
        self.assertEqual([m["name"] for m in res_primary.json()], ["Primary Monitor"])

        # Select secondary workspace
        res_secondary = self.client.get("/api/v1/monitors/", HTTP_X_WORKSPACE_ID=str(self.ws_secondary.id))
        self.assertEqual(res_secondary.status_code, 200)
        self.assertEqual([m["name"] for m in res_secondary.json()], ["Secondary Monitor"])

        # Foreign workspace ID never exposes foreign monitors
        # Foreign workspace access must be explicitly denied.
        res_foreign = self.client.get(
            "/api/v1/monitors/",
            HTTP_X_WORKSPACE_ID=str(self.ws_foreign.id),
        )
        self.assertEqual(res_foreign.status_code, 403)
        self.assertNotIn("Foreign Monitor", res_foreign.content.decode())

        # Malformed workspace ID must be denied safely.
        res_bad = self.client.get("/api/v1/monitors/", HTTP_X_WORKSPACE_ID="not-a-valid-uuid")
        self.assertEqual(res_bad.status_code, 403)
        self.assertNotIn("Foreign Monitor", res_bad.content.decode())

    def test_cors_allow_headers_and_monitor_throttling_preserved(self):
        allow_headers = {h.lower() for h in settings.CORS_ALLOW_HEADERS}
        self.assertIn("x-workspace-id", allow_headers)
        self.assertIn("x-requested-with", allow_headers)

        from apps.core.views import MonitorViewSet

        self.assertIn(
            "rest_framework.throttling.UserRateThrottle",
            settings.REST_FRAMEWORK["DEFAULT_THROTTLE_CLASSES"],
        )
        run_check_throttles = MonitorViewSet.run_check.kwargs.get("throttle_classes", [])
        self.assertIn(UserRateThrottle, run_check_throttles)
        self.assertIn(ScopedRateThrottle, run_check_throttles)
        self.assertEqual(MonitorViewSet.run_check.kwargs.get("throttle_scope"), "run_check")


class TelegramNotificationSystemTests(TestCase):
    FAKE_TOKEN = "999888777:AAFakeTestTokenDoNotUseInProd12345"
    FAKE_CHAT_ID = "-1009998887776"

    def setUp(self):
        self.client = APIClient()
        self.owner = User.objects.create_user(
            email="tg-owner@example.com",
            password="StrongPassword123!",
            full_name="Owner User",
        )
        self.admin = User.objects.create_user(
            email="tg-admin@example.com",
            password="StrongPassword123!",
            full_name="Admin User",
        )
        self.member = User.objects.create_user(
            email="tg-member@example.com",
            password="StrongPassword123!",
            full_name="Member User",
        )
        self.viewer = User.objects.create_user(
            email="tg-viewer@example.com",
            password="StrongPassword123!",
            full_name="Viewer User",
        )

        self.ws_a = Workspace.objects.create(name="Workspace Alpha", slug="ws-alpha", monitor_limit=10)
        WorkspaceMember.objects.create(workspace=self.ws_a, user=self.owner, role=WorkspaceMember.Role.OWNER)
        WorkspaceMember.objects.create(workspace=self.ws_a, user=self.admin, role=WorkspaceMember.Role.ADMIN)
        WorkspaceMember.objects.create(workspace=self.ws_a, user=self.member, role=WorkspaceMember.Role.MEMBER)
        WorkspaceMember.objects.create(workspace=self.ws_a, user=self.viewer, role=WorkspaceMember.Role.VIEWER)

        self.monitor = Monitor.objects.create(
            workspace=self.ws_a,
            name="Alpha API",
            url="https://example.com/health",
            monitor_type=Monitor.Type.API,
            retry_threshold=1,
            recovery_threshold=1,
            response_threshold_ms=500,
        )

    def _mock_tg_response(self, status_code=200, ok=True, message_id=42, description=""):
        from unittest.mock import MagicMock

        resp = MagicMock()
        resp.status_code = status_code
        payload = {"ok": ok}
        if ok:
            payload["result"] = {"message_id": message_id}
        else:
            payload["description"] = description or "Bad Request"
        resp.json.return_value = payload
        return resp

    def test_status_reports_real_config_and_never_exposes_secrets(self):
        from django.test import override_settings

        self.client.force_authenticate(user=self.owner)
        with override_settings(
            TELEGRAM_BOT_TOKEN=self.FAKE_TOKEN,
            TELEGRAM_DEFAULT_CHAT_ID="",
            TELEGRAM_DEFAULT_WORKSPACE_ID="",
        ):
            health = self.client.get("/api/health/")
            self.assertEqual(health.status_code, 200)
            self.assertFalse(health.json()["telegram_configured"])
            self.assertNotIn(self.FAKE_TOKEN, str(health.json()))

            st = self.client.get("/api/v1/notifications/status/", HTTP_X_WORKSPACE_ID=str(self.ws_a.id))
            self.assertEqual(st.status_code, 200)
            tg = next(c for c in st.json()["channels"] if c["channel_type"] == "telegram")
            self.assertFalse(tg["configured"])
            self.assertNotIn(self.FAKE_TOKEN, str(st.json()))

        with override_settings(
            TELEGRAM_BOT_TOKEN=self.FAKE_TOKEN,
            TELEGRAM_DEFAULT_CHAT_ID=self.FAKE_CHAT_ID,
            TELEGRAM_DEFAULT_WORKSPACE_ID="",
        ):
            health = self.client.get("/api/health/")
            self.assertTrue(health.json()["telegram_configured"])
            st = self.client.get("/api/v1/notifications/status/", HTTP_X_WORKSPACE_ID=str(self.ws_a.id))
            raw = str(st.json())
            self.assertNotIn(self.FAKE_TOKEN, raw)
            self.assertNotIn(self.FAKE_CHAT_ID, raw)
            tg = next(c for c in st.json()["channels"] if c["channel_type"] == "telegram")
            self.assertTrue(tg["configured"])
            self.assertEqual(tg["source"], "server_default")

    def test_test_endpoint_sends_telegram_message_and_records_sent_state(self):
        from django.test import override_settings

        self.client.force_authenticate(user=self.owner)
        with override_settings(
            TELEGRAM_BOT_TOKEN=self.FAKE_TOKEN,
            TELEGRAM_DEFAULT_CHAT_ID=self.FAKE_CHAT_ID,
            TELEGRAM_DEFAULT_WORKSPACE_ID="",
        ):
            with patch("apps.core.services.httpx.post", return_value=self._mock_tg_response(200, True, 999)) as mock_post:
                res = self.client.post(
                    "/api/v1/notifications/test/",
                    {"channel": "telegram"},
                    HTTP_X_WORKSPACE_ID=str(self.ws_a.id),
                    format="json",
                )
            self.assertEqual(res.status_code, 200)
            mock_post.assert_called_once()
            body = res.json()
            self.assertEqual(body["delivery_status"], "sent")
            self.assertTrue(body["delivered"])
            self.assertEqual(body["attempts"], 1)
            self.assertNotIn(self.FAKE_TOKEN, str(body))
            self.assertNotIn(self.FAKE_CHAT_ID, str(body))
            self.assertTrue(
                Notification.objects.filter(
                    id=body["id"],
                    workspace=self.ws_a,
                    channel="telegram",
                    delivery_status=Notification.DeliveryStatus.SENT,
                    external_message_id="999",
                ).exists()
            )

    def test_test_endpoint_records_failed_state_and_sanitizes_token_on_error(self):
        from django.test import override_settings

        self.client.force_authenticate(user=self.admin)
        with override_settings(
            TELEGRAM_BOT_TOKEN=self.FAKE_TOKEN,
            TELEGRAM_DEFAULT_CHAT_ID=self.FAKE_CHAT_ID,
            TELEGRAM_DEFAULT_WORKSPACE_ID="",
        ):
            leaked_desc = f"Bad request for bot{self.FAKE_TOKEN} chat {self.FAKE_CHAT_ID}"
            with patch(
                "apps.core.services.httpx.post",
                return_value=self._mock_tg_response(400, False, description=leaked_desc),
            ):
                res = self.client.post(
                    "/api/v1/notifications/test/",
                    {"channel": "telegram"},
                    HTTP_X_WORKSPACE_ID=str(self.ws_a.id),
                    format="json",
                )
            self.assertEqual(res.status_code, 502)
            body = res.json()
            self.assertEqual(body["delivery_status"], "failed")
            self.assertFalse(body["delivered"])
            self.assertNotIn(self.FAKE_TOKEN, str(body))
            self.assertNotIn(self.FAKE_CHAT_ID, str(body))

    def test_test_endpoint_returns_503_when_unconfigured(self):
        from django.test import override_settings

        self.client.force_authenticate(user=self.owner)
        with override_settings(TELEGRAM_BOT_TOKEN="", TELEGRAM_DEFAULT_CHAT_ID=""):
            res = self.client.post(
                "/api/v1/notifications/test/",
                {"channel": "telegram"},
                HTTP_X_WORKSPACE_ID=str(self.ws_a.id),
                format="json",
            )
            self.assertEqual(res.status_code, 503)
            self.assertFalse(res.json()["delivered"])

    def test_rbac_blocks_member_and_viewer_from_test_and_retry(self):
        from django.test import override_settings

        notif = Notification.objects.create(
            workspace=self.ws_a,
            notification_type=Notification.Type.DOWNTIME,
            channel="telegram",
            title="Down",
            message="HTTP 502",
            delivery_status=Notification.DeliveryStatus.FAILED,
            delivered=False,
        )
        with override_settings(
            TELEGRAM_BOT_TOKEN=self.FAKE_TOKEN,
            TELEGRAM_DEFAULT_CHAT_ID=self.FAKE_CHAT_ID,
            TELEGRAM_DEFAULT_WORKSPACE_ID="",
        ):
            for non_admin in (self.member, self.viewer):
                self.client.force_authenticate(user=non_admin)
                test_res = self.client.post(
                    "/api/v1/notifications/test/",
                    {"channel": "telegram"},
                    HTTP_X_WORKSPACE_ID=str(self.ws_a.id),
                    format="json",
                )
                self.assertEqual(test_res.status_code, 403)

                retry_res = self.client.post(
                    f"/api/v1/notifications/{notif.id}/retry/",
                    HTTP_X_WORKSPACE_ID=str(self.ws_a.id),
                )
                self.assertEqual(retry_res.status_code, 403)

            # Unauthenticated rejected with 401
            self.client.force_authenticate(user=None)
            self.assertEqual(self.client.post("/api/v1/notifications/test/", {"channel": "telegram"}).status_code, 401)

    def test_default_telegram_recipient_does_not_leak_to_other_workspaces(self):
        from django.test import override_settings

        ws_b = Workspace.objects.create(name="Workspace Beta", slug="ws-beta", monitor_limit=10)
        other_owner = User.objects.create_user(
            email="beta-owner@example.com",
            password="StrongPassword123!",
            full_name="Beta Owner",
        )
        WorkspaceMember.objects.create(workspace=ws_b, user=other_owner, role=WorkspaceMember.Role.OWNER)
        mon_b = Monitor.objects.create(
            workspace=ws_b,
            name="Beta API",
            url="https://beta.example.com/health",
            retry_threshold=1,
        )

        # With default pinned to ws_a, ws_b must NOT receive default Telegram alerts
        with override_settings(
            TELEGRAM_BOT_TOKEN=self.FAKE_TOKEN,
            TELEGRAM_DEFAULT_CHAT_ID=self.FAKE_CHAT_ID,
            TELEGRAM_DEFAULT_WORKSPACE_ID=str(self.ws_a.id),
        ):
            with patch("apps.core.services.httpx.post", return_value=self._mock_tg_response(200, True, 111)) as mock_post:
                emit_notification(
                    monitor=mon_b,
                    ntype=Notification.Type.DOWNTIME,
                    title="Beta Down",
                    message="HTTP 500",
                    dedupe_key="down:beta-1",
                    idempotent_once=True,
                )
                mock_post.assert_not_called()

            self.client.force_authenticate(user=other_owner)
            st_b = self.client.get("/api/v1/notifications/status/", HTTP_X_WORKSPACE_ID=str(ws_b.id))
            tg_b = next(c for c in st_b.json()["channels"] if c["channel_type"] == "telegram")
            self.assertFalse(tg_b["configured"])

            # Configuring a workspace-specific encrypted chat ID routes ONLY ws_b events there
            upd = self.client.patch(
                "/api/v1/notifications/channels/telegram/",
                {"chat_id": "-1002223334445", "enabled": True},
                HTTP_X_WORKSPACE_ID=str(ws_b.id),
                format="json",
            )
            self.assertEqual(upd.status_code, 200)
            self.assertTrue(upd.json()["configured"])
            self.assertEqual(upd.json()["source"], "workspace")
            self.assertNotIn("-1002223334445", str(upd.json()))

            with patch("apps.core.services.httpx.post", return_value=self._mock_tg_response(200, True, 222)) as mock_post:
                emit_notification(
                    monitor=mon_b,
                    ntype=Notification.Type.DOWNTIME,
                    title="Beta Down 2",
                    message="HTTP 503",
                    dedupe_key="down:beta-2",
                    idempotent_once=True,
                )
                mock_post.assert_called_once()
                sent_json = mock_post.call_args.kwargs["json"]
                self.assertEqual(sent_json["chat_id"], "-1002223334445")

    def test_automatic_telegram_alerts_for_all_five_event_types_with_dedup(self):
        from django.test import override_settings
        from apps.core.services import check_domain_expiry, inspect_ssl_certificate

        with override_settings(
            TELEGRAM_BOT_TOKEN=self.FAKE_TOKEN,
            TELEGRAM_DEFAULT_CHAT_ID=self.FAKE_CHAT_ID,
            TELEGRAM_DEFAULT_WORKSPACE_ID="",
        ):
            with patch("apps.core.services.httpx.post", return_value=self._mock_tg_response(200, True, 501)) as mock_post:
                # 1. Downtime (repeated checks on same open incident send only once)
                for _ in range(2):
                    chk = MonitorCheck.objects.create(
                        monitor=self.monitor,
                        workspace=self.ws_a,
                        status=Monitor.Status.OFFLINE,
                        http_status=502,
                        error_classification="HTTP 502",
                    )
                    update_monitor_state_and_incidents(self.monitor, chk)

                # 2. Recovery (sent once when incident resolves)
                ok_chk = MonitorCheck.objects.create(
                    monitor=self.monitor,
                    workspace=self.ws_a,
                    status=Monitor.Status.ONLINE,
                    http_status=200,
                    response_time_ms=120,
                )
                update_monitor_state_and_incidents(self.monitor, ok_chk)

                # 3. Slow response
                slow_chk = MonitorCheck.objects.create(
                    monitor=self.monitor,
                    workspace=self.ws_a,
                    status=Monitor.Status.DEGRADED,
                    http_status=200,
                    response_time_ms=1800,
                    error_classification="Slow response (1800ms > 500ms)",
                )
                update_monitor_state_and_incidents(self.monitor, slow_chk)

                # 4. SSL expiry (threshold 7d)
                exp_ssl = timezone.now() + timedelta(days=5)
                cert_mock = {
                    "issuer": ((("organizationName", "Let's Encrypt"),),),
                    "notBefore": (timezone.now() - timedelta(days=30)).strftime("%b %d %H:%M:%S %Y GMT"),
                    "notAfter": exp_ssl.strftime("%b %d %H:%M:%S %Y GMT"),
                }
                with patch("apps.core.services.validate_and_resolve_public_url", return_value=("https://example.com/health", ["93.184.216.34"])):
                    with patch("apps.core.services.socket.create_connection") as mock_conn:
                        mock_ssock = mock_conn.return_value.__enter__.return_value
                        with patch("apps.core.services.ssl.create_default_context") as mock_ctx:
                            mock_ctx.return_value.wrap_socket.return_value.__enter__.return_value.getpeercert.return_value = cert_mock
                            inspect_ssl_certificate(self.monitor)
                            # Repeated scan for same threshold deduplicates
                            inspect_ssl_certificate(self.monitor)
                            _ = mock_ssock

                # 5. Domain expiry (threshold 14d)
                dom_exp = timezone.now() + timedelta(days=10)
                check_domain_expiry(self.ws_a, "example.com", monitor=self.monitor, expiry_date=dom_exp, registrar="ExampleReg")
                check_domain_expiry(self.ws_a, "example.com", monitor=self.monitor, expiry_date=dom_exp, registrar="ExampleReg")

                self.assertEqual(mock_post.call_count, 5)
                sent_types = set(
                    Notification.objects.filter(
                        workspace=self.ws_a,
                        channel="telegram",
                        delivery_status=Notification.DeliveryStatus.SENT,
                    ).values_list("notification_type", flat=True)
                )
                self.assertEqual(
                    sent_types,
                    {"downtime", "recovery", "slow_response", "ssl_expiry", "domain_expiry"},
                )

    def test_retry_and_mark_read_and_cloudflare_scheduled_execution(self):
        from django.test import override_settings

        # Retry transitions failed -> sent on confirmed Telegram response
        failed = Notification.objects.create(
            workspace=self.ws_a,
            monitor=self.monitor,
            notification_type=Notification.Type.DOWNTIME,
            channel="telegram",
            title="Retry Me",
            message="Previous timeout",
            delivery_status=Notification.DeliveryStatus.FAILED,
            delivered=False,
            attempts=1,
            delivery_error="Telegram API request timed out.",
        )
        self.client.force_authenticate(user=self.owner)
        with override_settings(
            TELEGRAM_BOT_TOKEN=self.FAKE_TOKEN,
            TELEGRAM_DEFAULT_CHAT_ID=self.FAKE_CHAT_ID,
            TELEGRAM_DEFAULT_WORKSPACE_ID="",
            WORKER_SERVICE_TOKEN="worker-secret-token",
        ):
            with patch("apps.core.services.httpx.post", return_value=self._mock_tg_response(200, True, 777)):
                retry_res = self.client.post(
                    f"/api/v1/notifications/{failed.id}/retry/",
                    HTTP_X_WORKSPACE_ID=str(self.ws_a.id),
                )
                self.assertEqual(retry_res.status_code, 200)
                self.assertEqual(retry_res.json()["delivery_status"], "sent")
                self.assertEqual(retry_res.json()["attempts"], 2)

            # Mark single read (must not crash on sliced queryset!)
            read_res = self.client.post(
                f"/api/v1/notifications/{failed.id}/mark-read/",
                HTTP_X_WORKSPACE_ID=str(self.ws_a.id),
            )
            self.assertEqual(read_res.status_code, 200)
            self.assertTrue(read_res.json()["is_read"])

            # Mark all read
            mark_all = self.client.post(
                "/api/v1/notifications/mark-all-read/",
                HTTP_X_WORKSPACE_ID=str(self.ws_a.id),
            )
            self.assertEqual(mark_all.status_code, 200)

            # Cloudflare scheduled execute-job triggers monitor check & notifications
            job = MonitoringJob.objects.create(monitor=self.monitor, idempotency_key="sched-tg-1")

            def fake_check(mon):
                chk = MonitorCheck.objects.create(
                    monitor=mon,
                    workspace=mon.workspace,
                    status=Monitor.Status.OFFLINE,
                    http_status=503,
                    error_classification="HTTP 503",
                )
                update_monitor_state_and_incidents(mon, chk)
                return chk

            with patch("apps.core.views.execute_monitor_check", side_effect=fake_check):
                with patch("apps.core.views.inspect_ssl_certificate", return_value=None):
                    with patch("apps.core.views.check_domain_expiry", return_value=None):
                        with patch("apps.core.services.httpx.post", return_value=self._mock_tg_response(200, True, 888)) as mock_tg:
                            exec_res = self.client.post(
                                "/api/v1/automation/internal/execute-job/",
                                {"job_id": str(job.id)},
                                HTTP_X_WORKER_TOKEN="worker-secret-token",
                                format="json",
                            )
                            self.assertEqual(exec_res.status_code, 200)
                            self.assertGreaterEqual(exec_res.json()["notifications_emitted"], 2)
                            mock_tg.assert_called_once()


class ScheduledReportsAndAIIncidentTests(TestCase):
    FAKE_TOKEN = "111222333:AAFakeReportBotToken987654321"
    FAKE_CHAT_ID = "-1001112223334"
    WORKER_TOKEN = "worker-reports-secret"

    def setUp(self):
        from apps.core.models import WorkspaceReportSettings

        self.client = APIClient()
        self.owner_a = User.objects.create_user(
            email="rep-owner-a@example.com", password="StrongPassword123!", full_name="Owner A"
        )
        self.member_a = User.objects.create_user(
            email="rep-member-a@example.com", password="StrongPassword123!", full_name="Member A"
        )
        self.owner_b = User.objects.create_user(
            email="rep-owner-b@example.com", password="StrongPassword123!", full_name="Owner B"
        )

        self.ws_a = Workspace.objects.create(name="Report WS A", slug="report-ws-a", monitor_limit=10)
        self.ws_b = Workspace.objects.create(name="Report WS B", slug="report-ws-b", monitor_limit=10)
        WorkspaceMember.objects.create(workspace=self.ws_a, user=self.owner_a, role=WorkspaceMember.Role.OWNER)
        WorkspaceMember.objects.create(workspace=self.ws_a, user=self.member_a, role=WorkspaceMember.Role.MEMBER)
        WorkspaceMember.objects.create(workspace=self.ws_b, user=self.owner_b, role=WorkspaceMember.Role.OWNER)

        self.settings_a = WorkspaceReportSettings.objects.create(
            workspace=self.ws_a,
            daily_report_enabled=True,
            weekly_report_enabled=True,
            report_time="08:00",
            timezone="Asia/Kolkata",
            weekly_day=0,
            ai_incident_analysis_enabled=True,
        )
        self.mon_fast = Monitor.objects.create(
            workspace=self.ws_a,
            name="Fast Service",
            url="https://user:pass@api.example.com/v1/health?api_key=SECRET_QUERY_TOKEN",
            monitor_type=Monitor.Type.API,
            status=Monitor.Status.ONLINE,
            interval_minutes=5,
            retry_threshold=1,
            custom_headers={"Authorization": "Bearer HEADER_SECRET_XYZ"},
            last_status_code=502,
            last_response_ms=250,
            last_error_class="Unexpected HTTP 502",
        )
        self.mon_slow = Monitor.objects.create(
            workspace=self.ws_a,
            name="Slow Service",
            url="https://slow.example.com/health",
            status=Monitor.Status.DEGRADED,
            interval_minutes=5,
        )
        self.mon_b = Monitor.objects.create(
            workspace=self.ws_b,
            name="Foreign WS B Monitor",
            url="https://b.example.com/health",
            status=Monitor.Status.OFFLINE,
        )

    def _mock_tg_response(self, status_code=200, ok=True, message_id=701, description=""):
        from unittest.mock import MagicMock

        resp = MagicMock()
        resp.status_code = status_code
        payload = {"ok": ok}
        if ok:
            payload["result"] = {"message_id": message_id}
        else:
            payload["description"] = description or "Bad Request"
        resp.json.return_value = payload
        return resp

    def test_ist_timezone_scheduling_daily_and_weekly(self):
        from datetime import datetime, timezone as dt_timezone
        from apps.core.services import is_report_due

        # Monday 2026-12-28 07:55 IST == 02:25 UTC -> NOT due yet
        before_utc = datetime(2026, 12, 28, 2, 25, tzinfo=dt_timezone.utc)
        due_d, key_d, _, _ = is_report_due(self.settings_a, "daily", now_utc=before_utc)
        due_w, key_w, _, _ = is_report_due(self.settings_a, "weekly", now_utc=before_utc)
        self.assertFalse(due_d)
        self.assertFalse(due_w)
        self.assertEqual(key_d, "daily:2026-12-28")
        self.assertEqual(key_w, "weekly:2026-W53")

        # Monday 2026-12-28 08:00 IST == 02:30 UTC -> BOTH due
        at_utc = datetime(2026, 12, 28, 2, 30, tzinfo=dt_timezone.utc)
        due_d2, _, _, _ = is_report_due(self.settings_a, "daily", now_utc=at_utc)
        due_w2, _, _, _ = is_report_due(self.settings_a, "weekly", now_utc=at_utc)
        self.assertTrue(due_d2)
        self.assertTrue(due_w2)

        # Tuesday 2026-12-29 08:05 IST == 02:35 UTC -> daily due, weekly NOT due
        tue_utc = datetime(2026, 12, 29, 2, 35, tzinfo=dt_timezone.utc)
        due_d3, key_d3, _, _ = is_report_due(self.settings_a, "daily", now_utc=tue_utc)
        due_w3, _, _, _ = is_report_due(self.settings_a, "weekly", now_utc=tue_utc)
        self.assertTrue(due_d3)
        self.assertFalse(due_w3)
        self.assertEqual(key_d3, "daily:2026-12-29")

    def test_report_accuracy_weekly_comparison_and_duplicate_prevention(self):
        from datetime import datetime, timezone as dt_timezone
        from django.test import override_settings
        from apps.core.models import DomainExpiryRecord, ReportRun, SSLCertificate
        from apps.core.services import build_report_stats, run_due_reports_for_all_workspaces

        end_utc = datetime(2026, 12, 28, 2, 30, tzinfo=dt_timezone.utc)  # Mon 08:00 IST
        start_7d = end_utc - timedelta(days=7)

        # Current week checks: Fast (100ms, online), Slow (1200ms, online & 500ms, offline)
        MonitorCheck.objects.create(
            monitor=self.mon_fast, workspace=self.ws_a, status=Monitor.Status.ONLINE, response_time_ms=100, checked_at=end_utc - timedelta(hours=2)
        )
        MonitorCheck.objects.create(
            monitor=self.mon_slow, workspace=self.ws_a, status=Monitor.Status.ONLINE, response_time_ms=1200, checked_at=end_utc - timedelta(hours=2)
        )
        MonitorCheck.objects.create(
            monitor=self.mon_slow, workspace=self.ws_a, status=Monitor.Status.OFFLINE, response_time_ms=500, checked_at=end_utc - timedelta(hours=1)
        )
        # Previous week check (100% uptime, 200ms)
        MonitorCheck.objects.create(
            monitor=self.mon_fast, workspace=self.ws_a, status=Monitor.Status.ONLINE, response_time_ms=200, checked_at=start_7d - timedelta(days=1)
        )
        # SSL & Domain warnings
        SSLCertificate.objects.create(
            workspace=self.ws_a, monitor=self.mon_fast, hostname="api.example.com", days_remaining=12
        )
        DomainExpiryRecord.objects.create(
            workspace=self.ws_a, domain="example.com", days_remaining=20
        )

        # Incident resolved inside current week (30m downtime)
        Incident.objects.create(
            workspace=self.ws_a,
            monitor=self.mon_slow,
            title="Slow Service outage",
            status=Incident.Status.RESOLVED,
            started_at=end_utc - timedelta(hours=3),
            resolved_at=end_utc - timedelta(hours=2, minutes=30),
            duration_minutes=30,
        )

        stats = build_report_stats(self.ws_a, "weekly", start_7d, end_utc, tz_name="Asia/Kolkata")
        self.assertEqual(stats["total_monitors"], 2)
        self.assertEqual(stats["uptime_percent"], 66.67)
        self.assertEqual(stats["downtime_minutes"], 30)
        self.assertEqual(stats["resolved_incidents"], 1)
        self.assertEqual(stats["slowest_services"][0]["name"], "Slow Service")
        self.assertEqual(stats["comparison"]["uptime_delta_percent"], -33.33)
        self.assertEqual(len(stats["availability_trends"]), 7)
        self.assertEqual(len(stats["ssl_warnings"]), 1)
        self.assertEqual(len(stats["domain_warnings"]), 1)

        with override_settings(
            TELEGRAM_BOT_TOKEN=self.FAKE_TOKEN,
            TELEGRAM_DEFAULT_CHAT_ID=self.FAKE_CHAT_ID,
            TELEGRAM_DEFAULT_WORKSPACE_ID=str(self.ws_a.id),
        ):
            with patch("apps.core.services.httpx.post", return_value=self._mock_tg_response(200, True, 901)) as mock_post:
                first_summary = run_due_reports_for_all_workspaces(now_utc=end_utc)
                second_summary = run_due_reports_for_all_workspaces(now_utc=end_utc)

            # ws_a sends daily + weekly once; ws_b is skipped (default scoped to ws_a)
            self.assertEqual(first_summary["sent"], 2)
            self.assertEqual(first_summary["skipped"], 2)
            self.assertEqual(mock_post.call_count, 2)
            # Re-running at the same instant sends zero duplicates
            self.assertEqual(second_summary["sent"], 0)
            self.assertEqual(second_summary["duplicates_prevented"], 2)
            self.assertEqual(ReportRun.objects.filter(workspace=self.ws_a, status="sent").count(), 2)
            # Foreign monitor name never appears in ws_a messages
            for call in mock_post.call_args_list:
                self.assertNotIn("Foreign WS B Monitor", call.kwargs["json"]["text"])

            # Direct duplicate scheduled call (including IntegrityError race fallback) returns existing run safely
            from django.db import IntegrityError
            from apps.core.services import generate_and_deliver_report

            sent_run = ReportRun.objects.filter(workspace=self.ws_a, report_type="daily").first()
            skipped_run = ReportRun.objects.filter(workspace=self.ws_b, report_type="daily").first()
            self.assertIsNotNone(sent_run)
            self.assertIsNotNone(skipped_run)
            with patch("apps.core.services.httpx.post") as dup_post:
                dup_sent = generate_and_deliver_report(
                    workspace=self.ws_a,
                    report_type="daily",
                    period_key=sent_run.period_key,
                    window_start=start_7d,
                    window_end=end_utc,
                )
                dup_skipped = generate_and_deliver_report(
                    workspace=self.ws_b,
                    report_type="daily",
                    period_key=skipped_run.period_key,
                    window_start=start_7d,
                    window_end=end_utc,
                )
                with patch(
                    "apps.core.services.ReportRun.objects.get_or_create",
                    side_effect=IntegrityError("UNIQUE constraint failed: pw_report_runs.idempotency_key"),
                ):
                    race_run = generate_and_deliver_report(
                        workspace=self.ws_a,
                        report_type="daily",
                        period_key=sent_run.period_key,
                        window_start=start_7d,
                        window_end=end_utc,
                    )
            self.assertEqual(dup_sent.id, sent_run.id)
            self.assertEqual(dup_skipped.id, skipped_run.id)
            self.assertEqual(race_run.id, sent_run.id)
            self.assertEqual(dup_post.call_count, 0)

    def test_failed_telegram_delivery_sanitized_and_test_report_rbac(self):
        from django.test import override_settings

        # Member blocked from PATCH settings and test report
        self.client.force_authenticate(user=self.member_a)
        patch_denied = self.client.patch(
            "/api/v1/notifications/report-settings/",
            {"daily_report_enabled": False},
            HTTP_X_WORKSPACE_ID=str(self.ws_a.id),
            format="json",
        )
        self.assertEqual(patch_denied.status_code, 403)
        test_denied = self.client.post(
            "/api/v1/notifications/reports/test/",
            {"report_type": "daily"},
            HTTP_X_WORKSPACE_ID=str(self.ws_a.id),
            format="json",
        )
        self.assertEqual(test_denied.status_code, 403)

        # Owner gets sanitized 502 on Telegram failure
        self.client.force_authenticate(user=self.owner_a)
        with override_settings(
            TELEGRAM_BOT_TOKEN=self.FAKE_TOKEN,
            TELEGRAM_DEFAULT_CHAT_ID=self.FAKE_CHAT_ID,
            TELEGRAM_DEFAULT_WORKSPACE_ID=str(self.ws_a.id),
        ):
            leaked = f"Failure on bot{self.FAKE_TOKEN} chat {self.FAKE_CHAT_ID}"
            with patch(
                "apps.core.services.httpx.post",
                return_value=self._mock_tg_response(400, False, description=leaked),
            ):
                res = self.client.post(
                    "/api/v1/notifications/reports/test/",
                    {"report_type": "daily"},
                    HTTP_X_WORKSPACE_ID=str(self.ws_a.id),
                    format="json",
                )
            self.assertEqual(res.status_code, 502)
            body = res.json()
            self.assertEqual(body["status"], "failed")
            self.assertNotIn(self.FAKE_TOKEN, str(body))
            self.assertNotIn(self.FAKE_CHAT_ID, str(body))

    def test_gemini_incident_analysis_scrubs_credentials_and_handles_toggles(self):
        from unittest.mock import MagicMock
        from django.test import override_settings
        from apps.core.models import MonitorCredential
        from apps.core.services import analyze_incident_with_gemini

        MonitorCredential.objects.create(
            monitor=self.mon_fast,
            header_name="X-API-Key",
            encrypted_value=encrypt_secret("SUPER_SECRET_DB_CRED"),
            allowed_origin="https://api.example.com",
        )
        inc = Incident.objects.create(
            workspace=self.ws_a,
            monitor=self.mon_fast,
            title="Unexpected HTTP 502",
            status=Incident.Status.INVESTIGATING,
            severity=Incident.Severity.CRITICAL,
            error_details="Unexpected HTTP 502",
        )

        # Missing API key gracefully reports unavailable without crashing
        with override_settings(GEMINI_API_KEY=""):
            res_unavail = analyze_incident_with_gemini(inc, force=True)
            self.assertEqual(res_unavail["status"], "unavailable")
            self.assertIsNone(res_unavail["aiSuggestions"])

        # Disabled toggle skips Gemini API call completely
        self.settings_a.ai_incident_analysis_enabled = False
        self.settings_a.save(update_fields=["ai_incident_analysis_enabled"])
        with override_settings(GEMINI_API_KEY="fake-gemini-key"):
            res_disabled = analyze_incident_with_gemini(inc, force=True)
            self.assertEqual(res_disabled["status"], "disabled")

        # Enabled: verifies ZERO secrets/query params/headers are sent to Gemini
        self.settings_a.ai_incident_analysis_enabled = True
        self.settings_a.save(update_fields=["ai_incident_analysis_enabled"])
        fake_response = MagicMock()
        fake_response.text = (
            '{"possibleRootCause":"Upstream gateway error","errorClassification":"HTTP 502 Bad Gateway",'
            '"recommendedSteps":["Check upstream logs","Verify health endpoint"],"incidentSeverity":"critical"}'
        )
        fake_client = MagicMock()
        fake_client.models.generate_content.return_value = fake_response

        with override_settings(GEMINI_API_KEY="fake-gemini-key"):
            with patch("google.genai.Client", return_value=fake_client):
                res_ok = analyze_incident_with_gemini(inc, user=self.owner_a, force=True)

        self.assertEqual(res_ok["status"], "completed")
        self.assertIn("verifiedFacts", res_ok)
        self.assertIn("aiSuggestions", res_ok)
        prompt_sent = fake_client.models.generate_content.call_args.kwargs["contents"]
        self.assertNotIn("SECRET_QUERY_TOKEN", prompt_sent)
        self.assertNotIn("HEADER_SECRET_XYZ", prompt_sent)
        self.assertNotIn("SUPER_SECRET_DB_CRED", prompt_sent)
        self.assertNotIn("user:pass", prompt_sent)

    def test_automation_run_reports_requires_worker_token(self):
        from django.test import override_settings

        # Unauthorized without token
        denied = self.client.post("/api/v1/automation/internal/run-reports/")
        self.assertIn(denied.status_code, (401, 403))

        with override_settings(WORKER_SERVICE_TOKEN=self.WORKER_TOKEN):
            with patch(
                "apps.core.views.run_due_reports_for_all_workspaces",
                return_value={"checked": 4, "sent": 1, "failed": 0, "skipped": 1, "duplicates_prevented": 2},
            ):
                ok = self.client.post(
                    "/api/v1/automation/internal/run-reports/",
                    HTTP_X_WORKER_TOKEN=self.WORKER_TOKEN,
                )
            self.assertEqual(ok.status_code, 200)
            self.assertEqual(ok.json()["sent"], 1)
            self.assertEqual(ok.json()["duplicates_prevented"], 2)


class StatusPagesAndPublicIncidentsTests(TestCase):
    def setUp(self):
        from apps.core.models import (
            MaintenanceWindow,
            MonitorCredential,
            StatusPage,
            StatusPageComponent,
        )

        self.client = APIClient()
        self.owner_a = User.objects.create_user(
            email="sp-owner-a@example.com", password="StrongPassword123!", full_name="Owner A"
        )
        self.member_a = User.objects.create_user(
            email="sp-member-a@example.com", password="StrongPassword123!", full_name="Member A"
        )
        self.owner_b = User.objects.create_user(
            email="sp-owner-b@example.com", password="StrongPassword123!", full_name="Owner B"
        )

        self.ws_a = Workspace.objects.create(
            name="Status WS A", slug="status-ws-a", monitor_limit=10, status_page_limit=1
        )
        self.ws_b = Workspace.objects.create(
            name="Status WS B", slug="status-ws-b", monitor_limit=10, status_page_limit=2
        )
        WorkspaceMember.objects.create(
            workspace=self.ws_a, user=self.owner_a, role=WorkspaceMember.Role.OWNER
        )
        WorkspaceMember.objects.create(
            workspace=self.ws_a, user=self.member_a, role=WorkspaceMember.Role.MEMBER
        )
        WorkspaceMember.objects.create(
            workspace=self.ws_b, user=self.owner_b, role=WorkspaceMember.Role.OWNER
        )

        self.mon_public = Monitor.objects.create(
            workspace=self.ws_a,
            name="Public API Internal Name",
            url="https://internal-secret.10.20.30.40.example.com/private/health?token=TOP_SECRET_Q",
            monitor_type=Monitor.Type.API,
            status=Monitor.Status.PENDING,
            interval_minutes=5,
            custom_headers={"X-Internal-Secret": "HEADER_SECRET_999"},
            last_error_class="INTERNAL_ERR_CLASS_TRACE",
        )
        MonitorCredential.objects.create(
            monitor=self.mon_public,
            header_name="Authorization",
            encrypted_value=encrypt_secret("BEARER_CRED_SECRET_ABC"),
            allowed_origin="https://internal-secret.10.20.30.40.example.com",
        )
        self.mon_hidden = Monitor.objects.create(
            workspace=self.ws_a,
            name="Private Admin Panel",
            url="https://admin.example.com/health",
            status=Monitor.Status.OFFLINE,
        )
        self.mon_b = Monitor.objects.create(
            workspace=self.ws_b,
            name="Foreign Workspace API",
            url="https://foreign.example.com/health",
            status=Monitor.Status.ONLINE,
        )

        self.page_a = StatusPage.objects.create(
            workspace=self.ws_a,
            slug="acme-live",
            title="Acme Live Status",
            description="Public service status.",
            logo_label="Acme",
            accent_color="#22D3EE",
            theme="dark",
            is_public=False,
        )
        StatusPageComponent.objects.create(
            status_page=self.page_a,
            monitor=self.mon_public,
            display_name="Payments API",
            description="Customer payments endpoint",
            group_name="Core APIs",
            sort_order=0,
            is_visible=True,
        )
        StatusPageComponent.objects.create(
            status_page=self.page_a,
            monitor=self.mon_hidden,
            display_name="Hidden Admin Component",
            group_name="Internal",
            sort_order=1,
            is_visible=False,
        )
        self.MaintenanceWindow = MaintenanceWindow
        self.StatusPage = StatusPage

    def test_unpublished_returns_404_and_published_never_leaks_private_data(self):
        # Unpublished draft returns 404 without auth
        res_draft = self.client.get("/api/v1/public/status/acme-live/")
        self.assertEqual(res_draft.status_code, 404)

        # Unknown slug returns 404
        res_unknown = self.client.get("/api/v1/public/status/does-not-exist/")
        self.assertEqual(res_unknown.status_code, 404)

        # Add public incident with sensitive internal fields & private update
        inc_pub = Incident.objects.create(
            workspace=self.ws_a,
            monitor=self.mon_public,
            title="Brief payment latency",
            status=Incident.Status.INVESTIGATING,
            severity=Incident.Severity.MAJOR,
            is_public=True,
            public_summary="Some requests are slower than usual.",
            error_details="SECRET_STACKTRACE_10.20.30.40_DB_PASSWORD",
            ai_analysis_json={"possibleRootCause": "RAW_AI_SECRET_ANALYSIS"},
        )
        IncidentUpdate.objects.create(
            incident=inc_pub,
            status=Incident.Status.INVESTIGATING,
            message="Public investigating notice.",
            is_public=True,
            created_by=self.owner_a.email,
        )
        IncidentUpdate.objects.create(
            incident=inc_pub,
            status=Incident.Status.IDENTIFIED,
            message="INTERNAL_ONLY_UPDATE_SECRET",
            is_public=False,
            created_by=self.owner_a.email,
        )
        # Create a second selected visible monitor in the same workspace so the
        # private incident respects unique_open_incident_per_monitor while still
        # proving is_public=False incidents are never exposed on selected monitors.
        mon_public_secondary = Monitor.objects.create(
            workspace=self.ws_a,
            name="Webhook Internal Name",
            url="https://webhook-secret.example.com/hook?key=WH_SECRET_Q",
            monitor_type=Monitor.Type.API,
            status=Monitor.Status.PENDING,
            interval_minutes=5,
        )
        from apps.core.models import StatusPageComponent

        StatusPageComponent.objects.create(
            status_page=self.page_a,
            monitor=mon_public_secondary,
            display_name="Webhooks API",
            description="Customer webhook delivery",
            group_name="Core APIs",
            sort_order=2,
            is_visible=True,
        )
        # Private incident on a selected visible monitor (must never appear)
        Incident.objects.create(
            workspace=self.ws_a,
            monitor=mon_public_secondary,
            title="PRIVATE_INCIDENT_TITLE_SECRET",
            status=Incident.Status.INVESTIGATING,
            severity=Incident.Severity.CRITICAL,
            is_public=False,
        )
        # Public vs private maintenance windows
        now = timezone.now()
        mw_pub = self.MaintenanceWindow.objects.create(
            workspace=self.ws_a,
            title="Scheduled Edge Upgrade",
            description="No downtime expected.",
            starts_at=now + timedelta(hours=2),
            ends_at=now + timedelta(hours=3),
            status="scheduled",
            is_public=True,
        )
        mw_pub.affected_monitors.add(self.mon_public)
        mw_priv = self.MaintenanceWindow.objects.create(
            workspace=self.ws_a,
            title="PRIVATE_MAINTENANCE_SECRET",
            starts_at=now + timedelta(hours=4),
            ends_at=now + timedelta(hours=5),
            is_public=False,
        )
        mw_priv.affected_monitors.add(self.mon_public)

        # Publish status page via API
        self.client.force_authenticate(user=self.owner_a)
        pub_res = self.client.post(
            f"/api/v1/status-pages/{self.page_a.id}/publish/",
            HTTP_X_WORKSPACE_ID=str(self.ws_a.id),
        )
        self.assertEqual(pub_res.status_code, 200)

        # Unauthenticated public GET succeeds with zero sensitive leakage
        self.client.force_authenticate(user=None)
        res = self.client.get("/api/v1/public/status/acme-live/")
        self.assertEqual(res.status_code, 200)
        body = res.json()
        raw = str(body)

        self.assertEqual(body["slug"], "acme-live")
        self.assertEqual(len(body["components"]), 2)  # hidden component excluded
        self.assertEqual(body["components"][0]["name"], "Payments API")
        self.assertEqual(body["components"][1]["name"], "Webhooks API")
        # Zero checks => honest insufficient_data (never assumed operational)
        self.assertEqual(body["overallStatus"], "insufficient_data")
        self.assertEqual(body["components"][0]["status"], "insufficient_data")
        self.assertIsNone(body["components"][0]["uptime30d"])
        self.assertIsNone(body["components"][0]["uptime90d"])

        # Strict allowlist assertions
        for forbidden in (
            "internal-secret.10.20.30.40.example.com",
            "TOP_SECRET_Q",
            "HEADER_SECRET_999",
            "BEARER_CRED_SECRET_ABC",
            "INTERNAL_ERR_CLASS_TRACE",
            "SECRET_STACKTRACE",
            "RAW_AI_SECRET_ANALYSIS",
            "INTERNAL_ONLY_UPDATE_SECRET",
            "PRIVATE_INCIDENT_TITLE_SECRET",
            "PRIVATE_MAINTENANCE_SECRET",
            "Hidden Admin Component",
            "Private Admin Panel",
            "Webhook Internal Name",
            "webhook-secret.example.com",
            "WH_SECRET_Q",
            str(self.ws_a.id),
            self.owner_a.email,
        ):
            self.assertNotIn(forbidden, raw)

        # Public incident and maintenance window ARE present
        self.assertEqual(len(body["activeIncidents"]), 1)
        self.assertEqual(len(body["activeIncidents"][0]["updates"]), 1)
        self.assertEqual(len(body["maintenanceWindows"]), 1)
        self.assertEqual(body["maintenanceWindows"][0]["title"], "Scheduled Edge Upgrade")

    def test_real_uptime_and_overall_status_transitions(self):
        from apps.core.services import build_public_status_payload

        now = timezone.now()
        # 3 online, 1 offline => 75.0% uptime
        for i in range(3):
            MonitorCheck.objects.create(
                monitor=self.mon_public,
                workspace=self.ws_a,
                status=Monitor.Status.ONLINE,
                response_time_ms=150,
                checked_at=now - timedelta(minutes=10 + i),
            )
        MonitorCheck.objects.create(
            monitor=self.mon_public,
            workspace=self.ws_a,
            status=Monitor.Status.OFFLINE,
            response_time_ms=500,
            checked_at=now - timedelta(minutes=5),
        )
        self.mon_public.status = Monitor.Status.ONLINE
        self.mon_public.save(update_fields=["status"])
        payload_ok = build_public_status_payload(self.page_a)
        self.assertEqual(payload_ok["overallStatus"], "operational")
        self.assertEqual(payload_ok["components"][0]["uptime30d"], 75.0)
        self.assertEqual(payload_ok["components"][0]["uptime90d"], 75.0)
        self.assertEqual(len(payload_ok["components"][0]["dailyBars90d"]), 90)
        # Days without checks remain strictly "unknown"
        unknown_days = [b for b in payload_ok["components"][0]["dailyBars90d"] if b["status"] == "unknown"]
        self.assertGreaterEqual(len(unknown_days), 88)

        # Degraded component
        self.mon_public.status = Monitor.Status.DEGRADED
        self.mon_public.save(update_fields=["status"])
        self.assertEqual(build_public_status_payload(self.page_a)["overallStatus"], "degraded")

        # Single visible offline component => major_outage
        self.mon_public.status = Monitor.Status.OFFLINE
        self.mon_public.save(update_fields=["status"])
        self.assertEqual(build_public_status_payload(self.page_a)["overallStatus"], "major_outage")

        # Add second visible online component (with real check) => partial_outage
        self.mon_hidden.status = Monitor.Status.ONLINE
        self.mon_hidden.save(update_fields=["status"])
        MonitorCheck.objects.create(
            monitor=self.mon_hidden,
            workspace=self.ws_a,
            status=Monitor.Status.ONLINE,
            response_time_ms=120,
            checked_at=now - timedelta(minutes=2),
        )
        comp2 = self.page_a.components.get(monitor=self.mon_hidden)
        comp2.is_visible = True
        comp2.save(update_fields=["is_visible"])
        self.assertEqual(build_public_status_payload(self.page_a)["overallStatus"], "partial_outage")

        # Both selected visible components confirmed offline => major_outage
        self.mon_hidden.status = Monitor.Status.OFFLINE
        self.mon_hidden.save(update_fields=["status"])
        self.assertEqual(build_public_status_payload(self.page_a)["overallStatus"], "major_outage")

        # One offline, one unobserved/unknown => partial_outage (unknown not assumed offline)
        self.mon_hidden.status = Monitor.Status.UNKNOWN
        self.mon_hidden.save(update_fields=["status"])
        self.assertEqual(build_public_status_payload(self.page_a)["overallStatus"], "partial_outage")

        # One healthy, one unobserved/unknown => operational_partial_data (unknown not assumed healthy)
        self.mon_public.status = Monitor.Status.ONLINE
        self.mon_public.save(update_fields=["status"])
        self.assertEqual(build_public_status_payload(self.page_a)["overallStatus"], "operational_partial_data")

    def test_workspace_isolation_rbac_and_plan_limit(self):
        # Member cannot create, update, publish, or delete status pages
        self.client.force_authenticate(user=self.member_a)
        self.assertEqual(
            self.client.post(
                "/api/v1/status-pages/",
                {"slug": "member-page", "title": "Denied"},
                HTTP_X_WORKSPACE_ID=str(self.ws_a.id),
                format="json",
            ).status_code,
            403,
        )
        self.assertEqual(
            self.client.post(
                f"/api/v1/status-pages/{self.page_a.id}/publish/",
                HTTP_X_WORKSPACE_ID=str(self.ws_a.id),
            ).status_code,
            403,
        )

        # Owner A cannot exceed plan status_page_limit (1)
        self.client.force_authenticate(user=self.owner_a)
        limit_res = self.client.post(
            "/api/v1/status-pages/",
            {"slug": "second-page", "title": "Second Page"},
            HTTP_X_WORKSPACE_ID=str(self.ws_a.id),
            format="json",
        )
        self.assertEqual(limit_res.status_code, 403)

        # Owner A cannot attach foreign workspace B monitor
        cross_res = self.client.patch(
            f"/api/v1/status-pages/{self.page_a.id}/",
            {
                "component_configs": [
                    {
                        "monitor_id": str(self.mon_b.id),
                        "display_name": "Stolen",
                        "group_name": "Core",
                        "sort_order": 0,
                        "is_visible": True,
                    }
                ]
            },
            HTTP_X_WORKSPACE_ID=str(self.ws_a.id),
            format="json",
        )
        self.assertEqual(cross_res.status_code, 400)

        # Owner B cannot access or publish workspace A status page
        self.client.force_authenticate(user=self.owner_b)
        self.assertEqual(
            self.client.post(
                f"/api/v1/status-pages/{self.page_a.id}/publish/",
                HTTP_X_WORKSPACE_ID=str(self.ws_b.id),
            ).status_code,
            404,
        )

        # Owner A can preview draft status page while unpublished
        self.client.force_authenticate(user=self.owner_a)
        preview_res = self.client.get(
            f"/api/v1/status-pages/{self.page_a.id}/preview/",
            HTTP_X_WORKSPACE_ID=str(self.ws_a.id),
        )
        self.assertEqual(preview_res.status_code, 200)
        self.assertEqual(preview_res.json()["slug"], "acme-live")

    def test_incident_update_endpoint_and_resolution_duration(self):
        inc = Incident.objects.create(
            workspace=self.ws_a,
            monitor=self.mon_public,
            title="API timeout spike",
            status=Incident.Status.INVESTIGATING,
            severity=Incident.Severity.MAJOR,
            started_at=timezone.now() - timedelta(minutes=25),
        )
        # Member denied
        self.client.force_authenticate(user=self.member_a)
        self.assertEqual(
            self.client.post(
                f"/api/v1/incidents/{inc.id}/updates/",
                {"status": "monitoring", "message": "Trying", "is_public": True},
                HTTP_X_WORKSPACE_ID=str(self.ws_a.id),
                format="json",
            ).status_code,
            403,
        )

        # Owner resolves incident via updates endpoint
        self.client.force_authenticate(user=self.owner_a)
        res = self.client.post(
            f"/api/v1/incidents/{inc.id}/updates/",
            {
                "status": "resolved",
                "message": "Traffic returned to normal.",
                "is_public": True,
                "public_summary": "Resolved after upstream restart.",
            },
            HTTP_X_WORKSPACE_ID=str(self.ws_a.id),
            format="json",
        )
        self.assertEqual(res.status_code, 201)
        inc_data = res.json()["incident"]
        self.assertEqual(inc_data["status"], "resolved")
        self.assertIsNotNone(inc_data["resolved_at"])
        self.assertGreaterEqual(inc_data["duration_minutes"], 24)
        self.assertEqual(inc_data["public_summary"], "Resolved after upstream restart.")

    def test_django_system_checks_and_viewset_throttle_scopes(self):
        from django.core.management import call_command
        from apps.core.views import (
            IncidentViewSet,
            MaintenanceWindowViewSet,
            PublicStatusThrottle,
            StatusPageViewSet,
            public_status_page_view,
        )

        # Ensure Django system checks pass cleanly
        call_command("check")

        # Every ViewSet defining scoped @action methods must define throttle_scope on the class
        for viewset_cls in (IncidentViewSet, StatusPageViewSet, MaintenanceWindowViewSet):
            self.assertTrue(
                hasattr(viewset_cls, "throttle_scope"),
                f"{viewset_cls.__name__} must declare throttle_scope = None",
            )

        # Public status view must have PublicStatusThrottle attached
        self.assertIn(PublicStatusThrottle, public_status_page_view.cls.throttle_classes)
        self.assertEqual(PublicStatusThrottle.scope, "public_status")


class ReportsAndExportsTests(TestCase):
    FAKE_TOKEN = "444555666:AAFakePdfBotToken987654321"
    FAKE_CHAT_ID = "-1004445556667"

    def setUp(self):
        from apps.core.models import DomainExpiryRecord, MonitorCredential, SSLCertificate

        self.client = APIClient()
        self.owner_a = User.objects.create_user(
            email="pdf-owner-a@example.com", password="StrongPassword123!", full_name="Owner A"
        )
        self.member_a = User.objects.create_user(
            email="pdf-member-a@example.com", password="StrongPassword123!", full_name="Member A"
        )
        self.owner_b = User.objects.create_user(
            email="pdf-owner-b@example.com", password="StrongPassword123!", full_name="Owner B"
        )

        self.ws_a = Workspace.objects.create(name="Report Export WS A", slug="rep-exp-a", monitor_limit=10)
        self.ws_b = Workspace.objects.create(name="Report Export WS B", slug="rep-exp-b", monitor_limit=10)
        WorkspaceMember.objects.create(workspace=self.ws_a, user=self.owner_a, role=WorkspaceMember.Role.OWNER)
        WorkspaceMember.objects.create(workspace=self.ws_a, user=self.member_a, role=WorkspaceMember.Role.MEMBER)
        WorkspaceMember.objects.create(workspace=self.ws_b, user=self.owner_b, role=WorkspaceMember.Role.OWNER)

        self.mon_a = Monitor.objects.create(
            workspace=self.ws_a,
            name="=CMD|' /C calc'!A0 Payments API",
            url="https://user:pass@pay.example.com/health?api_key=SECRET_KEY_123",
            monitor_type=Monitor.Type.API,
            status=Monitor.Status.ONLINE,
            interval_minutes=5,
            custom_headers={"Authorization": "Bearer SUPER_SECRET_HDR"},
        )
        MonitorCredential.objects.create(
            monitor=self.mon_a,
            header_name="X-Secret",
            encrypted_value=encrypt_secret("TOP_SECRET_CRED_999"),
            allowed_origin="https://pay.example.com",
        )
        self.mon_unobserved = Monitor.objects.create(
            workspace=self.ws_a,
            name="Unobserved Service",
            url="https://new.example.com/health",
            status=Monitor.Status.PENDING,
            interval_minutes=5,
        )
        self.mon_b = Monitor.objects.create(
            workspace=self.ws_b,
            name="Foreign WS B Service",
            url="https://b.example.com/health",
            status=Monitor.Status.ONLINE,
        )

        now = timezone.now()
        for ms in (100, 200, 300, 400, 1000):
            MonitorCheck.objects.create(
                monitor=self.mon_a,
                workspace=self.ws_a,
                status=Monitor.Status.ONLINE,
                http_status=200,
                response_time_ms=ms,
                checked_at=now - timedelta(hours=2),
            )
        Incident.objects.create(
            workspace=self.ws_a,
            monitor=self.mon_a,
            title="=SUM(1,2) Gateway timeout",
            status=Incident.Status.RESOLVED,
            severity=Incident.Severity.MAJOR,
            error_details="Timeout Bearer SECRET_INC_TOKEN",
            started_at=now - timedelta(hours=4),
            resolved_at=now - timedelta(hours=3, minutes=40),
            duration_minutes=20,
            ai_analysis_json={
                "possibleRootCause": "Transient upstream congestion",
                "errorClassification": "Timeout",
                "recommendedSteps": ["Inspect proxy logs"],
                "incidentSeverity": "major",
            },
        )
        SSLCertificate.objects.create(
            workspace=self.ws_a, monitor=self.mon_a, hostname="pay.example.com", days_remaining=10
        )
        DomainExpiryRecord.objects.create(
            workspace=self.ws_a, monitor=self.mon_a, domain="example.com", days_remaining=25
        )

    def test_csv_formula_injection_and_secret_scrubbing(self):
        from apps.core.reports import sanitize_csv_cell, sanitize_report_filename, sanitize_target_url

        self.assertTrue(sanitize_csv_cell("=1+1").startswith("'"))
        self.assertTrue(sanitize_csv_cell("+cmd").startswith("'"))
        self.assertTrue(sanitize_csv_cell("-2+3").startswith("'"))
        self.assertTrue(sanitize_csv_cell("@SUM(A1)").startswith("'"))
        self.assertEqual(sanitize_target_url("https://u:p@api.example.com/v1?key=SECRET#frag"), "https://api.example.com/v1")
        self.assertEqual(sanitize_report_filename("bad/../../name\r\n.evil", "pdf"), "bad-..-..-name-.evil.pdf")

        self.client.force_authenticate(user=self.owner_a)
        res = self.client.get(
            "/api/v1/reports/export/csv/?report_type=monthly&dataset=summary",
            HTTP_X_WORKSPACE_ID=str(self.ws_a.id),
        )
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res["X-Content-Type-Options"], "nosniff")
        body = res.content.decode("utf-8")
        # Formula neutralized and secrets never leaked
        self.assertIn("'=CMD|", body)
        for forbidden in ("SECRET_KEY_123", "SUPER_SECRET_HDR", "TOP_SECRET_CRED_999", "user:pass", "Foreign WS B Service"):
            self.assertNotIn(forbidden, body)

    def test_real_analytics_and_unobserved_monitors_excluded(self):
        self.client.force_authenticate(user=self.owner_a)
        res = self.client.get("/api/v1/analytics/", HTTP_X_WORKSPACE_ID=str(self.ws_a.id))
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data["total_checks_30d"], 5)
        self.assertEqual(data["p95_response_ms"], 880.0)
        by_name = {m["name"]: m for m in data["monitors"]}
        self.assertEqual(by_name["=CMD|' /C calc'!A0 Payments API"]["uptime_30d"], 100.0)
        self.assertIsNone(by_name["Unobserved Service"]["uptime_30d"])
        self.assertEqual(by_name["Unobserved Service"]["coverage_30d"], 0.0)

    def test_date_range_limits_and_workspace_isolation(self):
        self.client.force_authenticate(user=self.owner_a)
        # Over 92-day limit rejected
        too_wide = self.client.get(
            "/api/v1/reports/preview/?report_type=custom&start_date=2025-01-01&end_date=2026-01-01",
            HTTP_X_WORKSPACE_ID=str(self.ws_a.id),
        )
        self.assertEqual(too_wide.status_code, 400)

        # Foreign monitor rejected
        foreign = self.client.get(
            f"/api/v1/reports/preview/?report_type=monitor&monitor_id={self.mon_b.id}",
            HTTP_X_WORKSPACE_ID=str(self.ws_a.id),
        )
        self.assertEqual(foreign.status_code, 400)

        # Individual report requires monitor_id
        missing_mon = self.client.get(
            "/api/v1/reports/preview/?report_type=monitor",
            HTTP_X_WORKSPACE_ID=str(self.ws_a.id),
        )
        self.assertEqual(missing_mon.status_code, 400)

        # Preview with include_ai=true returns clearly separated AI suggestion
        ok = self.client.get(
            "/api/v1/reports/preview/?report_type=monthly&include_ai=true",
            HTTP_X_WORKSPACE_ID=str(self.ws_a.id),
        )
        self.assertEqual(ok.status_code, 200)
        payload = ok.json()
        self.assertEqual(len(payload["aiRecommendations"]), 1)
        self.assertIn("verify independently", payload["aiDisclaimer"].lower())
        self.assertNotIn("SECRET_INC_TOKEN", str(payload))

    def test_pdf_export_and_telegram_pdf_delivery_rbac(self):
        from unittest.mock import MagicMock
        from django.test import override_settings
        from apps.core.models import ReportRun

        # Member can download PDF, but cannot send PDF to Telegram
        self.client.force_authenticate(user=self.member_a)
        pdf_res = self.client.get(
            "/api/v1/reports/export/pdf/?report_type=weekly&include_ai=true",
            HTTP_X_WORKSPACE_ID=str(self.ws_a.id),
        )
        self.assertEqual(pdf_res.status_code, 200)
        self.assertEqual(pdf_res["Content-Type"], "application/pdf")
        self.assertEqual(pdf_res["X-Content-Type-Options"], "nosniff")
        self.assertTrue(pdf_res.content.startswith(b"%PDF-"))

        denied = self.client.post(
            "/api/v1/reports/send-telegram/",
            {"report_type": "weekly"},
            HTTP_X_WORKSPACE_ID=str(self.ws_a.id),
            format="json",
        )
        self.assertEqual(denied.status_code, 403)

        # Owner sends PDF to Telegram with mocked httpx.post
        self.client.force_authenticate(user=self.owner_a)
        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.json.return_value = {"ok": True, "result": {"message_id": 1234}}
        with override_settings(
            TELEGRAM_BOT_TOKEN=self.FAKE_TOKEN,
            TELEGRAM_DEFAULT_CHAT_ID=self.FAKE_CHAT_ID,
            TELEGRAM_DEFAULT_WORKSPACE_ID=str(self.ws_a.id),
        ):
            with patch("apps.core.services.httpx.post", return_value=mock_resp) as mock_post:
                tg_res = self.client.post(
                    "/api/v1/reports/send-telegram/",
                    {"report_type": "weekly", "include_ai": True},
                    HTTP_X_WORKSPACE_ID=str(self.ws_a.id),
                    format="json",
                )
        self.assertEqual(tg_res.status_code, 200)
        self.assertEqual(tg_res.json()["status"], "sent")
        self.assertEqual(mock_post.call_count, 1)
        self.assertIn("sendDocument", mock_post.call_args.args[0])
        self.assertNotIn(self.FAKE_TOKEN, str(tg_res.json()))
        self.assertGreaterEqual(ReportRun.objects.filter(workspace=self.ws_a).count(), 2)


class MonitorManagementTests(TestCase):
    FAKE_SECRET = "Bearer SUPER_SECRET_API_TOKEN_987654"

    def setUp(self):
        from apps.core.models import MonitorCredential

        self.client = APIClient()
        self.owner_a = User.objects.create_user(
            email="mon-owner-a@example.com", password="StrongPassword123!", full_name="Owner A"
        )
        self.member_a = User.objects.create_user(
            email="mon-member-a@example.com", password="StrongPassword123!", full_name="Member A"
        )
        self.viewer_a = User.objects.create_user(
            email="mon-viewer-a@example.com", password="StrongPassword123!", full_name="Viewer A"
        )
        self.owner_b = User.objects.create_user(
            email="mon-owner-b@example.com", password="StrongPassword123!", full_name="Owner B"
        )

        self.ws_a = Workspace.objects.create(name="Mon Mgmt WS A", slug="mon-mgmt-a", monitor_limit=2)
        self.ws_b = Workspace.objects.create(name="Mon Mgmt WS B", slug="mon-mgmt-b", monitor_limit=2)
        WorkspaceMember.objects.create(workspace=self.ws_a, user=self.owner_a, role=WorkspaceMember.Role.OWNER)
        WorkspaceMember.objects.create(workspace=self.ws_a, user=self.member_a, role=WorkspaceMember.Role.MEMBER)
        WorkspaceMember.objects.create(workspace=self.ws_a, user=self.viewer_a, role=WorkspaceMember.Role.VIEWER)
        WorkspaceMember.objects.create(workspace=self.ws_b, user=self.owner_b, role=WorkspaceMember.Role.OWNER)

        self.mon_a = Monitor.objects.create(
            workspace=self.ws_a,
            name="Legacy Billing API",
            url="https://old.example.com/health",
            monitor_type=Monitor.Type.API,
            http_method=Monitor.Method.GET,
            expected_status_codes=[200],
            timeout_seconds=10,
            interval_minutes=5,
            retry_threshold=2,
            response_threshold_ms=1000,
            tags=["legacy"],
            status=Monitor.Status.ONLINE,
            last_status_code=200,
            last_response_ms=150,
            last_checked_at=timezone.now() - timedelta(minutes=5),
        )
        MonitorCredential.objects.create(
            monitor=self.mon_a,
            header_name="Authorization",
            encrypted_value=encrypt_secret(self.FAKE_SECRET),
            allowed_origin="https://old.example.com",
        )
        self.mon_b = Monitor.objects.create(
            workspace=self.ws_b,
            name="Foreign WS B Monitor",
            url="https://foreign.example.com/health",
            monitor_type=Monitor.Type.WEBSITE,
            status=Monitor.Status.ONLINE,
        )

    def test_patch_monitor_updates_fields_and_audits_without_exposing_credentials(self):
        self.client.force_authenticate(user=self.owner_a)
        res = self.client.patch(
            f"/api/v1/monitors/{self.mon_a.id}/",
            {
                "name": "Billing API Core",
                "http_method": "HEAD",
                "interval_minutes": 15,
                "timeout_seconds": 20,
                "expected_status_codes": [200, 204],
                "response_threshold_ms": 2500,
                "retry_threshold": 4,
                "tags": ["production", "billing"],
            },
            HTTP_X_WORKSPACE_ID=str(self.ws_a.id),
            format="json",
        )
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["name"], "Billing API Core")
        self.assertEqual(body["http_method"], "HEAD")
        self.assertEqual(body["interval_minutes"], 15)
        self.assertEqual(body["timeout_seconds"], 20)
        self.assertEqual(body["expected_status_codes"], [200, 204])
        self.assertEqual(body["response_threshold_ms"], 2500)
        self.assertEqual(body["retry_threshold"], 4)
        self.assertEqual(body["tags"], ["production", "billing"])
        self.assertTrue(body["hasCredential"])
        self.assertFalse(body["credential_origin_mismatch"])
        self.assertNotIn("SUPER_SECRET_API_TOKEN_987654", str(body))
        self.assertNotIn("encrypted_value", body)
        self.assertNotIn("credentialValue", body)
        self.assertIsNone(body["baseline_started_at"])

        log = AuditLog.objects.filter(
            workspace=self.ws_a, action="monitor.updated", metadata__monitor_id=str(self.mon_a.id)
        ).first()
        self.assertIsNotNone(log)
        self.assertNotIn("SUPER_SECRET_API_TOKEN_987654", str(log.metadata))

    @patch("apps.core.serializers.validate_and_resolve_public_url")
    def test_url_change_preserves_history_resets_baseline_and_pins_credentials(self, mock_validate):
        mock_validate.return_value = ("https://new.example.com/v2/health?token=QUERY_SECRET", ["93.184.216.34"])
        now = timezone.now()
        old_check_1 = MonitorCheck.objects.create(
            monitor=self.mon_a,
            workspace=self.ws_a,
            status=Monitor.Status.ONLINE,
            http_status=200,
            response_time_ms=140,
            target_url_snapshot="https://old.example.com/health",
            checked_at=now - timedelta(hours=2),
        )
        old_check_2 = MonitorCheck.objects.create(
            monitor=self.mon_a,
            workspace=self.ws_a,
            status=Monitor.Status.OFFLINE,
            http_status=503,
            response_time_ms=900,
            target_url_snapshot="https://old.example.com/health",
            checked_at=now - timedelta(hours=1),
        )
        old_inc = Incident.objects.create(
            workspace=self.ws_a,
            monitor=self.mon_a,
            title="Legacy outage",
            status=Incident.Status.RESOLVED,
            started_at=now - timedelta(hours=1, minutes=10),
            resolved_at=now - timedelta(minutes=50),
            duration_minutes=20,
        )

        self.client.force_authenticate(user=self.owner_a)
        res = self.client.patch(
            f"/api/v1/monitors/{self.mon_a.id}/",
            {"url": "https://new.example.com/v2/health?token=QUERY_SECRET"},
            HTTP_X_WORKSPACE_ID=str(self.ws_a.id),
            format="json",
        )
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertIsNotNone(data["baseline_started_at"])
        self.assertEqual(data["status"], "pending")
        self.assertIsNone(data["last_status_code"])
        self.assertIsNone(data["uptime_24h"])
        self.assertIsNone(data["uptime_7d"])
        self.assertEqual(data["historical_checks_count"], 2)
        self.assertTrue(data["credential_origin_mismatch"])

        # Historical records remain preserved in database
        self.assertTrue(MonitorCheck.objects.filter(id=old_check_1.id).exists())
        self.assertTrue(MonitorCheck.objects.filter(id=old_check_2.id).exists())
        self.assertTrue(Incident.objects.filter(id=old_inc.id).exists())

        # New check on the new URL computes uptime only from new baseline
        self.mon_a.refresh_from_db()
        MonitorCheck.objects.create(
            monitor=self.mon_a,
            workspace=self.ws_a,
            status=Monitor.Status.ONLINE,
            http_status=200,
            response_time_ms=110,
            target_url_snapshot="https://new.example.com/v2/health",
            checked_at=self.mon_a.baseline_started_at + timedelta(seconds=10),
        )
        stats = calculate_uptime_and_coverage(self.mon_a, 24)
        self.assertEqual(stats["total_checks"], 1)
        self.assertEqual(stats["uptime_percent"], 100.0)

        # /checks/ returns both pre-baseline and post-baseline checks accurately
        checks_res = self.client.get(
            f"/api/v1/monitors/{self.mon_a.id}/checks/?limit=20",
            HTTP_X_WORKSPACE_ID=str(self.ws_a.id),
        )
        self.assertEqual(checks_res.status_code, 200)
        checks_data = checks_res.json()
        self.assertEqual(len(checks_data), 3)
        self.assertEqual(sum(1 for c in checks_data if c["is_pre_baseline"]), 2)
        self.assertEqual(sum(1 for c in checks_data if not c["is_pre_baseline"]), 1)

        # /config-history/ records sanitized URL change without query secrets or credentials
        hist_res = self.client.get(
            f"/api/v1/monitors/{self.mon_a.id}/config-history/",
            HTTP_X_WORKSPACE_ID=str(self.ws_a.id),
        )
        self.assertEqual(hist_res.status_code, 200)
        hist_data = hist_res.json()
        url_events = [e for e in hist_data if e["action"] == "monitor.url_changed"]
        self.assertEqual(len(url_events), 1)
        self.assertEqual(url_events[0]["metadata"]["previous_url"], "https://old.example.com/health")
        self.assertEqual(url_events[0]["metadata"]["new_url"], "https://new.example.com/v2/health")
        self.assertNotIn("QUERY_SECRET", str(hist_data))
        self.assertNotIn("SUPER_SECRET_API_TOKEN_987654", str(hist_data))

        # Credential pinned to old.example.com must NEVER be sent to new.example.com
        captured_headers = {}

        class FakeResp:
            status_code = 200
            headers = {}

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def iter_bytes(self):
                yield b'{"ok": true}'

        class FakeClient:
            def __init__(self, *args, **kwargs):
                pass

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def stream(self, method, url, headers=None):
                captured_headers.update(headers or {})
                return FakeResp()

        with patch("apps.core.services.validate_and_resolve_public_url", return_value=("https://new.example.com/v2/health", ["93.184.216.34"])):
            with patch("apps.core.services.httpx.Client", FakeClient):
                execute_monitor_check(self.mon_a)
        self.assertNotIn("Authorization", captured_headers)

    def test_ssrf_protection_on_patch(self):
        self.client.force_authenticate(user=self.owner_a)
        for bad_url in (
            "http://127.0.0.1/admin",
            "http://169.254.169.254/latest/meta-data/",
            "http://localhost:8000/internal",
        ):
            res = self.client.patch(
                f"/api/v1/monitors/{self.mon_a.id}/",
                {"url": bad_url},
                HTTP_X_WORKSPACE_ID=str(self.ws_a.id),
                format="json",
            )
            self.assertEqual(res.status_code, 400)
            self.mon_a.refresh_from_db()
            self.assertEqual(self.mon_a.url, "https://old.example.com/health")

    def test_pause_resume_and_scheduler_skip_paused_monitor(self):
        from apps.core.models import MonitoringJob

        self.client.force_authenticate(user=self.owner_a)
        pause_res = self.client.post(
            f"/api/v1/monitors/{self.mon_a.id}/pause/",
            HTTP_X_WORKSPACE_ID=str(self.ws_a.id),
        )
        self.assertEqual(pause_res.status_code, 200)
        self.assertEqual(pause_res.json()["status"], "paused")
        self.assertFalse(pause_res.json()["is_active"])

        # Scheduler execute endpoint must skip paused monitors without outbound requests
        job = MonitoringJob.objects.create(
            monitor=self.mon_a,
            idempotency_key=f"paused-test-{self.mon_a.id}",
            status=MonitoringJob.JobStatus.LEASED,
        )
        with patch("apps.core.views.execute_monitor_check") as mock_exec:
            with patch("django.conf.settings.WORKER_SERVICE_TOKEN", "worker-test-secret"):
                # Worker-token authentication must still be enforced
                denied_res = self.client.post(
                    "/api/v1/automation/internal/execute-job/",
                    {"job_id": str(job.id)},
                    format="json",
                )
                self.assertEqual(denied_res.status_code, 403)

                sched_res = self.client.post(
                    "/api/v1/automation/internal/execute-job/",
                    {"job_id": str(job.id)},
                    HTTP_X_WORKER_TOKEN="worker-test-secret",
                    format="json",
                )
                replay_res = self.client.post(
                    "/api/v1/automation/internal/execute-job/",
                    {"job_id": str(job.id)},
                    HTTP_X_WORKER_TOKEN="worker-test-secret",
                    format="json",
                )
        self.assertEqual(sched_res.status_code, 200)
        self.assertEqual(sched_res.json()["status"], "skipped_paused")
        self.assertEqual(sched_res.json()["notifications_emitted"], 0)
        self.assertEqual(replay_res.status_code, 200)
        self.assertIn("idempotent", replay_res.json().get("detail", "").lower())
        mock_exec.assert_not_called()
        job.refresh_from_db()
        self.assertEqual(job.status, MonitoringJob.JobStatus.COMPLETED)
        self.assertEqual(Notification.objects.filter(workspace=self.ws_a).count(), 0)
        self.assertEqual(Incident.objects.filter(workspace=self.ws_a).count(), 0)

        # Manual check on paused monitor persists check without unpausing
        self.mon_a.refresh_from_db()
        chk = MonitorCheck.objects.create(
            monitor=self.mon_a,
            workspace=self.ws_a,
            status=Monitor.Status.ONLINE,
            http_status=200,
            response_time_ms=99,
        )
        from apps.core.services import update_monitor_state_and_incidents

        update_monitor_state_and_incidents(self.mon_a, chk)
        self.mon_a.refresh_from_db()
        self.assertEqual(self.mon_a.status, Monitor.Status.PAUSED)
        self.assertFalse(self.mon_a.is_active)

        # Resume reactivates monitor for scheduled checks
        resume_res = self.client.post(
            f"/api/v1/monitors/{self.mon_a.id}/resume/",
            HTTP_X_WORKSPACE_ID=str(self.ws_a.id),
        )
        self.assertEqual(resume_res.status_code, 200)
        self.assertEqual(resume_res.json()["status"], "pending")
        self.assertTrue(resume_res.json()["is_active"])

    def test_delete_monitor_rbac_workspace_isolation_and_plan_limit_release(self):
        # Viewer is denied PATCH, pause, resume, DELETE
        self.client.force_authenticate(user=self.viewer_a)
        for method, url in (
            ("patch", f"/api/v1/monitors/{self.mon_a.id}/"),
            ("post", f"/api/v1/monitors/{self.mon_a.id}/pause/"),
            ("post", f"/api/v1/monitors/{self.mon_a.id}/resume/"),
            ("delete", f"/api/v1/monitors/{self.mon_a.id}/"),
        ):
            fn = getattr(self.client, method)
            kwargs = {"HTTP_X_WORKSPACE_ID": str(self.ws_a.id)}
            if method == "patch":
                kwargs["format"] = "json"
                res = fn(url, {"name": "Blocked"}, **kwargs)
            else:
                res = fn(url, **kwargs)
            self.assertEqual(res.status_code, 403)

        # Foreign workspace owner cannot PATCH or DELETE mon_a
        self.client.force_authenticate(user=self.owner_b)
        self.assertEqual(
            self.client.patch(
                f"/api/v1/monitors/{self.mon_a.id}/",
                {"name": "Stolen"},
                HTTP_X_WORKSPACE_ID=str(self.ws_b.id),
                format="json",
            ).status_code,
            404,
        )
        self.assertEqual(
            self.client.delete(
                f"/api/v1/monitors/{self.mon_a.id}/",
                HTTP_X_WORKSPACE_ID=str(self.ws_b.id),
            ).status_code,
            404,
        )

        # Fill plan limit (2) and verify deleting mon_a frees a slot
        self.client.force_authenticate(user=self.owner_a)
        Monitor.objects.create(
            workspace=self.ws_a,
            name="Second Monitor",
            url="https://second.example.com/health",
        )
        with patch("apps.core.serializers.validate_and_resolve_public_url", return_value=("https://third.example.com/health", ["93.184.216.34"])):
            blocked = self.client.post(
                "/api/v1/monitors/",
                {"name": "Third Monitor", "url": "https://third.example.com/health", "monitor_type": "website"},
                HTTP_X_WORKSPACE_ID=str(self.ws_a.id),
                format="json",
            )
            self.assertEqual(blocked.status_code, 403)

            del_res = self.client.delete(
                f"/api/v1/monitors/{self.mon_a.id}/",
                HTTP_X_WORKSPACE_ID=str(self.ws_a.id),
            )
            self.assertEqual(del_res.status_code, 204)
            self.assertFalse(Monitor.objects.filter(id=self.mon_a.id).exists())
            self.assertTrue(
                AuditLog.objects.filter(workspace=self.ws_a, action="monitor.deleted").exists()
            )

            allowed = self.client.post(
                "/api/v1/monitors/",
                {"name": "Third Monitor", "url": "https://third.example.com/health", "monitor_type": "website"},
                HTTP_X_WORKSPACE_ID=str(self.ws_a.id),
                format="json",
            )
            self.assertEqual(allowed.status_code, 201)


