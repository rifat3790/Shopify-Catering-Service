'use client';

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { ShoppingBag, X } from 'lucide-react';
import { useLanguage } from '@/context/LanguageContext';
import type { AppNotification } from '@/context/NotificationContext';
import { avatarFor, formatNotification } from '@/lib/notificationFormat';

const POPUP_MS = 8000;

function PopupCard({ n, onDismiss }: { n: AppNotification; onDismiss: (id: string) => void }) {
  const { language } = useLanguage();
  const router = useRouter();
  const [paused, setPaused] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const remainingRef = useRef(POPUP_MS);
  const startedRef = useRef(Date.now());
  const { title, body } = formatNotification(n, language);

  const close = () => {
    setLeaving(true);
    setTimeout(() => onDismiss(n.id), 200);
  };

  // Auto-dismiss, paused while hovered / touched
  useEffect(() => {
    if (paused) return;
    startedRef.current = Date.now();
    const t = setTimeout(close, remainingRef.current);
    return () => {
      clearTimeout(t);
      remainingRef.current = Math.max(800, remainingRef.current - (Date.now() - startedRef.current));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paused]);

  return (
    <div
      role="status"
      aria-live="polite"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onTouchStart={() => setPaused(true)}
      style={leaving ? undefined : { animation: 'sc-popup-in 260ms cubic-bezier(0.2, 0.8, 0.2, 1)' }}
      className={`pointer-events-auto relative overflow-hidden rounded-2xl bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-500/40 shadow-2xl shadow-emerald-900/20 transition-all duration-200 ${
        leaving ? 'opacity-0 translate-y-2' : 'opacity-100 translate-y-0'
      }`}
    >
      <div className="flex items-start gap-3 p-3.5 pr-10">
        <div className="relative shrink-0">
          <img
            src={avatarFor(n)}
            alt={n.actorName}
            onError={(e) => {
              (e.currentTarget as HTMLImageElement).src = `https://ui-avatars.com/api/?name=${encodeURIComponent(n.actorName || 'User')}&background=047857&color=fff`;
            }}
            className="w-10 h-10 rounded-full object-cover ring-2 ring-emerald-500/40"
          />
          <span className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-gradient-to-br from-emerald-500 to-amber-500 flex items-center justify-center ring-2 ring-white dark:ring-slate-900">
            <ShoppingBag className="w-2.5 h-2.5 text-white" />
          </span>
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">{title}</p>
          <p className="text-xs font-bold text-slate-900 dark:text-white truncate">{n.actorName}</p>
          <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 line-clamp-2 break-words">{n.itemsText || body}</p>
          <div className="mt-2 flex items-center gap-2">
            {n.amount > 0 && (
              <span className="px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-500/30 text-[11px] font-mono font-bold text-amber-700 dark:text-amber-300">
                ৳{n.amount.toFixed(0)}
              </span>
            )}
            <button
              type="button"
              onClick={() => {
                router.push(n.link || '/orders');
                close();
              }}
              className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 hover:underline"
            >
              {language === 'bn' ? 'অর্ডার দেখুন →' : 'View orders →'}
            </button>
          </div>
        </div>
      </div>
      <button
        type="button"
        onClick={close}
        aria-label={language === 'bn' ? 'বন্ধ করুন' : 'Dismiss'}
        className="absolute top-2.5 right-2.5 p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
      >
        <X className="w-3.5 h-3.5" />
      </button>
      <div className="absolute bottom-0 left-0 h-0.5 w-full bg-slate-100 dark:bg-slate-800">
        <div
          className="h-full bg-gradient-to-r from-emerald-500 to-amber-500 origin-left"
          style={{
            animation: `sc-popup-progress ${POPUP_MS}ms linear forwards`,
            animationPlayState: paused ? 'paused' : 'running',
          }}
        />
      </div>
    </div>
  );
}

/** "X just ordered ..." popups, shown on every signed-in member's screen. */
export default function OrderPopupStack({
  popups,
  onDismiss,
}: {
  popups: AppNotification[];
  onDismiss: (id: string) => void;
}) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted || popups.length === 0) return null;

  return createPortal(
    <div className="sc-float-bottom fixed z-[9998] bottom-4 inset-x-4 sm:inset-x-auto sm:right-4 sm:w-[360px] flex flex-col gap-2.5 pointer-events-none">
      <style>{`@keyframes sc-popup-progress { from { transform: scaleX(1); } to { transform: scaleX(0); } }
@keyframes sc-popup-in { from { opacity: 0; transform: translateY(16px) scale(0.98); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) { [style*="sc-popup-in"] { animation: none !important; } }`}</style>
      {popups.map((n) => (
        <PopupCard key={n.id} n={n} onDismiss={onDismiss} />
      ))}
    </div>,
    document.body
  );
}
