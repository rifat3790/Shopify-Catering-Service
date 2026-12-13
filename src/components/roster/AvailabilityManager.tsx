'use client';

import React, { useEffect, useMemo, useState } from 'react';
import LuxuryDatePicker from '@/components/LuxuryDatePicker';
import { CalendarOff, Plane, Search, Trash2, X, Save, Plus } from 'lucide-react';

export interface AvailabilityLeave {
  id: string;
  from: string;
  to: string;
  reason?: string;
  createdByName?: string;
}

export interface AvailabilityMember {
  name: string;
  email: string;
  avatar?: string;
  department?: string;
  inRotation: boolean;
  offDays: number[];
  leaves: AvailabilityLeave[];
}

const WEEKDAYS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAYS_BN = ['রবি', 'সোম', 'মঙ্গল', 'বুধ', 'বৃহঃ', 'শুক্র', 'শনি'];

const avatarFor = (name: string, url?: string) =>
  url || `https://ui-avatars.com/api/?name=${encodeURIComponent(name || 'M')}&background=047857&color=fff`;

export const formatRange = (from: string, to: string) => {
  const f = (d: string) =>
    new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return from === to ? f(from) : `${f(from)} – ${f(to)}`;
};

interface Props {
  members: AvailabilityMember[];
  workingDays: number[];
  today: string;
  bn: boolean;
  busy: boolean;
  initialEmail?: string;
  onAction: (action: string, payload: Record<string, unknown>) => Promise<boolean>;
  onClose: () => void;
}

export default function AvailabilityManager({ members, workingDays, today, bn, busy, initialEmail, onAction, onClose }: Props) {
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState(initialEmail || members[0]?.email || '');
  const member = members.find((m) => m.email === selected);

  const [draftOff, setDraftOff] = useState<number[]>(member?.offDays || []);
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [reason, setReason] = useState('');

  // Reset the editors whenever another member is opened (or fresh data arrives for this one)
  useEffect(() => {
    setDraftOff(member?.offDays || []);
  }, [selected, member?.offDays.join(',')]);
  useEffect(() => {
    setFrom(today);
    setTo(today);
    setReason('');
  }, [selected, today]);

  const filtered = useMemo(() => {
    const q = search.toLowerCase().trim();
    return members.filter((m) => !q || m.name.toLowerCase().includes(q) || m.email.includes(q) || (m.department || '').toLowerCase().includes(q));
  }, [members, search]);

  const offDirty = member ? [...draftOff].sort().join(',') !== [...member.offDays].sort().join(',') : false;
  const workingOffCount = draftOff.filter((d) => workingDays.includes(d)).length;
  const leaveInvalid = !from || !to || from > to || to < today;

  const saveOff = () => member && onAction('offdays', { email: member.email, offDays: draftOff });
  const addLeave = async () => {
    if (!member || leaveInvalid) return;
    const ok = await onAction('leave_add', { email: member.email, from, to, reason });
    if (ok) setReason('');
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6" onClick={onClose}>
      <div
        className="w-full max-w-4xl h-[88vh] flex flex-col rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Member availability"
      >
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div>
            <h3 className="font-bold flex items-center gap-2">
              <CalendarOff className="w-4 h-4 text-amber-500" />
              {bn ? 'মেম্বার অফ-ডে ও ছুটি' : 'Member off-days & leave'}
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {bn
                ? 'অফ-ডে বা ছুটির দিনে ওই মেম্বারকে কখনো ডিউটি সাজেস্ট করা হবে না।'
                : 'A member is never suggested for duty on their weekly off-day or while on leave.'}
            </p>
          </div>
          <button onClick={onClose} className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Close">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 flex flex-col md:flex-row">
          {/* Member list */}
          <aside className="md:w-72 shrink-0 border-b md:border-b-0 md:border-r border-slate-200 dark:border-slate-800 flex flex-col min-h-0 max-h-56 md:max-h-none">
            <div className="p-3">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={bn ? 'মেম্বার খুঁজুন...' : 'Search member...'}
                  className="w-full pl-8 pr-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs focus:outline-none focus:border-amber-400"
                />
              </div>
            </div>
            <ul className="flex-1 overflow-y-auto px-2 pb-2 space-y-1">
              {filtered.map((m) => {
                const active = m.email === selected;
                const onLeave = m.leaves.some((l) => l.from <= today && today <= l.to);
                return (
                  <li key={m.email}>
                    <button
                      onClick={() => setSelected(m.email)}
                      className={`w-full flex items-center gap-2.5 p-2 rounded-xl text-left transition-colors ${active ? 'bg-emerald-500/15 ring-1 ring-emerald-500/40' : 'hover:bg-slate-100 dark:hover:bg-slate-800/70'}`}
                    >
                      <img src={avatarFor(m.name, m.avatar)} alt="" className="w-8 h-8 rounded-lg object-cover shrink-0" />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold truncate">{m.name}</p>
                        <p className="text-[10px] text-slate-500 truncate">
                          {m.offDays.length ? `${bn ? 'অফ' : 'Off'}: ${m.offDays.map((d) => (bn ? WEEKDAYS_BN : WEEKDAYS_EN)[d]).join(', ')}` : bn ? 'কোনো অফ-ডে নেই' : 'No off-days'}
                        </p>
                      </div>
                      {onLeave && <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-sky-500/15 text-sky-600 dark:text-sky-300">{bn ? 'ছুটিতে' : 'Leave'}</span>}
                      {!m.inRotation && <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-slate-500/15 text-slate-500">{bn ? 'বাইরে' : 'Out'}</span>}
                    </button>
                  </li>
                );
              })}
              {filtered.length === 0 && <li className="text-center text-xs text-slate-500 py-6">{bn ? 'কেউ নেই' : 'No match'}</li>}
            </ul>
          </aside>

          {/* Editor */}
          <section className="flex-1 min-h-0 overflow-y-auto p-5 space-y-6">
            {!member ? (
              <p className="text-sm text-slate-500">{bn ? 'একজন মেম্বার নির্বাচন করুন' : 'Select a member'}</p>
            ) : (
              <>
                <div className="flex items-center gap-3">
                  <img src={avatarFor(member.name, member.avatar)} alt="" className="w-11 h-11 rounded-xl object-cover ring-2 ring-emerald-500/30" />
                  <div className="min-w-0">
                    <p className="font-bold truncate">{member.name}</p>
                    <p className="text-[11px] text-slate-500 truncate">{member.department || member.email}</p>
                  </div>
                </div>

                {/* Weekly off-days */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                      <CalendarOff className="w-3.5 h-3.5" /> {bn ? 'সাপ্তাহিক অফ-ডে' : 'Weekly off-days'}
                    </h4>
                    <button
                      disabled={!offDirty || busy || draftOff.length >= 7}
                      onClick={saveOff}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold flex items-center gap-1 disabled:opacity-40"
                    >
                      <Save className="w-3.5 h-3.5" /> {bn ? 'সেভ' : 'Save'}
                    </button>
                  </div>
                  <div className="grid grid-cols-7 gap-1.5">
                    {WEEKDAYS_EN.map((w, i) => {
                      const off = draftOff.includes(i);
                      const working = workingDays.includes(i);
                      return (
                        <button
                          key={w}
                          onClick={() => setDraftOff(off ? draftOff.filter((x) => x !== i) : [...draftOff, i].sort())}
                          aria-pressed={off}
                          className={`py-2.5 rounded-xl text-[11px] font-bold border transition-colors ${
                            off
                              ? 'bg-rose-500/15 text-rose-600 dark:text-rose-300 border-rose-500/40'
                              : working
                              ? 'border-emerald-500/30 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10'
                              : 'border-slate-200 dark:border-slate-700 text-slate-400'
                          }`}
                          title={working ? undefined : bn ? 'এই দিন রোস্টারের কাজের দিন নয়' : 'Not a roster working day'}
                        >
                          {(bn ? WEEKDAYS_BN : WEEKDAYS_EN)[i]}
                          <span className="block text-[9px] font-medium mt-0.5">{off ? (bn ? 'অফ' : 'Off') : bn ? 'অন' : 'On'}</span>
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-[11px] text-slate-500">
                    {workingOffCount > 0
                      ? bn
                        ? `কাজের দিনের মধ্যে ${workingOffCount} দিন অফ। এই দিনগুলোতে ${member.name} ডিউটি পাবেন না।`
                        : `${workingOffCount} working day(s) off — ${member.name} will never be suggested on those days.`
                      : bn
                      ? 'সব কাজের দিনে ডিউটির জন্য উপলব্ধ।'
                      : 'Available on every working day.'}
                  </p>
                </div>

                {/* Leave */}
                <div className="space-y-2.5">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                    <Plane className="w-3.5 h-3.5" /> {bn ? 'ছুটি (নির্দিষ্ট তারিখ)' : 'Leave (specific dates)'}
                  </h4>

                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-2.5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <label className="text-[11px] font-semibold text-slate-500 space-y-1">
                        <span>{bn ? 'শুরু' : 'From'}</span>
                        <LuxuryDatePicker value={from} onChange={(v) => { setFrom(v); if (v > to) setTo(v); }} />
                      </label>
                      <label className="text-[11px] font-semibold text-slate-500 space-y-1">
                        <span>{bn ? 'শেষ' : 'To'}</span>
                        <LuxuryDatePicker value={to} onChange={setTo} />
                      </label>
                    </div>
                    <input
                      value={reason}
                      onChange={(e) => setReason(e.target.value.slice(0, 200))}
                      placeholder={bn ? 'কারণ (ঐচ্ছিক) — শুধু অ্যাডমিন ও মেম্বার দেখবেন' : 'Reason (optional) — visible to admins and the member only'}
                      className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs focus:outline-none focus:border-amber-400"
                    />
                    <div className="flex items-center justify-between gap-2">
                      <p className={`text-[11px] ${leaveInvalid ? 'text-rose-500' : 'text-slate-500'}`}>
                        {from > to
                          ? bn ? 'শুরুর তারিখ শেষের পরে হতে পারে না' : '"From" is after "To"'
                          : to < today
                          ? bn ? 'অতীতের ছুটি যোগ করা যাবে না' : 'Leave must not be fully in the past'
                          : formatRange(from, to)}
                      </p>
                      <button
                        disabled={leaveInvalid || busy}
                        onClick={addLeave}
                        className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-bold flex items-center gap-1 disabled:opacity-40"
                      >
                        <Plus className="w-3.5 h-3.5" /> {bn ? 'ছুটি যোগ করুন' : 'Add leave'}
                      </button>
                    </div>
                  </div>

                  <ul className="space-y-1.5">
                    {member.leaves.map((l) => {
                      const active = l.from <= today && today <= l.to;
                      return (
                        <li key={l.id} className="flex items-center gap-3 p-2.5 rounded-xl border border-slate-200 dark:border-slate-800">
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${active ? 'bg-sky-500/15 text-sky-600 dark:text-sky-300' : 'bg-slate-500/10 text-slate-500'}`}>
                            {active ? (bn ? 'চলছে' : 'Now') : bn ? 'আসন্ন' : 'Upcoming'}
                          </span>
                          <div className="flex-1 min-w-0">
                            <p className="text-xs font-bold">{formatRange(l.from, l.to)}</p>
                            {(l.reason || l.createdByName) && (
                              <p className="text-[10px] text-slate-500 truncate">
                                {l.reason}
                                {l.reason && l.createdByName ? ' · ' : ''}
                                {l.createdByName ? `${bn ? 'যোগ করেছেন' : 'by'} ${l.createdByName}` : ''}
                              </p>
                            )}
                          </div>
                          <button
                            disabled={busy}
                            onClick={() => onAction('leave_remove', { email: member.email, leaveId: l.id })}
                            className="p-1.5 rounded-lg hover:bg-rose-500/10 text-rose-500 disabled:opacity-40"
                            aria-label="Remove leave"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </li>
                      );
                    })}
                    {member.leaves.length === 0 && (
                      <li className="text-[11px] text-slate-500">{bn ? 'কোনো আসন্ন ছুটি নেই' : 'No current or upcoming leave'}</li>
                    )}
                  </ul>
                </div>
              </>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
