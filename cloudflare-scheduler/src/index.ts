export interface Env {
  BACKEND_API_URL: string;
  WORKER_SERVICE_TOKEN: string;
  BATCH_SIZE?: string;
  MAX_CONCURRENCY?: string;
}

interface ReadinessResponse {
  status: string;
  due_monitors: number;
  stale_leases: number;
  timestamp: string;
}

interface ClaimedJob {
  job_id: string;
  monitor_id: string;
  url: string;
  method: string;
  timeout_seconds: number;
}

interface ClaimResponse {
  claimed: ClaimedJob[];
  count: number;
  lease_expires_at: string;
}

function logEvent(level: 'info' | 'warn' | 'error', event: string, meta: Record<string, unknown> = {}) {
  console.log(
    JSON.stringify({
      ts: new Date().toISOString(),
      service: 'pulsewatch-scheduler',
      level,
      event,
      ...meta,
    })
  );
}

async function fetchWithRetry(url: string, init: RequestInit, maxAttempts = 3): Promise<Response> {
  let attempt = 0;
  let lastError: unknown;
  while (attempt < maxAttempts) {
    attempt += 1;
    try {
      const resp = await fetch(url, init);
      if (resp.status >= 500 && attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 300 * 2 ** (attempt - 1)));
        continue;
      }
      return resp;
    } catch (err) {
      lastError = err;
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 300 * 2 ** (attempt - 1)));
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Request failed after retries');
}

async function runBatch(env: Env, workerId: string): Promise<void> {
  const baseUrl = env.BACKEND_API_URL.replace(/\/+$/, '');
  const headers = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'X-Worker-Token': env.WORKER_SERVICE_TOKEN,
  };

  // 1. Check queue readiness
  const readyRes = await fetchWithRetry(`${baseUrl}/api/v1/automation/internal/queue-readiness/`, {
    method: 'GET',
    headers,
  });
  if (!readyRes.ok) {
    logEvent('error', 'readiness_failed', { status: readyRes.status });
    return;
  }
  const readiness = (await readyRes.json()) as ReadinessResponse;
  logEvent('info', 'readiness_ok', {
    due_monitors: readiness.due_monitors,
    stale_leases: readiness.stale_leases,
  });

  if (readiness.due_monitors > 0 || readiness.stale_leases > 0) {
    // 2. Atomically claim a bounded batch of due checks
    const batchSize = Math.min(Math.max(Number(env.BATCH_SIZE || 10), 1), 25);
    const claimRes = await fetchWithRetry(`${baseUrl}/api/v1/automation/internal/claim-jobs/`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ worker_id: workerId, batch_size: batchSize }),
    });

    if (!claimRes.ok) {
      logEvent('error', 'claim_failed', { status: claimRes.status });
    } else {
      const claimData = (await claimRes.json()) as ClaimResponse;
      logEvent('info', 'jobs_claimed', { count: claimData.count });

      // 3. Dispatch bounded-concurrency execution requests back to Django
      const concurrency = Math.min(Math.max(Number(env.MAX_CONCURRENCY || 4), 1), 8);
      const queue = [...claimData.claimed];

      const workers = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
        while (queue.length > 0) {
          const job = queue.shift();
          if (!job) break;
          try {
            const execRes = await fetchWithRetry(`${baseUrl}/api/v1/automation/internal/execute-job/`, {
              method: 'POST',
              headers,
              body: JSON.stringify({ job_id: job.job_id }),
            });
            logEvent(execRes.ok ? 'info' : 'warn', 'job_executed', {
              job_id: job.job_id,
              status: execRes.status,
            });
          } catch {
            logEvent('error', 'job_dispatch_error', { job_id: job.job_id });
          }
        }
      });

      await Promise.all(workers);
    }
  }

  // 4. Evaluate and deliver due daily/weekly scheduled Telegram reports (idempotent server-side)
  try {
    const reportsRes = await fetchWithRetry(`${baseUrl}/api/v1/automation/internal/run-reports/`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ worker_id: workerId }),
    });
    if (reportsRes.ok) {
      const summary = (await reportsRes.json()) as Record<string, unknown>;
      logEvent('info', 'reports_evaluated', {
        sent: summary.sent ?? 0,
        failed: summary.failed ?? 0,
        skipped: summary.skipped ?? 0,
        duplicates_prevented: summary.duplicates_prevented ?? 0,
      });
    } else {
      logEvent('warn', 'reports_eval_failed', { status: reportsRes.status });
    }
  } catch {
    logEvent('error', 'reports_dispatch_error', {});
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/health') {
      return new Response(
        JSON.stringify({
          status: 'ok',
          service: 'pulsewatch-scheduler',
          backend_configured: Boolean(env.BACKEND_API_URL),
          token_configured: Boolean(env.WORKER_SERVICE_TOKEN),
          timestamp: new Date().toISOString(),
        }),
        { headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response('Not Found', { status: 404 });
  },

  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    if (!env.BACKEND_API_URL || !env.WORKER_SERVICE_TOKEN) {
      logEvent('error', 'missing_config', {});
      return;
    }
    const workerId = `cf-cron-${controller.scheduledTime}`;
    ctx.waitUntil(runBatch(env, workerId));
  },
};
