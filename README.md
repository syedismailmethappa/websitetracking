# PulseWatch AI

**Intelligent Website & API Monitoring Platform**  
*Monitor everything. Detect problems. Stay online.*

PulseWatch AI is a production-ready monitoring SaaS combining:

- **Frontend (`/`)**: React + TypeScript + Vite + Tailwind CSS + Framer Motion + Recharts + TanStack Query + React Router
- **Backend (`/backend`)**: Python + Django + Django REST Framework + PostgreSQL + Cookie-based JWT refresh rotation + OpenAPI/Swagger (`drf-spectacular`)
- **Scheduler (`/cloudflare-scheduler`)**: Standalone TypeScript Cloudflare Worker running every 5 minutes with atomic job claims, expiring leases, and service-token auth
- **AI (optional)**: Server-side Google Gemini integration for redacted root-cause troubleshooting (app runs completely without Gemini)

## Local Setup (Windows PowerShell)

```powershell
.\scripts\setup-windows.ps1
.\scripts\start-backend.ps1
.\scripts\start-frontend.ps1
```

Run backend tests:

```powershell
.\scripts\test-backend.ps1
```

## Preview Mode Notice

When `VITE_API_ORIGIN` is unset or the Django API is unreachable (such as in browser-only preview environments), the frontend explicitly switches to **Preview Mode** displaying labeled demonstration data and disabling live monitoring writes and credential storage. Never treat Preview Mode data as live check output.

## Key API Endpoints

- `GET /api/health/`
- `GET /api/schema/`
- `GET /api/docs/` (Swagger UI)
- `POST /api/v1/auth/register/`, `login/`, `refresh/`, `logout/`, `GET me/`
- `/api/v1/monitors/`
- `/api/v1/incidents/`
- `/api/v1/notifications/`
- `/api/v1/status-pages/`
- `GET /api/v1/public/status/<slug>/`
- `GET /api/v1/analytics/`
- `POST /api/v1/ai/troubleshoot/`
- `GET /api/v1/automation/internal/queue-readiness/`
- `POST /api/v1/automation/internal/claim-jobs/`
- `POST /api/v1/automation/internal/execute-job/`

See [`DEPLOYMENT.md`](./DEPLOYMENT.md) for Neon PostgreSQL, Render, Cloudflare Workers, free-tier limits, and secret configuration instructions.
