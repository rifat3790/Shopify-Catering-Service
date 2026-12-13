'use client';

import React, { useState, useEffect } from 'react';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { DailyDutyAssignment } from '@/lib/types';
import { getBangladeshTodayDateString } from '@/lib/dateFilterUtils';
import { 
  Sparkles, 
  CheckCircle2, 
  ShoppingBag, 
  Coins, 
  Truck, 
  X, 
  Calendar,
  AlertTriangle,
  CalendarClock,
  Bot
} from 'lucide-react';
import { subscribeLiveChange } from '@/lib/liveSync';
import { auth } from '@/lib/firebase';
import Link from 'next/link';

/** True while a light theme is active (follows theme switches live). */
function useIsLightMode(): boolean {
  const [light, setLight] = useState(false);
  useEffect(() => {
    const root = document.documentElement;
    const read = () => setLight(root.classList.contains('light-theme') || root.getAttribute('data-mode') === 'light');
    read();
    const obs = new MutationObserver(read);
    obs.observe(root, { attributes: true, attributeFilter: ['class', 'data-mode'] });
    return () => obs.disconnect();
  }, []);
  return light;
}

/*
 * Two colour sets. The light set uses explicit hex colours on purpose: the global light-theme engine rewrites
 * dark utility classes (bg-slate-800, text-white, text-amber-300...), which left grey cards with dark text here.
 */
const DARK = {
  card: 'bg-gradient-to-b from-slate-900 via-slate-900 to-slate-950 border-2 border-amber-500/60 text-slate-100',
  glowA: 'bg-amber-500/20',
  glowB: 'bg-emerald-500/20',
  close: 'bg-slate-800/80 hover:bg-slate-700 text-slate-400 hover:text-white',
  iconBox: 'bg-amber-500/20 border border-amber-500/40 text-amber-400',
  dateChip: 'bg-amber-500/20 text-amber-300 border border-amber-500/40',
  todayLabel: 'text-amber-400',
  title: 'text-white',
  message: 'bg-amber-950/40 border border-amber-500/30 text-amber-200',
  instructions: 'text-amber-300/90 border-t border-amber-500/20',
  sectionLabel: 'text-slate-300',
  task: 'bg-slate-800/60 border border-slate-700/60',
  taskTitle: 'text-white',
  taskBody: 'text-slate-300',
  iconMoney: 'bg-emerald-500/20 text-emerald-400',
  iconBuy: 'bg-amber-500/20 text-amber-400',
  iconServe: 'bg-sky-500/20 text-sky-400',
};

const LIGHT: typeof DARK = {
  card: 'bg-[#fffdf8] border-2 border-[#f5c46b] text-[#0f172a] shadow-[0_24px_60px_-12px_rgba(120,53,15,0.35)]',
  glowA: 'bg-[#fbbf24]/25',
  glowB: 'bg-[#34d399]/20',
  close: 'bg-[#f1f5f9] hover:bg-[#e2e8f0] text-[#475569] hover:text-[#0f172a] border border-[#e2e8f0]',
  iconBox: 'bg-[#fef3c7] border border-[#fcd34d] text-[#b45309]',
  dateChip: 'bg-[#fef3c7] text-[#92400e] border border-[#fcd34d]',
  todayLabel: 'text-[#b45309]',
  title: 'text-[#0f172a]',
  message: 'bg-[#fff7ed] border border-[#fed7aa] text-[#7c2d12]',
  instructions: 'text-[#9a3412] border-t border-[#fed7aa]',
  sectionLabel: 'text-[#334155]',
  task: 'bg-[#ffffff] border border-[#e2e8f0] shadow-[0_1px_3px_rgba(15,23,42,0.06)]',
  taskTitle: 'text-[#0f172a]',
  taskBody: 'text-[#475569]',
  iconMoney: 'bg-[#d1fae5] text-[#047857]',
  iconBuy: 'bg-[#fef3c7] text-[#b45309]',
  iconServe: 'bg-[#e0f2fe] text-[#0369a1]',
};

export default function DailyDutyNotificationDialog() {
  const { user } = useAuth();
  const { language } = useLanguage();
  const isLight = useIsLightMode();
  const c = isLight ? LIGHT : DARK;
  const [duty, setDuty] = useState<DailyDutyAssignment | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  // Shown to the member on their duty day: once per sign-in (a new login that day shows it again),
  // and again if the duty is reassigned to them. Reloading within the same session does not repeat it.
  const seenKeyFor = (d: DailyDutyAssignment, email: string) => {
    const session = auth.currentUser?.metadata?.lastSignInTime || 'session';
    return `duty_seen_${d.date}_${d.id}_${d.updatedAt || ''}_${email.toLowerCase()}_${session}`;
  };

  const safeGet = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
  const safeSet = (k: string) => { try { localStorage.setItem(k, '1'); } catch { } };

  useEffect(() => {
    if (!user || !user.email) return;
    const email = user.email.toLowerCase().trim();
    let cancelled = false;

    const check = () => {
      const today = getBangladeshTodayDateString();
      fetch(`/api/duty?date=${today}`, { cache: 'no-store' })
        .then(res => res.json())
        .then(json => {
          if (cancelled || !json.success || !json.data) return;
          const todayDuty: DailyDutyAssignment = json.data;
          const assignedEmail = todayDuty.assignedUserEmail?.toLowerCase().trim();
          if (assignedEmail !== email && todayDuty.assignedUserId !== user.uid) return;

          const key = seenKeyFor(todayDuty, email);
          if (safeGet(key)) return;
          safeSet(key);
          setDuty(todayDuty);
          setIsOpen(true);

          // Desktop / mobile browser notification (if the user allowed notifications)
          try {
            if (typeof Notification !== 'undefined') {
              const show = () => new Notification(
                "You're on catering duty today",
                {
                  body: `Hi ${todayDuty.assignedUserName}, today's team catering duty is yours. Open the portal for details.`,
                  icon: '/favicon.ico',
                  tag: key,
                }
              );
              if (Notification.permission === 'granted') show();
              else if (Notification.permission === 'default') {
                Notification.requestPermission().then(p => { if (p === 'granted') show(); }).catch(() => { });
              }
            }
          } catch { }
        })
        .catch(() => { });
    };

    check();
    const timer = setInterval(check, 60000);
    // Live: show the popup as soon as an admin assigns today's duty
    const unsubscribeLive = subscribeLiveChange((topics) => {
      if (topics.has('duty')) check();
    });
    return () => { cancelled = true; clearInterval(timer); unsubscribeLive(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.email, user?.uid]);

  const handleDismiss = () => {
    setIsOpen(false);
  };

  if (!isOpen || !duty) return null;

  const autoAssigned = /roster/i.test(duty.assignedByName || '');
  const prettyDate = (() => {
    const d = new Date(`${duty.date}T00:00:00Z`);
    return Number.isNaN(d.getTime())
      ? duty.date
      : d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  })();
  const DEFAULT_TASKS = [
    { title: 'Collect catering payments', body: 'Collect the bill amount from team members before placing the order.' },
    { title: 'Purchase refreshments', body: 'Buy fresh food and snacks from the canteen or caterer.' },
    { title: 'Deliver and distribute', body: 'Make sure every member receives their order on time.' },
  ];
  const tasks = duty.tasks && duty.tasks.length > 0
    ? duty.tasks.map((t, i) => ({ title: t, body: DEFAULT_TASKS[i]?.body && duty.tasks!.length === 3 ? DEFAULT_TASKS[i].body : '' }))
    : DEFAULT_TASKS;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-in fade-in duration-300">
      <div className={`w-full max-w-lg rounded-3xl p-6 sm:p-7 shadow-2xl relative overflow-hidden ${c.card}`}>
        
        {/* Glow ambient background */}
        <div className={`absolute -top-24 -right-24 w-52 h-52 rounded-full blur-3xl pointer-events-none ${c.glowA}`} />
        <div className={`absolute -bottom-24 -left-24 w-52 h-52 rounded-full blur-3xl pointer-events-none ${c.glowB}`} />

        {/* Close Button */}
        <button
          onClick={handleDismiss}
          className={`absolute top-4 right-4 p-2 rounded-xl transition-colors ${c.close}`}
          aria-label={language === 'bn' ? 'বন্ধ করুন' : 'Close'}
        >
          <X className="w-5 h-5" />
        </button>

        {/* Header */}
        <div className="flex items-center gap-3 mb-4">
          <div className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${c.iconBox}`}>
            <Sparkles className="w-6 h-6 animate-pulse" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${c.dateChip}`}>
                {prettyDate}
              </span>
              <span className={`text-xs font-semibold flex items-center gap-1 ${c.todayLabel}`}>
                <Calendar className="w-3.5 h-3.5" />
                Today&apos;s Catering Duty
              </span>
            </div>
            <h2 className={`text-xl font-bold font-serif mt-0.5 pr-10 ${c.title}`}>
              You&apos;re on catering duty today
            </h2>
          </div>
        </div>

        {/* Main message */}
        <div className={`p-4 rounded-2xl text-xs sm:text-sm leading-relaxed mb-4 ${c.message}`}>
          <p className="font-medium">
            Hi {duty.assignedUserName}, today&apos;s team catering duty is assigned to you. Please collect payments,
            arrange the refreshments and make sure everything is delivered on time. Thank you for looking after the team!
          </p>
          <p className="mt-2 pt-2 text-xs flex items-center gap-1.5 border-t border-current/10 opacity-90">
            {autoAssigned ? <Bot className="w-3.5 h-3.5 shrink-0" /> : <CalendarClock className="w-3.5 h-3.5 shrink-0" />}
            {autoAssigned
              ? 'Assigned automatically by the duty roster based on fair rotation.'
              : `Assigned by ${duty.assignedByName || 'an administrator'}.`}
          </p>
          {duty.instructions && (
            <p className={`mt-2 text-xs italic pt-2 ${c.instructions}`}>
              <strong>Note:</strong> {duty.instructions}
            </p>
          )}
        </div>

        {/* Task Checklist */}
        <div className="space-y-2.5 mb-6">
          <p className={`text-xs font-bold uppercase tracking-wider ${c.sectionLabel}`}>
            Today&apos;s responsibilities
          </p>
          {tasks.map((t, i) => {
            const Icon = [Coins, ShoppingBag, Truck][i % 3];
            const tone = [c.iconMoney, c.iconBuy, c.iconServe][i % 3];
            return (
              <div key={i} className={`flex items-start gap-3 p-3 rounded-xl ${c.task}`}>
                <div className={`p-1.5 rounded-lg mt-0.5 ${tone}`}>
                  <Icon className="w-4 h-4" />
                </div>
                <div>
                  <h4 className={`text-xs font-bold ${c.taskTitle}`}>{i + 1}. {t.title}</h4>
                  {t.body && <p className={`text-[11px] mt-0.5 ${c.taskBody}`}>{t.body}</p>}
                </div>
              </div>
            );
          })}
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-3">
          <Link
            href="/roster"
            onClick={handleDismiss}
            className={`py-3 px-4 rounded-2xl text-sm font-bold flex items-center justify-center gap-2 transition-colors ${c.close}`}
          >
            <CalendarClock className="w-4 h-4" />
            <span>View roster</span>
          </Link>
          <button
            type="button"
            onClick={handleDismiss}
            className="flex-1 py-3 px-4 rounded-2xl bg-gradient-to-r from-amber-500 to-emerald-500 hover:from-amber-400 hover:to-emerald-400 text-slate-950 font-bold text-sm flex items-center justify-center gap-2 shadow-lg shadow-amber-500/20 transition-all hover:scale-[1.02] active:scale-[0.98]"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>Got it</span>
          </button>
        </div>

      </div>
    </div>
  );
}
