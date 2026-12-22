'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { AtSign, Search, Check, Loader2, X, Send } from 'lucide-react';
import { useLanguage } from '@/context/LanguageContext';
import { useToast } from '@/context/ToastContext';
import type { UserRecord } from '@/lib/types';

const avatarFor = (name: string, avatar?: string) =>
  avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(name || 'Member')}&background=047857&color=fff`;

const clean = (s: string) => s.trim().replace(/^https?:\/\/(www\.)?t(elegram)?\.me\//i, '').replace(/^@+/, '');
const valid = (s: string) => !s || /^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(s);

/**
 * Super admin: each member's Telegram username. Group messages (duty alert, completion reminder, roster
 * changes, next duty) mention members as @username so Telegram notifies them.
 */
export default function TelegramUsernamesCard({ users }: { users: UserRecord[] }) {
  const { language } = useLanguage();
  const { toast } = useToast();
  const bn = language === 'bn';
  const [saved, setSaved] = useState<Record<string, string>>({});
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  useEffect(() => {
    fetch('/api/admin/telegram-usernames', { cache: 'no-store' })
      .then((r) => r.json())
      .then((j) => {
        if (j?.success) {
          setSaved(j.data || {});
          setDraft(j.data || {});
        }
      })
      .catch(() => {})
      .finally(() => setLoaded(true));
  }, []);

  const members = useMemo(
    () =>
      users
        .filter((u) => u.email && (!u.status || u.status === 'approved'))
        .filter((u) => {
          const q = search.toLowerCase();
          return !q || u.name?.toLowerCase().includes(q) || u.email.toLowerCase().includes(q) || (saved[u.email.toLowerCase()] || '').toLowerCase().includes(q);
        })
        .sort((a, b) => (a.name || '').localeCompare(b.name || '')),
    [users, search, saved]
  );
  const setCount = Object.keys(saved).length;

  const save = async (email: string) => {
    const key = email.toLowerCase();
    const username = clean(draft[key] || '');
    if (!valid(username)) {
      toast.error(bn ? 'সঠিক টেলিগ্রাম ইউজারনেম দিন (৫–৩২ অক্ষর)' : 'Enter a valid Telegram username (5–32 letters, digits or _)');
      return;
    }
    setSaving(key);
    try {
      const res = await fetch('/api/admin/telegram-usernames', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: key, username }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.success) throw new Error(j.error || 'Could not save');
      setSaved((prev) => {
        const next = { ...prev };
        if (username) next[key] = username;
        else delete next[key];
        return next;
      });
      setDraft((prev) => ({ ...prev, [key]: username }));
      toast.success(username ? `@${username}` : bn ? 'মুছে ফেলা হয়েছে' : 'Removed', bn ? 'সেভ হয়েছে' : 'Saved');
    } catch (e: any) {
      toast.error(e?.message || 'Could not save');
    } finally {
      setSaving(null);
    }
  };

  return (
    <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 shadow-sm overflow-hidden">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-sky-500/10 border border-sky-500/30 flex items-center justify-center">
            <AtSign className="w-5 h-5 text-sky-500" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">{bn ? 'টেলিগ্রাম ইউজারনেম (মেনশন)' : 'Telegram usernames (mentions)'}</h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {bn
                ? 'গ্রুপ মেসেজে সদস্যদের @ইউজারনেম দিয়ে মেনশন করা হবে, যাতে তারা নোটিফিকেশন পান।'
                : 'Group messages mention members as @username so Telegram notifies them.'}{' '}
              <span className="font-semibold text-sky-600 dark:text-sky-400">
                {setCount}/{users.filter((u) => !u.status || u.status === 'approved').length} {bn ? 'সেট' : 'set'}
              </span>
            </p>
          </div>
        </div>
        <div className="relative sm:w-64">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={bn ? 'সদস্য খুঁজুন…' : 'Search members…'}
            className="w-full pl-9 pr-3 py-2 rounded-xl text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 focus:outline-none focus:border-sky-500"
          />
        </div>
      </div>

      {!loaded ? (
        <div className="p-8 flex justify-center">
          <Loader2 className="w-5 h-5 animate-spin text-sky-500" />
        </div>
      ) : (
        <ul className="divide-y divide-slate-100 dark:divide-slate-800/80 max-h-[32rem] overflow-y-auto">
          {members.map((u) => {
            const key = u.email.toLowerCase();
            const value = draft[key] ?? '';
            const current = saved[key] || '';
            const dirty = clean(value) !== current;
            const ok = valid(clean(value));
            return (
              <li key={key} className="flex flex-col sm:flex-row sm:items-center gap-3 px-5 py-3">
                <div className="flex items-center gap-3 min-w-0 sm:w-72">
                  <img src={avatarFor(u.name, u.avatar)} alt={u.name} className="w-9 h-9 rounded-full object-cover" />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900 dark:text-white truncate">{u.name}</p>
                    <p className="text-[10px] text-slate-500 truncate">{u.email}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2 flex-1">
                  <div className="relative flex-1">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-bold text-slate-400">@</span>
                    <input
                      value={value}
                      onChange={(e) => setDraft((p) => ({ ...p, [key]: e.target.value }))}
                      onKeyDown={(e) => e.key === 'Enter' && dirty && ok && save(u.email)}
                      placeholder="telegram_username"
                      spellCheck={false}
                      autoCapitalize="off"
                      className={`w-full pl-7 pr-3 py-2 rounded-xl text-xs font-mono bg-slate-50 dark:bg-slate-950 border focus:outline-none transition-colors ${
                        ok ? 'border-slate-200 dark:border-slate-800 focus:border-sky-500' : 'border-rose-500/60 focus:border-rose-500'
                      }`}
                    />
                  </div>
                  {current && !dirty && (
                    <a
                      href={`https://t.me/${current}`}
                      target="_blank"
                      rel="noreferrer"
                      title={bn ? 'টেলিগ্রামে খুলুন' : 'Open in Telegram'}
                      className="p-2 rounded-xl text-sky-500 hover:bg-sky-500/10 transition-colors"
                    >
                      <Send className="w-4 h-4" />
                    </a>
                  )}
                  {current && !dirty && (
                    <button
                      type="button"
                      onClick={() => {
                        setDraft((p) => ({ ...p, [key]: '' }));
                      }}
                      title={bn ? 'মুছুন' : 'Clear'}
                      className="p-2 rounded-xl text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 transition-colors"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!dirty || !ok || saving === key}
                    onClick={() => save(u.email)}
                    className="px-3 py-2 rounded-xl text-xs font-bold bg-sky-600 hover:bg-sky-500 text-white disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1.5 transition-colors"
                  >
                    {saving === key ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                    {bn ? 'সেভ' : 'Save'}
                  </button>
                </div>
              </li>
            );
          })}
          {members.length === 0 && <li className="p-6 text-center text-xs text-slate-500">{bn ? 'কোনো সদস্য পাওয়া যায়নি' : 'No members found'}</li>}
        </ul>
      )}
    </section>
  );
}
