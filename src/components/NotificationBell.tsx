'use client';

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import {
  Bell,
  BellOff,
  CheckCheck,
  ShoppingBag,
  PencilLine,
  Trash2,
  ClipboardCheck,
  UtensilsCrossed,
  DoorOpen,
  Lock,
  X,
} from 'lucide-react';
import { useNotifications, AppNotification, NotificationType } from '@/context/NotificationContext';
import { useLanguage } from '@/context/LanguageContext';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import ConfirmModal from './ConfirmModal';
import { avatarFor, formatChange, formatNotification, timeAgo } from '@/lib/notificationFormat';

const TYPE_STYLE: Record<NotificationType, { icon: React.ElementType; tone: string }> = {
  order_new: { icon: ShoppingBag, tone: 'bg-emerald-500 text-white' },
  order_updated: { icon: PencilLine, tone: 'bg-amber-500 text-white' },
  order_deleted: { icon: Trash2, tone: 'bg-rose-500 text-white' },
  duty: { icon: ClipboardCheck, tone: 'bg-sky-500 text-white' },
  menu: { icon: UtensilsCrossed, tone: 'bg-violet-500 text-white' },
  orders_open: { icon: DoorOpen, tone: 'bg-emerald-600 text-white' },
  orders_closed: { icon: Lock, tone: 'bg-slate-500 text-white' },
};

const ORDER_TYPES: NotificationType[] = ['order_new', 'order_updated', 'order_deleted'];
type Filter = 'all' | 'orders' | 'other';

interface PanelPos {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
}

/** Bell button + notification panel. `variant="compact"` fits the sidebar profile card. */
export default function NotificationBell({ variant = 'default' }: { variant?: 'default' | 'compact' }) {
  const { notifications, unreadCount, loaded, isUnread, markAllRead, refresh, removeAllLocal } = useNotifications();
  const { language } = useLanguage();
  const { user } = useAuth();
  const { toast } = useToast();
  const router = useRouter();
  const bn = language === 'bn';

  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [pos, setPos] = useState<PanelPos | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const place = useCallback(() => {
    const btn = btnRef.current;
    if (!btn) return;
    const r = btn.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const gutter = 12;
    if (vw < 640) {
      // Phone: full-width sheet under the button
      const top = Math.min(r.bottom + 8, vh - 240);
      setPos({ top, left: gutter, width: vw - gutter * 2, maxHeight: vh - top - gutter });
      return;
    }
    const width = Math.min(400, vw - gutter * 2);
    // Desktop sidebar: open to the right of the button; otherwise align under it
    let left = r.right + 12 + width <= vw - gutter ? r.right + 12 : r.right - width;
    left = Math.max(gutter, Math.min(left, vw - width - gutter));
    const top = r.right + 12 + width <= vw - gutter ? Math.max(gutter, r.top - 8) : r.bottom + 8;
    setPos({ top, left, width, maxHeight: Math.max(260, vh - top - gutter) });
  }, []);

  const close = useCallback(() => {
    setOpen(false);
    markAllRead();
  }, [markAllRead]);

  useLayoutEffect(() => {
    if (open) place();
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const onResize = () => place();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    const onPointer = (e: PointerEvent) => {
      const t = e.target as Node;
      if (panelRef.current?.contains(t) || btnRef.current?.contains(t)) return;
      if (confirmClear) return;
      close();
    };
    const tick = setInterval(() => setNow(Date.now()), 30000);
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onResize, true);
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    setNow(Date.now());
    return () => {
      clearInterval(tick);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onResize, true);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [open, place, close, confirmClear]);

  if (!user) return null;

  const visible = notifications.filter((n) =>
    filter === 'all' ? true : filter === 'orders' ? ORDER_TYPES.includes(n.type) : !ORDER_TYPES.includes(n.type)
  );

  const openItem = (n: AppNotification) => {
    close();
    if (n.link) router.push(n.link);
  };

  const handleClearAll = async () => {
    setClearing(true);
    try {
      const res = await fetch('/api/notifications', { method: 'DELETE' });
      if (!res.ok) throw new Error('Failed');
      removeAllLocal();
      toast.success(bn ? 'সব নোটিফিকেশন মুছে ফেলা হয়েছে' : 'All notifications cleared', bn ? 'সম্পন্ন' : 'Cleared');
      setConfirmClear(false);
      refresh();
    } catch {
      toast.error(bn ? 'নোটিফিকেশন মুছতে ব্যর্থ' : 'Could not clear notifications', bn ? 'ত্রুটি' : 'Error');
    } finally {
      setClearing(false);
    }
  };

  const badge = unreadCount > 99 ? '99+' : String(unreadCount);
  const compact = variant === 'compact';

  const tabs: { key: Filter; label: string }[] = [
    { key: 'all', label: bn ? 'সব' : 'All' },
    { key: 'orders', label: bn ? 'অর্ডার' : 'Orders' },
    { key: 'other', label: bn ? 'অন্যান্য' : 'Updates' },
  ];

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={() => (open ? close() : setOpen(true))}
        aria-label={bn ? `নোটিফিকেশন (${unreadCount} টি নতুন)` : `Notifications (${unreadCount} unread)`}
        aria-expanded={open}
        title={bn ? 'নোটিফিকেশন' : 'Notifications'}
        className={
          compact
            ? 'relative p-1.5 rounded-lg bg-white dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-emerald-900/60 text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700 transition-all hover:scale-105 shadow-sm'
            : 'relative p-1.5 sm:p-2 rounded-xl bg-slate-900 border border-slate-800 text-emerald-300 hover:text-white transition-colors'
        }
      >
        <Bell className={compact ? 'w-3 h-3 text-emerald-600 dark:text-emerald-400' : 'w-4 h-4'} />
        {unreadCount > 0 && (
          <span
            className={`absolute ${compact ? '-top-1.5 -right-1.5 min-w-[16px] h-4 text-[9px]' : '-top-1 -right-1 min-w-[18px] h-[18px] text-[10px]'} px-1 rounded-full bg-rose-500 text-white font-bold leading-none flex items-center justify-center ring-2 ring-white dark:ring-slate-900`}
          >
            {badge}
          </span>
        )}
      </button>

      {open &&
        pos &&
        createPortal(
          <div
            ref={panelRef}
            role="dialog"
            aria-label={bn ? 'নোটিফিকেশন' : 'Notifications'}
            style={{ top: pos.top, left: pos.left, width: pos.width, maxHeight: Math.min(pos.maxHeight, 620) }}
            className="fixed z-[9990] flex flex-col rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-emerald-500/30 shadow-2xl overflow-hidden text-slate-900 dark:text-slate-100"
          >
            {/* Header */}
            <div className="px-4 pt-3.5 pb-3 border-b border-slate-200 dark:border-slate-800 shrink-0">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="text-sm font-bold">{bn ? 'নোটিফিকেশন' : 'Notifications'}</h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {unreadCount > 0
                      ? bn ? `${unreadCount} টি নতুন` : `${unreadCount} new`
                      : bn ? 'সব দেখা হয়েছে' : "You're all caught up"}
                  </p>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {unreadCount > 0 && (
                    <button
                      type="button"
                      onClick={markAllRead}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-500/10"
                    >
                      <CheckCheck className="w-3.5 h-3.5" />
                      {bn ? 'সব পড়া হয়েছে' : 'Mark all read'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={close}
                    aria-label={bn ? 'বন্ধ করুন' : 'Close'}
                    className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
              <div className="mt-2.5 flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                {tabs.map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => setFilter(t.key)}
                    className={`flex-1 px-2 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                      filter === t.key
                        ? 'bg-gradient-to-r from-emerald-600 to-amber-600 text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            {/* List */}
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
              {!loaded ? (
                <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  {bn ? 'লোড হচ্ছে...' : 'Loading...'}
                </div>
              ) : visible.length === 0 ? (
                <div className="p-8 text-center space-y-2">
                  <BellOff className="w-8 h-8 mx-auto text-slate-300 dark:text-slate-600" />
                  <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {bn ? 'কোনো নোটিফিকেশন নেই' : 'No notifications yet'}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {bn ? 'কেউ অর্ডার দিলে এখানে সাথে সাথে দেখা যাবে।' : 'New orders and updates will show up here instantly.'}
                  </p>
                </div>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {visible.map((n) => {
                    const style = TYPE_STYLE[n.type] || TYPE_STYLE.order_new;
                    const Icon = style.icon;
                    const unread = isUnread(n);
                    const { title, body } = formatNotification(n, language);
                    const showAvatar = ORDER_TYPES.includes(n.type) || n.type === 'duty';
                    return (
                      <li key={n.id}>
                        <button
                          type="button"
                          onClick={() => openItem(n)}
                          className={`w-full text-left flex items-start gap-3 px-4 py-3 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/50 ${
                            unread ? 'bg-emerald-50/70 dark:bg-emerald-500/[0.06]' : ''
                          }`}
                        >
                          <div className="relative shrink-0">
                            {showAvatar ? (
                              <img
                                src={avatarFor(n)}
                                alt={n.actorName}
                                onError={(e) => {
                                  (e.currentTarget as HTMLImageElement).src = `https://ui-avatars.com/api/?name=${encodeURIComponent(n.actorName || 'User')}&background=047857&color=fff`;
                                }}
                                className="w-9 h-9 rounded-full object-cover ring-1 ring-emerald-500/30"
                              />
                            ) : (
                              <div className={`w-9 h-9 rounded-full flex items-center justify-center ${style.tone}`}>
                                <Icon className="w-4 h-4" />
                              </div>
                            )}
                            {showAvatar && (
                              <span className={`absolute -bottom-1 -right-1 w-4 h-4 rounded-full flex items-center justify-center ring-2 ring-white dark:ring-slate-900 ${style.tone}`}>
                                <Icon className="w-2.5 h-2.5" />
                              </span>
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400 truncate">{title}</p>
                              <span className="text-[10px] text-slate-400 dark:text-slate-500 shrink-0">{timeAgo(n.createdAt, language, now)}</span>
                            </div>
                            <p className={`text-xs mt-0.5 break-words ${unread ? 'font-semibold text-slate-900 dark:text-white' : 'text-slate-700 dark:text-slate-300'}`}>
                              {body}
                            </p>
                            {Array.isArray(n.changes) && n.changes.length > 0 && (
                              <ul className="mt-1.5 space-y-1 rounded-lg bg-slate-100/80 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 px-2 py-1.5">
                                {n.changes.map((c, ci) => {
                                  const f = formatChange(c, language);
                                  return (
                                    <li key={ci} className="text-[11px] leading-snug break-words">
                                      <span className="font-semibold text-slate-600 dark:text-slate-400">{f.label}: </span>
                                      {f.kind === 'added' ? (
                                        <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                                          {bn ? `নতুন যোগ (${f.to})` : `added (${f.to})`}
                                        </span>
                                      ) : f.kind === 'removed' ? (
                                        <span className="text-rose-600 dark:text-rose-400 font-semibold line-through decoration-rose-500/60">
                                          {bn ? `বাদ দেওয়া হয়েছে (${f.from})` : `removed (${f.from})`}
                                        </span>
                                      ) : (
                                        <>
                                          <span className="text-rose-600 dark:text-rose-400 line-through decoration-rose-500/50">{f.from}</span>
                                          <span className="mx-1 text-slate-400">→</span>
                                          <span className="text-emerald-700 dark:text-emerald-400 font-semibold">{f.to}</span>
                                        </>
                                      )}
                                    </li>
                                  );
                                })}
                              </ul>
                            )}
                            {(n.amount > 0 || n.orderNumber) && (
                              <div className="mt-1 flex items-center gap-2 text-[10px]">
                                {n.orderNumber && <span className="font-mono text-amber-700 dark:text-amber-400">{n.orderNumber}</span>}
                                {n.amount > 0 && ORDER_TYPES.includes(n.type) && (
                                  <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">৳{n.amount.toFixed(0)}</span>
                                )}
                              </div>
                            )}
                          </div>
                          {unread && <span className="mt-1.5 w-2 h-2 rounded-full bg-emerald-500 shrink-0" aria-hidden />}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {user.role === 'super_admin' && notifications.length > 0 && (
              <div className="px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 flex justify-end shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false); // the confirm dialog sits below this panel's layer
                    setConfirmClear(true);
                  }}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:underline"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {bn ? 'সব মুছে ফেলুন' : 'Clear all'}
                </button>
              </div>
            )}
          </div>,
          document.body
        )}

      <ConfirmModal
        isOpen={confirmClear}
        onClose={() => !clearing && setConfirmClear(false)}
        onConfirm={handleClearAll}
        title={bn ? 'সব নোটিফিকেশন মুছবেন?' : 'Clear all notifications?'}
        description={bn ? 'সবার জন্য নোটিফিকেশন তালিকা খালি হয়ে যাবে।' : 'This empties the notification list for everyone.'}
        confirmText={bn ? 'হ্যাঁ, মুছুন' : 'Yes, clear all'}
        cancelText={bn ? 'বাতিল' : 'Cancel'}
        variant="danger"
        loading={clearing}
      />
    </>
  );
}
