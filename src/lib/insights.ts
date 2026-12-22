/**
 * Personal spending insights for one member, computed from their orders.
 * Pure and client-safe: the API runs it on the server, tests can run it anywhere.
 */
import type { OrderData } from './types';

export interface InsightItem {
  name: string;
  quantity: number;
}

export interface FavoriteItem {
  name: string;
  quantity: number;
  orders: number;
  spent: number;
}

export interface MonthTotals {
  total: number;
  orders: number;
}

export interface PersonalInsights {
  month: string; // YYYY-MM (Bangladesh time)
  today: number; // day of month, 1-based
  daysInMonth: number;
  thisMonth: MonthTotals;
  /** Last month up to the same day of month: a fair comparison mid-month. */
  lastMonthToDate: MonthTotals;
  lastMonthFull: MonthTotals;
  /** Change vs last month to date, in percent; null when last month had no spending. */
  changePct: number | null;
  avgPerOrder: number;
  dailyThisMonth: number[];
  dailyLastMonth: number[];
  favorites: FavoriteItem[];
  lastOrder: { date: string; total: number; items: InsightItem[] } | null;
  lifetime: MonthTotals;
}

const BD_OFFSET_MS = 6 * 3600 * 1000;

/** Bangladesh calendar date (YYYY-MM-DD) of an instant. */
export function bdDate(ms: number): string {
  return new Date(ms + BD_OFFSET_MS).toISOString().slice(0, 10);
}

function orderDay(o: OrderData): string {
  const raw = (o as any).dateString as string | undefined;
  if (raw && /^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const ms = Date.parse(o.orderDate || o.createdAt || '');
  return Number.isFinite(ms) ? bdDate(ms) : '';
}

/** Base English name: "Singara (সিঙ্গারা)" -> "Singara". */
export function baseItemName(name: string): string {
  return (name || '').split('(')[0].trim();
}

/** Items of an order, from structured lines or the legacy "2x Porota + 1x Dal" text. */
export function orderItems(o: OrderData): InsightItem[] {
  if (o.items && o.items.length) {
    return o.items
      .filter((it) => it && it.name)
      .map((it) => ({ name: baseItemName(it.name), quantity: Math.max(1, Number(it.quantity) || 1) }));
  }
  return (o.itemsText || '')
    .split(/[+,]/)
    .map((seg) => seg.trim())
    .filter(Boolean)
    .map((seg) => {
      const m = seg.match(/^(\d+)\s*(?:[x×]|ta)\s*(.+)$/i);
      return { name: baseItemName(m ? m[2] : seg), quantity: m ? Math.max(1, Number(m[1])) : 1 };
    })
    .filter((it) => it.name);
}

function daysIn(year: number, month1: number): number {
  return new Date(Date.UTC(year, month1, 0)).getUTCDate();
}

export function computeInsights(orders: OrderData[], nowMs: number = Date.now()): PersonalInsights {
  const todayStr = bdDate(nowMs);
  const year = Number(todayStr.slice(0, 4));
  const month1 = Number(todayStr.slice(5, 7));
  const today = Number(todayStr.slice(8, 10));
  const month = todayStr.slice(0, 7);
  const prevYear = month1 === 1 ? year - 1 : year;
  const prevMonth1 = month1 === 1 ? 12 : month1 - 1;
  const prevMonth = `${prevYear}-${String(prevMonth1).padStart(2, '0')}`;
  const daysInMonth = daysIn(year, month1);
  const daysInPrev = daysIn(prevYear, prevMonth1);

  const dailyThisMonth = new Array(daysInMonth).fill(0);
  const dailyLastMonth = new Array(daysInPrev).fill(0);
  const thisMonth: MonthTotals = { total: 0, orders: 0 };
  const lastMonthToDate: MonthTotals = { total: 0, orders: 0 };
  const lastMonthFull: MonthTotals = { total: 0, orders: 0 };
  const lifetime: MonthTotals = { total: 0, orders: 0 };
  const favMap = new Map<string, FavoriteItem>();
  let lastOrder: PersonalInsights['lastOrder'] = null;
  let lastOrderKey = '';

  for (const o of orders) {
    if (!o || o.status === 'Cancelled') continue;
    const day = orderDay(o);
    if (!day) continue;
    const total = Number(o.totalBill) || 0;
    const items = orderItems(o);
    lifetime.total += total;
    lifetime.orders += 1;

    const ym = day.slice(0, 7);
    const dom = Number(day.slice(8, 10));
    if (ym === month) {
      thisMonth.total += total;
      thisMonth.orders += 1;
      dailyThisMonth[dom - 1] += total;
    } else if (ym === prevMonth) {
      lastMonthFull.total += total;
      lastMonthFull.orders += 1;
      dailyLastMonth[dom - 1] += total;
      if (dom <= today) {
        lastMonthToDate.total += total;
        lastMonthToDate.orders += 1;
      }
    }

    // Favourites over the last ~90 days, so they reflect current taste
    if (nowMs - Date.parse(`${day}T00:00:00+06:00`) <= 90 * 86400000) {
      const lineTotal = items.reduce((s, it) => s + it.quantity, 0) || 1;
      for (const it of items) {
        const key = it.name.toLowerCase();
        const fav = favMap.get(key) || { name: it.name, quantity: 0, orders: 0, spent: 0 };
        fav.quantity += it.quantity;
        fav.orders += 1;
        fav.spent += (total * it.quantity) / lineTotal;
        favMap.set(key, fav);
      }
    }

    const sortKey = `${day}|${o.createdAt || o.orderDate || ''}`;
    if (items.length && sortKey > lastOrderKey) {
      lastOrderKey = sortKey;
      lastOrder = { date: day, total, items };
    }
  }

  const favorites = Array.from(favMap.values())
    .sort((a, b) => b.quantity - a.quantity || b.orders - a.orders)
    .slice(0, 4)
    .map((f) => ({ ...f, spent: Math.round(f.spent) }));

  const changePct =
    lastMonthToDate.total > 0
      ? Math.round(((thisMonth.total - lastMonthToDate.total) / lastMonthToDate.total) * 100)
      : null;

  return {
    month,
    today,
    daysInMonth,
    thisMonth,
    lastMonthToDate,
    lastMonthFull,
    changePct,
    avgPerOrder: thisMonth.orders ? Math.round(thisMonth.total / thisMonth.orders) : 0,
    dailyThisMonth,
    dailyLastMonth,
    favorites,
    lastOrder,
    lifetime,
  };
}
