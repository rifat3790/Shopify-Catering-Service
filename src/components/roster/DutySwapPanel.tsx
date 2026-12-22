'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeftRight, Check, X, Loader2, Send, ChevronDown, Clock, ShieldCheck } from 'lucide-react';
import LuxurySelect from '@/components/LuxurySelect';
import { useLanguage } from '@/context/LanguageContext';
import { useToast } from '@/context/ToastContext';
import { useLiveRefresh, notifyLiveChange } from '@/lib/liveSync';

interface SwapView {
  id: string;
  date: string;
  fromEmail: string;
  fromName: string;
  fromAvatar: string;
  toEmail: string;
  toName: string;
  toAvatar: string;
  toDate: string;
  note: string;
  status: string;
  decidedByName: string;
  decisionNote: string;
  createdAt: string;
}

interface Props {
  me: string;
  canManage: boolean;
  /** My upcoming duty dates (assigned or scheduled), oldest first. */
  myDates: string[];
  members: { email: string; name: string; department?: string }[];
  formatDate: (date: string) => string;
  onChanged?: () => void;
}

const OPEN = ['pending_partner', 'pending_admin', 'approving'];

function Avatar({ src, name }: { src?: string; name: string }) {
  const fallback = `https://ui-avatars.com/api/?name=${encodeURIComponent(name || 'U')}&background=047857&color=fff`;
  return (
    <img
      src={src || fallback}
      onError={(e) => ((e.currentTarget as HTMLImageElement).src = fallback)}
      alt=""
      className="w-8 h-8 rounded-full object-cover ring-2 ring-white dark:ring-slate-900"
    />
  );
}

export default function DutySwapPanel({ me, canManage, myDates, members, formatDate, onChanged }: Props) {
  const { language } = useLanguage();
  const bn = language === 'bn';
  const { toast } = useToast();
  const [swaps, setSwaps] = useState<SwapView[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState('');
  const [partner, setPartner] = useState('');
  const [note, setNote] = useState('');
  const [showHistory, setShowHistory] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/duty-swaps?t=${Date.now()}`, { cache: 'no-store' });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.success) setSwaps(json.data || []);
    } catch {
      /* the panel simply stays as it was */
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  useLiveRefresh(['duty'], load);

  useEffect(() => {
    if (open) {
      setDate(myDates[0] || '');
      setPartner('');
      setNote('');
    }
  }, [open, myDates]);

  const statusLabel = (s: string) =>
    ({
      pending_partner: bn ? 'সঙ্গীর উত্তরের অপেক্ষায়' : 'Waiting for teammate',
      pending_admin: bn ? 'অ্যাডমিনের অনুমোদনের অপেক্ষায়' : 'Waiting for admin',
      approving: bn ? 'অনুমোদন হচ্ছে…' : 'Approving…',
      approved: bn ? 'অনুমোদিত' : 'Approved',
      declined: bn ? 'সঙ্গী রাজি হননি' : 'Teammate declined',
      rejected: bn ? 'অ্যাডমিন বাতিল করেছেন' : 'Rejected by admin',
      cancelled: bn ? 'বাতিল' : 'Cancelled',
      expired: bn ? 'মেয়াদ শেষ' : 'Expired',
    } as Record<string, string>)[s] || s;

  const statusTone = (s: string) =>
    s === 'approved'
      ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
      : OPEN.includes(s)
      ? 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30'
      : 'bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-500/20';

  const act = async (id: string, action: string, extra: Record<string, any> = {}) => {
    setBusy(`${action}:${id}`);
    try {
      const res = await fetch('/api/duty-swaps', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, action, ...extra }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.error || 'Failed');
      const msg: Record<string, string> = {
        agree: bn ? 'আপনি রাজি হয়েছেন। অ্যাডমিনের অনুমোদনের অপেক্ষা।' : 'You agreed. Waiting for an admin.',
        decline: bn ? 'অনুরোধ ফিরিয়ে দেওয়া হয়েছে।' : 'Request declined.',
        approve: bn ? 'সোয়াপ অনুমোদিত, রোস্টার আপডেট হয়েছে।' : 'Swap approved, roster updated.',
        reject: bn ? 'সোয়াপ বাতিল করা হয়েছে।' : 'Swap rejected.',
        cancel: bn ? 'অনুরোধ বাতিল হয়েছে।' : 'Request cancelled.',
      };
      toast.success(msg[action] || 'Done');
      await load();
      notifyLiveChange('duty');
      if (action === 'approve') onChanged?.();
    } catch (e: any) {
      toast.error(e?.message || 'Failed');
    } finally {
      setBusy(null);
    }
  };

  const submit = async () => {
    if (!date || !partner) return;
    setBusy('create');
    try {
      const res = await fetch('/api/duty-swaps', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date, toEmail: partner, note }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.error || 'Failed');
      toast.success(bn ? 'অনুরোধ পাঠানো হয়েছে।' : 'Swap request sent.');
      setOpen(false);
      await load();
      notifyLiveChange('duty');
    } catch (e: any) {
      toast.error(e?.message || 'Failed');
    } finally {
      setBusy(null);
    }
  };

  const incoming = swaps.filter((s) => s.status === 'pending_partner' && s.toEmail === me);
  const forAdmin = canManage ? swaps.filter((s) => s.status === 'pending_admin' || s.status === 'approving') : [];
  const mine = swaps.filter(
    (s) => OPEN.includes(s.status) && (s.fromEmail === me || s.toEmail === me) && !incoming.includes(s) && !forAdmin.includes(s)
  );
  const history = swaps.filter((s) => !OPEN.includes(s.status));

  const partnerOptions = useMemo(
    () => members.filter((m) => m.email !== me).map((m) => ({ value: m.email, label: m.name, subLabel: m.department || '' })),
    [members, me]
  );
  const dateOptions = myDates.map((d) => ({ value: d, label: formatDate(d) }));

  const Row = ({ s, children }: { s: SwapView; children?: React.ReactNode }) => (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3">
      <div className="flex -space-x-2 shrink-0">
        <Avatar src={s.fromAvatar} name={s.fromName} />
        <Avatar src={s.toAvatar} name={s.toName} />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold text-slate-900 dark:text-white">
          {s.fromName} <ArrowLeftRight className="inline w-3 h-3 mx-1 text-slate-400" /> {s.toName}
        </p>
        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          {bn ? `${s.toName} নেবেন ${formatDate(s.date)}` : `${s.toName} takes ${formatDate(s.date)}`}
          {s.toDate ? (bn ? ` · ${s.fromName} নেবেন ${formatDate(s.toDate)}` : ` · ${s.fromName} takes ${formatDate(s.toDate)}`) : ''}
        </p>
        {s.note && <p className="text-[11px] italic text-slate-500 dark:text-slate-400 mt-0.5">“{s.note}”</p>}
      </div>
      <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${statusTone(s.status)}`}>{statusLabel(s.status)}</span>
      {children && <div className="flex items-center gap-2 w-full sm:w-auto justify-end">{children}</div>}
    </li>
  );

  const btn = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold transition-all disabled:opacity-60';
  const spin = (key: string) => busy === key;

  const hasAnything = incoming.length + forAdmin.length + mine.length + history.length > 0;

  return (
    <section className="rounded-2xl bg-white dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 overflow-hidden">
      <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-2.5">
          <span className="w-8 h-8 rounded-xl bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-center">
            <ArrowLeftRight className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          </span>
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">{bn ? 'ডিউটি বদল' : 'Duty swaps'}</h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {bn ? 'সঙ্গী রাজি হলে অ্যাডমিন অনুমোদন দেবেন' : 'Your teammate agrees, then an admin approves'}
            </p>
          </div>
        </div>
        {myDates.length > 0 && (
          <button onClick={() => setOpen(true)} className={`${btn} bg-gradient-to-r from-emerald-500 to-amber-500 text-white shadow-sm`}>
            <ArrowLeftRight className="w-3.5 h-3.5" /> {bn ? 'বদলের অনুরোধ' : 'Request swap'}
          </button>
        )}
      </div>

      {!hasAnything ? (
        <p className="px-4 py-4 text-xs text-slate-500 dark:text-slate-400">
          {myDates.length
            ? bn ? 'কোনো দিন না পারলে একজন সঙ্গীর সাথে ডিউটি বদলের অনুরোধ পাঠান।' : "Can't make your duty day? Ask a teammate to swap."
            : bn ? 'এখন কোনো বদলের অনুরোধ নেই।' : 'No swap requests right now.'}
        </p>
      ) : (
        <ul className="divide-y divide-slate-200 dark:divide-slate-800">
          {incoming.map((s) => (
            <Row key={s.id} s={s}>
              <button disabled={!!busy} onClick={() => act(s.id, 'decline')} className={`${btn} border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300`}>
                {spin(`decline:${s.id}`) ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <X className="w-3.5 h-3.5" />} {bn ? 'না' : 'Decline'}
              </button>
              <button disabled={!!busy} onClick={() => act(s.id, 'agree')} className={`${btn} bg-emerald-600 text-white`}>
                {spin(`agree:${s.id}`) ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />} {bn ? 'রাজি' : 'Agree'}
              </button>
            </Row>
          ))}
          {forAdmin.map((s) => (
            <Row key={s.id} s={s}>
              <span className="text-[10px] text-slate-400 flex items-center gap-1 mr-auto sm:mr-0"><ShieldCheck className="w-3 h-3" />{bn ? 'অ্যাডমিন' : 'Admin'}</span>
              <button disabled={!!busy} onClick={() => act(s.id, 'reject')} className={`${btn} border border-rose-400/50 text-rose-600 dark:text-rose-400`}>
                {spin(`reject:${s.id}`) ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <X className="w-3.5 h-3.5" />} {bn ? 'বাতিল' : 'Reject'}
              </button>
              <button disabled={!!busy || s.status === 'approving'} onClick={() => act(s.id, 'approve')} className={`${btn} bg-emerald-600 text-white`}>
                {spin(`approve:${s.id}`) || s.status === 'approving' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />} {bn ? 'অনুমোদন' : 'Approve'}
              </button>
            </Row>
          ))}
          {mine.map((s) => (
            <Row key={s.id} s={s}>
              {s.fromEmail === me && s.status !== 'approving' && (
                <button disabled={!!busy} onClick={() => act(s.id, 'cancel')} className={`${btn} border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300`}>
                  {spin(`cancel:${s.id}`) ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <X className="w-3.5 h-3.5" />} {bn ? 'বাতিল করুন' : 'Cancel'}
                </button>
              )}
            </Row>
          ))}
          {history.length > 0 && (
            <li>
              <button onClick={() => setShowHistory((v) => !v)} className="w-full flex items-center gap-1.5 px-4 py-2.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showHistory ? 'rotate-180' : ''}`} />
                <Clock className="w-3 h-3" /> {bn ? `সাম্প্রতিক (${history.length})` : `Recent (${history.length})`}
              </button>
              {showHistory && (
                <ul className="divide-y divide-slate-200 dark:divide-slate-800 border-t border-slate-200 dark:border-slate-800">
                  {history.map((s) => <Row key={s.id} s={s} />)}
                </ul>
              )}
            </li>
          )}
        </ul>
      )}

      {open && (
        <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/60 backdrop-blur-sm sc-fade-in" onClick={() => setOpen(false)}>
          <div
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4 sc-pop-in"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <ArrowLeftRight className="w-4 h-4 text-emerald-600 dark:text-emerald-400" /> {bn ? 'ডিউটি বদলের অনুরোধ' : 'Request a duty swap'}
              </h3>
              <button onClick={() => setOpen(false)} aria-label="Close" className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">{bn ? 'আমার ডিউটির দিন' : 'My duty day'}</label>
              <LuxurySelect value={date} onChange={setDate} options={dateOptions} placeholder={bn ? 'দিন বাছুন' : 'Pick a date'} />
            </div>
            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">{bn ? 'কার সাথে বদল' : 'Swap with'}</label>
              <LuxurySelect value={partner} onChange={setPartner} options={partnerOptions} searchable placeholder={bn ? 'সঙ্গী বাছুন' : 'Choose a teammate'} />
            </div>
            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">{bn ? 'নোট (ঐচ্ছিক)' : 'Note (optional)'}</label>
              <input
                value={note}
                onChange={(e) => setNote(e.target.value.slice(0, 200))}
                placeholder={bn ? 'যেমন: সেদিন ছুটিতে থাকব' : 'e.g. I am on leave that day'}
                className="w-full px-3 py-2.5 rounded-xl text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white outline-none"
              />
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              {bn
                ? 'সঙ্গী আপনার দিনে ডিউটি করবেন, আর আপনি তাঁর পরের পালা নেবেন। বাকিদের সিরিয়াল বদলাবে না।'
                : "Your teammate takes your day and you take their next turn. Everyone else's order stays the same."}
            </p>
            <div className="flex justify-end gap-2 pt-1">
              <button onClick={() => setOpen(false)} className="px-4 py-2 rounded-xl text-xs font-bold border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300">
                {bn ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                disabled={!date || !partner || busy === 'create'}
                onClick={submit}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-gradient-to-r from-emerald-500 to-amber-500 text-white disabled:opacity-60"
              >
                {busy === 'create' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                {bn ? 'অনুরোধ পাঠান' : 'Send request'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
