'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Users, Check, ChevronDown } from 'lucide-react';
import { useLanguage } from '@/context/LanguageContext';
import { useAuth } from '@/context/AuthContext';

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
  if (m < 60) return bn ? `${m} মিনিট আগে` : `${m} min ago`;
  const h = Math.round(m / 60);
  return bn ? `${h} ঘণ্টা আগে` : `${h} h ago`;
}

function roleLabel(m: ActiveMember, bn: boolean) {
  if (m.role === 'super_admin') return 'Super Admin';
  if (m.role === 'admin') return 'Admin';
  return m.department || (bn ? 'মেম্বার' : 'Member');
}

/** One round avatar: name on hover, click opens a direct chat with that member. */
function AvatarBubble({
  m,
  size,
  recent,
  ordered,
  isMe,
  subtitle,
  bn,
  index,
}: {
  m: ActiveMember;
  size: number;
  recent?: boolean;
  ordered?: boolean;
  isMe: boolean;
  subtitle: string;
  bn: boolean;
  index: number;
}) {
  const inner = (
    <>
      <img src={avatarFor(m.name, m.avatar)} alt={m.name} loading="lazy" draggable={false} />
      {!recent && <span className="os-dot" />}
      {ordered && (
        <span className="os-badge" aria-label={bn ? 'আজ অর্ডার করেছেন' : 'Ordered today'}>
          <Check className="w-2.5 h-2.5" strokeWidth={4} />
        </span>
      )}
      <span className="os-tip" role="tooltip">
        <span className="font-bold">
          {m.name}
          {isMe ? (bn ? ' (আপনি)' : ' (you)') : ''}
        </span>
        <small>{subtitle}</small>
      </span>
    </>
  );
  const common = {
    className: `os-avatar${recent ? ' os-recent' : ''}`,
    style: { width: size, height: size, animationDelay: `${Math.min(index, 12) * 35}ms` } as React.CSSProperties,
    'aria-label': m.name,
  };
  if (isMe) {
    return (
      <span {...common} tabIndex={0}>
        {inner}
      </span>
    );
  }
  return (
    <Link href={`/chat?email=${encodeURIComponent(m.email)}`} prefetch={false} {...common}>
      {inner}
    </Link>
  );
}

/**
 * "Online now": who has the portal open right now (heartbeat within 2.5 min) as round avatars — hover shows
 * the name, click opens their inbox — plus members active in the last hour. Colours come from the active
 * theme (globals.css `.online-strip`). Refreshes every 30 s and when the tab becomes visible.
 */
export default function ActiveMembersStrip({ orderedEmails }: { orderedEmails?: Set<string> }) {
  const { language } = useLanguage();
  const { user } = useAuth();
  const bn = language === 'bn';
  const me = String(user?.email || '').toLowerCase();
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
    const tick = setInterval(() => setTick((t) => t + 1), 60 * 1000); // keep "5 min ago" fresh
    const onVisible = () => document.visibilityState === 'visible' && load();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(poll);
      clearInterval(tick);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load]);

  const now = Date.now() + offset;
  // You first, then everyone else as returned (most recently seen first)
  const onlineSorted = useMemo(
    () => [...(online || [])].sort((a, b) => Number(b.email === me) - Number(a.email === me)),
    [online, me]
  );
  const orderedOnline = useMemo(() => (online || []).filter((m) => orderedEmails?.has(m.email)).length, [online, orderedEmails]);

  return (
    <section className="online-strip">
      <div className="flex flex-col md:flex-row md:items-center gap-4 px-4 sm:px-5 py-4">
        {/* Title */}
        <div className="flex items-center gap-3 shrink-0">
          <div className="os-icon relative w-11 h-11 rounded-2xl flex items-center justify-center">
            <Users className="w-5 h-5" />
            <span className="absolute -top-0.5 -right-0.5">
              <span className="os-live" />
            </span>
          </div>
          <div className="leading-tight">
            <p className="os-eyebrow text-[10px] font-black uppercase tracking-[0.2em]">{bn ? 'এখন অনলাইনে' : 'Online now'}</p>
            <p className="mt-0.5 flex items-baseline gap-1.5">
              <span className="os-count text-2xl font-black font-mono">{online === null ? '–' : online.length}</span>
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                {bn ? 'জন সক্রিয়' : online?.length === 1 ? 'member' : 'members'}
              </span>
            </p>
            {orderedEmails && !!online?.length && (
              <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                {bn ? `${orderedOnline} জন আজ অর্ডার করেছেন` : `${orderedOnline} ordered today`}
              </p>
            )}
          </div>
        </div>

        <div className="os-divider hidden md:block w-px self-stretch" />

        {/* Online avatars */}
        <div className="flex-1 min-w-0">
          {online === null ? (
            <div className="flex gap-2.5">
              {Array.from({ length: 7 }).map((_, i) => (
                <div key={i} className="w-11 h-11 rounded-full bg-slate-200/70 dark:bg-slate-700/40 animate-pulse" />
              ))}
            </div>
          ) : onlineSorted.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">{bn ? 'এই মুহূর্তে কেউ অনলাইনে নেই' : 'Nobody is online right now'}</p>
          ) : (
            <div className="flex flex-wrap items-center gap-2.5">
              {onlineSorted.map((m, i) => (
                <AvatarBubble
                  key={m.email}
                  m={m}
                  size={44}
                  index={i}
                  bn={bn}
                  isMe={m.email === me}
                  ordered={orderedEmails?.has(m.email)}
                  subtitle={m.email === me ? roleLabel(m, bn) : `${roleLabel(m, bn)} · ${bn ? 'মেসেজ করতে ক্লিক করুন' : 'Click to message'}`}
                />
              ))}
            </div>
          )}
        </div>

        {recent.length > 0 && (
          <button
            type="button"
            onClick={() => setShowRecent((v) => !v)}
            aria-expanded={showRecent}
            className="os-chip shrink-0 self-start md:self-center flex items-center gap-2 pl-1.5 pr-3 py-1.5 rounded-full"
          >
            <span className="flex -space-x-2">
              {recent.slice(0, 3).map((m) => (
                <img
                  key={m.email}
                  src={avatarFor(m.name, m.avatar)}
                  alt=""
                  className="w-6 h-6 rounded-full object-cover ring-2 ring-white dark:ring-slate-900 grayscale-[45%]"
                />
              ))}
            </span>
            <span className="text-[11px] font-bold text-slate-700 dark:text-slate-200">
              {bn ? `সম্প্রতি সক্রিয় ${recent.length}` : `${recent.length} recently active`}
            </span>
            <ChevronDown className={`w-3.5 h-3.5 text-slate-500 transition-transform duration-300 ${showRecent ? 'rotate-180' : ''}`} />
          </button>
        )}
      </div>

      {/* Recently active (last hour) */}
      {showRecent && recent.length > 0 && (
        <div className="px-4 sm:px-5 pb-4 pt-3 border-t border-slate-200/70 dark:border-white/5">
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-500 dark:text-slate-400 mb-2.5">
            {bn ? 'গত এক ঘণ্টায় সক্রিয়' : 'Active in the last hour'}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {recent.map((m, i) => (
              <AvatarBubble
                key={m.email}
                m={m}
                size={36}
                index={i}
                bn={bn}
                recent
                isMe={m.email === me}
                ordered={orderedEmails?.has(m.email)}
                subtitle={`${agoLabel(now - m.lastSeen, bn)}${m.email === me ? '' : ` · ${bn ? 'মেসেজ করুন' : 'Click to message'}`}`}
              />
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
