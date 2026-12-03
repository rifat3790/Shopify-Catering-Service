'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from './AuthContext';
import { useLiveRefresh } from '@/lib/liveSync';
import OrderPopupStack from '@/components/OrderPopupStack';

export type NotificationType =
  | 'order_new'
  | 'order_updated'
  | 'order_deleted'
  | 'duty'
  | 'menu'
  | 'orders_open'
  | 'orders_closed';

export interface AppNotification {
  id: string;
  type: NotificationType;
  title: string;
  message: string;
  actorName: string;
  actorEmail: string;
  actorAvatar: string;
  orderNumber: string;
  itemsText: string;
  amount: number;
  link: string;
  targetName?: string;
  changes?: NotificationChange[];
  createdAt: string;
}

export interface NotificationChange {
  field: 'item' | 'items' | 'total' | 'paid' | 'payment' | 'status' | 'note' | 'name' | 'department' | 'wallet';
  label?: string;
  from: string;
  to: string;
}

interface NotificationContextValue {
  notifications: AppNotification[];
  unreadCount: number;
  loaded: boolean;
  isUnread: (n: AppNotification) => boolean;
  markAllRead: () => void;
  refresh: () => Promise<void>;
  removeAllLocal: () => void;
}

const NotificationContext = createContext<NotificationContextValue>({
  notifications: [],
  unreadCount: 0,
  loaded: false,
  isUnread: () => false,
  markAllRead: () => {},
  refresh: async () => {},
  removeAllLocal: () => {},
});

const MAX_POPUPS = 3;
const ts = (iso: string) => {
  const t = new Date(iso).getTime();
  return Number.isFinite(t) ? t : 0;
};

function readSeen(key: string): number | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? Number(raw) || 0 : null;
  } catch {
    return null;
  }
}
function writeSeen(key: string, value: number) {
  try {
    localStorage.setItem(key, String(value));
  } catch {}
}

/** Short two-note chime for a new order (silently skipped if the browser blocks audio). */
function playChime() {
  try {
    const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const now = ctx.currentTime;
    [880, 1318.5].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const start = now + i * 0.14;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.12, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.35);
      osc.connect(gain).connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.4);
    });
    setTimeout(() => ctx.close().catch(() => {}), 1000);
  } catch {}
}

export function NotificationProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const email = (user?.email || '').toLowerCase().trim();
  const seenKey = email ? `sc_notif_seen_${email}` : '';

  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [seenAt, setSeenAt] = useState(0);
  const [popups, setPopups] = useState<AppNotification[]>([]);

  // Newest notification already handled — anything newer is "just arrived" and may pop up
  const highWaterRef = useRef<number | null>(null);
  const userRef = useRef(user);
  userRef.current = user;

  // Reset everything when the signed-in account changes
  useEffect(() => {
    setNotifications([]);
    setLoaded(false);
    setPopups([]);
    highWaterRef.current = null;
    setSeenAt(seenKey ? readSeen(seenKey) ?? 0 : 0);
  }, [seenKey]);

  const isMine = useCallback(
    (n: AppNotification) => {
      const u = userRef.current;
      if (!u) return false;
      if (n.actorEmail && email && n.actorEmail.toLowerCase() === email) return true;
      const myNames = [u.name, u.displayName].filter(Boolean).map((s) => String(s).trim().toLowerCase());
      return !n.actorEmail && myNames.includes((n.actorName || '').trim().toLowerCase());
    },
    [email]
  );

  const refresh = useCallback(async () => {
    if (!email) return;
    try {
      const res = await fetch(`/api/notifications?limit=60&t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) return;
      const json = await res.json();
      if (!json?.success || !Array.isArray(json.data)) return;
      const list: AppNotification[] = json.data;
      const newest = list.reduce((m, n) => Math.max(m, ts(n.createdAt)), 0);

      if (highWaterRef.current === null) {
        // First load: no popups for history. First-ever visit starts with nothing unread.
        highWaterRef.current = newest;
        if (seenKey && readSeen(seenKey) === null) {
          writeSeen(seenKey, newest || Date.now());
          setSeenAt(newest || Date.now());
        }
      } else {
        const hw = highWaterRef.current;
        const fresh = list
          .filter((n) => ts(n.createdAt) > hw && n.type === 'order_new' && !isMine(n))
          .sort((a, b) => ts(a.createdAt) - ts(b.createdAt));
        if (newest > hw) highWaterRef.current = newest;
        if (fresh.length) {
          setPopups((prev) => {
            const known = new Set(prev.map((p) => p.id));
            const merged = [...prev, ...fresh.filter((n) => !known.has(n.id))];
            return merged.slice(-MAX_POPUPS);
          });
          if (typeof document !== 'undefined' && !document.hidden) playChime();
        }
      }
      setNotifications(list);
      setLoaded(true);
    } catch {
      // network hiccup — the next change event retries
    }
  }, [email, seenKey, isMine]);

  useEffect(() => {
    if (email) refresh();
  }, [email, refresh]);

  // Live: new notifications arrive the moment anyone places an order (no refresh needed)
  useLiveRefresh(['notifications'], refresh, { enabled: Boolean(email) });

  const isUnread = useCallback(
    (n: AppNotification) => ts(n.createdAt) > seenAt && !isMine(n),
    [seenAt, isMine]
  );

  const unreadCount = useMemo(() => notifications.filter(isUnread).length, [notifications, isUnread]);

  const markAllRead = useCallback(() => {
    if (!seenKey) return;
    const newest = notifications.reduce((m, n) => Math.max(m, ts(n.createdAt)), 0);
    const next = Math.max(newest, seenAt);
    if (next === seenAt) return;
    writeSeen(seenKey, next);
    setSeenAt(next);
  }, [seenKey, notifications, seenAt]);

  const removeAllLocal = useCallback(() => {
    setNotifications([]);
    setPopups([]);
  }, []);

  const dismissPopup = useCallback((id: string) => {
    setPopups((prev) => prev.filter((p) => p.id !== id));
  }, []);

  const value = useMemo(
    () => ({ notifications, unreadCount, loaded, isUnread, markAllRead, refresh, removeAllLocal }),
    [notifications, unreadCount, loaded, isUnread, markAllRead, refresh, removeAllLocal]
  );

  return (
    <NotificationContext.Provider value={value}>
      {children}
      {email && <OrderPopupStack popups={popups} onDismiss={dismissPopup} />}
    </NotificationContext.Provider>
  );
}

export const useNotifications = () => useContext(NotificationContext);
