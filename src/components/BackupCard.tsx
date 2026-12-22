'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { DatabaseBackup, Download, Loader2, ShieldCheck, RefreshCw } from 'lucide-react';
import { useLanguage } from '@/context/LanguageContext';
import { useToast } from '@/context/ToastContext';

interface BackupEntry {
  date: string;
  collections: number;
  documents: number;
}

/** Super admin: daily automatic backups (kept 7 days), back up now, and JSON downloads. */
export default function BackupCard() {
  const { language } = useLanguage();
  const bn = language === 'bn';
  const { toast } = useToast();
  const [backups, setBackups] = useState<BackupEntry[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/admin/backups?t=${Date.now()}`, { cache: 'no-store' });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.success) setBackups(json.data.backups || []);
      else setBackups([]);
    } catch {
      setBackups([]);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const backupNow = async () => {
    setBusy('now');
    try {
      const res = await fetch('/api/admin/backups', { method: 'POST' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.error || 'Backup failed');
      toast.success(
        bn
          ? `ব্যাকআপ সম্পন্ন: ${json.data.collections}টি কালেকশন, ${json.data.documents}টি রেকর্ড`
          : `Backup done: ${json.data.collections} collections, ${json.data.documents} records`
      );
      await load();
    } catch (e: any) {
      toast.error(e?.message || 'Backup failed');
    } finally {
      setBusy(null);
    }
  };

  const download = async (which: string) => {
    setBusy(`dl:${which}`);
    try {
      const res = await fetch(`/api/admin/backups?download=${encodeURIComponent(which)}`, { cache: 'no-store' });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        throw new Error(json.error || 'Download failed');
      }
      const blob = await res.blob();
      const cd = res.headers.get('Content-Disposition') || '';
      const name = /filename="([^"]+)"/.exec(cd)?.[1] || `backup-${which}.json`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (e: any) {
      toast.error(e?.message || 'Download failed');
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="rounded-3xl bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-emerald-900/60 shadow-xl overflow-hidden">
      <div className="px-5 py-4 flex items-center justify-between gap-3 flex-wrap border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-3">
          <span className="w-10 h-10 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-center">
            <DatabaseBackup className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
          </span>
          <div>
            <h3 className="font-serif text-base font-bold text-slate-900 dark:text-white">{bn ? 'ডাটাবেস ব্যাকআপ' : 'Database backups'}</h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {bn ? 'প্রতিদিন রাত ২টার পর অটোমেটিক, শেষ ৭ দিন রাখা হয়' : 'Automatic every day after 2 AM, last 7 days kept'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => download('live')}
            disabled={!!busy}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 disabled:opacity-60"
          >
            {busy === 'dl:live' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
            {bn ? 'এখনকার ডেটা (JSON)' : 'Export now (JSON)'}
          </button>
          <button
            onClick={backupNow}
            disabled={!!busy}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-gradient-to-r from-emerald-500 to-amber-500 text-white disabled:opacity-60"
          >
            {busy === 'now' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
            {bn ? 'এখনই ব্যাকআপ' : 'Back up now'}
          </button>
        </div>
      </div>
      {backups === null ? (
        <div className="p-5"><Loader2 className="w-4 h-4 animate-spin text-slate-400" /></div>
      ) : backups.length === 0 ? (
        <p className="px-5 py-4 text-xs text-slate-500 dark:text-slate-400">
          {bn ? 'এখনো কোনো ব্যাকআপ নেই। প্রথমটি আজ রাত ২টার পর হবে, অথবা এখনই নিন।' : 'No backups yet. The first runs after 2 AM tonight, or take one now.'}
        </p>
      ) : (
        <ul className="divide-y divide-slate-200 dark:divide-slate-800">
          {backups.map((b, i) => (
            <li key={b.date} className="px-5 py-3 flex items-center gap-3">
              <ShieldCheck className={`w-4 h-4 shrink-0 ${i === 0 ? 'text-emerald-500' : 'text-slate-400'}`} />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-slate-900 dark:text-white font-mono">{b.date}</p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {bn ? `${b.collections}টি কালেকশন · ${b.documents}টি রেকর্ড` : `${b.collections} collections · ${b.documents} records`}
                </p>
              </div>
              <button
                onClick={() => download(b.date)}
                disabled={!!busy}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 disabled:opacity-60"
              >
                {busy === `dl:${b.date}` ? <Loader2 className="w-3 h-3 animate-spin" /> : <Download className="w-3 h-3" />}
                JSON
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
