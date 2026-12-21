'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Users, CheckCircle2, ChevronDown } from 'lucide-react';
import { useLanguage } from '@/context/LanguageContext';

interface ActiveMember {
  email: string;
  name: string;
  avatar: string;
  department: string;
  role: string;
  lastSeen: number;
}

const POLL_MS = 30 * 1000;

const avatarFor = (name: string, avatar?: string) =>
  avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(name || 'Member')}&background=047857&color=fff`;

function agoLabel(ms: number, bn: boolean) {
  const m = Math.max(1, Math.round(ms / 60000));
  if (m < 60) return bn ? `${m} মি. আগে` : `${m}m ago`;
  const h = Math.round(m / 60);
  return bn ? `${h} ঘ. আগে` : `${h}h ago`;
}

/**
 * "Online now" strip: who has the portal open right now (heartbeat within 2.5 min), plus a collapsible list
 * of members active in the last hour. Refreshes every 30 s and whenever the tab becomes visible again.
 * `orderedEmails` marks members who already have an order in the current view.
 */
export default function ActiveMembersStrip({ orderedEmails }: { orderedEmails?: Set<string> }) {
  const { language } = useLanguage();
  const bn = language === 'bn';
  const [online, setOnline] = useState<ActiveMember[] | null>(null);
  const [recent, setRecent] = useState<ActiveMember[]>([]);
  const [offset, setOffset] = useState(0); // server clock - local clock
  const [showRecent, setShowRecent] = useState(false);
  const [, setTick] = useState(0);
  const inFlight = useRef(false);

  const load = useCallback(async () => {
    if (inFlight.current || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) return;
    inFlight.current = true;
    try {
      const res = await fetch('/api/users/online', { cache: 'no-store' });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.success) {
        setOnline(json.data.online || []);
        setRecent(json.data.recent || []);
        setOffset((json.data.serverTime || Date.now()) - Date.now());
      }
    } catch {
      // keep the last list on a network blip
    } finally {
      inFlight.current = false;
    }
  }, []);

  useEffect(() => {
    load();
    const poll = setInterval(load, POLL_MS);
    const tick = setInterval(() => setTick((t) => t + 1), 60 * 1000); // keep "5m ago" labels fresh
    const onVisible = () => document.visibilityState === 'visible' && load();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(poll);
      clearInterval(tick);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load]);

  const now = Date.now() + offset;
  const orderedOnline = useMemo(
    () => (online || []).filter((m) => orderedEmails?.has(m.email)).length,
    [online, orderedEmails]
  );

  return (
    <section className="relative overflow-hidden rounded-2xl border border-slate-200 dark:border-emerald-900/50 bg-white dark:bg-gradient-to-r dark:from-slate-900/95 dark:via-slate-900/80 dark:to-emerald-950/40 shadow-sm">
      <div className="pointer-events-none absolute -left-16 -top-16 w-48 h-48 rounded-full bg-emerald-500/10 blur-3xl" />
      <div className="relative flex flex-col lg:flex-row lg:items-center gap-3 px-4 py-3">
        {/* Title */}
        <div className="flex items-center gap-3 shrink-0">
          <div className="relative w-10 h-10 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center">
            <Users className="w-5 h-5 text-emerald-500" />
            <span className="absolute -top-1 -right-1 flex h-3 w-3">
              <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75 animate-ping" />
              <span className="relative inline-flex h-3 w-3 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-slate-900" />
            </span>
          </div>
          <div>
            <p className="text-[10px] font-black uppercase tracking-[0.18em] text-emerald-600 dark:text-emerald-400">
              {bn ? 'এখন অনলাইনে' : 'Online now'}
            </p>
            <p className="text-sm font-extrabold text-slate-900 dark:text-white leading-tight">
              {online === null ? '—' : online.length}{' '}
              <span className="text-xs font-semibold text-slate-500">
                {bn ? 'জন সক্রিয়' : online?.length === 1 ? 'member active' : 'members active'}
              </span>
            </p>
            {orderedEmails && online && online.length > 0 && (
              <p className="text-[10px] text-slate-500">
                {bn ? `${orderedOnline} জন অর্ডার করেছেন` : `${orderedOnline} of them ordered`}
              </p>
            )}
          </div>
        </div>

        <div className="hidden lg:block w-px self-stretch bg-slate-200 dark:bg-slate-800" />

        {/* Online avatars */}
        <div className="flex-1 min-w-0">
          {online === null ? (
            <div className="flex gap-2">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="w-28 h-11 rounded-xl bg-slate-100 dark:bg-slate-800/60 animate-pulse" />
              ))}
            </div>
          ) : online.length === 0 ? (
            <p className="text-xs text-slate-500 py-2">{bn ? 'এই মুহূর্তে কেউ অনলাইনে নেই' : 'Nobody else is online right now'}</p>
          ) : (
            <ul className="flex gap-2 overflow-x-auto pb-1 -mb-1 [scrollbar-width:thin]">
              {online.map((m) => {
                const ordered = orderedEmails?.has(m.email);
                return (
                  <li
                    key={m.email}
                    title={`${m.name}${m.department ? ` · ${m.department}` : ''}`}
                    className="group shrink-0 flex items-center gap-2 pl-1 pr-3 py-1 rounded-xl border border-emerald-500/20 bg-emerald-500/[0.06] hover:bg-emerald-500/10 hover:border-emerald-500/40 transition-all duration-300"
                  >
                    <span className="relative">
                      <img
                        src={avatarFor(m.name, m.avatar)}
                        alt={m.name}
                        loading="lazy"
                        className="w-9 h-9 rounded-lg object-cover ring-2 ring-emerald-500/60 group-hover:ring-emerald-400 transition"
                      />
                      <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-slate-900" />
                    </span>
                    <span className="min-w-0">
                      <span className="flex items-center gap-1 text-xs font-bold text-slate-800 dark:text-slate-100 max-w-[9rem] truncate">
                        {m.name}
                        {ordered && <CheckCircle2 className="w-3.5 h-3.5 text-sky-500 shrink-0" aria-label="Ordered" />}
                      </span>
                      <span className="block text-[10px] text-slate-500 max-w-[9rem] truncate">
                        {m.role === 'super_admin' ? 'Super Admin' : m.role === 'admin' ? 'Admin' : m.department || (bn ? 'মেম্বার' : 'Member')}
                      </span>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {recent.length > 0 && (
          <button
            type="button"
            onClick={() => setShowRecent((v) => !v)}
            className="shrink-0 self-start lg:self-center flex items-center gap-2 pl-1.5 pr-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors"
          >
            <span className="flex -space-x-2">
              {recent.slice(0, 3).map((m) => (
                <img key={m.email} src={avatarFor(m.name, m.avatar)} alt={m.name} className="w-6 h-6 rounded-full object-cover ring-2 ring-white dark:ring-slate-900 grayscale-[40%]" />
              ))}
            </span>
            <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
              {bn ? `সম্প্রতি সক্রিয় ${recent.length}` : `${recent.length} recently active`}
            </span>
            <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform duration-300 ${showRecent ? 'rotate-180' : ''}`} />
          </button>
        )}
      </div>

      {/* Recently active (last hour) */}
      <div className={`grid transition-all duration-300 ease-out ${showRecent && recent.length ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'}`}>
        <div className="overflow-hidden">
          <ul className="flex flex-wrap gap-1.5 px-4 pb-3 pt-1 border-t border-slate-100 dark:border-slate-800/80">
            {recent.map((m) => (
              <li key={m.email} className="flex items-center gap-1.5 pl-0.5 pr-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800/60">
                <img src={avatarFor(m.name, m.avatar)} alt={m.name} loading="lazy" className="w-6 h-6 rounded-md object-cover grayscale-[40%]" />
                <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200 max-w-[8rem] truncate">{m.name}</span>
                <span className="text-[10px] text-slate-500">{agoLabel(now - m.lastSeen, bn)}</span>
                {orderedEmails?.has(m.email) && <CheckCircle2 className="w-3 h-3 text-sky-500" />}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
