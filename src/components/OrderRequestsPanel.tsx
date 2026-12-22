'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Clock, Check, X, Loader2, Inbox, ChevronDown, MessageSquareText } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { useToast } from '@/context/ToastContext';
import { useLiveRefresh } from '@/lib/liveSync';
import { clearClientCache } from '@/lib/clientCache';

interface OrderRequestView {
  id: string;
  requesterEmail: string;
  requesterName: string;
  requesterAvatar: string;
  requesterRole: string;
  itemsText: string;
  totalBill: number;
  paymentMethod: string;
  customerName: string;
  note: string;
  status: 'pending' | 'approving' | 'approved' | 'rejected' | 'cancelled';
  decidedByName: string;
  decisionNote: string;
  orderNumber: string;
  createdAt: string;
}

const avatarFor = (name: string, avatar?: string) =>
  avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(name || 'Member')}&background=047857&color=fff`;

const timeOf = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Dhaka' });

const STATUS_STYLE: Record<string, string> = {
  pending: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
  approving: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30',
  approved: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  rejected: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
  cancelled: 'bg-slate-500/15 text-slate-600 dark:text-slate-400 border-slate-500/30',
};

/**
 * Order requests made after the cutoff. Super admin: approve (creates the order) or reject. Everyone else:
 * the status of their own requests, and cancel while still waiting. Hidden when there is nothing to show.
 */
export default function OrderRequestsPanel({ onApproved }: { onApproved?: () => void }) {
  const { user } = useAuth();
  const { language } = useLanguage();
  const { toast } = useToast();
  const bn = language === 'bn';
  const isSuper = user?.role === 'super_admin';
  const [rows, setRows] = useState<OrderRequestView[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [rejectNote, setRejectNote] = useState('');
  const [showDone, setShowDone] = useState(false);

  const load = useCallback(async () => {
    if (!user) return;
    try {
      const res = await fetch('/api/order-requests', { cache: 'no-store' });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.success) setRows(json.data || []);
    } catch {
      // keep the last list
    }
  }, [user]);

  useEffect(() => {
    load();
    const onUpdate = () => load();
    window.addEventListener('orderRequestsUpdated', onUpdate);
    return () => window.removeEventListener('orderRequestsUpdated', onUpdate);
  }, [load]);
  useLiveRefresh(['orders'], load, { enabled: Boolean(user) });

  const act = async (id: string, action: 'approve' | 'reject' | 'cancel', note?: string) => {
    setBusy(id + action);
    try {
      const res = await fetch(`/api/order-requests/${id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, note }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.error || 'Failed');
      if (action === 'approve') {
        toast.success(
          bn ? `অর্ডার ${json.data?.order?.orderNumber || ''} তৈরি হয়েছে` : `Order ${json.data?.order?.orderNumber || ''} created`,
          bn ? 'অনুমোদিত' : 'Approved ✅'
        );
        clearClientCache('orders_list');
        clearClientCache('members_list');
        onApproved?.();
      } else if (action === 'reject') {
        toast.success(bn ? 'রিকোয়েস্ট বাতিল করা হয়েছে' : 'Request declined', bn ? 'বাতিল' : 'Declined');
      } else {
        toast.success(bn ? 'রিকোয়েস্ট তুলে নেওয়া হয়েছে' : 'Request cancelled', bn ? 'বাতিল' : 'Cancelled');
      }
      setRejecting(null);
      setRejectNote('');
      await load();
    } catch (e: any) {
      toast.error(e?.message || 'Failed');
      await load();
    } finally {
      setBusy(null);
    }
  };

  const pending = rows.filter((r) => r.status === 'pending' || r.status === 'approving');
  const done = rows.filter((r) => r.status !== 'pending' && r.status !== 'approving');
  if (!user || rows.length === 0) return null;

  const statusLabel = (s: string) =>
    ({
      pending: bn ? 'অপেক্ষমাণ' : 'Waiting',
      approving: bn ? 'অনুমোদন হচ্ছে' : 'Approving',
      approved: bn ? 'অনুমোদিত' : 'Approved',
      rejected: bn ? 'বাতিল' : 'Declined',
      cancelled: bn ? 'তুলে নেওয়া' : 'Cancelled',
    })[s] || s;

  const Row = ({ r }: { r: OrderRequestView }) => {
    const waiting = r.status === 'pending';
    return (
      <li className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/70 dark:bg-slate-950/50 p-3.5 transition-colors hover:border-amber-500/40">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <img src={avatarFor(r.requesterName, r.requesterAvatar)} alt={r.requesterName} className="w-10 h-10 rounded-full object-cover ring-2 ring-amber-500/40 shrink-0" />
            <div className="min-w-0">
              <p className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                {r.requesterName}
                {r.requesterRole === 'admin' && <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">ADMIN</span>}
                {r.customerName && r.customerName !== r.requesterName && (
                  <span className="text-[10px] font-medium text-slate-500">→ {r.customerName}</span>
                )}
              </p>
              <p className="text-xs text-slate-700 dark:text-slate-300 truncate">{r.itemsText}</p>
              <p className="text-[10px] text-slate-500 flex items-center gap-1.5 flex-wrap mt-0.5">
                <Clock className="w-3 h-3" /> {timeOf(r.createdAt)}
                {r.paymentMethod && <span>· {r.paymentMethod}</span>}
                {r.orderNumber && <span className="font-mono text-emerald-600 dark:text-emerald-400">· {r.orderNumber}</span>}
                {r.decidedByName && !waiting && <span>· {r.decidedByName}</span>}
              </p>
              {r.note && (
                <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-400 flex items-start gap-1">
                  <MessageSquareText className="w-3 h-3 mt-0.5 shrink-0" /> <span className="italic">“{r.note}”</span>
                </p>
              )}
              {r.decisionNote && !waiting && <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400 italic">“{r.decisionNote}”</p>}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 sm:ml-auto">
            <span className="text-sm font-black font-mono text-slate-900 dark:text-white">৳{r.totalBill.toFixed(0)}</span>
            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${STATUS_STYLE[r.status] || ''}`}>{statusLabel(r.status)}</span>
            {waiting && isSuper && (
              <>
                <button
                  disabled={!!busy}
                  onClick={() => act(r.id, 'approve')}
                  className="px-3 py-1.5 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white flex items-center gap-1 disabled:opacity-50 transition-all hover:scale-[1.03] active:scale-95"
                >
                  {busy === r.id + 'approve' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                  {bn ? 'অনুমোদন' : 'Approve'}
                </button>
                <button
                  disabled={!!busy}
                  onClick={() => {
                    setRejecting(rejecting === r.id ? null : r.id);
                    setRejectNote('');
                  }}
                  className="px-3 py-1.5 rounded-xl text-xs font-bold border border-rose-500/40 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 flex items-center gap-1 disabled:opacity-50 transition-colors"
                >
                  <X className="w-3.5 h-3.5" /> {bn ? 'বাতিল' : 'Reject'}
                </button>
              </>
            )}
            {waiting && !isSuper && r.requesterEmail === user.email?.toLowerCase() && (
              <button
                disabled={!!busy}
                onClick={() => act(r.id, 'cancel')}
                className="px-3 py-1.5 rounded-xl text-xs font-bold border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
              >
                {busy === r.id + 'cancel' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : bn ? 'তুলে নিন' : 'Cancel'}
              </button>
            )}
          </div>
        </div>
        {rejecting === r.id && (
          <div className="mt-3 flex flex-col sm:flex-row gap-2">
            <input
              autoFocus
              value={rejectNote}
              onChange={(e) => setRejectNote(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && act(r.id, 'reject', rejectNote)}
              maxLength={200}
              placeholder={bn ? 'কারণ (ঐচ্ছিক)…' : 'Reason (optional)…'}
              className="flex-1 px-3 py-2 rounded-xl text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 focus:outline-none focus:border-rose-500"
            />
            <button
              disabled={!!busy}
              onClick={() => act(r.id, 'reject', rejectNote)}
              className="px-4 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-500 text-white disabled:opacity-50"
            >
              {busy === r.id + 'reject' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : bn ? 'বাতিল নিশ্চিত করুন' : 'Confirm reject'}
            </button>
          </div>
        )}
      </li>
    );
  };

  return (
    <section className="rounded-2xl border border-amber-500/30 bg-gradient-to-br from-amber-500/[0.06] via-transparent to-transparent bg-white dark:bg-slate-900/80 shadow-sm overflow-hidden">
      <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-amber-500/20">
        <div className="flex items-center gap-3">
          <div className="relative w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center">
            <Inbox className="w-5 h-5 text-amber-500" />
            {pending.length > 0 && (
              <span className="absolute -top-1.5 -right-1.5 min-w-[1.25rem] h-5 px-1 rounded-full bg-amber-500 text-slate-950 text-[10px] font-black flex items-center justify-center">
                {pending.length}
              </span>
            )}
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              {isSuper ? (bn ? 'কাটঅফের পরের অর্ডার রিকোয়েস্ট' : 'Order requests after cutoff') : bn ? 'আমার অর্ডার রিকোয়েস্ট' : 'My order requests'}
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {isSuper
                ? bn
                  ? 'অনুমোদন করলে অর্ডার তৈরি হবে এবং মেম্বারকে জানানো হবে।'
                  : 'Approving creates the order and notifies the member.'
                : bn
                ? 'সুপার অ্যাডমিন অনুমোদন করলে অর্ডার তৈরি হবে।'
                : 'Your order is created once the super admin approves it.'}
            </p>
          </div>
        </div>
      </div>

      <div className="p-3 sm:p-4 space-y-3">
        {pending.length > 0 ? (
          <ul className="space-y-2">
            {pending.map((r) => (
              <Row key={r.id} r={r} />
            ))}
          </ul>
        ) : (
          <p className="text-xs text-slate-500 px-1">{bn ? 'কোনো অপেক্ষমাণ রিকোয়েস্ট নেই।' : 'No requests waiting.'}</p>
        )}
        {done.length > 0 && (
          <div>
            <button
              type="button"
              onClick={() => setShowDone((v) => !v)}
              className="text-[11px] font-bold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 flex items-center gap-1"
            >
              <ChevronDown className={`w-3.5 h-3.5 transition-transform duration-300 ${showDone ? 'rotate-180' : ''}`} />
              {bn ? `আজকের নিষ্পন্ন (${done.length})` : `Handled today (${done.length})`}
            </button>
            {showDone && (
              <ul className="space-y-2 mt-2">
                {done.map((r) => (
                  <Row key={r.id} r={r} />
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
