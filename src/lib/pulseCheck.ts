export type PulseStatus = 'idle' | 'checking' | 'reachable' | 'slow' | 'unreachable';

export interface PulseCheckResult {
  id: string;
  url: string;
  host: string;
  status: Exclude<PulseStatus, 'idle' | 'checking'>;
  latencyMs: number | null;
  checkedAt: string;
  note: string;
}

export const PRESET_SITES = [
  { label: 'example.com', url: 'https://example.com' },
  { label: 'github.com', url: 'https://github.com' },
  { label: 'cloudflare.com', url: 'https://cloudflare.com' },
  { label: 'wikipedia.org', url: 'https://www.wikipedia.org' },
];

export function normalizeWebsiteUrl(raw: string): { url: string; host: string } | { error: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { error: 'Enter a website URL to check.' };
  }

  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return { error: 'Please enter a valid website address (for example: example.com).' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { error: 'Only http:// and https:// websites can be checked.' };
  }

  if (!parsed.hostname || !parsed.hostname.includes('.')) {
    if (parsed.hostname !== 'localhost') {
      return { error: 'Enter a full domain name (for example: github.com).' };
    }
  }

  return {
    url: parsed.toString(),
    host: parsed.host,
  };
}

export async function runRealPulseCheck(
  rawUrl: string,
  timeoutMs = 8000
): Promise<PulseCheckResult> {
  const normalized = normalizeWebsiteUrl(rawUrl);
  if ('error' in normalized) {
    throw new Error(normalized.error);
  }

  const { url, host } = normalized;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  const start = performance.now();

  try {
    // Cache-busted real network request from the browser.
    // mode: 'no-cors' allows completing DNS + TCP + TLS + HTTP round-trip to any public website.
    const probeUrl = new URL(url);
    probeUrl.searchParams.set('_pw_pulse', String(Date.now()));

    await fetch(probeUrl.toString(), {
      method: 'GET',
      mode: 'no-cors',
      cache: 'no-store',
      redirect: 'follow',
      signal: controller.signal,
    });

    const elapsed = Math.max(1, Math.round(performance.now() - start));
    const isSlow = elapsed >= 900;

    return {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      url,
      host,
      status: isSlow ? 'slow' : 'reachable',
      latencyMs: elapsed,
      checkedAt: new Date().toISOString(),
      note: isSlow
        ? 'Site responded, though round-trip time is elevated.'
        : 'Site responded to a live browser reachability probe.',
    };
  } catch (err) {
    const timedOut = err instanceof DOMException && err.name === 'AbortError';
    return {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      url,
      host,
      status: 'unreachable',
      latencyMs: null,
      checkedAt: new Date().toISOString(),
      note: timedOut
        ? `No response within ${Math.round(timeoutMs / 1000)} seconds.`
        : 'Unable to reach this website from the browser (offline, blocked, DNS, or TLS error).',
    };
  } finally {
    window.clearTimeout(timer);
  }
}

export function getPulseStatusLabel(status: PulseStatus): string {
  switch (status) {
    case 'checking':
      return 'Checking';
    case 'reachable':
      return 'Online';
    case 'slow':
      return 'Slow response';
    case 'unreachable':
      return 'Unreachable';
    default:
      return 'Ready';
  }
}
