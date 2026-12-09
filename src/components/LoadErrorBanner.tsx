'use client';

import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { useLanguage } from '@/context/LanguageContext';

interface LoadErrorBannerProps {
  message?: string | null;
  onRetry: () => void;
  retrying?: boolean;
  compact?: boolean;
}

/**
 * Shown when a data fetch fails or times out so pages never stay stuck on a spinner
 * or silently claim "0 items" when the database could not be reached.
 */
export default function LoadErrorBanner({
  message,
  onRetry,
  retrying = false,
  compact = false,
}: LoadErrorBannerProps) {
  const { language } = useLanguage();

  if (compact) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-500/40 text-xs">
        <div className="flex items-center gap-2 text-rose-800 dark:text-rose-200 font-medium min-w-0">
          <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0" />
          <span className="truncate">
            {message ||
              (language === 'bn'
                ? 'সার্ভার থেকে নতুন ডাটা লোড করতে সমস্যা হয়েছে।'
                : 'Could not reach server for fresh data.')}
          </span>
        </div>
        <button
          type="button"
          onClick={onRetry}
          disabled={retrying}
          className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold text-[11px] flex items-center gap-1.5 transition-all disabled:opacity-60 shrink-0"
        >
          <RefreshCw className={`w-3 h-3 ${retrying ? 'animate-spin' : ''}`} />
          <span>{language === 'bn' ? 'আবার চেষ্টা' : 'Retry'}</span>
        </button>
      </div>
    );
  }

  return (
    <div className="p-10 text-center rounded-3xl bg-white dark:bg-slate-900/80 border border-rose-200 dark:border-rose-500/35 text-slate-600 dark:text-slate-300 space-y-3 shadow-sm">
      <div className="w-12 h-12 rounded-2xl bg-rose-100 dark:bg-rose-950/70 border border-rose-300 dark:border-rose-500/40 flex items-center justify-center mx-auto text-rose-600 dark:text-rose-400">
        <AlertTriangle className="w-6 h-6" />
      </div>
      <p className="text-sm font-bold text-slate-900 dark:text-white">
        {language === 'bn' ? 'ডাটা লোড করা যায়নি' : 'Unable to Load Data'}
      </p>
      <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
        {message ||
          (language === 'bn'
            ? 'ডাটাবেজের সাথে সংযোগে সময় লাগছে বা বিঘ্ন ঘটেছে। অনুগ্রহ করে আবার চেষ্টা করুন।'
            : 'The server or database took too long to respond. Please try again.')}
      </p>
      <div className="pt-1">
        <button
          type="button"
          onClick={onRetry}
          disabled={retrying}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-amber-600 hover:from-emerald-500 hover:to-amber-500 text-white font-bold text-xs shadow-md transition-all hover:scale-[1.02] active:scale-[0.98] disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${retrying ? 'animate-spin' : ''}`} />
          <span>{retrying ? (language === 'bn' ? 'লোড হচ্ছে...' : 'Retrying...') : (language === 'bn' ? 'পুনরায় লোড করুন' : 'Retry Loading')}</span>
        </button>
      </div>
    </div>
  );
}
