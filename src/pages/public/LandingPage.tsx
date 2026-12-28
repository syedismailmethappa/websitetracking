import { useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  Activity,
  ArrowRight,
  Bot,
  ChevronDown,
  FileSpreadsheet,
  FileText,
  Globe,
  Radio,
  Send,
  Server,
  ShieldCheck,
  Siren,
} from 'lucide-react';
import { PublicHeader } from '../../components/layout/PublicHeader';
import { PublicFooter } from '../../components/layout/PublicFooter';
import { HeroDashboardDemo } from '../../components/landing/HeroDashboardDemo';

const CAPABILITIES = [
  {
    number: '01',
    title: 'Website & REST API Monitoring',
    description:
      'Verify HTTP status codes, JSON payload assertions, latency thresholds, and retry counts with full check history and URL change baselines.',
    icon: Globe,
  },
  {
    number: '02',
    title: 'Strict TLS & SSL Expiry Warnings',
    description:
      'Enforce hostname and chain verification on every check with expiry warnings at 30, 14, 7, and 1 day before certificates lapse.',
    icon: ShieldCheck,
  },
  {
    number: '03',
    title: 'Domain & DNS Record Tracking',
    description:
      'Monitor A, AAAA, CNAME, MX, TXT, and NS record diffs alongside domain expiry data strictly when RDAP records are returned.',
    icon: Radio,
  },
  {
    number: '04',
    title: 'Deduplicated Incident Workflow',
    description:
      'Open a single incident when failure thresholds pass, post public updates, schedule maintenance windows, and auto-resolve on recovery.',
    icon: Siren,
  },
  {
    number: '05',
    title: 'Branded Public Status Pages',
    description:
      'Publish clean /status/<slug> pages showing 30-day and 90-day uptime bars without exposing private URLs, tokens, or unobserved periods as healthy.',
    icon: Activity,
  },
  {
    number: '06',
    title: 'Reports & Export History',
    description:
      'Generate A4 PDF reports with response charts and formula-safe CSV exports across daily, weekly, monthly, incident, and custom ranges.',
    icon: FileText,
  },
];

const FAQS = [
  {
    q: 'Are AI suggestions required to monitor services?',
    a: 'No. Gemini troubleshooting runs strictly server-side on demand for redacted incident metadata. Uptime checks, SSL, DNS, status pages, Telegram reports, and exports work independently without AI.',
  },
  {
    q: 'How are unobserved periods handled in uptime reports?',
    a: 'Periods without recorded database checks are excluded from uptime percentages and surfaced honestly as monitoring coverage and neutral bars on status pages.',
  },
  {
    q: 'How are API credentials protected?',
    a: 'Authentication headers are encrypted at rest on the Django backend, pinned to the original target origin, redacted from logs and previews, and never sent to Gemini.',
  },
  {
    q: 'What does Preview Mode show?',
    a: 'When the Django backend is unreachable via VITE_API_ORIGIN, PulseWatch AI switches to a read-only Preview Mode with clearly labeled demonstration data so no fabricated metrics appear in live mode.',
  },
];

function HeartbeatBackdrop() {
  return (
    <svg
      viewBox="0 0 960 120"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="w-full h-24 text-[#10B981]/20 dark:text-[#10B981]/22"
      aria-hidden="true"
    >
      <path
        d="M0 68H210L235 68L252 34L274 96L294 52L308 68H470L486 68L502 42L520 88L538 58L550 68H720L738 26L760 100L782 54L796 68H960"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="252" cy="34" r="3" fill="#38BDF8" fillOpacity="0.65" />
      <circle cx="738" cy="26" r="3" fill="#10B981" fillOpacity="0.7" />
    </svg>
  );
}

export function LandingPage() {
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  return (
    <div className="min-h-screen flex flex-col bg-[#F4F7F6] dark:bg-[#080D12] text-[#10241D] dark:text-[#F8FAFC]">
      <PublicHeader />

      <main className="flex-1">
        {/* Hero */}
        <section className="max-w-[1280px] mx-auto px-5 pt-14 pb-16 lg:pt-20 lg:pb-20">
          <div className="max-w-3xl">
            <motion.h1
              initial={{ opacity: 0.92, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35 }}
              className="text-4xl sm:text-5xl lg:text-[54px] font-semibold tracking-tight leading-[1.08] text-[#10241D] dark:text-[#F8FAFC]"
              style={{ textWrap: 'balance' }}
            >
              Operational clarity for every website, API, and certificate.
            </motion.h1>
            <p className="mt-5 text-base sm:text-lg text-[#52645D] dark:text-[#94A3B8] leading-relaxed max-w-2xl">
              PulseWatch AI monitors public endpoints, tracks TLS and DNS health, publishes honest status pages, and delivers scheduled Telegram reports with optional Gemini incident troubleshooting.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link
                to="/register"
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#047857] dark:bg-[#10B981] dark:text-[#04140F] hover:bg-[#065F46] dark:hover:bg-[#059669] rounded-lg transition-colors whitespace-nowrap"
              >
                Get Started
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
              <Link
                to="/login"
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-[#10241D] dark:text-[#F8FAFC] border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] hover:bg-[#F4F7F6] dark:hover:bg-[#17232D] rounded-lg transition-colors whitespace-nowrap"
              >
                Sign In
              </Link>
              <Link
                to="/app"
                className="inline-flex items-center gap-1.5 px-3 py-2.5 text-sm font-medium text-[#047857] dark:text-[#10B981] hover:underline whitespace-nowrap"
              >
                Explore Preview Console
              </Link>
            </div>
          </div>

          <div className="mt-6 -mb-4 overflow-hidden pointer-events-none" aria-hidden="true">
            <HeartbeatBackdrop />
          </div>

          <HeroDashboardDemo />
        </section>

        {/* Capabilities */}
        <section
          id="capabilities"
          className="border-t border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#0B1218] py-20"
        >
          <div className="max-w-[1280px] mx-auto px-5">
            <div className="max-w-2xl mb-12">
              <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#10241D] dark:text-[#F8FAFC]">
                Built around honest telemetry and workspace isolation
              </h2>
              <p className="mt-3 text-sm sm:text-base text-[#52645D] dark:text-[#94A3B8]">
                Every check runs on scheduled 5-minute intervals, stores real timings in PostgreSQL, and surfaces gaps transparently instead of assuming unobserved windows are healthy.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-10">
              {CAPABILITIES.map((cap) => {
                const Icon = cap.icon;
                return (
                  <div key={cap.number} className="border-t border-[#DDE7E3] dark:border-[#1D2B35] pt-5">
                    <div className="flex items-center justify-between mb-3">
                      <span className="font-mono-tabular text-xs text-[#64748B]">{cap.number}</span>
                      <Icon className="w-4 h-4 text-[#047857] dark:text-[#10B981]" aria-hidden="true" />
                    </div>
                    <h3 className="text-base font-semibold text-[#10241D] dark:text-[#F8FAFC]">{cap.title}</h3>
                    <p className="mt-2 text-sm text-[#52645D] dark:text-[#94A3B8] leading-relaxed">
                      {cap.description}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Telegram Alerts & AI Troubleshooting */}
        <section id="alerts" className="border-t border-[#DDE7E3] dark:border-[#1D2B35] py-20">
          <div className="max-w-[1280px] mx-auto px-5 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-5">
              <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#10241D] dark:text-[#F8FAFC]">
                Automated Telegram alerts and grounded AI analysis
              </h2>
              <p className="mt-3 text-sm text-[#52645D] dark:text-[#94A3B8] leading-relaxed">
                Receive daily and weekly availability summaries in your preferred timezone alongside immediate incident notifications. Optional Gemini analysis operates strictly on redacted incident metadata.
              </p>
              <div className="mt-6 space-y-4">
                {[
                  {
                    icon: Send,
                    title: 'Scheduled Daily & Weekly Reports',
                    desc: 'Automated IST (Asia/Kolkata) or custom timezone delivery with idempotent duplicate protection.',
                  },
                  {
                    icon: Bot,
                    title: 'Facts Separated From AI Suggestions',
                    desc: 'Confirmed telemetry is always visually separated from AI root-cause hypotheses and verification steps.',
                  },
                  {
                    icon: Server,
                    title: 'Server-Side Secret Boundaries',
                    desc: 'Telegram tokens, Gmail OAuth credentials, and API keys stay in server environment variables.',
                  },
                ].map((item) => {
                  const Icon = item.icon;
                  return (
                    <div key={item.title} className="flex items-start gap-3">
                      <Icon className="w-4 h-4 text-[#047857] dark:text-[#10B981] shrink-0 mt-1" aria-hidden="true" />
                      <div>
                        <h3 className="text-sm font-semibold text-[#10241D] dark:text-[#F8FAFC]">{item.title}</h3>
                        <p className="text-xs text-[#52645D] dark:text-[#94A3B8] mt-0.5 leading-relaxed">{item.desc}</p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-5 space-y-3">
                <p className="text-xs font-semibold text-[#047857] dark:text-[#10B981]">
                  Daily Report Sample (Demo)
                </p>
                <div className="space-y-1.5 text-xs font-mono-tabular text-[#52645D] dark:text-[#94A3B8]">
                  <div className="flex justify-between">
                    <span>Schedule</span>
                    <span className="text-[#10241D] dark:text-[#F8FAFC]">08:00 IST</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Services</span>
                    <span className="text-[#10241D] dark:text-[#F8FAFC]">Online · Degraded · Offline</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Metrics</span>
                    <span className="text-[#10241D] dark:text-[#F8FAFC]">Uptime · Coverage · Latency</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Warnings</span>
                    <span className="text-[#10241D] dark:text-[#F8FAFC]">SSL & Domain Expiry</span>
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-5 space-y-3">
                <p className="text-xs font-semibold text-sky-700 dark:text-[#38BDF8]">
                  AI Troubleshooting Output
                </p>
                <ul className="space-y-1.5 text-xs text-[#52645D] dark:text-[#94A3B8]">
                  <li>1. Observed telemetry facts</li>
                  <li>2. Possible root-cause hypotheses</li>
                  <li>3. Error classification & severity</li>
                  <li>4. Recommended diagnostic steps</li>
                  <li>5. Independent verification reminder</li>
                </ul>
              </div>

              <div className="sm:col-span-2 rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-5 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <FileSpreadsheet className="w-5 h-5 text-[#047857] dark:text-[#10B981] shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <h3 className="text-sm font-semibold text-[#10241D] dark:text-[#F8FAFC]">
                      Branded PDF & Formula-Safe CSV Exports
                    </h3>
                    <p className="text-xs text-[#52645D] dark:text-[#94A3B8] mt-0.5">
                      Daily, weekly, monthly, individual service, incident history, SSL/domain, and custom date ranges (up to 92 days).
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Public Status Page Preview */}
        <section
          id="status-preview"
          className="border-t border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#0B1218] py-20"
        >
          <div className="max-w-[1280px] mx-auto px-5 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-5">
              <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#10241D] dark:text-[#F8FAFC]">
                Public status pages that never fabricate uptime
              </h2>
              <p className="mt-3 text-sm text-[#52645D] dark:text-[#94A3B8] leading-relaxed">
                Share real availability at <span className="font-mono-tabular">/status/your-slug</span> with service groups, 30-day and 90-day timelines, scheduled maintenance, and customer-safe incident updates.
              </p>
              <Link
                to="/register"
                className="mt-6 inline-flex items-center gap-2 text-sm font-semibold text-[#047857] dark:text-[#10B981] hover:underline"
              >
                Create your status page
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
            </div>

            <div className="lg:col-span-7 rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-[#F4F7F6] dark:bg-[#111A22] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#DDE7E3] dark:border-[#1D2B35]">
                <span className="text-sm font-semibold text-[#10241D] dark:text-[#F8FAFC]">
                  Sample Status Page (Demo)
                </span>
                <span className="text-xs font-medium text-[#047857] dark:text-[#22C55E]">
                  Operational · 30-day window
                </span>
              </div>
              {[
                { name: 'Customer Web App', state: 'Operational', pct: '99.94%' },
                { name: 'Public REST API', state: 'Degraded', pct: '98.40%' },
                { name: 'Webhook Delivery', state: 'Insufficient Data', pct: 'Unobserved' },
              ].map((row, rIdx) => (
                <div key={row.name} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[#10241D] dark:text-[#F8FAFC]">{row.name}</span>
                    <span className="font-mono-tabular text-[#64748B]">
                      {row.pct} · {row.state}
                    </span>
                  </div>
                  <div className="grid grid-cols-30 gap-[2px]" aria-hidden="true">
                    {Array.from({ length: 30 }).map((_, i) => {
                      let color = 'bg-[#22C55E]/80';
                      if (rIdx === 2) color = i < 24 ? 'bg-[#DDE7E3] dark:bg-[#64748B]/40' : 'bg-[#22C55E]/70';
                      else if (rIdx === 1 && (i === 11 || i === 22)) color = 'bg-[#F59E0B]';
                      else if (rIdx === 0 && i === 4) color = 'bg-[#DDE7E3] dark:bg-[#64748B]/40';
                      return <div key={i} className={`h-4 rounded-[2px] ${color}`} />;
                    })}
                  </div>
                </div>
              ))}
              <p className="text-[11px] text-[#64748B]">
                Neutral bars represent days with no recorded checks — excluded from uptime calculations.
              </p>
            </div>
          </div>
        </section>

        {/* Pricing summary */}
        <section className="border-t border-[#DDE7E3] dark:border-[#1D2B35] py-20">
          <div className="max-w-[1280px] mx-auto px-5">
            <div className="flex flex-wrap items-end justify-between gap-4 mb-10">
              <div>
                <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#10241D] dark:text-[#F8FAFC]">
                  Plan limits enforced server-side
                </h2>
                <p className="mt-2 text-sm text-[#52645D] dark:text-[#94A3B8]">
                  Start with the Free plan. Billing integration is deferred for development safety.
                </p>
              </div>
              <Link to="/pricing" className="text-sm font-medium text-[#047857] dark:text-[#10B981] hover:underline">
                View full comparison
              </Link>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-6 flex flex-col">
                <p className="text-xs font-medium text-[#64748B]">For solo builders and staging apps</p>
                <h3 className="mt-1 text-2xl font-semibold text-[#10241D] dark:text-[#F8FAFC]">Free</h3>
                <p className="mt-3 text-sm text-[#52645D] dark:text-[#94A3B8]">
                  10 monitors · 5-minute minimum interval · 7-day detailed history · 1 public status page
                </p>
                <Link
                  to="/register"
                  className="mt-6 inline-flex justify-center py-2.5 px-4 rounded-lg border border-[#DDE7E3] dark:border-[#1D2B35] text-xs font-semibold text-[#10241D] dark:text-[#F8FAFC] hover:bg-[#F4F7F6] dark:hover:bg-[#17232D] transition-colors"
                >
                  Create free workspace
                </Link>
              </div>

              <div className="rounded-xl border border-[#047857]/40 dark:border-[#10B981]/40 bg-white dark:bg-[#111A22] p-6 flex flex-col">
                <p className="text-xs font-medium text-[#047857] dark:text-[#10B981]">For growing operations teams</p>
                <h3 className="mt-1 text-2xl font-semibold text-[#10241D] dark:text-[#F8FAFC]">Pro</h3>
                <p className="mt-3 text-sm text-[#52645D] dark:text-[#94A3B8]">
                  100 monitors (configurable) · 90-day history · Team RBAC · 5 public status pages · Advanced analytics
                </p>
                <Link
                  to="/pricing"
                  className="mt-6 inline-flex justify-center py-2.5 px-4 rounded-lg bg-[#047857] dark:bg-[#10B981] dark:text-[#04140F] hover:bg-[#065F46] dark:hover:bg-[#059669] text-xs font-semibold text-white transition-colors"
                >
                  Explore Pro limits
                </Link>
              </div>
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section className="border-t border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#0B1218] py-20">
          <div className="max-w-3xl mx-auto px-5">
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#10241D] dark:text-[#F8FAFC] mb-8">
              Frequently asked questions
            </h2>
            <div className="divide-y divide-[#DDE7E3] dark:divide-[#1D2B35] border-y border-[#DDE7E3] dark:border-[#1D2B35]">
              {FAQS.map((item, idx) => (
                <div key={item.q}>
                  <button
                    type="button"
                    onClick={() => setOpenFaq(openFaq === idx ? null : idx)}
                    className="w-full py-4 flex items-center justify-between gap-4 text-left text-sm font-medium text-[#10241D] dark:text-[#F8FAFC] cursor-pointer"
                  >
                    <span>{item.q}</span>
                    <ChevronDown
                      className={`w-4 h-4 shrink-0 text-[#64748B] transition-transform ${openFaq === idx ? 'rotate-180' : ''}`}
                      aria-hidden="true"
                    />
                  </button>
                  {openFaq === idx && (
                    <p className="pb-4 text-sm text-[#52645D] dark:text-[#94A3B8] leading-relaxed">
                      {item.a}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>

      <PublicFooter />
    </div>
  );
}
