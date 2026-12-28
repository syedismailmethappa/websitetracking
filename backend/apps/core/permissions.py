import hmac

from django.conf import settings
from rest_framework.permissions import BasePermission

from .models import WorkspaceMember


class IsWorkspaceMember(BasePermission):
    """Requires membership in the target workspace passed via header or query param."""

    def has_permission(self, request, view):
        if not request.user or not request.user.is_authenticated:
            return False
        ws_id = request.headers.get("X-Workspace-Id") or request.query_params.get("workspace_id")
        if not ws_id:
            return True  # List views filter strictly by user memberships
        return WorkspaceMember.objects.filter(workspace_id=ws_id, user=request.user).exists()


class IsWorkspaceWriter(BasePermission):
    """Allows Owner, Admin, or Member to mutate workspace resources; blocks Viewer."""

    ALLOWED_ROLES = {
        WorkspaceMember.Role.OWNER,
        WorkspaceMember.Role.ADMIN,
        WorkspaceMember.Role.MEMBER,
    }

    def has_permission(self, request, view):
        if not request.user or not request.user.is_authenticated:
            return False
        if request.method in ("GET", "HEAD", "OPTIONS"):
            return True
        ws_id = request.headers.get("X-Workspace-Id") or request.data.get("workspace_id")
        if not ws_id:
            return True
        return WorkspaceMember.objects.filter(
            workspace_id=ws_id, user=request.user, role__in=self.ALLOWED_ROLES
        ).exists()


class HasWorkerServiceToken(BasePermission):
    """Constant-time validation of standalone Cloudflare Scheduler service token."""

    def has_permission(self, request, view):
        expected = getattr(settings, "WORKER_SERVICE_TOKEN", "")
        if not expected:
            return False
        auth_header = request.headers.get("X-Worker-Token", "")
        if not auth_header:
            return False
        return hmac.compare_digest(auth_header.encode("utf-8"), expected.encode("utf-8"))
