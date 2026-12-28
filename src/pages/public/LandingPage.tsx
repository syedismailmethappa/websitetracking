import { useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  Activity,
  ArrowRight,
  Bot,
  ChevronDown,
  Globe,
  Mail,
  Radio,
  Server,
  ShieldCheck,
  Siren,
} from 'lucide-react';
import { PublicHeader } from '../../components/layout/PublicHeader';
import { PublicFooter } from '../../components/layout/PublicFooter';
import { HeroDashboardDemo } from '../../components/landing/HeroDashboardDemo';

const FEATURES = [
  {
    number: '01',
    title: 'Website & REST API Checks',
    description:
      'Validate HTTP status codes, JSON response fields, expected values, and latency thresholds with configurable retry thresholds that filter transient cold starts.',
    icon: Globe,
  },
  {
    number: '02',
    title: 'Strict TLS & Certificate Alerts',
    description:
      'Full hostname and chain verification is always enforced. Receive expiry warnings at 30, 14, 7, and 1 day before renewal lapses.',
    icon: ShieldCheck,
  },
  {
    number: '03',
    title: 'DNS Change History & RDAP',
    description:
      'Track A, AAAA, CNAME, MX, TXT, and NS records with historical diffs. Surface domain expiry when reliable RDAP records are returned.',
    icon: Radio,
  },
  {
    number: '04',
    title: 'Automated Incident Workflow',
    description:
      'Open a single deduplicated incident when failure thresholds pass, log timeline updates, and auto-resolve after consecutive healthy recovery checks.',
    icon: Siren,
  },
  {
    number: '05',
    title: 'Branded Public Status Pages',
    description:
      'Publish clean 90-day uptime timelines and planned maintenance windows at /status/your-company without exposing private endpoints or secrets.',
    icon: Activity,
  },
  {
    number: '06',
    title: 'Optional AI Root-Cause Guides',
    description:
      'Send redacted error metadata to Gemini server-side for structured 5-part diagnostics. Core monitoring works completely without AI enabled.',
    icon: Bot,
  },
];

const WORKFLOW_STEPS = [
  {
    step: '01. Define Targets',
    detail: 'Register public HTTP or HTTPS endpoints with safe custom headers, JSON assertions, and 5 to 60 minute intervals.',
  },
  {
    step: '02. Atomic Scheduled Checks',
    detail: 'A standalone Cloudflare Worker claims bounded due checks every 5 minutes using expiring leases and service-token authentication.',
  },
  {
    step: '03. Verify & Alert',
    detail: 'Django validates outbound IPs, records real timing metrics in Neon PostgreSQL, evaluates incidents, and dispatches alerts.',
  },
];

const FAQS = [
  {
    q: 'Does PulseWatch AI require Google Gemini to operate?',
    a: 'No. Gemini is completely optional and runs strictly on the Django backend. Uptime monitoring, SSL checks, DNS tracking, incidents, status pages, and alerts all work with zero AI configuration.',
  },
  {
    q: 'How are credentials and private headers protected?',
    a: 'API tokens and authorization credentials are encrypted at rest with a server-side key, never forwarded across unexpected redirect hosts, redacted in logs and JSON previews, and never sent to Gemini.',
  },
  {
    q: 'Why does the app show Preview Mode inside the browser preview?',
    a: 'PulseWatch AI uses a real Python Django and PostgreSQL backend rather than a simulated Node backend. When Django is not reachable via VITE_API_ORIGIN, the frontend explicitly switches to read-only Preview Mode with labeled demonstration data.',
  },
  {
    q: 'Can this run on free-tier infrastructure?',
    a: 'Yes. The React frontend deploys to Cloudflare Workers or Pages, the scheduler runs on Cloudflare Worker Cron Triggers, Django deploys to Render, and PostgreSQL runs on Neon free tier. Quotas and sleep behaviors are documented in DEPLOYMENT.md.',
  },
];

export function LandingPage() {
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-[#080D17] text-slate-900 dark:text-slate-100">
      <PublicHeader />

      <main className="flex-1">
        {/* Hero */}
        <section className="max-w-[1280px] mx-auto px-5 pt-16 pb-16 lg:pt-24 lg:pb-20">
          <div className="max-w-3xl">
            <p className="text-xs font-medium text-indigo-600 dark:text-[#22D3EE] mb-4">
              Django · PostgreSQL · Cloudflare Cron · React
            </p>
            <motion.h1
              initial={{ opacity: 0.9, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35 }}
              className="text-4xl sm:text-5xl lg:text-[56px] font-semibold tracking-tight leading-[1.08] text-slate-900 dark:text-white"
              style={{ textWrap: 'balance' }}
            >
              Monitor everything. Detect problems. Stay online.
            </motion.h1>
            <p className="mt-5 text-base sm:text-lg text-slate-600 dark:text-slate-300 leading-relaxed max-w-2xl">
              Intelligent website, REST API, SSL certificate, and DNS monitoring built for engineering teams.
              Backed by workspace isolation, outbound request hardening, and automated incident recovery.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-4">
              <Link
                to="/register"
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#6366F1] hover:bg-indigo-500 rounded-lg transition-colors whitespace-nowrap"
              >
                Start monitoring
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </Link>
              <Link
                to="/app"
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-slate-800 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800/70 rounded-lg transition-colors whitespace-nowrap"
              >
                Open console demo
              </Link>
            </div>
          </div>

          <div className="mt-14">
            <HeroDashboardDemo />
          </div>
        </section>

        {/* Product Features */}
        <section id="features" className="border-t border-slate-200 dark:border-slate-800/80 py-20 bg-white dark:bg-[#0B111E]">
          <div className="max-w-[1280px] mx-auto px-5">
            <div className="max-w-2xl mb-12">
              <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-white">
                Observability engineered for production reliability
              </h2>
              <p className="mt-3 text-sm sm:text-base text-slate-600 dark:text-slate-400">
                Every check captures DNS resolution, TLS negotiation, HTTP status, and error classification with strict security boundaries.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-10">
              {FEATURES.map((feat) => {
                const Icon = feat.icon;
                return (
                  <div key={feat.number} className="border-t border-slate-200 dark:border-slate-800 pt-5">
                    <div className="flex items-center justify-between mb-3">
                      <span className="font-mono-tabular text-xs text-slate-400">{feat.number}.</span>
                      <Icon className="w-4 h-4 text-indigo-600 dark:text-[#22D3EE]" aria-hidden="true" />
                    </div>
                    <h3 className="text-base font-semibold text-slate-900 dark:text-white">{feat.title}</h3>
                    <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                      {feat.description}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* How it works & Monitoring Types */}
        <section id="monitoring" className="border-t border-slate-200 dark:border-slate-800/80 py-20">
          <div className="max-w-[1280px] mx-auto px-5 grid grid-cols-1 lg:grid-cols-12 gap-12 items-start">
            <div className="lg:col-span-5">
              <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-white">
                How PulseWatch works
              </h2>
              <p className="mt-3 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Zero fake check results, zero arbitrary code execution, and zero unverified TLS shortcuts.
              </p>
              <div className="mt-8 space-y-6">
                {WORKFLOW_STEPS.map((item) => (
                  <div key={item.step} className="border-t border-slate-200 dark:border-slate-800 pt-4">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">{item.step}</h3>
                    <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">{item.detail}</p>
                  </div>
                ))}
              </div>
            </div>

            <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
              {[
                { title: 'Website HTTP/HTTPS', meta: 'GET / HEAD · 5–60 min', desc: 'Expected status sets, timeouts, DNS timing, redirect re-validation, and failure thresholds.', icon: Globe },
                { title: 'REST API Endpoints', meta: 'JSON schema · Secret redaction', desc: 'Assert required fields, expected values, response latency targets, and encrypted credentials.', icon: Server },
                { title: 'SSL Certificates', meta: '30 / 14 / 7 / 1 day alerts', desc: 'Track issuer, validity window, hostname match, and strict TLS handshake diagnostics.', icon: ShieldCheck },
                { title: 'Domain & DNS Records', meta: 'A, AAAA, CNAME, MX, TXT, NS', desc: 'Maintain record diff history and display domain expiry strictly when RDAP is available.', icon: Radio },
              ].map((card) => {
                const Icon = card.icon;
                return (
                  <div
                    key={card.title}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C30] p-5"
                  >
                    <Icon className="w-5 h-5 text-indigo-600 dark:text-[#6366F1] mb-3" aria-hidden="true" />
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">{card.title}</h3>
                    <p className="mt-1 text-xs font-mono-tabular text-slate-500">{card.meta}</p>
                    <p className="mt-3 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">{card.desc}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Integrations */}
        <section id="integrations" className="border-t border-slate-200 dark:border-slate-800/80 py-20 bg-white dark:bg-[#0B111E]">
          <div className="max-w-[1280px] mx-auto px-5">
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-white">
              Alert channels & infrastructure integrations
            </h2>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 max-w-2xl">
              Secrets stay server-side in environment variables. Trigger test notifications with cooldowns and deduplication built in.
            </p>
            <div className="mt-10 grid grid-cols-1 md:grid-cols-3 gap-6">
              {[
                {
                  name: 'Gmail API (OAuth2)',
                  desc: 'Send downtime, recovery, SSL expiry, and daily summary emails via OAuth2 refresh tokens.',
                  icon: Mail,
                },
                {
                  name: 'Telegram Bot API',
                  desc: 'Deliver instant incident notifications to private engineering channels or ops groups.',
                  icon: Siren,
                },
                {
                  name: 'Gemini AI (Optional)',
                  desc: 'Explain HTTP 500/502/503, timeouts, DNS, and SSL errors strictly from redacted diagnostics.',
                  icon: Bot,
                },
              ].map((int) => {
                const Icon = int.icon;
                return (
                  <div
                    key={int.name}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#111C30] p-6"
                  >
                    <Icon className="w-5 h-5 text-cyan-600 dark:text-[#22D3EE] mb-4" aria-hidden="true" />
                    <h3 className="text-base font-semibold text-slate-900 dark:text-white">{int.name}</h3>
                    <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">{int.desc}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Pricing summary */}
        <section className="border-t border-slate-200 dark:border-slate-800/80 py-20">
          <div className="max-w-[1280px] mx-auto px-5">
            <div className="flex flex-wrap items-end justify-between gap-4 mb-10">
              <div>
                <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-white">
                  Transparent plan limits
                </h2>
                <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
                  Server-side enforced quotas. Paid billing is intentionally deferred for development safety.
                </p>
              </div>
              <Link to="/pricing" className="text-sm font-medium text-indigo-600 dark:text-[#22D3EE] hover:underline">
                View full comparison
              </Link>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C30] p-6 flex flex-col">
                <p className="text-xs font-medium text-slate-500">For solo builders and staging apps</p>
                <h3 className="mt-1 text-2xl font-semibold text-slate-900 dark:text-white">Free</h3>
                <p className="mt-4 text-sm text-slate-600 dark:text-slate-400">
                  10 monitors · 5-minute minimum interval · 7-day detailed history · 1 public status page
                </p>
                <Link
                  to="/register"
                  className="mt-6 inline-flex justify-center py-2.5 px-4 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-900 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  Create free workspace
                </Link>
              </div>

              <div className="rounded-xl border border-indigo-500/40 bg-white dark:bg-[#111C30] p-6 flex flex-col">
                <p className="text-xs font-medium text-indigo-600 dark:text-[#22D3EE]">For scaling operations teams</p>
                <h3 className="mt-1 text-2xl font-semibold text-slate-900 dark:text-white">Pro</h3>
                <p className="mt-4 text-sm text-slate-600 dark:text-slate-400">
                  Configurable higher monitor limits · 90-day history · Team management · Multiple status pages · Advanced analytics
                </p>
                <Link
                  to="/pricing"
                  className="mt-6 inline-flex justify-center py-2.5 px-4 rounded-lg bg-[#6366F1] hover:bg-indigo-500 text-xs font-medium text-white transition-colors"
                >
                  Explore Pro limits
                </Link>
              </div>
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section className="border-t border-slate-200 dark:border-slate-800/80 py-20 bg-white dark:bg-[#0B111E]">
          <div className="max-w-3xl mx-auto px-5">
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-white mb-8">
              Frequently asked questions
            </h2>
            <div className="divide-y divide-slate-200 dark:divide-slate-800 border-y border-slate-200 dark:border-slate-800">
              {FAQS.map((item, idx) => (
                <div key={item.q}>
                  <button
                    type="button"
                    onClick={() => setOpenFaq(openFaq === idx ? null : idx)}
                    className="w-full py-4 flex items-center justify-between gap-4 text-left text-sm font-medium text-slate-900 dark:text-white cursor-pointer"
                  >
                    <span>{item.q}</span>
                    <ChevronDown
                      className={`w-4 h-4 shrink-0 text-slate-400 transition-transform ${openFaq === idx ? 'rotate-180' : ''}`}
                      aria-hidden="true"
                    />
                  </button>
                  {openFaq === idx && (
                    <p className="pb-4 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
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
