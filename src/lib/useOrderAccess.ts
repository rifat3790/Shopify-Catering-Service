'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { useLiveRefresh } from '@/lib/liveSync';
import { getClientCache, setClientCache } from '@/lib/clientCache';
import { evaluateOrderAccess, bdTodayStr, type OrderControlData, type HolidayInfo } from '@/lib/orderRules';

interface OrderControlSnapshot extends OrderControlData {
  holidayToday?: HolidayInfo | null;
  serverTime?: number;
}

const CACHE_KEY = 'order_control_v2';

/**
 * Who may order right now, for the signed-in member: `allowed` (order directly), `canRequest` (send an
 * order request to the super admin), or neither (holiday). Decided in the browser from the saved order
 * settings + the live clock, so the button flips exactly at the cutoff minute and never flashes "open"
 * after a refresh. `ready` is false until the settings are known (keep order buttons disabled then).
 */
export function useOrderAccess() {
  const { user } = useAuth();
  const [control, setControl] = useState<OrderControlSnapshot | null>(() => getClientCache<OrderControlSnapshot>(CACHE_KEY));
  const [offset, setOffset] = useState(0); // server clock - local clock
  const [now, setNow] = useState(() => Date.now());

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`/api/settings/orders?t=${Date.now()}`, { cache: 'no-store' });
      const json = await res.json().catch(() => null);
      if (json?.success && json.data) {
        const snap: OrderControlSnapshot = {
          ordersEnabled: json.data.ordersEnabled !== false,
          adminsCanOrderAfterCutoff: Boolean(json.data.adminsCanOrderAfterCutoff),
          dailyCutoffTime: json.data.dailyCutoffTime || '09:20',
          cutoffEnabled: json.data.cutoffEnabled !== false,
          noticeMessageBn: json.data.noticeMessageBn,
          noticeMessageEn: json.data.noticeMessageEn,
          holidayToday: json.data.holidayToday || null,
          serverTime: json.data.serverTime,
        };
        setControl(snap);
        setClientCache(CACHE_KEY, snap);
        if (json.data.serverTime) setOffset(json.data.serverTime - Date.now());
      }
    } catch {
      // keep the last known settings
    }
  }, []);

  useEffect(() => {
    refresh();
    const tick = setInterval(() => setNow(Date.now()), 5000); // flip right at the cutoff minute
    const onUpdate = () => refresh();
    const onVisible = () => document.visibilityState === 'visible' && refresh();
    window.addEventListener('orderControlUpdated', onUpdate);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(tick);
      window.removeEventListener('orderControlUpdated', onUpdate);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refresh]);
  useLiveRefresh(['settings', 'duty'], refresh);

  return useMemo(() => {
    const serverNow = now + offset;
    if (!control || !user) {
      return { ready: false, allowed: false, canRequest: false, override: false, holiday: false, evaluation: null as any, control };
    }
    // A cached holiday only applies on its own day
    const today = bdTodayStr();
    const holiday = control.holidayToday && control.holidayToday.date === today ? control.holidayToday : null;
    const a = evaluateOrderAccess(control, user.role, holiday, serverNow);
    return { ready: true, ...a, holiday: a.evaluation.reason === 'holiday', control };
  }, [control, user, now, offset]);
}
