from datetime import timedelta
from unittest.mock import patch

from django.conf import settings
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient
from rest_framework.throttling import ScopedRateThrottle, UserRateThrottle
from rest_framework_simplejwt.tokens import AccessToken, RefreshToken

from apps.core.models import (
    Incident,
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


