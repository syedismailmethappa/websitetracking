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
        res_foreign = self.client.get("/api/v1/monitors/", HTTP_X_WORKSPACE_ID=str(self.ws_foreign.id))
        self.assertEqual(res_foreign.status_code, 200)
        foreign_names = [m["name"] for m in res_foreign.json()]
        self.assertNotIn("Foreign Monitor", foreign_names)

        # Malformed workspace ID gracefully falls back without 500
        res_bad = self.client.get("/api/v1/monitors/", HTTP_X_WORKSPACE_ID="not-a-valid-uuid")
        self.assertEqual(res_bad.status_code, 200)
        self.assertNotIn("Foreign Monitor", [m["name"] for m in res_bad.json()])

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

