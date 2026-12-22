'use client';

import React, { useEffect, useState } from 'react';
import { Download, X, Share, Plus } from 'lucide-react';
import { useLanguage } from '@/context/LanguageContext';
import { useAuth } from '@/context/AuthContext';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const DISMISS_KEY = 'sc_install_dismissed_at';
const DISMISS_DAYS = 14;

function isStandalone() {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    // iOS Safari
    (navigator as any).standalone === true
  );
}

function isIos() {
  const ua = navigator.userAgent || '';
  return /iphone|ipad|ipod/i.test(ua) || (ua.includes('Mac') && 'ontouchend' in document);
}

/**
 * Registers the app worker (static-file cache + push) on every visit, and offers "Install app"
 * on phones: the browser's own prompt on Android/desktop, a short how-to on iPhone.
 */
export default function PwaInstall() {
  const { language } = useLanguage();
  const { user } = useAuth();
  const bn = language === 'bn';
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);
  const [show, setShow] = useState<'prompt' | 'ios' | null>(null);

  // Register the worker once the page is idle, so it never competes with the first paint
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const register = () => navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
    const w = window as any;
    if (w.requestIdleCallback) w.requestIdleCallback(register, { timeout: 4000 });
    else setTimeout(register, 2500);
  }, []);

  useEffect(() => {
    if (isStandalone()) return;
    const dismissedAt = Number(localStorage.getItem(DISMISS_KEY) || 0);
    if (dismissedAt && Date.now() - dismissedAt < DISMISS_DAYS * 86400000) return;
    const mobile = window.matchMedia?.('(max-width: 1023.98px)').matches;

    const onPrompt = (e: Event) => {
      e.preventDefault();
      setDeferred(e as BeforeInstallPromptEvent);
      if (mobile) setTimeout(() => setShow('prompt'), 8000);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    const onInstalled = () => setShow(null);
    window.addEventListener('appinstalled', onInstalled);

    let iosTimer: ReturnType<typeof setTimeout> | undefined;
    if (mobile && isIos()) iosTimer = setTimeout(() => setShow('ios'), 12000);

    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
      if (iosTimer) clearTimeout(iosTimer);
    };
  }, []);

  const dismiss = () => {
    localStorage.setItem(DISMISS_KEY, String(Date.now()));
    setShow(null);
  };

  const install = async () => {
    if (!deferred) return;
    await deferred.prompt();
    const choice = await deferred.userChoice.catch(() => null);
    setDeferred(null);
    if (choice?.outcome !== 'accepted') dismiss();
    else setShow(null);
  };

  if (!show || !user) return null;

  return (
    <div className="sc-float-bottom fixed bottom-4 inset-x-3 z-[9990] lg:hidden sc-pop-in" role="dialog" aria-label={bn ? 'অ্যাপ ইনস্টল' : 'Install app'}>
      <div className="mx-auto max-w-md flex items-center gap-3 p-3 pr-2 rounded-2xl bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-emerald-500/25 shadow-2xl backdrop-blur-xl">
        <img src="/pwa-icon/any-192" alt="" className="w-11 h-11 rounded-xl shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold text-slate-900 dark:text-white leading-tight">
            {bn ? 'অ্যাপ হিসেবে ইনস্টল করুন' : 'Install the app'}
          </p>
          {show === 'ios' ? (
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug mt-0.5 flex items-center flex-wrap gap-1">
              {bn ? 'নিচের' : 'Tap'} <Share className="w-3.5 h-3.5 inline" /> {bn ? 'চাপুন, তারপর' : 'then'}
              <span className="inline-flex items-center gap-0.5 font-semibold"><Plus className="w-3 h-3" />{bn ? 'হোম স্ক্রিনে যোগ করুন' : 'Add to Home Screen'}</span>
            </p>
          ) : (
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug mt-0.5">
              {bn ? 'হোম স্ক্রিন থেকে এক ট্যাপে, আরও দ্রুত খুলবে' : 'One tap from your home screen, opens faster'}
            </p>
          )}
        </div>
        {show === 'prompt' && (
          <button
            onClick={install}
            className="shrink-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-gradient-to-r from-emerald-500 to-amber-500 text-white"
          >
            <Download className="w-3.5 h-3.5" /> {bn ? 'ইনস্টল' : 'Install'}
          </button>
        )}
        <button onClick={dismiss} aria-label={bn ? 'বন্ধ করুন' : 'Dismiss'} className="shrink-0 p-2 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200">
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
