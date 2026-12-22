'use client';

import React, { useState, useEffect, useRef } from 'react';
import { useLanguage } from '@/context/LanguageContext';
import { useToast } from '@/context/ToastContext';
import { useAuth } from '@/context/AuthContext';
import LuxuryTimePicker from '@/components/LuxuryTimePicker';
import { 
  Clock, 
  Power, 
  ShieldAlert, 
  CheckCircle2, 
  AlertTriangle, 
  Sparkles,
  Save,
  Lock,
  Unlock,
  Bell,
  ShieldCheck
} from 'lucide-react';
import { useLiveRefresh } from '@/lib/liveSync';

export default function OrderControlCard() {
  const { language } = useLanguage();
  const { toast } = useToast();

  const [ordersEnabled, setOrdersEnabled] = useState(true);
  const [dailyCutoffTime, setDailyCutoffTime] = useState('09:20');
  const [cutoffEnabled, setCutoffEnabled] = useState(true);
  const [noticeMessageBn, setNoticeMessageBn] = useState('');
  const [isOrderAllowedNow, setIsOrderAllowedNow] = useState(true);
  const [evaluation, setEvaluation] = useState<any>(null);
  const [adminsAfterCutoff, setAdminsAfterCutoff] = useState(false);
  const [savingAdmins, setSavingAdmins] = useState(false);
  const { user: authUser } = useAuth();
  const isSuperAdmin = authUser?.role === 'super_admin';
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Form values as last loaded from the server; a refresh only replaces fields the admin has not edited
  const loadedRef = useRef<{ ordersEnabled: boolean; dailyCutoffTime: string; cutoffEnabled: boolean; noticeMessageBn: string } | null>(null);
  const formRef = useRef({ ordersEnabled, dailyCutoffTime, cutoffEnabled, noticeMessageBn });
  formRef.current = { ordersEnabled, dailyCutoffTime, cutoffEnabled, noticeMessageBn };

  const fetchSettings = async (silent = false) => {
    try {
      if (!silent) setLoading(true);
      const res = await fetch(`/api/settings/orders?t=${Date.now()}`, { cache: 'no-store' });
      if (res.ok) {
        const json = await res.json();
        if (json.success && json.data) {
          const next = {
            ordersEnabled: Boolean(json.data.ordersEnabled),
            dailyCutoffTime: json.data.dailyCutoffTime || '09:20',
            cutoffEnabled: Boolean(json.data.cutoffEnabled),
            noticeMessageBn: json.data.noticeMessageBn || '',
          };
          const prev = loadedRef.current;
          const cur = formRef.current;
          const untouched = (k: keyof typeof next) => !prev || cur[k] === prev[k];
          if (untouched('ordersEnabled')) setOrdersEnabled(next.ordersEnabled);
          if (untouched('dailyCutoffTime')) setDailyCutoffTime(next.dailyCutoffTime);
          if (untouched('cutoffEnabled')) setCutoffEnabled(next.cutoffEnabled);
          if (untouched('noticeMessageBn')) setNoticeMessageBn(next.noticeMessageBn);
          loadedRef.current = next;
          setIsOrderAllowedNow(Boolean(json.data.isOrderAllowedNow));
          setEvaluation(json.data.evaluation);
          setAdminsAfterCutoff(Boolean(json.data.adminsCanOrderAfterCutoff));
        }
      }
    } catch (err) {
      console.warn('Failed to load order settings:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchSettings();
    const interval = setInterval(() => fetchSettings(true), 30000);
    return () => clearInterval(interval);
  }, []);

  // Live: another admin changed the order window
  useLiveRefresh(['settings'], () => fetchSettings(true));

  // Super admin only: saved instantly, using the last SAVED window settings (never unsaved form edits)
  const toggleAdminsAfterCutoff = async () => {
    const saved = loadedRef.current;
    if (!saved || savingAdmins) return;
    const next = !adminsAfterCutoff;
    setAdminsAfterCutoff(next);
    setSavingAdmins(true);
    try {
      const res = await fetch('/api/settings/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...saved, adminsCanOrderAfterCutoff: next }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json.error || 'Failed to save');
      window.dispatchEvent(new Event('orderControlUpdated'));
      toast.success(
        next
          ? language === 'bn'
            ? 'অ্যাডমিনরা এখন কাটঅফের পরেও অর্ডার করতে পারবেন।'
            : 'Admins can now order after the cutoff.'
          : language === 'bn'
          ? 'কাটঅফের পরে অ্যাডমিনদের রিকোয়েস্ট পাঠাতে হবে।'
          : 'After the cutoff, admins now send requests.',
        language === 'bn' ? 'সেভ হয়েছে' : 'Saved'
      );
    } catch (err: any) {
      setAdminsAfterCutoff(!next);
      toast.error(err?.message || 'Failed to save', 'Error');
    } finally {
      setSavingAdmins(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch('/api/settings/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ordersEnabled,
          dailyCutoffTime,
          cutoffEnabled,
          noticeMessageBn,
        }),
      });

      const json = await res.json().catch(() => ({}));
      if (res.ok && json.success && json.data) {
        loadedRef.current = {
          ordersEnabled: Boolean(json.data.ordersEnabled),
          dailyCutoffTime: json.data.dailyCutoffTime || dailyCutoffTime,
          cutoffEnabled: Boolean(json.data.cutoffEnabled),
          noticeMessageBn: json.data.noticeMessageBn || noticeMessageBn,
        };
        setIsOrderAllowedNow(Boolean(json.data.isOrderAllowedNow));
        setEvaluation(json.data.evaluation);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new Event('orderControlUpdated'));
        }
        toast.success(
          !json.data.isOrderAllowedNow
            ? (language === 'bn'
                ? 'অর্ডার সময়সীমা বন্ধ হয়েছে এবং টেলিগ্রাম গ্রুপে আজকের অর্ডার টেবিল ইমেজ পাঠানো হয়েছে!'
                : 'Orders closed & Telegram group report with Order Table PNG triggered!')
            : (language === 'bn'
                ? 'অর্ডার কন্ট্রোল ও সময়সীমা সফলভাবে ডাটাবেজে সংরক্ষিত হয়েছে!'
                : 'Order cutoff settings saved to database successfully!'),
          'Settings Saved ⏱️'
        );
      } else {
        toast.error(json.error || 'Failed to save settings', 'Error');
      }
    } catch (err: any) {
      toast.error(err.message || 'Error saving settings', 'Failed');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="p-5 sm:p-6 rounded-3xl bg-slate-900 border border-emerald-800/60 shadow-xl space-y-6">
      
      {/* Title & Live Status Indicator */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-emerald-900/50">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-2xl bg-amber-500/20 text-amber-400 border border-amber-500/30">
            <Clock className="w-6 h-6" />
          </div>
          <div>
            <h3 className="text-base sm:text-lg font-bold text-white font-serif flex items-center gap-2">
              <span>{language === 'bn' ? 'অর্ডার কন্ট্রোল ও দৈনিক সময়সীমা (Daily Cutoff)' : 'Order System & Daily Cutoff Control'}</span>
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-sans font-bold">
                Dynamic MongoDB
              </span>
            </h3>
            <p className="text-xs text-slate-400">
              {language === 'bn' 
                ? 'অর্ডার চালু/বন্ধ রাখা এবং প্রতিদিন নির্দিষ্ট সময় (যেমন সকাল ৯:২০) পর্যন্ত অর্ডার নিয়ন্ত্রণ করুন'
                : 'Toggle global order intake and enforce daily cutoff timing (e.g., 09:20 AM)'}
            </p>
          </div>
        </div>

        {/* Live Status Badge */}
        <div className={`px-4 py-2 rounded-2xl border text-xs font-bold flex items-center gap-2 shrink-0 ${
          isOrderAllowedNow
            ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30 shadow-lg shadow-emerald-950/40'
            : 'bg-rose-500/10 text-rose-300 border-rose-500/30 shadow-lg shadow-rose-950/40'
        }`}>
          {isOrderAllowedNow ? (
            <>
              <div className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-ping" />
              <span>{language === 'bn' ? '🟢 মেম্বার অর্ডার সক্রিয় (Orders OPEN)' : '🟢 Orders OPEN for Members'}</span>
            </>
          ) : (
            <>
              <Lock className="w-4 h-4 text-rose-400" />
              <span>{language === 'bn' ? '🔴 অর্ডার নিষ্ক্রিয় / সময় শেষ (Orders CLOSED)' : '🔴 Orders CLOSED'}</span>
            </>
          )}
        </div>
      </div>

      {/* Main Settings Form */}
      <form onSubmit={handleSave} className="space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          
          {/* 1. Global Order Master Switch */}
          <div className="p-4 rounded-2xl bg-slate-950/60 border border-slate-800 space-y-3">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-slate-200 uppercase tracking-wider flex items-center gap-2">
                <Power className="w-4 h-4 text-emerald-400" />
                <span>{language === 'bn' ? '১. অর্ডার পাওয়ার সুইচ (Master Switch)' : '1. Master Order Switch'}</span>
              </label>
              <button
                type="button"
                onClick={() => setOrdersEnabled(!ordersEnabled)}
                className={`relative inline-flex h-6 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                  ordersEnabled ? 'bg-emerald-600' : 'bg-slate-700'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-lg ring-0 transition duration-200 ease-in-out ${
                    ordersEnabled ? 'translate-x-6' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              {ordersEnabled
                ? (language === 'bn' ? '✓ খাবার অর্ডার গ্রহণ চালু আছে।' : '✓ Order placement is globally enabled.')
                : (language === 'bn' ? '⚠️ খাবার অর্ডার সাময়িকভাবে বন্ধ আছে (কোনো সাধারণ ইউজার অর্ডার করতে পারবে না)।' : '⚠️ Order intake is halted.')}
            </p>
          </div>

          {/* 2. Daily Cutoff Time Setting */}
          <div className="p-4 rounded-2xl bg-slate-950/60 border border-slate-800 space-y-3">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-slate-200 uppercase tracking-wider flex items-center gap-2">
                <Clock className="w-4 h-4 text-amber-400" />
                <span>{language === 'bn' ? '২. দৈনিক অর্ডার শেষ সময় (Cutoff Time)' : '2. Daily Cutoff Time'}</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer text-xs">
                <input
                  type="checkbox"
                  checked={cutoffEnabled}
                  onChange={(e) => setCutoffEnabled(e.target.checked)}
                  className="w-4 h-4 rounded text-emerald-500 bg-slate-900 border-slate-700"
                />
                <span className="text-slate-300 font-semibold">{language === 'bn' ? 'সময়সীমা কার্যকর' : 'Enforce Cutoff'}</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <LuxuryTimePicker
                value={dailyCutoffTime}
                onChange={setDailyCutoffTime}
                disabled={!cutoffEnabled}
              />
              <span className="text-xs text-slate-400 font-medium">
                {language === 'bn' 
                  ? `(প্রতিদিন এই সময়ের পর সাধারণ ব্যবহারকারীদের অর্ডার বাটন নিষ্ক্রিয় হবে)`
                  : `(Orders automatically close after this time daily)`}
              </span>
            </div>
          </div>
        </div>

        {/* Super admin: may admins order after the cutoff? */}
        {isSuperAdmin && (
          <div className="p-4 rounded-2xl bg-slate-950/60 border border-amber-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <ShieldCheck className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
              <div>
                <p className="text-xs font-bold text-slate-200 uppercase tracking-wider">
                  {language === 'bn' ? 'কাটঅফের পরে অ্যাডমিনদের অর্ডার' : 'Admins ordering after the cutoff'}
                </p>
                <p className="text-[11px] text-slate-400 mt-1 leading-relaxed">
                  {adminsAfterCutoff
                    ? language === 'bn'
                      ? 'চালু: অ্যাডমিনরা কাটঅফের পরেও আগের মতো সরাসরি অর্ডার করতে পারবেন।'
                      : 'On: admins order directly after the cutoff, as before.'
                    : language === 'bn'
                    ? 'বন্ধ: কাটঅফের পরে শুধু সুপার অ্যাডমিন অর্ডার করতে পারবেন; অ্যাডমিন ও মেম্বাররা রিকোয়েস্ট পাঠাবেন।'
                    : 'Off: after the cutoff only the super admin orders; admins and members send a request for approval.'}
                </p>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={adminsAfterCutoff}
              disabled={savingAdmins || loading}
              onClick={toggleAdminsAfterCutoff}
              className={`relative shrink-0 w-12 h-7 rounded-full transition-colors duration-300 disabled:opacity-60 ${adminsAfterCutoff ? 'bg-emerald-500' : 'bg-slate-700'}`}
            >
              <span
                className={`absolute top-1 left-1 w-5 h-5 rounded-full bg-white shadow transition-transform duration-300 ${adminsAfterCutoff ? 'translate-x-5' : ''}`}
              />
            </button>
          </div>
        )}

        {/* 3. Notice Message to Users */}
        <div className="p-4 rounded-2xl bg-slate-950/60 border border-slate-800 space-y-2">
          <label className="text-xs font-bold text-slate-200 uppercase tracking-wider flex items-center gap-2">
            <Bell className="w-4 h-4 text-emerald-400" />
            <span>{language === 'bn' ? '৩. মেম্বারদের জন্য নোটিশ বার্তা (Notice to Members)' : '3. Notice Message for Members'}</span>
          </label>
          <input
            type="text"
            value={noticeMessageBn}
            onChange={(e) => setNoticeMessageBn(e.target.value)}
            placeholder="প্রতিদিন সকাল ৯:২০ এর মধ্যে খাবার অর্ডার করুন।"
            className="w-full px-4 py-2.5 bg-slate-900 border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-amber-400"
          />
        </div>

        {/* Evaluation Summary Box */}
        {evaluation && (
          <div className={`p-4 rounded-2xl border text-xs flex items-center justify-between gap-3 ${
            evaluation.allowed
              ? 'bg-emerald-950/30 border-emerald-800 text-emerald-300'
              : 'bg-rose-950/30 border-rose-800 text-rose-300'
          }`}>
            <div className="flex items-center gap-2.5">
              {evaluation.allowed ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
              ) : (
                <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0" />
              )}
              <div>
                <p className="font-bold">
                  {language === 'bn' ? evaluation.messageBn : evaluation.messageEn}
                </p>
                <p className="text-[11px] text-slate-400 font-mono mt-0.5">
                  {evaluation.cutoffTime ? `Current Cutoff: ${evaluation.cutoffTime}` : ''}
                  {evaluation.remainingMinutes > 0 ? ` • Remaining: ${evaluation.remainingMinutes} minutes` : ''}
                </p>
              </div>
            </div>

            <span className="text-[10px] font-mono font-bold px-2.5 py-1 rounded-xl bg-slate-900 border border-slate-800 shrink-0">
              Bangladesh Time (GMT+6)
            </span>
          </div>
        )}

        {/* Save Button */}
        <div className="flex items-center justify-end">
          <button
            type="submit"
            disabled={saving}
            className="px-6 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 via-emerald-500 to-amber-600 hover:from-emerald-500 hover:to-amber-500 text-slate-950 font-bold text-xs shadow-lg shadow-emerald-950/50 hover:scale-[1.02] active:scale-[0.98] transition-all flex items-center gap-2"
          >
            {saving ? (
              <>
                <div className="w-3.5 h-3.5 rounded-full border-2 border-slate-950 border-t-transparent animate-spin" />
                <span>Saving to Database...</span>
              </>
            ) : (
              <>
                <Save className="w-4 h-4" />
                <span>{language === 'bn' ? 'সেটিংস সেভ করুন (Save Settings)' : 'Save Settings to MongoDB'}</span>
              </>
            )}
          </button>
        </div>
      </form>
    </div>
  );
}
