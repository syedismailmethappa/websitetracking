# PulseWatch AI — Deployment Guide

Deploy PulseWatch AI using free-tier-friendly services:

- **Database**: Neon PostgreSQL
- **Backend**: Render (Docker Web Service)
- **Frontend**: Cloudflare Workers (Static Assets) or Cloudflare Pages
- **Scheduler**: Standalone Cloudflare Worker Cron Triggers (`cloudflare-scheduler/`)

---

## 1. Neon PostgreSQL Setup

1. Create a free Neon project and database.
2. Copy the pooled connection string (`postgresql://user:password@host/db?sslmode=require`).
3. Keep `DATABASE_URL` secret; do not commit it.

**Free-tier limits to keep in mind**: storage cap (~0.5 GB), compute auto-suspend after idle periods, and monthly active compute-hour quotas. PulseWatch includes retention policies (7 days on Free, configurable on Pro) to minimize database growth.

---

## 2. Django Backend on Render

1. Push this repository to GitHub.
2. In Render, create a new Blueprint or Docker Web Service pointing to `render.yaml` / `Dockerfile`.
3. Configure environment variables from `backend/.env.example`:
   - `DJANGO_SECRET_KEY`: strong random secret
   - `DJANGO_DEBUG`: `false`
   - `DATABASE_URL`: Neon connection string
   - `DJANGO_ALLOWED_HOSTS`: `<your-render-service>.onrender.com`
   - `CORS_ALLOWED_ORIGINS`: `https://<your-frontend>.workers.dev`
   - `CSRF_TRUSTED_ORIGINS`: `https://<your-frontend>.workers.dev`
   - `FRONTEND_URL`: `https://<your-frontend>.workers.dev`
   - `FIELD_ENCRYPTION_KEY`: generate via `python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"`
   - `WORKER_SERVICE_TOKEN`: long random token shared ONLY with `cloudflare-scheduler`
   - Optional: `GEMINI_API_KEY`, `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN`, `GMAIL_SENDER_EMAIL`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_DEFAULT_CHAT_ID`, `TELEGRAM_DEFAULT_WORKSPACE_ID`
4. Run database migrations after deploying schema updates:
   - `python manage.py makemigrations && python manage.py migrate`
5. Verify `GET https://<your-render-service>.onrender.com/api/health/` returns `{"status":"ok","database":"ok",...}` and Swagger loads at `/api/docs/`.

**Telegram Bot notifications & multi-workspace safety**:
- Create a bot via `@BotFather` and set `TELEGRAM_BOT_TOKEN` on Render (server-side only; never expose to the frontend or logs).
- Set `TELEGRAM_DEFAULT_CHAT_ID` to the target chat or group ID.
- In multi-workspace deployments, set `TELEGRAM_DEFAULT_WORKSPACE_ID` (workspace UUID or slug) to bind the default chat to one workspace and prevent events from other workspaces from leaking into it. Other workspaces can configure their own encrypted chat ID via the Owner/Admin channel API (`PATCH /api/v1/notifications/channels/telegram/`).
- Automated alerts cover downtime, recovery, slow response, SSL certificate expiry, and domain expiry via both manual checks and the Cloudflare scheduled worker.

**Free-tier notes**: Render free web services spin down after inactivity; cold starts can temporarily delay incoming checks. Do **not** configure monitors solely to prevent platform sleep policies.

---

## 3. Standalone Cloudflare Scheduler Worker

```bash
cd cloudflare-scheduler
npm install
npx wrangler secret put BACKEND_API_URL
npx wrangler secret put WORKER_SERVICE_TOKEN
npx wrangler deploy
```

- Cron schedule: `*/5 * * * *` (every 5 minutes)
- Health endpoint: `GET https://<scheduler>.workers.dev/health`
- Claims jobs atomically with expiring leases and retries with exponential backoff.

---

## 4. React Frontend on Cloudflare

Set `VITE_API_ORIGIN=https://<your-render-service>.onrender.com` during build:

```bash
npm ci
npm run build
npx wrangler deploy
```

`wrangler.jsonc` serves `./dist` with SPA fallback handling so routes like `/app`, `/pricing`, and `/status/my-company` resolve properly.

---

## 5. GitHub Actions CI

`.github/workflows/ci.yml` runs on push/PR:
- Frontend: `npm run lint` (TypeScript) and `npm run build`
- Scheduler: `npm run typecheck`
- Backend: `python manage.py makemigrations --check --dry-run` and `python manage.py test apps.core.tests`

Configure zero production secrets in CI test jobs.
