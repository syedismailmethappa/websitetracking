import { useState } from 'react';
import { Bell, Check, Send } from 'lucide-react';
import { DEMO_CHANNELS, DEMO_NOTIFICATIONS } from '../../lib/demoData';
import { formatISTShort } from '../../lib/utils';
import { useAuth } from '../../contexts/AuthContext';

export function NotificationsPage() {
  const { mode } = useAuth();
  const [items, setItems] = useState(DEMO_NOTIFICATIONS);
  const [testMessage, setTestMessage] = useState('');

  const markAllRead = () => {
    setItems((prev) => prev.map((n) => ({ ...n, read: true })));
  };

  const triggerTest = (channelName: string) => {
    if (mode === 'preview') {
      setTestMessage(`Preview Mode: cannot dispatch live test notifications for "${channelName}" until Django is connected.`);
      return;
    }
    setTestMessage(`Test notification queued for ${channelName}.`);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Notifications</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Downtime, recovery, SSL expiry, slow response alerts, and scheduled summaries with cooldown deduplication.
          </p>
        </div>
        <button
          type="button"
          onClick={markAllRead}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
        >
          <Check className="w-3.5 h-3.5" aria-hidden="true" />
          Mark all read
        </button>
      </div>

      {testMessage && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200">
          {testMessage}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {DEMO_CHANNELS.map((ch) => (
          <div key={ch.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C30] p-4 flex flex-col gap-3">
            <div>
              <p className="text-sm font-semibold text-slate-900 dark:text-white">{ch.name}</p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {ch.configured ? 'Configured' : 'Requires server env secrets'} · Cooldown {ch.cooldownMinutes}m
              </p>
            </div>
            <button
              type="button"
              onClick={() => triggerTest(ch.name)}
              className="mt-auto inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" aria-hidden="true" />
              Send Test
            </button>
          </div>
        ))}
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111C30] divide-y divide-slate-100 dark:divide-slate-800">
        {items.map((n) => (
          <div key={n.id} className="p-4 flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <Bell className={`w-4 h-4 shrink-0 mt-0.5 ${n.read ? 'text-slate-400' : 'text-indigo-600 dark:text-[#22D3EE]'}`} aria-hidden="true" />
              <div>
                <p className={`text-xs font-medium ${n.read ? 'text-slate-600 dark:text-slate-400' : 'text-slate-900 dark:text-white'}`}>
                  {n.title}
                </p>
                <p className="text-xs text-slate-500 mt-0.5">{n.message}</p>
                <p className="text-[11px] text-slate-400 mt-1">
                  Channel: {n.channel} · {formatISTShort(n.createdAt)}
                </p>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
