'use client';

import { useEffect } from 'react';
import '@/lib/fetchRetry'; // installs GET retry before any page fetches
import { emitLiveChange } from '@/lib/liveSync';
import { LIVE_TOPICS, LiveTopic, LiveVersions } from '@/lib/liveTopics';

const VISIBLE_INTERVAL_MS = 10000;
const VISIBLE_JITTER_MS = 2000;
const POKE_CHANNEL = 'sc-live-sync-poke';

// Write requests that never change shared catering data (heartbeats, signalling, audit/push, scheduler pings)
const IGNORED_WRITE_PATHS = [
  /^\/api\/users\/presence/,
  /^\/api\/chat\//,
  /^\/api\/telegram\/automate/,
  /^\/api\/sync/,
  /^\/api\/audit\//,
  /^\/api\/push/,
];

/**
 * After any successful write to our own API, check the change feed right away (and nudge other tabs),
 * so the writer's other screens and tabs update instantly instead of waiting for the next poll.
 */
function installWriteInterceptor(onWrite: () => void) {
  const w = window as any;
  if (w.__scLiveFetchPatched) return;
  w.__scLiveFetchPatched = true;
  const originalFetch: typeof fetch = window.fetch.bind(window);

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const res = await originalFetch(input, init);
    try {
      const method = (
        init?.method || (typeof input === 'object' && 'method' in input ? (input as Request).method : 'GET')
      ).toUpperCase();
      if (method !== 'GET' && method !== 'HEAD' && res.ok) {
        const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
        const url = new URL(rawUrl, window.location.origin);
        if (
          url.origin === window.location.origin &&
          url.pathname.startsWith('/api/') &&
          !IGNORED_WRITE_PATHS.some((re) => re.test(url.pathname))
        ) {
          onWrite();
        }
      }
    } catch {}
    return res;
  };
}

/**
 * Watches the server change feed (/api/sync) and tells subscribed pages which data changed,
 * so every open screen updates without a manual refresh.
 * Polls only while the tab is visible; checks immediately on focus, reconnect, or after a local write.
 */
export default function LiveSyncPoller() {
  useEffect(() => {
    let known: LiveVersions | null = null;
    let inFlight = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    const schedule = (ms: number) => {
      if (timer) clearTimeout(timer);
      if (disposed) return;
      timer = setTimeout(check, ms);
    };

    const check = async () => {
      if (disposed) return;
      if (document.hidden || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
        timer = null; // resumes on visibilitychange / online
        return;
      }
      if (inFlight) return;
      inFlight = true;
      try {
        const res = await fetch(`/api/sync?t=${Date.now()}`, {
          cache: 'no-store',
          signal: AbortSignal.timeout(8000),
        });
        if (res.ok) {
          const json = await res.json();
          const versions: LiveVersions = (json && json.versions) || {};
          if (known) {
            const changed: LiveTopic[] = [];
            for (const t of LIVE_TOPICS) {
              if ((versions[t] || 0) > (known[t] || 0)) changed.push(t);
            }
            if (changed.length) emitLiveChange(changed);
          }
          // Keep the highest stamp seen so an out-of-date server instance can't trigger a false change
          const merged: LiveVersions = { ...(known || {}) };
          for (const t of LIVE_TOPICS) {
            const v = Math.max(versions[t] || 0, merged[t] || 0);
            if (v) merged[t] = v;
          }
          known = merged;
        }
      } catch {
        // network hiccup — try again on the next tick
      } finally {
        inFlight = false;
        schedule(VISIBLE_INTERVAL_MS + Math.floor(Math.random() * VISIBLE_JITTER_MS));
      }
    };

    const checkSoon = () => schedule(300);
    const onVisibility = () => {
      if (!document.hidden) checkSoon();
    };

    let pokeChannel: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        pokeChannel = new BroadcastChannel(POKE_CHANNEL);
        pokeChannel.onmessage = checkSoon; // another tab of this browser just saved something
      }
    } catch {
      pokeChannel = null;
    }

    installWriteInterceptor(() => {
      window.dispatchEvent(new Event('sc-live-sync-poke'));
    });
    const onLocalWrite = () => {
      checkSoon();
      try {
        pokeChannel?.postMessage(1);
      } catch {}
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', checkSoon);
    window.addEventListener('online', checkSoon);
    window.addEventListener('sc-live-sync-poke', onLocalWrite);
    check();

    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
      try {
        pokeChannel?.close();
      } catch {}
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', checkSoon);
      window.removeEventListener('online', checkSoon);
      window.removeEventListener('sc-live-sync-poke', onLocalWrite);
    };
  }, []);

  return null;
}
