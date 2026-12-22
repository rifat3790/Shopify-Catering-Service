'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { TrendingUp, TrendingDown, Minus, Sparkles, RotateCcw, Heart, Receipt, CalendarDays } from 'lucide-react';
import { useLanguage } from '@/context/LanguageContext';
import { useLiveRefresh } from '@/lib/liveSync';
import { getClientCache, setClientCache } from '@/lib/clientCache';
import type { PersonalInsights } from '@/lib/insights';
import { Skeleton } from '@/components/Skeleton';

interface Props {
  /** Opens the order form with these quantities (item name -> qty). */
  onReorder?: (quantities: Record<string, number>) => void;
}

const CACHE_KEY = 'my_insights_v1';
const money = (n: number) => `৳${Math.round(n).toLocaleString('en-US')}`;

/** Smooth cumulative spend line for this month vs last month (dashed). */
function SpendChart({ data, bn }: { data: PersonalInsights; bn: boolean }) {
  const W = 320;
  const H = 96;
  const cum = (arr: number[], upto: number) => {
    const out: number[] = [];
    let s = 0;
    for (let i = 0; i < upto; i++) {
      s += arr[i] || 0;
      out.push(s);
    }
    return out;
  };
  const days = Math.max(data.daysInMonth, data.dailyLastMonth.length);
  const now = cum(data.dailyThisMonth, data.today);
  const prev = cum(data.dailyLastMonth, data.dailyLastMonth.length);
  const max = Math.max(1, ...now, ...prev);
  const x = (i: number) => (days <= 1 ? 0 : (i / (days - 1)) * W);
  const y = (v: number) => H - 6 - (v / max) * (H - 14);
  const path = (pts: number[]) => pts.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const nowPath = path(now);
  const area = now.length ? `${nowPath} L${x(now.length - 1).toFixed(1)},${H} L0,${H} Z` : '';
  const lastX = now.length ? x(now.length - 1) : 0;
  const lastY = now.length ? y(now[now.length - 1]) : H;

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-24 overflow-visible" role="img"
        aria-label={bn ? 'এই মাস বনাম গত মাসের খরচ' : 'Spending this month vs last month'}>
        <defs>
          <linearGradient id="pi-area" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--theme-primary)" stopOpacity="0.32" />
            <stop offset="100%" stopColor="var(--theme-primary)" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="pi-line" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="var(--theme-primary)" />
            <stop offset="100%" stopColor="var(--theme-accent)" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75].map((g) => (
          <line key={g} x1="0" x2={W} y1={H * g} y2={H * g} stroke="currentColor" strokeOpacity="0.07" strokeDasharray="2 4" />
        ))}
        {prev.length > 1 && (
          <path d={path(prev)} fill="none" stroke="currentColor" strokeOpacity="0.3" strokeWidth="1.5" strokeDasharray="4 4" />
        )}
        {area && <path d={area} fill="url(#pi-area)" />}
        {now.length > 0 && <path d={nowPath} fill="none" stroke="url(#pi-line)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />}
        {now.length > 0 && (
          <>
            <circle cx={lastX} cy={lastY} r="6" fill="var(--theme-primary)" opacity="0.2" />
            <circle cx={lastX} cy={lastY} r="3.2" fill="var(--theme-primary)" />
          </>
        )}
      </svg>
      <div className="flex items-center gap-4 mt-1.5 text-[10px] text-slate-500 dark:text-slate-400">
        <span className="flex items-center gap-1.5">
          <span className="w-3 h-[3px] rounded-full" style={{ backgroundImage: 'linear-gradient(90deg, var(--theme-primary), var(--theme-accent))' }} />
          {bn ? 'এই মাস' : 'This month'}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-3 border-t border-dashed border-slate-400" />
          {bn ? 'গত মাস' : 'Last month'}
        </span>
      </div>
    </div>
  );
}

export default function PersonalInsightsCard({ onReorder }: Props) {
  const { language } = useLanguage();
  const bn = language === 'bn';
  const [data, setData] = useState<PersonalInsights | null>(() => getClientCache<PersonalInsights>(CACHE_KEY));
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/me/insights?t=${Date.now()}`, { cache: 'no-store' });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.success) {
        setData(json.data);
        setClientCache(CACHE_KEY, json.data);
        setFailed(false);
      } else if (!data) setFailed(true);
    } catch {
      if (!data) setFailed(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    load();
  }, [load]);
  useLiveRefresh(['orders'], load);

  const monthLabel = useMemo(() => {
    if (!data) return '';
    const [y, m] = data.month.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString(bn ? 'bn-BD' : 'en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  }, [data, bn]);

  if (!data) {
    if (failed) return null;
    return (
      <div className="rounded-3xl bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-emerald-900/60 p-5 sm:p-6 space-y-4">
        <Skeleton className="h-5 w-44" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-20 rounded-2xl" />)}
        </div>
        <Skeleton className="h-28 rounded-2xl" />
      </div>
    );
  }

  const change = data.changePct;
  const up = change !== null && change > 0;
  const down = change !== null && change < 0;
  const TrendIcon = up ? TrendingUp : down ? TrendingDown : Minus;
  const favMax = Math.max(1, ...data.favorites.map((f) => f.quantity));
  const last = data.lastOrder;
  const lastText = last ? last.items.map((it) => `${it.quantity}× ${it.name}`).join(' + ') : '';

  const handleReorder = () => {
    if (!last || !onReorder) return;
    const q: Record<string, number> = {};
    last.items.forEach((it) => {
      q[it.name] = (q[it.name] || 0) + it.quantity;
    });
    onReorder(q);
  };

  return (
    <section className="rounded-3xl bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-emerald-900/60 shadow-xl overflow-hidden">
      {/* Header */}
      <div className="px-5 sm:px-6 pt-5 pb-4 flex items-start justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-center">
            <Sparkles className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div>
            <h2 className="font-serif text-lg font-bold text-slate-900 dark:text-white leading-tight">
              {bn ? 'আমার খরচের হিসাব' : 'My Spending Insights'}
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1">
              <CalendarDays className="w-3 h-3" /> {monthLabel}
            </p>
          </div>
        </div>
        {last && onReorder && (
          <button
            onClick={handleReorder}
            className="group flex items-center gap-2 pl-3 pr-4 py-2 rounded-xl bg-gradient-to-r from-emerald-500 to-amber-500 text-white text-xs font-bold shadow-md hover:shadow-lg active:scale-[0.98] transition-all max-w-full"
            title={lastText}
          >
            <RotateCcw className="w-4 h-4 shrink-0 group-hover:-rotate-90 transition-transform duration-300" />
            <span className="truncate">{bn ? 'আগের অর্ডার আবার দিন' : 'Order again'}</span>
          </button>
        )}
      </div>

      {/* KPIs */}
      <div className="px-5 sm:px-6 grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl p-3.5 bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
          <p className="text-[10px] uppercase tracking-wider font-semibold text-slate-500 dark:text-slate-400">{bn ? 'এই মাসে খরচ' : 'Spent this month'}</p>
          <p className="mt-1 text-2xl font-bold font-mono text-emerald-600 dark:text-emerald-400">{money(data.thisMonth.total)}</p>
          <p className="text-[10px] text-slate-500 dark:text-slate-400">{bn ? `${data.thisMonth.orders}টি অর্ডার` : `${data.thisMonth.orders} orders`}</p>
        </div>
        <div className="rounded-2xl p-3.5 bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
          <p className="text-[10px] uppercase tracking-wider font-semibold text-slate-500 dark:text-slate-400">{bn ? 'গত মাসের তুলনায়' : 'Vs last month'}</p>
          <p className={`mt-1 text-2xl font-bold font-mono flex items-center gap-1.5 ${up ? 'text-rose-600 dark:text-rose-400' : down ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-700 dark:text-slate-300'}`}>
            <TrendIcon className="w-5 h-5" />
            {change === null ? '—' : `${change > 0 ? '+' : ''}${change}%`}
          </p>
          <p className="text-[10px] text-slate-500 dark:text-slate-400">
            {bn ? `গত মাসে এই সময়ে ${money(data.lastMonthToDate.total)}` : `${money(data.lastMonthToDate.total)} by this day last month`}
          </p>
        </div>
        <div className="rounded-2xl p-3.5 bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
          <p className="text-[10px] uppercase tracking-wider font-semibold text-slate-500 dark:text-slate-400">{bn ? 'গড় প্রতি অর্ডার' : 'Avg per order'}</p>
          <p className="mt-1 text-2xl font-bold font-mono text-amber-600 dark:text-amber-400">{money(data.avgPerOrder)}</p>
          <p className="text-[10px] text-slate-500 dark:text-slate-400">{bn ? `গত মাসে মোট ${money(data.lastMonthFull.total)}` : `Last month total ${money(data.lastMonthFull.total)}`}</p>
        </div>
        <div className="rounded-2xl p-3.5 bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
          <p className="text-[10px] uppercase tracking-wider font-semibold text-slate-500 dark:text-slate-400">{bn ? 'সর্বমোট' : 'Lifetime'}</p>
          <p className="mt-1 text-2xl font-bold font-mono text-slate-800 dark:text-slate-100">{money(data.lifetime.total)}</p>
          <p className="text-[10px] text-slate-500 dark:text-slate-400">{bn ? `${data.lifetime.orders}টি অর্ডার` : `${data.lifetime.orders} orders`}</p>
        </div>
      </div>

      {/* Chart + favourites */}
      <div className="p-5 sm:p-6 grid grid-cols-1 lg:grid-cols-5 gap-4">
        <div className="lg:col-span-3 rounded-2xl p-4 bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300">
          <p className="text-xs font-semibold text-slate-700 dark:text-slate-200 mb-2 flex items-center gap-1.5">
            <Receipt className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            {bn ? 'মাসজুড়ে মোট খরচ' : 'Running total this month'}
          </p>
          <SpendChart data={data} bn={bn} />
        </div>

        <div className="lg:col-span-2 rounded-2xl p-4 bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
          <p className="text-xs font-semibold text-slate-700 dark:text-slate-200 mb-3 flex items-center gap-1.5">
            <Heart className="w-3.5 h-3.5 text-rose-500" />
            {bn ? 'প্রিয় খাবার (৯০ দিন)' : 'Favourite items (90 days)'}
          </p>
          {data.favorites.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">{bn ? 'এখনো কোনো অর্ডার নেই।' : 'No orders yet.'}</p>
          ) : (
            <ul className="space-y-2.5">
              {data.favorites.map((f, i) => (
                <li key={f.name}>
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                      {i === 0 ? '👑 ' : ''}{f.name}
                    </span>
                    <span className="font-mono text-slate-500 dark:text-slate-400 shrink-0">
                      {f.quantity} {bn ? 'পিস' : 'pcs'} · {money(f.spent)}
                    </span>
                  </div>
                  <div className="mt-1 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full transition-[width] duration-700"
                      style={{ width: `${(f.quantity / favMax) * 100}%`, backgroundImage: 'linear-gradient(90deg, var(--theme-primary), var(--theme-accent))' }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
          {last && (
            <p className="mt-4 text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              {bn ? 'শেষ অর্ডার' : 'Last order'} ({last.date}): <span className="text-slate-700 dark:text-slate-200 font-medium">{lastText}</span>
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
