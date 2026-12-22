'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Sidebar from '@/components/Sidebar';
import AuthGuard from '@/components/AuthGuard';
import LuxuryLoader from '@/components/LuxuryLoader';
import LuxurySelect from '@/components/LuxurySelect';
import LoadErrorBanner from '@/components/LoadErrorBanner';
import ConfirmModal from '@/components/ConfirmModal';
import AvailabilityManager, { formatRange } from '@/components/roster/AvailabilityManager';
import DutySwapPanel from '@/components/roster/DutySwapPanel';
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
  Palmtree,
  Trash2,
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
  autoAssignTime: string;
  config: { workingDays: number[]; horizonDays: number; excludedEmails: string[]; holidays: { date: string; reason?: string }[] };
  members: RosterMemberView[];
  days: RosterDayView[];
  queue: QueueView[];
  history: { date: string; assignedUserName: string; assignedUserEmail: string; assignedUserAvatar?: string; assignedByName?: string; status?: string }[];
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

const CARD = 'rounded-2xl bg-white/90 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 shadow-sm';
const LABEL = 'text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500';
const CHIP = 'inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded-md';
const BTN_GHOST =
  'px-3 py-2 rounded-xl bg-white/80 dark:bg-slate-900/80 hover:bg-white dark:hover:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 text-xs font-bold flex items-center gap-1.5 shadow-sm transition-colors';
const BTN_SMALL_GHOST =
  'px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors';
const DATE_INPUT =
  'w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500/40';

function PanelHeader({ icon, title, sub, action }: { icon: React.ReactNode; title: string; sub?: string; action?: React.ReactNode }) {
  return (
    <div className="px-4 sm:px-5 py-3.5 rounded-t-2xl border-b border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center gap-3 bg-gradient-to-r from-slate-50/80 to-transparent dark:from-slate-800/30">
      <span className="w-8 h-8 rounded-xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 flex items-center justify-center shrink-0 shadow-sm">{icon}</span>
      <div className="min-w-0 flex-1">
        <h2 className="font-bold text-sm text-slate-900 dark:text-white">{title}</h2>
        {sub && <p className="text-[11px] text-slate-500 truncate">{sub}</p>}
      </div>
      {action}
    </div>
  );
}

function addDaysIso(date: string, n: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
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
    autoAssignTime: String(raw.autoAssignTime || '8:30 AM'),
    config: {
      workingDays: arr<number>(cfg.workingDays),
      horizonDays: Number(cfg.horizonDays) || 14,
      excludedEmails: arr<string>(cfg.excludedEmails),
      holidays: arr<any>(cfg.holidays).filter((h) => h && typeof h.date === 'string'),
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
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null); // `${action}:${date}`
  const [editing, setEditing] = useState<string | null>(null); // date being edited by admin
  const [exportOpen, setExportOpen] = useState(false);
  const [exportFrom, setExportFrom] = useState('');
  const [exportTo, setExportTo] = useState('');
  const [exporting, setExporting] = useState<'csv' | 'png' | null>(null);
  const [pickEmail, setPickEmail] = useState('');
  const [showSettings, setShowSettings] = useState(false);
  const [showHolidays, setShowHolidays] = useState(false);
  const [holidayDate, setHolidayDate] = useState('');
  const [holidayReason, setHolidayReason] = useState('');
  const [draftDays, setDraftDays] = useState<number[]>([]);
  const [draftExcluded, setDraftExcluded] = useState<string[]>([]);
  const [availabilityFor, setAvailabilityFor] = useState<string | null>(null); // '' = open with first member
  const [forceAssign, setForceAssign] = useState<{ date: string; email: string; message: string } | null>(null);

  const load = async (manual = false) => {
    const startedAt = Date.now();
    if (manual) setRefreshing(true);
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
      // keep the spinner visible briefly so a fast refresh still gives feedback
      if (manual) setTimeout(() => setRefreshing(false), Math.max(0, 600 - (Date.now() - startedAt)));
    }
  };

  useEffect(() => {
    clearClientCache('roster_data'); // drop the pre-v2 cache shape
    load();
  }, []);
  useLiveRefresh(['duty', 'users'], () => load());

  const memberByEmail = useMemo(() => new Map((data?.members || []).map((m) => [m.email, m])), [data]);
  const me = data?.me || (user?.email || '').toLowerCase();
  const myQueue = data?.queue.find((q) => q.email === me);
  const myPending = (data?.days || []).filter((d) => d.kind === 'suggested' && d.suggestion?.email === me);
  // My upcoming turns (assigned or scheduled, not yet completed): candidates for a swap
  const mySwapDates = useMemo(
    () =>
      (data?.days || [])
        .filter((d) => d.date >= (data?.today || ''))
        .filter((d) =>
          d.duty
            ? d.duty.assignedUserEmail === me && d.duty.status !== 'completed'
            : d.kind === 'suggested' && d.suggestion?.email === me
        )
        .map((d) => d.date),
    [data, me]
  );
  const wd = (i: number) => (bn ? WEEKDAYS_BN : WEEKDAYS_EN)[i];
  const holidayOn = (date: string) => data?.config.holidays.find((h) => h.date === date);
  // Holidays inside the shown round (they have no duty, so they are not part of `days`)
  const lastShown = data?.days.length ? data.days[data.days.length - 1].date : data?.today || '';
  const holidayRows = (data?.config.holidays || []).filter(
    (h) => data && h.date >= data.today && h.date <= lastShown && !data.days.some((d) => d.date === h.date)
  );
  const upcomingHolidays = (data?.config.holidays || []).filter((h) => data && h.date >= data.today);
  const addHoliday = async () => {
    if (!holidayDate) return;
    const ok = await act('holiday_add', holidayDate, { reason: holidayReason });
    if (ok) {
      setHolidayDate('');
      setHolidayReason('');
    }
  };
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
        {/* Hero header */}
        <header className="relative overflow-hidden rounded-3xl border border-emerald-900/10 dark:border-emerald-500/15 bg-gradient-to-br from-white via-emerald-50/60 to-amber-50/40 dark:from-slate-900 dark:via-emerald-950/40 dark:to-slate-950 p-5 sm:p-6 shadow-sm">
          <div className="pointer-events-none absolute -top-24 -right-24 w-72 h-72 rounded-full bg-emerald-500/10 blur-3xl" />
          <div className="pointer-events-none absolute -bottom-28 -left-16 w-72 h-72 rounded-full bg-amber-500/10 blur-3xl" />
          <div className="relative flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-center gap-4 min-w-0">
              <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-gradient-to-br from-emerald-600 to-emerald-800 shadow-lg shadow-emerald-900/20 flex items-center justify-center shrink-0">
                <CalendarClock className="w-6 h-6 sm:w-7 sm:h-7 text-amber-300" />
              </div>
              <div className="min-w-0">
                <h1 className="text-xl sm:text-3xl font-bold font-serif tracking-tight text-slate-900 dark:text-white">
                  {bn ? 'ডিউটি রোস্টার' : 'Duty Roster'}
                </h1>
                <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
                  {bn ? 'সিরিয়াল অনুযায়ী ক্যাটারিং ডিউটি — কে কবে, কার পালা পরের' : 'Catering duty in strict serial order — who is on when, and whose turn is next'}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {data?.canManage && (
                <button onClick={() => setAvailabilityFor('')} className={BTN_GHOST}>
                  <CalendarOff className="w-4 h-4 text-rose-500" />
                  {bn ? 'অফ-ডে ও ছুটি' : 'Off-days & leave'}
                </button>
              )}
              {data?.canManage && (
                <button onClick={() => setShowHolidays(true)} className={BTN_GHOST}>
                  <Palmtree className="w-4 h-4 text-sky-500" />
                  {bn ? 'ছুটির দিন' : 'Holidays'}
                </button>
              )}
              {data?.canManage && (
                <button onClick={openSettings} className={BTN_GHOST}>
                  <Settings2 className="w-4 h-4 text-amber-500" />
                  {bn ? 'সেটিংস' : 'Settings'}
                </button>
              )}
              <button
                onClick={() => load(true)}
                disabled={refreshing}
                title={bn ? 'রিফ্রেশ' : 'Refresh'}
                aria-label={bn ? 'রিফ্রেশ' : 'Refresh'}
                className={`${BTN_GHOST} !px-2.5 disabled:opacity-70`}
              >
                <RefreshCw className={`w-4 h-4 transition-transform ${refreshing ? 'animate-spin text-emerald-500' : ''}`} />
              </button>
            </div>
          </div>
        </header>

        {loadError && <LoadErrorBanner message={loadError} onRetry={() => load()} />}

        {loading && !data ? (
          <LuxuryLoader size="md" message={bn ? 'রোস্টার লোড হচ্ছে...' : 'Loading roster...'} />
        ) : data ? (
          <>
            {/* Summary */}
            <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
              {(() => {
                const t = data.days.find((d) => d.date === data.today);
                const tEmail = t?.kind === 'assigned' ? t.duty?.assignedUserEmail : t?.suggestion?.email;
                const tName = t?.kind === 'assigned' ? t.duty?.assignedUserName || '' : nameOf(tEmail);
                const tAvatar = t?.kind === 'assigned' ? t.duty?.assignedUserAvatar : memberByEmail.get(tEmail || '')?.avatar;
                const tDone = t?.kind === 'assigned' && t.duty?.status === 'completed';
                const canComplete = t?.kind === 'assigned' && !tDone && (tEmail === me || data.canManage);
                return (
                  <div className="col-span-2 relative overflow-hidden rounded-2xl p-4 sm:p-5 bg-gradient-to-br from-emerald-700 to-emerald-900 text-white shadow-lg shadow-emerald-900/20">
                    <div className="pointer-events-none absolute -right-10 -top-10 w-40 h-40 rounded-full bg-amber-400/15 blur-2xl" />
                    <p className="relative text-[10px] font-bold uppercase tracking-[0.18em] text-emerald-200/90">
                      {bn ? 'আজ ডিউটিতে' : 'On duty today'} · {prettyDate(data.today)}
                    </p>
                    {t && t.kind !== 'open' ? (
                      <div className="relative mt-3 flex flex-wrap items-center gap-3.5">
                        <img src={avatarFor(tName, tAvatar)} alt={tName} className="w-14 h-14 rounded-2xl object-cover ring-2 ring-amber-300/70 shadow-md" />
                        <div className="min-w-0 flex-1">
                          <p className="text-lg sm:text-xl font-bold truncate">
                            {tName}
                            {tEmail === me && <span className="text-xs text-amber-200 font-semibold"> ({bn ? 'আপনি' : 'you'})</span>}
                          </p>
                          <span className={`inline-flex items-center gap-1 mt-1 text-[10px] font-bold px-2 py-0.5 rounded-full ${tDone ? 'bg-sky-400/20 text-sky-100' : t.kind === 'assigned' ? 'bg-white/15 text-emerald-50' : 'bg-amber-400/20 text-amber-100'}`}>
                            {tDone ? <CheckCircle2 className="w-3 h-3" /> : t.kind === 'assigned' ? <UserCheck className="w-3 h-3" /> : <Clock className="w-3 h-3" />}
                            {tDone
                              ? bn ? 'সম্পন্ন' : 'Completed'
                              : t.kind === 'assigned'
                              ? bn ? 'কনফার্মড — চলছে' : 'Confirmed — in progress'
                              : bn ? `${data.autoAssignTime}-এ অটো অ্যাসাইন` : `Auto-assigned at ${data.autoAssignTime}`}
                          </span>
                        </div>
                        {canComplete && (
                          <button
                            disabled={!!busy}
                            onClick={() => act('complete', data.today)}
                            className="shrink-0 px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold flex items-center gap-1.5 shadow-md disabled:opacity-60"
                          >
                            <CheckCircle2 className="w-4 h-4" /> {bn ? 'সম্পন্ন' : 'Completed'}
                          </button>
                        )}
                      </div>
                    ) : (
                      <p className="relative mt-3 text-sm text-emerald-100/90 flex items-center gap-2">
                        {holidayOn(data.today) ? (
                          <>
                            <Palmtree className="w-5 h-5 text-amber-300" />
                            <span className="font-bold">{bn ? 'আজ ছুটির দিন — কারো ডিউটি নেই' : 'Holiday today — no duty for anyone'}</span>
                            {holidayOn(data.today)?.reason && <span className="text-emerald-200/80">· {holidayOn(data.today)?.reason}</span>}
                          </>
                        ) : bn ? (
                          'আজ ডিউটি নেই / ছুটির দিন'
                        ) : (
                          'No duty today / day off'
                        )}
                      </p>
                    )}
                  </div>
                );
              })()}

              {(() => {
                const n = data.days.find((d) => d.date > data.today && d.kind !== 'open');
                const nEmail = n?.kind === 'assigned' ? n.duty?.assignedUserEmail : n?.suggestion?.email;
                const nName = n?.kind === 'assigned' ? n.duty?.assignedUserName || '' : nameOf(nEmail);
                const nAvatar = n?.kind === 'assigned' ? n.duty?.assignedUserAvatar : memberByEmail.get(nEmail || '')?.avatar;
                const after = n ? data.days.filter((d) => d.date > n.date && d.kind !== 'open').slice(0, 3) : [];
                return (
                  <div className={`col-span-2 ${CARD} p-4 sm:p-5 relative overflow-hidden`}>
                    <div className="pointer-events-none absolute -right-12 -top-12 w-40 h-40 rounded-full bg-amber-500/10 blur-2xl" />
                    <p className={`relative ${LABEL}`}>
                      {bn ? 'পরবর্তী ডিউটি' : 'Next up'}
                      {n && ` · ${n.date === addDaysIso(data.today, 1) ? (bn ? 'আগামীকাল' : 'Tomorrow') : wd(n.weekday)}, ${prettyDate(n.date)}`}
                    </p>
                    {n ? (
                      <div className="relative mt-3 flex items-center gap-3.5">
                        <img src={avatarFor(nName, nAvatar)} alt={nName} className="w-14 h-14 rounded-2xl object-cover ring-2 ring-amber-500/50 shadow-sm" />
                        <div className="min-w-0 flex-1">
                          <p className="text-lg sm:text-xl font-bold truncate">
                            {nName}
                            {nEmail === me && <span className="text-xs text-emerald-600 dark:text-emerald-400 font-semibold"> ({bn ? 'আপনি' : 'you'})</span>}
                          </p>
                          <span className={`${CHIP} mt-1 ${n.kind === 'assigned' ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'bg-amber-500/10 text-amber-700 dark:text-amber-300'}`}>
                            {n.kind === 'assigned' ? <UserCheck className="w-3 h-3" /> : <Clock className="w-3 h-3" />}
                            {n.kind === 'assigned' ? (bn ? 'কনফার্মড' : 'Confirmed') : bn ? `${data.autoAssignTime}-এ অটো অ্যাসাইন` : `Auto-assigned at ${data.autoAssignTime}`}
                          </span>
                        </div>
                        {after.length > 0 && (
                          <div className="hidden sm:flex flex-col items-end gap-1 shrink-0">
                            <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400">{bn ? 'এরপর' : 'Then'}</span>
                            <div className="flex -space-x-2">
                              {after.map((d) => {
                                const e = d.kind === 'assigned' ? d.duty?.assignedUserEmail : d.suggestion?.email;
                                const nm = d.kind === 'assigned' ? d.duty?.assignedUserName || '' : nameOf(e);
                                const av = d.kind === 'assigned' ? d.duty?.assignedUserAvatar : memberByEmail.get(e || '')?.avatar;
                                return (
                                  <img
                                    key={d.date}
                                    src={avatarFor(nm, av)}
                                    alt={nm}
                                    title={`${nm} · ${prettyDate(d.date)}`}
                                    className="w-8 h-8 rounded-lg object-cover ring-2 ring-white dark:ring-slate-900"
                                  />
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    ) : (
                      <p className="relative mt-3 text-sm text-slate-500">{bn ? 'কোনো আসন্ন ডিউটি নেই' : 'No upcoming duty'}</p>
                    )}
                  </div>
                );
              })()}

              {(() => {
                const doneToday = data.days.some((d) => d.date === data.today && d.kind === 'assigned' && d.duty?.status === 'completed');
                const stats = [
                  {
                    label: bn ? 'আমার সিরিয়াল' : 'My serial',
                    value: myQueue ? `#${myQueue.serial}` : '—',
                    suffix: ` / ${data.queue.length}`,
                    note: myQueue ? (bn ? `সম্পন্ন ডিউটি: ${myQueue.dutyCount}` : `Completed duties: ${myQueue.dutyCount}`) : bn ? 'রোটেশনে নেই' : 'Not in the rotation',
                    tone: 'text-emerald-600 dark:text-emerald-400',
                  },
                  {
                    label: bn ? 'আমার পরের ডিউটি' : 'My next duty',
                    value: myQueue?.nextDate ? prettyDate(myQueue.nextDate) : '—',
                    suffix: myQueue?.nextDate ? ` ${wd(new Date(`${myQueue.nextDate}T00:00:00Z`).getUTCDay())}` : '',
                    note: myQueue?.nextKind === 'assigned' ? (bn ? 'কনফার্মড' : 'Confirmed') : myQueue?.nextKind ? (bn ? `${data.autoAssignTime}-এ অটো অ্যাসাইন` : `Auto-assigned at ${data.autoAssignTime}`) : '',
                    tone: 'text-slate-900 dark:text-white',
                  },
                  {
                    label: bn ? 'রোটেশনে' : 'In rotation',
                    value: String(data.queue.length),
                    suffix: bn ? ' জন' : ' members',
                    note: bn ? `এক রাউন্ড = ${data.days.length} কাজের দিন` : `One round = ${data.days.length} working days`,
                    tone: 'text-sky-600 dark:text-sky-400',
                  },
                  {
                    label: bn ? 'সম্পন্ন হয়নি' : 'Not completed',
                    value: String(data.unfinished.length),
                    suffix: '',
                    note: data.unfinished.length ? (bn ? 'তারা আবার পাবে' : 'They go again next') : doneToday ? (bn ? 'আজকেরটা সম্পন্ন ✓' : "Today's is done ✓") : bn ? 'সব ঠিক আছে' : 'All on track',
                    tone: data.unfinished.length ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400',
                  },
                ];
                return stats.map((st) => (
                  <div key={st.label} className={`${CARD} px-4 py-3.5`}>
                    <p className={LABEL}>{st.label}</p>
                    <p className={`mt-1.5 text-2xl font-black font-mono leading-none ${st.tone}`}>
                      {st.value}
                      <span className="text-xs text-slate-400 font-bold font-sans">{st.suffix}</span>
                    </p>
                    {st.note && <p className="text-[11px] text-slate-500 mt-1.5 truncate">{st.note}</p>}
                  </div>
                ));
              })()}
            </div>

            {/* My availability */}
            {myMember && (
              <div className={`${CARD} flex flex-wrap items-center gap-2 px-4 py-3 text-xs`}>
                <span className={`${LABEL} mr-1`}>{bn ? 'আমার প্রাপ্যতা' : 'My availability'}</span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/20">
                  <CalendarOff className="w-3 h-3" />
                  {myMember.offDays.length ? `${bn ? 'অফ' : 'Off'}: ${myMember.offDays.map(wd).join(', ')}` : bn ? 'কোনো সাপ্তাহিক অফ-ডে নেই' : 'No weekly off-day'}
                </span>
                {myMember.leaves.map((l) => (
                  <span key={l.id} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-500/10 text-sky-700 dark:text-sky-300 border border-sky-500/20">
                    <Plane className="w-3 h-3" /> {formatRange(l.from, l.to)}
                    {l.reason ? ` · ${l.reason}` : ''}
                  </span>
                ))}
                <span className="text-[10px] text-slate-400 ml-auto">{bn ? 'পরিবর্তনের জন্য অ্যাডমিনকে বলুন' : 'Ask an admin to change this'}</span>
              </div>
            )}

            {/* Duty swaps: ask a teammate, they agree, an admin approves */}
            {data && (
              <DutySwapPanel
                me={me}
                canManage={data.canManage}
                myDates={mySwapDates}
                members={data.members}
                formatDate={(d) => {
                  const day = data.days.find((x) => x.date === d);
                  return day ? `${wd(day.weekday)}, ${prettyDate(d)}` : prettyDate(d);
                }}
                onChanged={() => load()}
              />
            )}

            {/* Pending suggestions for me */}
            {myPending.length > 0 && (
              <div className="rounded-2xl p-4 bg-gradient-to-r from-amber-500/15 via-amber-500/5 to-transparent border border-amber-500/40 space-y-3">
                <p className="text-sm font-bold flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-amber-500" />
                  {bn ? 'আপনার আসন্ন ডিউটি' : 'Your upcoming duty'}
                  <span className="text-[11px] font-medium text-slate-500">
                    {bn ? `· সেই দিন ${data.autoAssignTime}-এ অটো অ্যাসাইন হবে` : `· assigned automatically at ${data.autoAssignTime} on the day`}
                  </span>
                </p>
                {myPending.map((d) => (
                  <div key={d.date} className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-white/80 dark:bg-slate-950/60 border border-amber-500/20">
                    <div>
                      <p className="font-bold">
                        {wd(d.weekday)}, {prettyDate(d.date)} <span className="font-mono text-xs text-slate-500">{d.date}</span>
                      </p>
                      {d.suggestion?.source === 'admin' && (
                        <p className="text-[11px] text-slate-500">
                          {bn ? 'অ্যাডমিন বেছে নিয়েছেন' : 'Picked by'} {d.suggestion.pinnedByName || 'Admin'}
                        </p>
                      )}
                    </div>
                    <div className="flex gap-2">
                      <button disabled={!!busy} onClick={() => act('decline', d.date)} className="px-3 py-1.5 rounded-xl bg-slate-200 hover:bg-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-bold flex items-center gap-1 disabled:opacity-50">
                        <XCircle className="w-3.5 h-3.5 text-rose-500" /> {bn ? 'পারব না' : "Can't make it"}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
              {/* Upcoming roster */}
              <section className={`xl:col-span-2 ${CARD}`}>
                <PanelHeader
                  icon={<CalendarClock className="w-4 h-4 text-emerald-500" />}
                  title={bn ? 'আসন্ন ডিউটি রোস্টার' : 'Upcoming roster'}
                  sub={bn ? `এক রাউন্ড · ${data.days.length} দিন` : `One full round · ${data.days.length} days`}
                />
                <ul className="p-2 sm:p-3 space-y-1.5">
                  {[...data.days.map((d) => ({ date: d.date, day: d as RosterDayView | null, holiday: null as null | { date: string; reason?: string } })), ...holidayRows.map((h) => ({ date: h.date, day: null as RosterDayView | null, holiday: h }))]
                    .sort((a, b) => a.date.localeCompare(b.date))
                    .map(({ day, holiday }) => {
                    if (holiday) {
                      const wdIdx = new Date(`${holiday.date}T00:00:00Z`).getUTCDay();
                      return (
                        <li key={`holiday-${holiday.date}`} className="rounded-2xl px-3 py-2.5 border border-sky-500/30 bg-sky-500/[0.06]">
                          <div className="flex flex-wrap items-center gap-3">
                            <div className="w-14 shrink-0 text-center rounded-xl py-1.5 bg-sky-500/15 text-sky-700 dark:text-sky-200">
                              <p className="text-[9px] font-black uppercase tracking-wider">{wd(wdIdx)}</p>
                              <p className="text-xs font-mono font-bold">{prettyDate(holiday.date)}</p>
                            </div>
                            <div className="w-10 h-10 rounded-xl bg-sky-500/15 flex items-center justify-center">
                              <Palmtree className="w-5 h-5 text-sky-500" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="text-sm font-bold text-sky-700 dark:text-sky-300">{bn ? 'ছুটির দিন — কারো ডিউটি নেই' : 'Holiday — no duty for anyone'}</p>
                              <p className="text-[11px] text-slate-500 truncate">{holiday.reason || (bn ? 'সিরিয়াল পরের কাজের দিনে চলবে' : 'The serial continues on the next working day')}</p>
                            </div>
                            {data.canManage && (
                              <button disabled={!!busy} onClick={() => act('holiday_remove', holiday.date)} className={BTN_SMALL_GHOST}>
                                {bn ? 'ছুটি বাতিল' : 'Remove holiday'}
                              </button>
                            )}
                          </div>
                        </li>
                      );
                    }
                    const d = day!;
                    const email = d.kind === 'assigned' ? d.duty?.assignedUserEmail : d.suggestion?.email;
                    const name = d.kind === 'assigned' ? d.duty?.assignedUserName || '' : nameOf(email);
                    const avatar = d.kind === 'assigned' ? d.duty?.assignedUserAvatar : memberByEmail.get(email || '')?.avatar;
                    const isMine = !!email && email === me;
                    const isToday = d.date === data.today;
                    const done = d.kind === 'assigned' && d.duty?.status === 'completed';
                    return (
                      <li
                        key={d.date}
                        className={`rounded-2xl px-3 py-2.5 border transition-colors ${
                          isToday
                            ? 'border-amber-500/40 bg-amber-500/[0.06]'
                            : isMine
                            ? 'border-emerald-500/30 bg-emerald-500/[0.06]'
                            : 'border-transparent hover:border-slate-200 dark:hover:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/30'
                        }`}
                      >
                        <div className="flex flex-wrap items-center gap-3">
                          <div className={`w-14 shrink-0 text-center rounded-xl py-1.5 ${isToday ? 'bg-amber-500 text-slate-950 shadow-md shadow-amber-500/20' : 'bg-slate-100 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200'}`}>
                            <p className="text-[9px] font-black uppercase tracking-wider">{isToday ? (bn ? 'আজ' : 'Today') : wd(d.weekday)}</p>
                            <p className="text-xs font-mono font-bold">{prettyDate(d.date)}</p>
                          </div>

                          {d.kind === 'open' ? (
                            <p className="flex-1 text-xs text-slate-500">{bn ? 'কোনো উপযুক্ত মেম্বার নেই' : 'No eligible member'}</p>
                          ) : (
                            <div className="flex items-center gap-3 flex-1 min-w-0">
                              <img
                                src={avatarFor(name, avatar)}
                                alt={name}
                                className={`w-10 h-10 rounded-xl object-cover ${d.kind === 'suggested' ? 'opacity-80 ring-2 ring-amber-500/40' : done ? 'ring-2 ring-sky-500/50' : 'ring-2 ring-emerald-500/50'}`}
                              />
                              <div className="min-w-0">
                                <p className="font-bold text-sm truncate">
                                  {name} {isMine && <span className="text-[10px] text-emerald-600 dark:text-emerald-400">({bn ? 'আপনি' : 'you'})</span>}
                                </p>
                                <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 mt-0.5">
                                  {done ? (
                                    <span className={`${CHIP} bg-sky-500/10 text-sky-700 dark:text-sky-300`}>
                                      <CheckCircle2 className="w-3 h-3" /> {bn ? 'সম্পন্ন' : 'Completed'}
                                    </span>
                                  ) : d.kind === 'assigned' ? (
                                    <span className={`${CHIP} bg-emerald-500/10 text-emerald-700 dark:text-emerald-300`}>
                                      <UserCheck className="w-3 h-3" /> {bn ? 'কনফার্মড' : 'Confirmed'}
                                    </span>
                                  ) : (
                                    <span className={`${CHIP} bg-amber-500/10 text-amber-700 dark:text-amber-300`}>
                                      <Clock className="w-3 h-3" />
                                      {bn ? `শিডিউলড · ${data.autoAssignTime}-এ অটো অ্যাসাইন` : `Scheduled · auto-assigned at ${data.autoAssignTime}`}
                                    </span>
                                  )}
                                  {d.kind === 'assigned' && d.duty?.assignedByName && <span className="text-[10px] text-slate-500 truncate max-w-[14rem]">{d.duty.assignedByName}</span>}
                                  {d.kind === 'suggested' && d.suggestion?.source === 'admin' && (
                                    <span className="text-[10px] text-slate-500 truncate">
                                      {bn ? 'অ্যাডমিন বেছে নিয়েছেন' : 'Picked by'} {d.suggestion.pinnedByName || 'Admin'}
                                    </span>
                                  )}
                                </div>
                                {d.conflict && (
                                  <p className="text-[10px] font-bold text-rose-600 dark:text-rose-400 flex items-center gap-1 mt-0.5">
                                    <AlertTriangle className="w-3 h-3" />
                                    {bn ? `এই দিন ${reasonLabel(d.conflict)} — অন্য কাউকে অ্যাসাইন করুন` : `Member is ${reasonLabel(d.conflict)} this day — reassign`}
                                  </p>
                                )}
                                {data.canManage && d.pinIgnored && (
                                  <p className="text-[10px] text-rose-500 truncate mt-0.5">
                                    {bn ? 'অ্যাডমিন সাজেশন বাতিল: ' : 'Admin pick skipped: '}
                                    {nameOf(d.pinIgnored.email)} ({reasonLabel(d.pinIgnored.reason)})
                                  </p>
                                )}
                                {data.canManage && d.declinedEmails.length > 0 && (
                                  <div className="flex flex-wrap items-center gap-1 mt-1">
                                    <span className="text-[10px] font-bold text-rose-500">{bn ? 'স্কিপ করা:' : 'Skipped:'}</span>
                                    {d.declinedEmails.map((e) => (
                                      <span
                                        key={e}
                                        className="inline-flex items-center gap-1 rounded-md border border-rose-500/30 bg-rose-500/10 pl-1.5 pr-0.5 py-0.5 text-[10px] font-semibold text-rose-600 dark:text-rose-300"
                                      >
                                        {nameOf(e)}
                                        <button
                                          type="button"
                                          disabled={!!busy}
                                          onClick={() => act('undecline', d.date, { email: e })}
                                          title={bn ? 'স্কিপ বাতিল করুন' : 'Undo skip'}
                                          className="rounded px-1 font-bold text-rose-700 hover:bg-rose-500/20 dark:text-rose-200 disabled:opacity-50"
                                        >
                                          {bn ? 'আনডু' : 'Undo'}
                                        </button>
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </div>
                            </div>
                          )}

                          <div className="flex items-center gap-1.5 shrink-0 ml-auto">
                            {d.kind === 'assigned' &&
                              d.date <= data.today &&
                              (isMine || data.canManage) &&
                              (done ? (
                                data.canManage && (
                                  <button disabled={!!busy} onClick={() => act('uncomplete', d.date)} className={BTN_SMALL_GHOST} title={bn ? 'সম্পন্ন হয়নি হিসেবে ফেরত' : 'Mark as not completed'}>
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
                              ))}
                            {d.kind === 'suggested' && (isMine || data.canManage) && (
                              <button
                                disabled={!!busy}
                                onClick={() => act('decline', d.date)}
                                className={`${BTN_SMALL_GHOST} ${isMine ? '' : 'hidden sm:inline-flex'}`}
                                title={bn ? 'এই দিন পারবে না — পরের জনকে দেওয়া হবে' : "Can't do this day — it moves to the next member"}
                              >
                                {isMine ? (bn ? 'পারব না' : "Can't make it") : bn ? 'স্কিপ' : 'Skip'}
                              </button>
                            )}
                            {data.canManage && (
                              <button
                                onClick={() => {
                                  setEditing(editing === d.date ? null : d.date);
                                  setPickEmail(email || '');
                                }}
                                className={`p-1.5 rounded-lg border transition-colors ${editing === d.date ? 'border-amber-500/60 bg-amber-500/10' : 'border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'}`}
                                title={bn ? 'পরিবর্তন' : 'Change'}
                                aria-label={bn ? 'পরিবর্তন' : 'Change'}
                              >
                                <UserCog className="w-4 h-4 text-amber-500" />
                              </button>
                            )}
                          </div>
                        </div>

                        {d.unavailable.length > 0 && (
                          <p className="mt-2 sm:ml-[4.25rem] text-[10px] text-slate-500 flex flex-wrap gap-1">
                            {d.unavailable.map((u) => (
                              <span key={u.email} className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800/60">
                                {u.reason === 'leave' ? <Plane className="w-3 h-3 text-sky-500" /> : <CalendarOff className="w-3 h-3 text-rose-400" />}
                                {nameOf(u.email)}
                              </span>
                            ))}
                          </p>
                        )}

                        {data.canManage && editing === d.date && (
                          <div className="mt-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 flex flex-col md:flex-row md:items-center gap-2">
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
                            <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-1.5">
                              {d.kind === 'suggested' && (
                                <button
                                  disabled={!!busy}
                                  onClick={() => act('decline', d.date)}
                                  className="px-3 py-2 rounded-xl border border-rose-500/40 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 text-xs font-bold disabled:opacity-50"
                                  title={bn ? 'এই দিন এই মেম্বারকে বাদ দিন — পরের জন পাবে' : 'Skip this member for this day — the next in line takes it'}
                                >
                                  {bn ? `${nameOf(email).split(' ')[0]} স্কিপ` : `Skip ${nameOf(email).split(' ')[0]}`}
                                </button>
                              )}
                              <button
                                disabled={!pickEmail || !!busy}
                                onClick={() => act('assign', d.date, { email: pickEmail })}
                                className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold disabled:opacity-50"
                                title={bn ? 'এই দিনে এই মেম্বার — তার নিজের দিনটি এই দিনের জন পাবে (দুজনের অদলবদল)' : "Put this member on this day — whoever had this day takes the member's own day (a swap)"}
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
                  {data.days.length === 0 && <li className="px-4 py-10 text-center text-xs text-slate-500">{bn ? 'কোনো কাজের দিন নেই' : 'No working days in range'}</li>}
                </ul>
              </section>

              {/* Rotation serial */}
              <section className={`${CARD} xl:sticky xl:top-6`}>
                <PanelHeader
                  icon={<ListOrdered className="w-4 h-4 text-amber-500" />}
                  title={bn ? 'সবার সিরিয়াল' : 'Rotation serial'}
                  sub={bn ? `${data.queue.length} জন রোটেশনে` : `${data.queue.length} members in rotation`}
                />
                <ol className="p-2 space-y-1">
                  {data.queue.map((q) => {
                    const m = memberByEmail.get(q.email);
                    const name = m?.name || q.email;
                    const isMe = q.email === me;
                    return (
                      <li key={q.email} className={`rounded-xl px-2.5 py-2 flex items-center gap-2.5 ${isMe ? 'bg-emerald-500/10 ring-1 ring-emerald-500/30' : 'hover:bg-slate-50 dark:hover:bg-slate-800/30'}`}>
                        <span className={`w-7 h-7 shrink-0 rounded-lg flex items-center justify-center font-mono font-black text-xs ${q.serial === 1 ? 'bg-amber-500 text-slate-950' : 'bg-slate-100 dark:bg-slate-800 text-emerald-700 dark:text-emerald-400'}`}>
                          {q.serial}
                        </span>
                        <img src={avatarFor(name, m?.avatar)} alt={name} className="w-8 h-8 rounded-lg object-cover shrink-0" />
                        <div className="flex-1 min-w-0">
                          <p className="text-xs font-bold truncate">
                            {name}
                            {isMe && <span className="text-emerald-600 dark:text-emerald-400"> ({bn ? 'আপনি' : 'you'})</span>}
                          </p>
                          <p className="text-[10px] text-slate-500 truncate">
                            {bn ? 'সম্পন্ন' : 'Done'}: {q.dutyCount}
                            {q.lastDutyDate && ` · ${bn ? 'শেষ' : 'last'} ${prettyDate(q.lastDutyDate)}`}
                          </p>
                          {(q.missedDate || (m && (m.offDays.length > 0 || m.leaves.length > 0))) && (
                            <p className="flex flex-wrap gap-1 mt-0.5">
                              {q.missedDate && (
                                <span className={`${CHIP} bg-amber-500/15 text-amber-700 dark:text-amber-300`}>
                                  {bn ? `${prettyDate(q.missedDate)} বাকি — আবার পাবে` : `${prettyDate(q.missedDate)} missed — goes again`}
                                </span>
                              )}
                              {m && m.offDays.length > 0 && (
                                <span className={`${CHIP} bg-rose-500/10 text-rose-600 dark:text-rose-300`}>
                                  {bn ? 'অফ' : 'Off'} {m.offDays.map(wd).join(', ')}
                                </span>
                              )}
                              {m?.leaves.slice(0, 1).map((l) => (
                                <span key={l.id} className={`${CHIP} bg-sky-500/10 text-sky-600 dark:text-sky-300`}>
                                  {bn ? 'ছুটি' : 'Leave'} {formatRange(l.from, l.to)}
                                </span>
                              ))}
                            </p>
                          )}
                        </div>
                        <span className={`text-[10px] font-mono font-bold shrink-0 px-1.5 py-0.5 rounded-md ${q.nextKind === 'assigned' ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400' : 'bg-amber-500/10 text-amber-700 dark:text-amber-400'}`}>
                          {q.nextDate ? prettyDate(q.nextDate) : '—'}
                        </span>
                        {data.canManage && (
                          <button
                            onClick={() => setAvailabilityFor(q.email)}
                            className="p-1 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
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
            </div>

            {/* Past duties never marked completed */}
            {data.unfinished.length > 0 && (
              <section className={`${CARD} overflow-hidden !border-amber-500/40`}>
                <PanelHeader
                  icon={<AlertTriangle className="w-4 h-4 text-amber-500" />}
                  title={bn ? 'সম্পন্ন হয়নি' : 'Not completed'}
                  sub={bn ? 'এরা লাইনের সামনে আছে এবং পরের উপলব্ধ দিনে আবার পাবে। করে থাকলে “সম্পন্ন” চাপুন।' : 'These members are back at the front of the line. If the duty was actually done, press “Completed”.'}
                />
                <ul className="p-2 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-1.5">
                  {data.unfinished.map((h) => (
                    <li key={h.date} className="rounded-xl px-3 py-2 flex items-center gap-2.5 bg-amber-500/[0.05] border border-amber-500/20">
                      <img src={avatarFor(h.assignedUserName, h.assignedUserAvatar)} alt={h.assignedUserName} className="w-8 h-8 rounded-lg object-cover" />
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-bold truncate">{h.assignedUserName}</p>
                        <p className="text-[10px] font-mono text-slate-500">
                          {wd(new Date(`${h.date}T00:00:00Z`).getUTCDay())}, {h.date}
                        </p>
                      </div>
                      {(data.canManage || h.assignedUserEmail?.toLowerCase() === me) && (
                        <button disabled={!!busy} onClick={() => act('complete', h.date)} className="px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-[10px] font-bold disabled:opacity-50">
                          {bn ? 'সম্পন্ন' : 'Completed'}
                        </button>
                      )}
                      {data.canManage && (
                        <button
                          disabled={!!busy}
                          onClick={() => act('remove_unfinished', h.date)}
                          title={bn ? 'এই দিনে কারো ডিউটি ছিল না (যেমন ভুল/ডুপ্লিকেট) — মুছে ফেলুন' : 'Nobody had to do this day (e.g. a duplicate) — remove it'}
                          className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-[10px] font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                        >
                          {bn ? 'মুছুন' : 'Remove'}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {/* Completed history */}
            <section className={`${CARD} overflow-hidden`}>
              <PanelHeader
                icon={<History className="w-4 h-4 text-sky-500" />}
                title={bn ? 'সম্পন্ন ডিউটি' : 'Completed duty history'}
                sub={bn ? 'সর্বশেষ ৩০টি · পুরো হিস্টরি ডাউনলোড করুন' : 'Latest 30 · download the full history'}
                action={
                  <button
                    type="button"
                    onClick={() => setExportOpen((v) => !v)}
                    aria-expanded={exportOpen}
                    className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition-colors ${exportOpen ? 'bg-sky-600 text-white' : 'border border-sky-500/40 text-sky-700 dark:text-sky-400 hover:bg-sky-500/10'}`}
                  >
                    <Download className="w-3.5 h-3.5" />
                    {bn ? 'ডাউনলোড' : 'Download'}
                  </button>
                }
              />
              {exportOpen && (
                <div className="px-4 sm:px-5 py-3 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/40 flex flex-col lg:flex-row lg:items-end gap-3">
                  <div className="grid grid-cols-2 gap-2 flex-1 max-w-md">
                    <label className="text-[11px] text-slate-500 space-y-1">
                      <span className="block font-semibold">{bn ? 'থেকে' : 'From'}</span>
                      <input type="date" value={exportFrom} max={exportTo || data.today} onChange={(e) => setExportFrom(e.target.value)} className={DATE_INPUT} />
                    </label>
                    <label className="text-[11px] text-slate-500 space-y-1">
                      <span className="block font-semibold">{bn ? 'পর্যন্ত' : 'To'}</span>
                      <input type="date" value={exportTo} min={exportFrom || undefined} max={data.today} onChange={(e) => setExportTo(e.target.value)} className={DATE_INPUT} />
                    </label>
                  </div>
                  <div className="flex gap-2">
                    {(['png', 'csv'] as const).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => downloadHistory(f)}
                        disabled={exporting !== null}
                        className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition-colors disabled:opacity-60 ${f === 'png' ? 'bg-sky-600 hover:bg-sky-500 text-white' : 'border border-sky-500/50 text-sky-700 dark:text-sky-400 hover:bg-sky-500/10'}`}
                      >
                        {exporting === f ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : f === 'png' ? <ImageIcon className="w-3.5 h-3.5" /> : <Download className="w-3.5 h-3.5" />}
                        {exporting === f ? (bn ? 'তৈরি হচ্ছে…' : 'Preparing…') : f === 'png' ? (bn ? 'ছবি (PNG)' : 'Image (PNG)') : 'CSV (Excel)'}
                      </button>
                    ))}
                  </div>
                  <p className="text-[10px] text-slate-500 lg:ml-auto lg:max-w-[16rem]">{bn ? 'তারিখ ফাঁকা রাখলে সব রেকর্ড আসবে।' : 'Leave the dates empty to include every record.'}</p>
                </div>
              )}
              {data.history.length === 0 ? (
                <p className="px-4 py-10 text-center text-xs text-slate-500">{bn ? 'এখনও কোনো সম্পন্ন ডিউটি নেই' : 'No completed duties yet'}</p>
              ) : (
                <div className="max-h-[26rem] overflow-auto">
                  <table className="w-full min-w-[30rem] text-xs">
                    <thead className="sticky top-0 z-10 bg-slate-50/95 dark:bg-slate-900/95 backdrop-blur text-[10px] uppercase tracking-wider text-slate-500">
                      <tr>
                        <th className="text-left font-bold px-4 sm:px-5 py-2">{bn ? 'তারিখ' : 'Date'}</th>
                        <th className="text-left font-bold px-2 py-2">{bn ? 'মেম্বার' : 'Member'}</th>
                        <th className="text-left font-bold px-2 py-2 hidden md:table-cell">{bn ? 'অ্যাসাইন করেছেন' : 'Assigned by'}</th>
                        <th className="text-right font-bold px-4 sm:px-5 py-2">{bn ? 'স্ট্যাটাস' : 'Status'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/80">
                      {data.history.map((h) => (
                        <tr key={h.date} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                          <td className="px-4 sm:px-5 py-2.5 whitespace-nowrap">
                            <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">{h.date}</span>
                            <span className="ml-2 text-[10px] text-slate-400">{wd(new Date(`${h.date}T00:00:00Z`).getUTCDay())}</span>
                          </td>
                          <td className="px-2 py-2.5">
                            <div className="flex items-center gap-2 min-w-0">
                              <img src={avatarFor(h.assignedUserName, h.assignedUserAvatar)} alt={h.assignedUserName} className="w-7 h-7 rounded-lg object-cover shrink-0" />
                              <span className="font-semibold truncate">{h.assignedUserName}</span>
                            </div>
                          </td>
                          <td className="px-2 py-2.5 text-slate-500 truncate max-w-[16rem] hidden md:table-cell">{h.assignedByName || '—'}</td>
                          <td className="px-4 sm:px-5 py-2.5 text-right whitespace-nowrap">
                            <span className={`${CHIP} bg-sky-500/10 text-sky-700 dark:text-sky-300`}>
                              <CheckCircle2 className="w-3 h-3" /> {bn ? 'সম্পন্ন' : 'Completed'}
                            </span>
                            {data.canManage && h.date >= STRICT_ROTATION_START && h.status === 'completed' && (
                              <button
                                disabled={!!busy}
                                onClick={() => act('uncomplete', h.date)}
                                className={`${BTN_SMALL_GHOST} ml-2 !py-1 hover:!text-rose-500`}
                                title={bn ? 'ভুল/ফেক হলে "সম্পন্ন হয়নি" করুন' : 'Wrong / fake? Mark as not completed'}
                              >
                                {bn ? 'আনডু' : 'Undo'}
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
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
      {showHolidays && data?.canManage && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4" onClick={() => setShowHolidays(false)}>
          <div className="w-full max-w-lg max-h-[85vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4" onClick={(e) => e.stopPropagation()}>
            <div>
              <h3 className="font-bold flex items-center gap-2">
                <Palmtree className="w-4 h-4 text-sky-500" />
                {bn ? 'ছুটির দিন (সবার জন্য)' : 'Holidays (everyone off)'}
              </h3>
              <p className="text-xs text-slate-500 mt-1">
                {bn
                  ? 'এই তারিখে কারো ডিউটি থাকবে না। কারো সিরিয়াল নষ্ট হবে না — পরের কাজের দিনে যার পালা সে যাবে।'
                  : 'Nobody has duty on these dates. Nobody loses their place — whoever is next simply goes on the next working day.'}
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-[10rem_1fr_auto] gap-2 items-end">
              <label className="block">
                <span className={LABEL}>{bn ? 'তারিখ' : 'Date'}</span>
                <input type="date" value={holidayDate} min={data.today} onChange={(e) => setHolidayDate(e.target.value)} className={DATE_INPUT} />
              </label>
              <label className="block">
                <span className={LABEL}>{bn ? 'কারণ (ঐচ্ছিক)' : 'Reason (optional)'}</span>
                <input
                  type="text"
                  value={holidayReason}
                  maxLength={80}
                  onChange={(e) => setHolidayReason(e.target.value)}
                  placeholder={bn ? 'যেমন: বিজয় দিবস' : 'e.g. Victory Day'}
                  className={DATE_INPUT}
                />
              </label>
              <button
                disabled={!!busy || !holidayDate}
                onClick={addHoliday}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-sky-600 hover:bg-sky-500 text-white disabled:opacity-50"
              >
                {bn ? 'যোগ করুন' : 'Add holiday'}
              </button>
            </div>
            {holidayDate && data.days.some((d) => d.date === holidayDate && d.kind === 'assigned') && (
              <p className="text-[11px] text-amber-600 dark:text-amber-400 flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5" />
                {bn ? 'এই দিনের অ্যাসাইন করা ডিউটি মুছে যাবে এবং মেম্বারকে জানানো হবে।' : "That day's assigned duty will be removed and the member notified."}
              </p>
            )}
            <div className="space-y-1.5">
              <p className={LABEL}>{bn ? 'আসন্ন ছুটি' : 'Upcoming holidays'}</p>
              {upcomingHolidays.length === 0 ? (
                <p className="text-xs text-slate-500">{bn ? 'কোনো ছুটি যোগ করা হয়নি' : 'No holidays added'}</p>
              ) : (
                upcomingHolidays.map((h) => (
                  <div key={h.date} className="flex items-center gap-3 rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2">
                    <Palmtree className="w-4 h-4 text-sky-500 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold">
                        {wd(new Date(`${h.date}T00:00:00Z`).getUTCDay())}, {prettyDate(h.date)}{' '}
                        <span className="font-mono text-[10px] text-slate-500">{h.date}</span>
                      </p>
                      {h.reason && <p className="text-[11px] text-slate-500 truncate">{h.reason}</p>}
                    </div>
                    <button
                      disabled={!!busy}
                      onClick={() => act('holiday_remove', h.date)}
                      title={bn ? 'ছুটি বাতিল' : 'Remove holiday'}
                      className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10 disabled:opacity-50"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))
              )}
            </div>
            <div className="flex justify-end pt-2 border-t border-slate-200 dark:border-slate-800">
              <button onClick={() => setShowHolidays(false)} className="px-4 py-2 rounded-xl text-xs font-bold border border-slate-300 dark:border-slate-700">
                {bn ? 'বন্ধ করুন' : 'Close'}
              </button>
            </div>
          </div>
        </div>
      )}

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
