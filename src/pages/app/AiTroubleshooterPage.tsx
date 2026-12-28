import { useEffect, useState, type FormEvent } from 'react';
import { Bot, ShieldCheck } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { apiRequest } from '../../lib/api';
import { DEMO_AI_PLAYBOOKS } from '../../lib/demoData';
import type { AITroubleshootingResult } from '../../types';

const ERROR_PRESETS = [
  { key: '502', label: 'HTTP 502 Bad Gateway' },
  { key: '500', label: 'HTTP 500 Internal Server Error' },
  { key: '503', label: 'HTTP 503 Service Unavailable' },
  { key: 'timeout', label: 'Connection Timeout' },
  { key: 'dns', label: 'DNS Resolution Failure' },
  { key: 'ssl', label: 'SSL / TLS Validation Error' },
  { key: '401', label: 'HTTP 401 / 403 Auth Error' },
];

export function AiTroubleshooterPage({
  initialSeed,
}: {
  initialSeed?: { errorKey: string; summary: string } | null;
} = {}) {
  const { mode, health } = useAuth();
  const [selectedError, setSelectedError] = useState(initialSeed?.errorKey || '502');
  const [context, setContext] = useState(
    initialSeed?.summary ||
      'Upstream reverse proxy returned HTTP 502 after TLS handshake succeeded in 41ms.'
  );
  const [result, setResult] = useState<AITroubleshootingResult>(
    DEMO_AI_PLAYBOOKS[initialSeed?.errorKey || '502'] || DEMO_AI_PLAYBOOKS['502']
  );
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!initialSeed) return;
    setSelectedError(initialSeed.errorKey);
    setContext(initialSeed.summary);
    setResult(DEMO_AI_PLAYBOOKS[initialSeed.errorKey] || DEMO_AI_PLAYBOOKS['502']);
    setNotice('');
  }, [initialSeed]);

  const handleAnalyze = async (e: FormEvent) => {
    e.preventDefault();
    setNotice('');

    if (mode === 'preview' || !health.geminiConfigured) {
      const sample = DEMO_AI_PLAYBOOKS[selectedError] || DEMO_AI_PLAYBOOKS['502'];
      setResult(sample);
      setNotice(
        mode === 'preview'
          ? 'Preview Mode: showing cached demonstration troubleshooting template. Live Gemini requests run server-side inside Django.'
          : 'GEMINI_API_KEY is not configured on the Django server. Core monitoring continues to work normally.'
      );
      return;
    }

    setLoading(true);
    try {
      const data = await apiRequest<AITroubleshootingResult>('/api/v1/ai/troubleshoot/', {
        method: 'POST',
        body: JSON.stringify({ error_code: selectedError, redacted_summary: context }),
      });
      setResult(data);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to reach AI troubleshooting endpoint.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-[#10241D] dark:text-[#F8FAFC]">AI Troubleshooting Assistant</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Optional server-side Gemini integration. Observed facts are strictly separated from AI hypotheses.
        </p>
      </div>

      <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-4 flex items-start gap-3 text-xs text-[#52645D] dark:text-[#94A3B8]">
        <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-[#22C55E] shrink-0 mt-0.5" aria-hidden="true" />
        <span>
          Privacy boundary: Authorization headers, credentials, cookies, tokens, and raw response bodies are never transmitted to Gemini. Requests are rate-limited, cached, and quota-tracked per workspace.
        </span>
      </div>

      <form onSubmit={handleAnalyze} className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-5 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label htmlFor="ai-err" className="block text-xs font-medium text-[#10241D] dark:text-[#CBD5E1] mb-1.5">
              Observed error category
            </label>
            <select
              id="ai-err"
              value={selectedError}
              onChange={(e) => setSelectedError(e.target.value)}
              className="w-full rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#0B1218] px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-[#10B981]"
            >
              {ERROR_PRESETS.map((p) => (
                <option key={p.key} value={p.key}>{p.label}</option>
              ))}
            </select>
          </div>
          <div className="md:col-span-2">
            <label htmlFor="ai-ctx" className="block text-xs font-medium text-[#10241D] dark:text-[#CBD5E1] mb-1.5">
              Redacted diagnostic summary (no secrets)
            </label>
            <input
              id="ai-ctx"
              type="text"
              value={context}
              onChange={(e) => setContext(e.target.value)}
              className="w-full rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#0B1218] px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-[#10B981]"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-[11px] text-slate-500">
            Status: {mode === 'preview' ? 'Preview sample' : health.geminiConfigured ? 'Gemini enabled on backend' : 'Gemini not configured (optional)'}
          </span>
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#047857] dark:bg-[#10B981] dark:text-[#04140F] hover:bg-[#065F46] dark:hover:bg-[#059669] text-white text-xs font-medium cursor-pointer disabled:opacity-50"
          >
            <Bot className="w-4 h-4" aria-hidden="true" />
            {loading ? 'Analyzing...' : mode === 'preview' ? 'View Sample Breakdown' : 'Analyze Error'}
          </button>
        </div>

        {notice && (
          <p className="text-xs text-amber-700 dark:text-amber-300">{notice}</p>
        )}
      </form>

      {/* Structured 5-part output */}
      <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] divide-y divide-[#DDE7E3] dark:divide-[#1D2B35]">
        <div className="p-5 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-[#10241D] dark:text-[#F8FAFC]">{result.errorCode}</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Source: {result.source === 'gemini' ? 'Gemini API (server-side)' : 'Sample demonstration guide'}
              {result.cached ? ' · Cached response' : ''}
            </p>
          </div>
        </div>

        <div className="p-5">
          <h4 className="text-xs font-semibold text-emerald-700 dark:text-[#22C55E] mb-2">
            1. Observed Facts (recorded telemetry)
          </h4>
          <ul className="list-disc list-inside space-y-1 text-xs text-[#10241D] dark:text-[#CBD5E1]">
            {result.observedFacts.map((item, idx) => <li key={idx}>{item}</li>)}
          </ul>
        </div>

        <div className="p-5">
          <h4 className="text-xs font-semibold text-amber-700 dark:text-[#F59E0B] mb-2">
            2. Possible Causes (AI hypotheses — verify against origin logs)
          </h4>
          <ul className="list-disc list-inside space-y-1 text-xs text-[#10241D] dark:text-[#CBD5E1]">
            {result.possibleCauses.map((item, idx) => <li key={idx}>{item}</li>)}
          </ul>
        </div>

        <div className="p-5 grid grid-cols-1 md:grid-cols-3 gap-6">
          <div>
            <h4 className="text-xs font-semibold text-[#10241D] dark:text-[#F8FAFC] mb-2">3. Recommended Diagnostic Steps</h4>
            <ul className="list-decimal list-inside space-y-1.5 text-xs text-[#52645D] dark:text-[#94A3B8]">
              {result.diagnosticSteps.map((item, idx) => <li key={idx}>{item}</li>)}
            </ul>
          </div>
          <div>
            <h4 className="text-xs font-semibold text-[#10241D] dark:text-[#F8FAFC] mb-2">4. Suggested Fixes</h4>
            <ul className="list-decimal list-inside space-y-1.5 text-xs text-[#52645D] dark:text-[#94A3B8]">
              {result.suggestedFixes.map((item, idx) => <li key={idx}>{item}</li>)}
            </ul>
          </div>
          <div>
            <h4 className="text-xs font-semibold text-[#10241D] dark:text-[#F8FAFC] mb-2">5. Prevention Recommendations</h4>
            <ul className="list-decimal list-inside space-y-1.5 text-xs text-[#52645D] dark:text-[#94A3B8]">
              {result.preventionTips.map((item, idx) => <li key={idx}>{item}</li>)}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
