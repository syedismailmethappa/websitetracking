import { Bot, Clock, Mail, Send } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';

export function IntegrationsPage() {
  const { health, mode } = useAuth();

  const items = [
    {
      name: 'Gmail API (OAuth2 Refresh Token)',
      envVars: 'GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN, GMAIL_SENDER_EMAIL',
      desc: 'Sends downtime, recovery, SSL expiry, domain expiry, and summary emails strictly from the Django backend.',
      configured: Boolean(health.gmailConfigured),
      icon: Mail,
    },
    {
      name: 'Telegram Bot API',
      envVars: 'TELEGRAM_BOT_TOKEN, TELEGRAM_DEFAULT_CHAT_ID (optional: TELEGRAM_DEFAULT_WORKSPACE_ID)',
      desc: 'Delivers workspace-isolated incident alerts to Telegram chats with cooldowns and delivery confirmation.',
      configured: Boolean(health.telegramConfigured),
      icon: Send,
    },
    {
      name: 'Google Gemini API (Optional)',
      envVars: 'GEMINI_API_KEY',
      desc: 'Generates redacted root-cause diagnostics on demand. Core monitoring never depends on AI availability.',
      configured: Boolean(health.geminiConfigured),
      icon: Bot,
    },
    {
      name: 'Cloudflare Cron Scheduler',
      envVars: 'BACKEND_API_URL, WORKER_SERVICE_TOKEN',
      desc: 'Standalone Worker triggering every 5 minutes to atomically claim due monitoring checks.',
      configured: mode === 'live',
      icon: Clock,
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-[#10241D] dark:text-[#F8FAFC]">Integrations & Secret Configuration</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          All credentials and OAuth tokens are configured exclusively via server environment variables — never entered in browser forms.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <div key={item.name} className="rounded-xl border border-[#DDE7E3] dark:border-[#1D2B35] bg-white dark:bg-[#111A22] p-5 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <Icon className="w-5 h-5 text-[#047857] dark:text-[#10B981]" aria-hidden="true" />
                <span className={`text-xs font-medium ${item.configured ? 'text-emerald-600 dark:text-[#22C55E]' : 'text-slate-500'}`}>
                  {item.configured ? 'Connected' : 'Not configured'}
                </span>
              </div>
              <h3 className="text-sm font-semibold text-[#10241D] dark:text-[#F8FAFC]">{item.name}</h3>
              <p className="text-xs text-[#52645D] dark:text-[#94A3B8]">{item.desc}</p>
              <p className="text-[11px] font-mono-tabular text-slate-500 border-t border-[#DDE7E3]/70 dark:border-[#1D2B35] pt-3">
                Env vars: {item.envVars}
              </p>
            </div>
          );
        })}
      </div>
    </div>
  );
}
