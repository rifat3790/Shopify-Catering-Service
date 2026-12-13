'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Sidebar from '@/components/Sidebar';
import AuthGuard from '@/components/AuthGuard';
import LuxuryLoader from '@/components/LuxuryLoader';
import LuxurySelect from '@/components/LuxurySelect';
import LoadErrorBanner from '@/components/LoadErrorBanner';
import ConfirmModal from '@/components/ConfirmModal';
import AvailabilityManager, { formatRange } from '@/components/roster/AvailabilityManager';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { useToast } from '@/context/ToastContext';
import { useLiveRefresh } from '@/lib/liveSync';
import { getClientCache, setClientCache, clearClientCache } from '@/lib/clientCache';
import { STRICT_ROTATION_START } from '@/lib/rosterEngine';
import {
  CalendarClock,
  CheckCircle2,
  XCircle,
  Sparkles,
  UserCog,
  UserCheck,
  RefreshCw,
  ListOrdered,
  History,
  Settings2,
  RotateCcw,
  Crown,
  Clock,
  CalendarOff,
  Plane,
  AlertTriangle,
  Download,
  Image as ImageIcon,
} from 'lucide-react';

type DayKind = 'assigned' | 'suggested' | 'open';

interface RosterMemberView {
  id: string;
  name: string;
  email: string;
  avatar?: string;
  department?: string;
  inRotation: boolean;
  offDays: number[];
  leaves: { id: string; from: string; to: string; reason?: string; createdByName?: string }[];
}

type Unavailable = 'off_day' | 'leave';

interface RosterDayView {
  date: string;
  weekday: number;
  kind: DayKind;
  duty?: {
    assignedUserEmail: string;
    assignedUserName: string;
    assignedUserAvatar?: string;
    assignedByName?: string;
    status?: string;
  };
  suggestion?: { email: string; source: 'auto' | 'admin'; pinnedByName?: string };
  declinedEmails: string[];
  unavailable: { email: string; reason: Unavailable }[];
  conflict?: Unavailable;
  pinIgnored?: { email: string; reason: Unavailable };
}

interface QueueView {
  email: string;
  serial: number;
  dutyCount: number;
  lastDutyDate: string | null;
  nextDate: string | null;
  nextKind: 'assigned' | 'suggested' | null;
  missedDate?: string | null; // past duty not completed -> front of the line
}

interface RosterData {
  today: string;
  me: string;
  canManage: boolean;
  config: { workingDays: number[]; horizonDays: number; excludedEmails: string[] };
  members: RosterMemberView[];
  days: RosterDayView[];
  queue: QueueView[];
  history: { date: string; assignedUserName: string; assignedUserEmail: string; assignedUserAvatar?: string; status?: string }[];
  unfinished: { date: string; assignedUserName: string; assignedUserEmail: string; assignedUserAvatar?: string }[];
}

const WEEKDAYS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAYS_BN = ['রবি', 'সোম', 'মঙ্গল', 'বুধ', 'বৃহঃ', 'শুক্র', 'শনি'];

const avatarFor = (name: string, url?: string) =>
  url || `https://ui-avatars.com/api/?name=${encodeURIComponent(name || 'M')}&background=047857&color=fff`;

function prettyDate(date: string) {
  const d = new Date(`${date}T00:00:00Z`);
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

const CACHE_KEY = 'roster_data_v2';
const arr = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

/** Fills every field the page reads, so an older cached copy or a partial response can never crash the render. */
function normalizeRoster(raw: any): RosterData | null {
  if (!raw || typeof raw !== 'object' || typeof raw.today !== 'string') return null;
  const cfg = raw.config || {};
  return {
    today: raw.today,
    me: String(raw.me || '').toLowerCase(),
    canManage: !!raw.canManage,
    config: {
      workingDays: arr<number>(cfg.workingDays),
      horizonDays: Number(cfg.horizonDays) || 14,
      excludedEmails: arr<string>(cfg.excludedEmails),
    },
    members: arr<any>(raw.members)
      .filter((m) => m && m.email)
      .map((m) => ({ ...m, name: m.name || m.email, inRotation: m.inRotation !== false, offDays: arr<number>(m.offDays), leaves: arr<any>(m.leaves) })),
    days: arr<any>(raw.days)
      .filter((d) => d && d.date)
      .map((d) => ({ ...d, declinedEmails: arr<string>(d.declinedEmails), unavailable: arr<any>(d.unavailable) })),
    queue: arr<any>(raw.queue).filter((q) => q && q.email),
    history: arr<any>(raw.history).filter((h) => h && h.date),
    unfinished: arr<any>(raw.unfinished).filter((h) => h && h.date),
  };
}

function RosterPageContent() {
  const { user } = useAuth();
  const { language } = useLanguage();
  const { toast } = useToast();

  const downloadHistory = async (format: 'csv' | 'png') => {
    if (exportFrom && exportTo && exportFrom > exportTo) {
      toast.error(bn ? '"থেকে" তারিখ "পর্যন্ত" তারিখের আগে হতে হবে।' : '"From" must be on or before "To".');
      return;
    }
    setExporting(format);
    try {
      const qs = new URLSearchParams();
      if (exportFrom) qs.set('from', exportFrom);
      if (exportTo) qs.set('to', exportTo);
      if (format === 'png') qs.set('format', 'png');
      const res = await fetch(`/api/roster/history?${qs.toString()}`, { cache: 'no-store' });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error || 'Download failed');
      }
      const blob = await res.blob();
      const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '')?.[1] || `duty-history.${format}`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success(bn ? 'ডিউটি হিস্টরি ডাউনলোড হয়েছে' : 'Duty history downloaded');
      setExportOpen(false);
    } catch (e: any) {
      toast.error(e?.message || 'Download failed');
    } finally {
      setExporting(null);
    }
  };
  const bn = language === 'bn';

  const [data, setData] = useState<RosterData | null>(() => normalizeRoster(getClientCache<RosterData>(CACHE_KEY)));
  const [loading, setLoading] = useState(() => !normalizeRoster(getClientCache<RosterData>(CACHE_KEY)));
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null); // `${action}:${date}`
  const [editing, setEditing] = useState<string | null>(null); // date being edited by admin
  const [exportOpen, setExportOpen] = useState(false);
  const [exportFrom, setExportFrom] = useState('');
  const [exportTo, setExportTo] = useState('');
  const [exporting, setExporting] = useState<'csv' | 'png' | null>(null);
  const [pickEmail, setPickEmail] = useState('');
  const [showSettings, setShowSettings] = useState(false);
  const [draftDays, setDraftDays] = useState<number[]>([]);
  const [draftExcluded, setDraftExcluded] = useState<string[]>([]);
  const [availabilityFor, setAvailabilityFor] = useState<string | null>(null); // '' = open with first member
  const [forceAssign, setForceAssign] = useState<{ date: string; email: string; message: string } | null>(null);

  const load = async () => {
    try {
      const res = await fetch(`/api/roster?t=${Date.now()}`, { cache: 'no-store' });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.success) {
        const next = normalizeRoster(json.data);
        if (!next) throw new Error('Unexpected roster response');
        setData(next);
        setClientCache(CACHE_KEY, next);
        setLoadError(null);
      } else {
        setLoadError(json?.error || `Failed to load roster (${res.status})`);
      }
    } catch (e: any) {
      setLoadError(e?.message || 'Failed to load roster');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    clearClientCache('roster_data'); // drop the pre-v2 cache shape
    load();
  }, []);
  useLiveRefresh(['duty', 'users'], load);

  const memberByEmail = useMemo(() => new Map((data?.members || []).map((m) => [m.email, m])), [data]);
  const me = data?.me || (user?.email || '').toLowerCase();
  const myQueue = data?.queue.find((q) => q.email === me);
  const myPending = (data?.days || []).filter((d) => d.kind === 'suggested' && d.suggestion?.email === me);
  const wd = (i: number) => (bn ? WEEKDAYS_BN : WEEKDAYS_EN)[i];
  const reasonLabel = (r: Unavailable) => (r === 'leave' ? (bn ? 'ছুটিতে' : 'on leave') : bn ? 'অফ-ডে' : 'off-day');
  const myMember = data?.members.find((m) => m.email === me);
  const nameOf = (email?: string) => (email && memberByEmail.get(email)?.name) || email?.split('@')[0] || '—';

  const act = async (action: string, date?: string, extra: Record<string, unknown> = {}) => {
    const key = `${action}:${date || ''}`;
    setBusy(key);
    try {
      const res = await fetch('/api/roster', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, date, ...extra }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.success) {
        toast.success(json.message || 'Done', bn ? 'রোস্টার আপডেট' : 'Roster updated');
        if (json.warning) toast.warning(json.warning, bn ? 'কনফ্লিক্ট' : 'Conflict');
        setEditing(null);
        await load();
        return true;
      }
      if (action === 'assign' && json.code === 'UNAVAILABLE' && !extra.force && date) {
        // Member is off / on leave that day: let the admin consciously override
        setForceAssign({ date, email: String(extra.email || ''), message: json.error });
        return false;
      }
      toast.error(json.error || 'Request failed', bn ? 'সম্ভব হয়নি' : 'Not done');
      await load();
    } catch (e: any) {
      toast.error(e?.message || 'Network error');
    } finally {
      setBusy(null);
    }
    return false;
  };

  const openSettings = () => {
    if (!data) return;
    setDraftDays(data.config.workingDays);
    setDraftExcluded(data.config.excludedEmails);
    setShowSettings(true);
  };

  const saveSettings = async () => {
    const ok = await act('config', undefined, {
      config: { workingDays: draftDays, excludedEmails: draftExcluded, horizonDays: data?.config.horizonDays },
    });
    if (ok) setShowSettings(false);
  };

  const memberOptions = (data?.members || []).map((m) => ({
    value: m.email,
    label: m.name,
    subLabel: `${m.department || ''}${m.inRotation ? '' : ' · not in rotation'}`,
  }));

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col lg:flex-row text-slate-900 dark:text-slate-100">
      <Sidebar />

      <main className="flex-1 w-full min-w-0 px-3.5 sm:px-6 lg:px-10 py-6 sm:py-8 space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200/80 dark:border-emerald-900/40">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-2xl bg-gradient-to-tr from-emerald-800 to-emerald-600 p-[2px] shadow-lg shrink-0">
              <div className="w-full h-full bg-white dark:bg-slate-950 rounded-[14px] flex items-center justify-center">
                <CalendarClock className="w-5 h-5 sm:w-6 sm:h-6 text-amber-500 dark:text-amber-400" />
              </div>
            </div>
            <div className="min-w-0">
              <h1 className="text-lg sm:text-2xl font-bold font-serif text-slate-900 dark:text-white">
                {bn ? 'ডিউটি রোস্টার' : 'Duty Roster'}
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {bn
                  ? 'কে কবে ডিউটিতে, সবার সিরিয়াল এবং ন্যায্য রোটেশন অনুযায়ী স্বয়ংক্রিয় সাজেশন'
                  : 'Who is on duty when, everyone’s serial, and fair-rotation suggestions'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {data?.canManage && (
              <button
                onClick={() => setAvailabilityFor('')}
                className="px-3 py-2 rounded-xl bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200/80 dark:border-slate-800 text-xs font-bold flex items-center gap-1.5"
              >
                <CalendarOff className="w-4 h-4 text-rose-500" />
                {bn ? 'অফ-ডে ও ছুটি' : 'Off-days & leave'}
              </button>
            )}
            {data?.canManage && (
              <button
                onClick={openSettings}
                className="px-3 py-2 rounded-xl bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200/80 dark:border-slate-800 text-xs font-bold flex items-center gap-1.5"
              >
                <Settings2 className="w-4 h-4 text-amber-500" />
                {bn ? 'সেটিংস' : 'Settings'}
              </button>
            )}
            <button
              onClick={() => load()}
              title="Refresh"
              className="p-2.5 rounded-xl bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200/80 dark:border-slate-800"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
        </div>

        {loadError && <LoadErrorBanner message={loadError} onRetry={() => load()} />}

        {loading && !data ? (
          <LuxuryLoader size="md" message={bn ? 'রোস্টার লোড হচ্ছে...' : 'Loading roster...'} />
        ) : data ? (
          <>
            {/* My status */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="p-4 rounded-2xl bg-white dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">{bn ? 'আমার সিরিয়াল' : 'My serial'}</p>
                <p className="text-3xl font-black font-mono text-emerald-600 dark:text-emerald-400 mt-1">
                  {myQueue ? `#${myQueue.serial}` : '—'}
                  <span className="text-sm text-slate-400 font-bold"> / {data.queue.length}</span>
                </p>
                <p className="text-[11px] text-slate-500 mt-1">
                  {myQueue ? (bn ? `মোট ডিউটি: ${myQueue.dutyCount}` : `Duties on record: ${myQueue.dutyCount}`) : (bn ? 'আপনি রোটেশনে নেই' : 'You are not in the rotation')}
                </p>
              </div>
              <div className="p-4 rounded-2xl bg-white dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">{bn ? 'আমার পরের ডিউটি' : 'My next duty'}</p>
                <p className="text-xl font-bold mt-1">
                  {myQueue?.nextDate ? `${WEEKDAYS_EN[new Date(`${myQueue.nextDate}T00:00:00Z`).getUTCDay()]}, ${prettyDate(myQueue.nextDate)}` : '—'}
                </p>
                {myQueue?.nextKind && (
                  <span className={`inline-block mt-1 text-[10px] font-bold px-2 py-0.5 rounded-full border ${myQueue.nextKind === 'assigned' ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/30' : 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'}`}>
                    {myQueue.nextKind === 'assigned' ? (bn ? 'কনফার্মড' : 'Confirmed') : (bn ? 'সাজেস্টেড — গ্রহণ করুন' : 'Suggested — please accept')}
                  </span>
                )}
              </div>
              <div className="p-4 rounded-2xl bg-white dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">{bn ? 'আজ ডিউটিতে' : 'On duty today'}</p>
                {(() => {
                  const t = data.days.find((d) => d.date === data.today);
                  if (t?.kind === 'assigned') return <p className="text-xl font-bold mt-1">{t.duty?.assignedUserName}</p>;
                  if (t?.kind === 'suggested') return <p className="text-sm font-bold mt-2 text-amber-600 dark:text-amber-400">{bn ? 'সাজেস্টেড: ' : 'Suggested: '}{nameOf(t.suggestion?.email)}</p>;
                  return <p className="text-sm mt-2 text-slate-500">{bn ? 'আজ ডিউটি নেই / ছুটির দিন' : 'No duty today / off day'}</p>;
                })()}
              </div>
            </div>

            {/* My availability */}
            {myMember && (
              <div className="flex flex-wrap items-center gap-2 px-4 py-3 rounded-2xl bg-white dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800 text-xs">
                <span className="font-bold text-slate-500 uppercase tracking-wider text-[10px] mr-1">{bn ? 'আমার প্রাপ্যতা' : 'My availability'}</span>
                <span className="flex items-center gap-1">
                  <CalendarOff className="w-3.5 h-3.5 text-rose-500" />
                  {myMember.offDays.length
                    ? `${bn ? 'অফ-ডে' : 'Off'}: ${myMember.offDays.map(wd).join(', ')}`
                    : bn ? 'কোনো সাপ্তাহিক অফ-ডে নেই' : 'No weekly off-day'}
                </span>
                {myMember.leaves.map((l) => (
                  <span key={l.id} className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-500/10 text-sky-700 dark:text-sky-300 border border-sky-500/20">
                    <Plane className="w-3 h-3" /> {formatRange(l.from, l.to)}{l.reason ? ` · ${l.reason}` : ''}
                  </span>
                ))}
                <span className="text-[10px] text-slate-400 ml-auto">{bn ? 'পরিবর্তনের জন্য অ্যাডমিনকে বলুন' : 'Ask an admin to change this'}</span>
              </div>
            )}

            {/* Pending suggestions for me */}
            {myPending.length > 0 && (
              <div className="p-4 rounded-2xl bg-gradient-to-r from-amber-500/15 via-emerald-500/10 to-transparent border border-amber-500/40 space-y-3">
                <p className="text-sm font-bold flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-amber-500" />
                  {bn ? 'রোটেশন অনুযায়ী আপনাকে সাজেস্ট করা হয়েছে' : 'The rotation suggests you for'}
                </p>
                {myPending.map((d) => (
                  <div key={d.date} className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-white/70 dark:bg-slate-950/60 border border-amber-500/20">
                    <div>
                      <p className="font-bold">{WEEKDAYS_EN[d.weekday]}, {prettyDate(d.date)} <span className="font-mono text-xs text-slate-500">{d.date}</span></p>
                      {d.suggestion?.source === 'admin' && (
                        <p className="text-[11px] text-slate-500">{bn ? 'সাজেস্ট করেছেন' : 'Suggested by'} {d.suggestion.pinnedByName || 'Admin'}</p>
                      )}
                    </div>
                    <div className="flex gap-2">
                      <button
                        disabled={!!busy}
                        onClick={() => act('accept', d.date)}
                        className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1 disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" /> {busy === `accept:${d.date}` ? '...' : bn ? 'গ্রহণ করুন' : 'Accept'}
                      </button>
                      <button
                        disabled={!!busy}
                        onClick={() => act('decline', d.date)}
                        className="px-3 py-1.5 rounded-xl bg-slate-200 hover:bg-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-bold flex items-center gap-1 disabled:opacity-50"
                      >
                        <XCircle className="w-3.5 h-3.5 text-rose-500" /> {bn ? 'পারব না' : 'Decline'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
              {/* Upcoming roster */}
              <section className="xl:col-span-2 rounded-2xl bg-white dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800 overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200/80 dark:border-slate-800 flex items-center gap-2">
                  <CalendarClock className="w-4 h-4 text-emerald-500" />
                  <h2 className="font-bold text-sm">{bn ? 'আসন্ন ডিউটি রোস্টার' : 'Upcoming roster'}</h2>
                </div>
                <ul className="divide-y divide-slate-200/80 dark:divide-slate-800">
                  {data.days.map((d) => {
                    const email = d.kind === 'assigned' ? d.duty?.assignedUserEmail : d.suggestion?.email;
                    const name = d.kind === 'assigned' ? d.duty?.assignedUserName || '' : nameOf(email);
                    const avatar = d.kind === 'assigned' ? d.duty?.assignedUserAvatar : memberByEmail.get(email || '')?.avatar;
                    const isMine = !!email && email === me;
                    const isToday = d.date === data.today;
                    return (
                      <li key={d.date} className={`px-4 py-3 ${isMine ? 'bg-emerald-500/5' : ''}`}>
                        <div className="flex flex-wrap items-center gap-3">
                          <div className={`w-14 text-center rounded-xl py-1 border shrink-0 ${isToday ? 'bg-amber-500 text-slate-950 border-amber-500' : 'border-slate-200 dark:border-slate-700'}`}>
                            <p className="text-[10px] font-bold uppercase">{isToday ? (bn ? 'আজ' : 'Today') : bn ? WEEKDAYS_BN[d.weekday] : WEEKDAYS_EN[d.weekday]}</p>
                            <p className="text-xs font-mono font-bold">{prettyDate(d.date)}</p>
                          </div>

                          {d.kind === 'open' ? (
                            <p className="flex-1 text-xs text-slate-500">{bn ? 'কোনো উপযুক্ত মেম্বার নেই' : 'No eligible member'}</p>
                          ) : (
                            <div className="flex items-center gap-2.5 flex-1 min-w-0">
                              <img src={avatarFor(name, avatar)} alt={name} className={`w-9 h-9 rounded-xl object-cover ${d.kind === 'suggested' ? 'opacity-70 ring-2 ring-dashed ring-amber-500/50' : 'ring-2 ring-emerald-500/40'}`} />
                              <div className="min-w-0">
                                <p className="font-bold text-sm truncate">
                                  {name} {isMine && <span className="text-[10px] text-emerald-600 dark:text-emerald-400">({bn ? 'আপনি' : 'you'})</span>}
                                </p>
                                {d.kind === 'assigned' && d.duty?.status === 'completed' ? (
                                  <p className="text-[11px] text-sky-600 dark:text-sky-400 font-bold flex items-center gap-1">
                                    <CheckCircle2 className="w-3 h-3" /> {bn ? 'সম্পন্ন' : 'Completed'}
                                  </p>
                                ) : d.kind === 'assigned' ? (
                                  <p className="text-[11px] text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                                    <UserCheck className="w-3 h-3" /> {bn ? 'কনফার্মড' : 'Confirmed'}
                                    {d.duty?.assignedByName && <span className="text-slate-500 truncate">· {d.duty.assignedByName}</span>}
                                  </p>
                                ) : (
                                  <p className="text-[11px] text-amber-600 dark:text-amber-400 flex items-center gap-1">
                                    <Clock className="w-3 h-3" />
                                    {d.suggestion?.source === 'admin'
                                      ? `${bn ? 'অ্যাডমিন সাজেশন' : 'Admin suggestion'}${d.suggestion.pinnedByName ? ` · ${d.suggestion.pinnedByName}` : ''}`
                                      : bn ? 'অটো সাজেশন — গ্রহণের অপেক্ষায়' : 'Auto suggestion — awaiting acceptance'}
                                  </p>
                                )}
                                {d.conflict && (
                                  <p className="text-[10px] font-bold text-rose-600 dark:text-rose-400 flex items-center gap-1">
                                    <AlertTriangle className="w-3 h-3" />
                                    {bn ? `এই দিন ${reasonLabel(d.conflict)} — অন্য কাউকে অ্যাসাইন করুন` : `Member is ${reasonLabel(d.conflict)} this day — reassign`}
                                  </p>
                                )}
                                {data.canManage && d.pinIgnored && (
                                  <p className="text-[10px] text-rose-500 truncate">
                                    {bn ? 'অ্যাডমিন সাজেশন বাতিল: ' : 'Admin pick skipped: '}{nameOf(d.pinIgnored.email)} ({reasonLabel(d.pinIgnored.reason)})
                                  </p>
                                )}
                                {data.canManage && d.declinedEmails.length > 0 && (
                                  <p className="text-[10px] text-rose-500 truncate">
                                    {bn ? 'না করেছেন: ' : 'Declined: '}{d.declinedEmails.map(nameOf).join(', ')}
                                  </p>
                                )}
                              </div>
                            </div>
                          )}

                          <div className="flex items-center gap-1.5 shrink-0">
                            {d.kind === 'assigned' && d.date <= data.today && (isMine || data.canManage) && (
                              d.duty?.status === 'completed' ? (
                                data.canManage && (
                                <button
                                  disabled={!!busy}
                                  onClick={() => act('uncomplete', d.date)}
                                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] font-bold disabled:opacity-50"
                                  title={bn ? 'সম্পন্ন হয়নি হিসেবে ফেরত' : 'Mark as not completed'}
                                >
                                  {bn ? 'আনডু' : 'Undo'}
                                </button>
                                )
                              ) : (
                                <button
                                  disabled={!!busy}
                                  onClick={() => act('complete', d.date)}
                                  className="px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-bold flex items-center gap-1 disabled:opacity-50"
                                  title={bn ? 'ডিউটি শেষ হলে চাপুন' : 'Press when the duty is done'}
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" /> {bn ? 'সম্পন্ন' : 'Completed'}
                                </button>
                              )
                            )}
                            {isMine && d.kind === 'suggested' && (
                              <>
                                <button disabled={!!busy} onClick={() => act('accept', d.date)} className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold disabled:opacity-50">
                                  {bn ? 'গ্রহণ' : 'Accept'}
                                </button>
                                <button disabled={!!busy} onClick={() => act('decline', d.date)} className="px-2.5 py-1.5 rounded-lg bg-slate-200 dark:bg-slate-800 text-[11px] font-bold disabled:opacity-50">
                                  {bn ? 'না' : 'Decline'}
                                </button>
                              </>
                            )}
                            {data.canManage && (
                              <button
                                onClick={() => {
                                  setEditing(editing === d.date ? null : d.date);
                                  setPickEmail(email || '');
                                }}
                                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700"
                                title={bn ? 'পরিবর্তন' : 'Change'}
                              >
                                <UserCog className="w-4 h-4 text-amber-500" />
                              </button>
                            )}
                          </div>
                        </div>

                        {d.unavailable.length > 0 && (
                          <p className="mt-1.5 ml-[4.25rem] text-[10px] text-slate-500 flex flex-wrap gap-x-2 gap-y-0.5">
                            {d.unavailable.map((u) => (
                              <span key={u.email} className="inline-flex items-center gap-0.5">
                                {u.reason === 'leave' ? <Plane className="w-3 h-3 text-sky-500" /> : <CalendarOff className="w-3 h-3 text-rose-400" />}
                                {nameOf(u.email)}
                              </span>
                            ))}
                          </p>
                        )}

                        {data.canManage && editing === d.date && (
                          <div className="mt-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center gap-2">
                            <LuxurySelect
                              value={pickEmail}
                              onChange={setPickEmail}
                              options={memberOptions.map((o) => {
                                const u = d.unavailable.find((x) => x.email === o.value);
                                return u ? { ...o, subLabel: `${o.subLabel} · ⚠ ${reasonLabel(u.reason)}` } : o;
                              })}
                              placeholder={bn ? 'মেম্বার নির্বাচন করুন' : 'Select member'}
                              searchable
                              className="flex-1"
                            />
                            <div className="flex flex-wrap gap-1.5">
                              {d.kind !== 'assigned' && (
                                <button
                                  disabled={!pickEmail || !!busy}
                                  onClick={() => act('suggest', d.date, { email: pickEmail })}
                                  className="px-3 py-2 rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 text-xs font-bold disabled:opacity-50"
                                  title={bn ? 'মেম্বারকে গ্রহণ করতে হবে' : 'Member still has to accept'}
                                >
                                  {bn ? 'সাজেস্ট' : 'Suggest'}
                                </button>
                              )}
                              <button
                                disabled={!pickEmail || !!busy}
                                onClick={() => act('assign', d.date, { email: pickEmail })}
                                className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold disabled:opacity-50"
                                title={bn ? 'সরাসরি অ্যাসাইন — অটো গ্রহণ' : 'Assign directly — auto accepted'}
                              >
                                {bn ? 'অ্যাসাইন' : 'Assign'}
                              </button>
                              {d.kind !== 'assigned' && (d.suggestion?.source === 'admin' || d.declinedEmails.length > 0) && (
                                <button
                                  disabled={!!busy}
                                  onClick={() => act('reset', d.date)}
                                  className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold flex items-center gap-1 disabled:opacity-50"
                                  title={bn ? 'অটো সাজেশনে ফেরত' : 'Back to auto suggestion'}
                                >
                                  <RotateCcw className="w-3.5 h-3.5" /> {bn ? 'রিসেট' : 'Reset'}
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>

              <div className="space-y-6">
                {/* Serial queue */}
                <section className="rounded-2xl bg-white dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800 overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200/80 dark:border-slate-800 flex items-center gap-2">
                    <ListOrdered className="w-4 h-4 text-amber-500" />
                    <h2 className="font-bold text-sm">{bn ? 'সবার সিরিয়াল' : 'Rotation serial'}</h2>
                  </div>
                  <ol className="divide-y divide-slate-200/80 dark:divide-slate-800">
                    {data.queue.map((q) => {
                      const m = memberByEmail.get(q.email);
                      const name = m?.name || q.email;
                      return (
                        <li key={q.email} className={`px-4 py-2.5 flex items-center gap-3 ${q.email === me ? 'bg-emerald-500/10' : ''}`}>
                          <span className="w-7 text-center font-mono font-black text-sm text-emerald-600 dark:text-emerald-400">{q.serial}</span>
                          <img src={avatarFor(name, m?.avatar)} alt={name} className="w-8 h-8 rounded-lg object-cover" />
                          <div className="flex-1 min-w-0">
                            <p className="text-xs font-bold truncate">{name}{q.email === me && ` (${bn ? 'আপনি' : 'you'})`}</p>
                            <p className="text-[10px] text-slate-500">
                              {bn ? 'ডিউটি' : 'Duties'}: {q.dutyCount}
                              {q.lastDutyDate && ` · ${bn ? 'শেষ' : 'last'} ${prettyDate(q.lastDutyDate)}`}
                            </p>
                            {q.missedDate && (
                              <p className="text-[10px] mt-0.5">
                                <span className="px-1.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300">
                                  {bn ? `${prettyDate(q.missedDate)} সম্পন্ন হয়নি — আবার পাবে` : `${prettyDate(q.missedDate)} not completed — goes again`}
                                </span>
                              </p>
                            )}
                            {m && (m.offDays.length > 0 || m.leaves.length > 0) && (
                              <p className="text-[10px] flex flex-wrap gap-1 mt-0.5">
                                {m.offDays.length > 0 && (
                                  <span className="px-1.5 rounded bg-rose-500/10 text-rose-600 dark:text-rose-300">{bn ? 'অফ' : 'Off'} {m.offDays.map(wd).join(', ')}</span>
                                )}
                                {m.leaves.slice(0, 1).map((l) => (
                                  <span key={l.id} className="px-1.5 rounded bg-sky-500/10 text-sky-600 dark:text-sky-300">{bn ? 'ছুটি' : 'Leave'} {formatRange(l.from, l.to)}</span>
                                ))}
                              </p>
                            )}
                          </div>
                          <span className={`text-[10px] font-mono font-bold ${q.nextKind === 'assigned' ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}`}>
                            {q.nextDate ? prettyDate(q.nextDate) : '—'}
                          </span>
                          {data.canManage && (
                            <button
                              onClick={() => setAvailabilityFor(q.email)}
                              className="p-1 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800"
                              title={bn ? 'অফ-ডে ও ছুটি' : 'Off-days & leave'}
                              aria-label={`${name}: ${bn ? 'অফ-ডে ও ছুটি' : 'off-days & leave'}`}
                            >
                              <CalendarOff className="w-3.5 h-3.5 text-rose-400" />
                            </button>
                          )}
                        </li>
                      );
                    })}
                    {data.queue.length === 0 && <li className="px-4 py-6 text-center text-xs text-slate-500">{bn ? 'রোটেশনে কেউ নেই' : 'Nobody in rotation'}</li>}
                  </ol>
                </section>

                {/* Past duties never marked completed */}
                {data.unfinished.length > 0 && (
                  <section className="rounded-2xl bg-white dark:bg-slate-900/80 border border-amber-500/40 overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-200/80 dark:border-slate-800">
                      <div className="flex items-center gap-2">
                        <AlertTriangle className="w-4 h-4 text-amber-500" />
                        <h2 className="font-bold text-sm">{bn ? 'সম্পন্ন হয়নি' : 'Not completed'}</h2>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-1">
                        {bn
                          ? 'এই ডিউটিগুলো সম্পন্ন চিহ্নিত হয়নি, তাই তারা লাইনের সামনে আছে এবং পরের উপলব্ধ দিনে আবার পাবে। আসলে করে থাকলে "সম্পন্ন" চাপুন।'
                          : 'These duties were never marked completed, so the member is back at the front of the line. If it was actually done, press "Completed".'}
                      </p>
                    </div>
                    <ul className="divide-y divide-slate-200/80 dark:divide-slate-800 max-h-60 overflow-y-auto">
                      {data.unfinished.map((h) => (
                        <li key={h.date} className="px-4 py-2 flex items-center gap-2 text-xs">
                          <span className="font-mono text-slate-500">{h.date}</span>
                          <span className="font-semibold truncate flex-1 text-right">{h.assignedUserName}</span>
                          {(data.canManage || h.assignedUserEmail?.toLowerCase() === me) && (
                            <button
                              disabled={!!busy}
                              onClick={() => act('complete', h.date)}
                              className="px-2 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-[10px] font-bold disabled:opacity-50"
                            >
                              {bn ? 'সম্পন্ন' : 'Completed'}
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                {/* History */}
                <section className="rounded-2xl bg-white dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800 overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200/80 dark:border-slate-800 flex items-center gap-2">
                    <History className="w-4 h-4 text-sky-500" />
                    <h2 className="font-bold text-sm">{bn ? 'সম্পন্ন ডিউটি' : 'Completed duty history'}</h2>
                    <button
                      type="button"
                      onClick={() => setExportOpen((v) => !v)}
                      aria-expanded={exportOpen}
                      className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 px-2.5 py-1 text-[11px] font-semibold text-sky-600 dark:text-sky-400 hover:bg-sky-500/10 transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      {bn ? 'ডাউনলোড' : 'Download'}
                    </button>
                  </div>
                  {exportOpen && (
                    <div className="px-4 py-3 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40 space-y-2">
                      <p className="text-[11px] text-slate-500">
                        {bn
                          ? 'ছবি (PNG) সরাসরি শেয়ার করা যায়; CSV ফাইল Excel / Google Sheets এ খোলা যায়। তারিখ ফাঁকা রাখলে সব রেকর্ড আসবে।'
                          : 'Image (PNG) to share directly, or CSV for Excel / Google Sheets. Leave the dates empty for all records.'}
                      </p>
                      <div className="grid grid-cols-2 gap-2">
                        <label className="text-[11px] text-slate-500 space-y-1">
                          <span className="block">{bn ? 'থেকে' : 'From'}</span>
                          <input
                            type="date"
                            value={exportFrom}
                            max={exportTo || data.today}
                            onChange={(e) => setExportFrom(e.target.value)}
                            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs text-slate-800 dark:text-slate-100"
                          />
                        </label>
                        <label className="text-[11px] text-slate-500 space-y-1">
                          <span className="block">{bn ? 'পর্যন্ত' : 'To'}</span>
                          <input
                            type="date"
                            value={exportTo}
                            min={exportFrom || undefined}
                            max={data.today}
                            onChange={(e) => setExportTo(e.target.value)}
                            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs text-slate-800 dark:text-slate-100"
                          />
                        </label>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        {(['png', 'csv'] as const).map((f) => (
                          <button
                            key={f}
                            type="button"
                            onClick={() => downloadHistory(f)}
                            disabled={exporting !== null}
                            className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-60 ${
                              f === 'png'
                                ? 'bg-sky-600 hover:bg-sky-500 text-white'
                                : 'border border-sky-500/50 text-sky-600 dark:text-sky-400 hover:bg-sky-500/10'
                            }`}
                          >
                            {exporting === f ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : f === 'png' ? <ImageIcon className="w-3.5 h-3.5" /> : <Download className="w-3.5 h-3.5" />}
                            {exporting === f
                              ? bn ? 'তৈরি হচ্ছে…' : 'Preparing…'
                              : f === 'png'
                              ? bn ? 'ছবি (PNG)' : 'Image (PNG)'
                              : bn ? 'CSV (Excel)' : 'CSV (Excel)'}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  <ul className="divide-y divide-slate-200/80 dark:divide-slate-800 max-h-80 overflow-y-auto">
                    {data.history.map((h) => (
                      <li key={h.date} className="px-4 py-2 flex items-center gap-2 text-xs">
                        <span className="font-mono text-slate-500">{h.date}</span>
                        <span className="font-semibold truncate flex-1 text-right">{h.assignedUserName}</span>
                        {data.canManage && h.date >= STRICT_ROTATION_START && h.status === 'completed' && (
                          <button
                            disabled={!!busy}
                            onClick={() => act('uncomplete', h.date)}
                            className="px-2 py-0.5 rounded-md border border-slate-300 dark:border-slate-700 text-[10px] font-bold text-slate-500 hover:text-rose-500 disabled:opacity-50"
                            title={bn ? 'ভুল/ফেক হলে "সম্পন্ন হয়নি" করুন' : 'Wrong / fake? Mark as not completed'}
                          >
                            {bn ? 'আনডু' : 'Undo'}
                          </button>
                        )}
                      </li>
                    ))}
                    {data.history.length === 0 && <li className="px-4 py-6 text-center text-xs text-slate-500">{bn ? 'কোনো রেকর্ড নেই' : 'No history yet'}</li>}
                  </ul>
                </section>

                <p className="text-[11px] text-slate-500 leading-relaxed px-1">
                  {bn
                    ? 'অ্যালগরিদম: সিরিয়াল অনুযায়ী একে একে — যার শেষ ডিউটি সবচেয়ে আগে সে আগে পাবে। ডিউটি “সম্পন্ন” চিহ্নিত হলে তবেই সে লাইনের একদম পেছনে যায় এবং হিস্টরিতে যোগ হয়। সম্পন্ন না হলে (ছুটি / ব্যস্ত) সে লাইনের সামনে থাকে এবং পরের উপলব্ধ দিনে আবার পায়। অর্ডার বন্ধ থাকলে (ছুটির দিন) কাউকে অটো-অ্যাসাইন করা হয় না। কারো অফ-ডে বা ছুটির দিনে তাকে সাজেস্ট করা হয় না — সে তার জায়গা ধরে রাখে এবং পরের উপলব্ধ দিনে পায়। নতুন মেম্বার স্বয়ংক্রিয়ভাবে লাইনের পেছনে যুক্ত হবেন। এক রাউন্ডে প্রত্যেকে একবারই দেখাবে।'
                    : 'Algorithm: strict serial rotation — whoever served longest ago is next, and only when a duty is marked Completed does that member move to the back of the line (and into the history). A duty not completed (holiday / busy) keeps them at the front, so they go again on their next available day. When orders are switched off (holiday) nobody is auto-assigned. A member is never suggested on their weekly off-day or while on leave — they keep their place and take their next available day. New members join the back of the line automatically. One round is shown, so each member appears once.'}
                </p>
              </div>
            </div>
          </>
        ) : null}
      </main>

      {data?.canManage && availabilityFor !== null && (
        <AvailabilityManager
          members={data.members}
          workingDays={data.config.workingDays}
          today={data.today}
          bn={bn}
          busy={!!busy}
          initialEmail={availabilityFor || undefined}
          onAction={(action, payload) => act(action, undefined, payload)}
          onClose={() => setAvailabilityFor(null)}
        />
      )}

      <ConfirmModal
        isOpen={!!forceAssign}
        onClose={() => setForceAssign(null)}
        onConfirm={async () => {
          if (!forceAssign) return;
          await act('assign', forceAssign.date, { email: forceAssign.email, force: true });
          setForceAssign(null);
        }}
        title={bn ? 'মেম্বার এই দিন অনুপস্থিত' : 'Member is unavailable'}
        description={forceAssign?.message || ''}
        confirmText={bn ? 'তবুও অ্যাসাইন করুন' : 'Assign anyway'}
        variant="warning"
        loading={!!busy}
      />

      {/* Admin settings */}
      {showSettings && data?.canManage && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4" onClick={() => setShowSettings(false)}>
          <div className="w-full max-w-lg max-h-[85vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-bold flex items-center gap-2"><Crown className="w-4 h-4 text-amber-500" />{bn ? 'রোস্টার সেটিংস' : 'Roster settings'}</h3>
            <div>
              <p className="text-xs font-bold text-slate-500 mb-2">{bn ? 'কাজের দিন' : 'Working days'}</p>
              <div className="flex flex-wrap gap-1.5">
                {WEEKDAYS_EN.map((w, i) => {
                  const on = draftDays.includes(i);
                  return (
                    <button
                      key={w}
                      onClick={() => setDraftDays(on ? draftDays.filter((x) => x !== i) : [...draftDays, i].sort())}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold border ${on ? 'bg-emerald-600 text-white border-emerald-600' : 'border-slate-300 dark:border-slate-700'}`}
                    >
                      {bn ? WEEKDAYS_BN[i] : w}
                    </button>
                  );
                })}
              </div>
            </div>
            <div>
              <p className="text-xs font-bold text-slate-500 mb-2">{bn ? 'রোটেশনে কারা থাকবেন' : 'Members in rotation'}</p>
              <div className="space-y-1 max-h-72 overflow-y-auto">
                {data.members.map((m) => {
                  const inRot = !draftExcluded.includes(m.email);
                  return (
                    <label key={m.email} className="flex items-center gap-2 p-2 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer text-xs">
                      <input
                        type="checkbox"
                        checked={inRot}
                        onChange={() => setDraftExcluded(inRot ? [...draftExcluded, m.email] : draftExcluded.filter((e) => e !== m.email))}
                      />
                      <span className="font-semibold">{m.name}</span>
                      <span className="text-slate-500 truncate">{m.department}</span>
                    </label>
                  );
                })}
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <button onClick={() => setShowSettings(false)} className="px-4 py-2 rounded-xl text-xs font-bold border border-slate-300 dark:border-slate-700">
                {bn ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                disabled={!!busy || draftDays.length === 0}
                onClick={saveSettings}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50"
              >
                {bn ? 'সেভ' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

class RosterErrorBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    console.error('Roster render error:', error);
    clearClientCache(CACHE_KEY);
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4 text-slate-100">
        <div className="max-w-sm text-center space-y-3 p-6 rounded-2xl bg-slate-900 border border-amber-500/30">
          <AlertTriangle className="w-8 h-8 text-amber-400 mx-auto" />
          <p className="font-bold">Roster could not be displayed</p>
          <p className="text-xs text-slate-400">The saved copy was cleared. Reload to fetch a fresh roster.</p>
          <button onClick={() => window.location.reload()} className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold">
            Reload
          </button>
        </div>
      </div>
    );
  }
}

export default function RosterPage() {
  return (
    <AuthGuard>
      <RosterErrorBoundary>
        <RosterPageContent />
      </RosterErrorBoundary>
    </AuthGuard>
  );
}
