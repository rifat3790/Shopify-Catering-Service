'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { BellRing, BellOff, X } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';

/**
 * Browser push notifications: registers the service worker and, once a member allows it, saves this device
 * so alerts (duty, orders, menu...) appear as system notifications outside the browser — even when the site is closed.
 */

const LATER_KEY = 'sc_push_later_until';
const DENIED_TIP_KEY = 'sc_push_denied_tip_hidden';

function base64ToUint8Array(base64: string): Uint8Array {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

const isSupported = () =>
  typeof window !== 'undefined' &&
  'serviceWorker' in navigator &&
  'PushManager' in window &&
  'Notification' in window;

async function getRegistration(): Promise<ServiceWorkerRegistration | null> {
  try {
    const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    await navigator.serviceWorker.ready;
    return reg;
  } catch (e) {
    console.warn('Service worker registration failed:', e);
    return null;
  }
}

/** Subscribes this browser (or reuses its subscription) and saves it for the signed-in member. */
async function syncSubscription(sendTest: boolean): Promise<boolean> {
  const reg = await getRegistration();
  if (!reg) return false;
  const cfg = await fetch(`/api/push?t=${Date.now()}`, { cache: 'no-store' }).then((r) => r.json()).catch(() => null);
  if (!cfg?.enabled || !cfg.publicKey) return false;

  const appKey = base64ToUint8Array(cfg.publicKey);
  let sub = await reg.pushManager.getSubscription();
  // A subscription made with an old server key can't receive anything: replace it
  if (sub) {
    const current = sub.options?.applicationServerKey;
    if (current) {
      const a = new Uint8Array(current);
      const same = a.length === appKey.length && a.every((v, i) => v === appKey[i]);
      if (!same) {
        await sub.unsubscribe().catch(() => {});
        sub = null;
      }
    }
  }
  if (!sub) {
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: appKey as BufferSource });
  }
  const res = await fetch('/api/push', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ subscription: sub.toJSON(), test: sendTest }),
  });
  return res.ok;
}

export default function PushNotificationManager() {
  const { user } = useAuth();
  const { language } = useLanguage();
  const bn = language === 'bn';
  const email = (user?.email || '').toLowerCase();

  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>('default');
  const [showPrompt, setShowPrompt] = useState(false);
  const [showDeniedTip, setShowDeniedTip] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Register the worker early so it is ready to receive pushes
  useEffect(() => {
    if (!isSupported()) {
      setPermission('unsupported');
      return;
    }
    setPermission(Notification.permission);
    getRegistration();
  }, []);

  // Signed in: keep this device linked to the member (also re-links after switching accounts)
  useEffect(() => {
    if (!email || !isSupported()) return;
    const perm = Notification.permission;
    setPermission(perm);
    if (perm === 'granted') {
      syncSubscription(false).catch(() => {});
      setShowPrompt(false);
    } else if (perm === 'default') {
      const later = Number(localStorage.getItem(LATER_KEY) || 0);
      setShowPrompt(Date.now() > later);
    } else if (perm === 'denied') {
      setShowDeniedTip(localStorage.getItem(DENIED_TIP_KEY) !== '1');
    }
  }, [email]);

  const enable = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const result = await Notification.requestPermission();
      setPermission(result);
      if (result === 'granted') {
        const ok = await syncSubscription(true);
        if (!ok) setError(bn ? 'চালু করা যায়নি, আবার চেষ্টা করুন।' : 'Could not turn on. Please try again.');
        else setShowPrompt(false);
      } else if (result === 'denied') {
        setShowPrompt(false);
        setShowDeniedTip(true);
      }
    } catch {
      setError(bn ? 'চালু করা যায়নি, আবার চেষ্টা করুন।' : 'Could not turn on. Please try again.');
    } finally {
      setBusy(false);
    }
  }, [bn]);

  const later = () => {
    localStorage.setItem(LATER_KEY, String(Date.now() + 12 * 60 * 60 * 1000));
    setShowPrompt(false);
  };

  if (!email || permission === 'unsupported') return null;

  if (showPrompt && permission === 'default') {
    return (
      <div className="sc-float-bottom fixed bottom-4 left-4 right-4 sm:left-auto sm:right-6 sm:bottom-6 z-[9998] sm:w-[400px] rounded-2xl border border-emerald-400/40 bg-slate-900/95 backdrop-blur-xl shadow-2xl shadow-emerald-500/20 p-5">
        <button
          onClick={later}
          className="absolute top-3 right-3 p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10"
          aria-label={bn ? 'পরে' : 'Later'}
        >
          <X className="w-4 h-4" />
        </button>
        <div className="flex gap-4">
          <div className="shrink-0 w-12 h-12 rounded-xl bg-gradient-to-br from-emerald-400 to-teal-500 flex items-center justify-center shadow-lg shadow-emerald-500/30">
            <BellRing className="w-6 h-6 text-slate-950" />
          </div>
          <div className="min-w-0">
            <h3 className="text-base font-bold text-white">
              {bn ? 'নোটিফিকেশন চালু করুন' : 'Turn on notifications'}
            </h3>
            <p className="mt-1 text-sm text-slate-300 leading-relaxed">
              {bn
                ? 'ডিউটি, নতুন অর্ডার ও আপডেটের অ্যালার্ট সরাসরি আপনার কম্পিউটার/মোবাইলে আসবে — সাইট বন্ধ থাকলেও।'
                : 'Get duty, new order and update alerts on your computer or phone — even when this site is closed.'}
            </p>
            {error && <p className="mt-2 text-xs text-rose-400">{error}</p>}
            <div className="mt-4 flex gap-2">
              <button
                onClick={enable}
                disabled={busy}
                className="px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-400 to-teal-400 text-slate-950 text-sm font-bold hover:brightness-110 disabled:opacity-60"
              >
                {busy ? (bn ? 'চালু হচ্ছে…' : 'Turning on…') : bn ? 'চালু করুন' : 'Turn on'}
              </button>
              <button onClick={later} className="px-4 py-2 rounded-xl text-sm font-semibold text-slate-300 hover:bg-white/10">
                {bn ? 'পরে' : 'Later'}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (showDeniedTip && permission === 'denied') {
    return (
      <div className="sc-float-bottom fixed bottom-4 left-4 right-4 sm:left-auto sm:right-6 sm:bottom-6 z-[9998] sm:w-[400px] rounded-2xl border border-amber-400/40 bg-slate-900/95 backdrop-blur-xl shadow-2xl p-5">
        <button
          onClick={() => {
            localStorage.setItem(DENIED_TIP_KEY, '1');
            setShowDeniedTip(false);
          }}
          className="absolute top-3 right-3 p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10"
          aria-label={bn ? 'বন্ধ করুন' : 'Close'}
        >
          <X className="w-4 h-4" />
        </button>
        <div className="flex gap-4">
          <div className="shrink-0 w-12 h-12 rounded-xl bg-amber-500/20 flex items-center justify-center">
            <BellOff className="w-6 h-6 text-amber-400" />
          </div>
          <div className="min-w-0">
            <h3 className="text-base font-bold text-white">
              {bn ? 'নোটিফিকেশন ব্লক করা আছে' : 'Notifications are blocked'}
            </h3>
            <p className="mt-1 text-sm text-slate-300 leading-relaxed">
              {bn
                ? 'ঠিকানা বারের বাম পাশের 🔒 আইকনে ক্লিক করুন → Notifications → Allow, তারপর পেজ রিফ্রেশ করুন।'
                : 'Click the 🔒 icon left of the address bar → Notifications → Allow, then refresh the page.'}
            </p>
          </div>
        </div>
      </div>
    );
  }

  return null;
}
