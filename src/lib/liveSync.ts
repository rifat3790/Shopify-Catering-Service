'use client';

import { useEffect, useRef } from 'react';
import { LIVE_TOPICS, LiveTopic } from './liveTopics';

export type { LiveTopic };

/**
 * Client-side live update bus.
 *
 *  - <LiveSyncPoller /> watches /api/sync and calls emitLiveChange() when another user changes data.
 *  - notifyLiveChange() is called after this browser's own writes, so every open tab updates instantly.
 *  - useLiveRefresh() lets any page/component silently re-fetch when its topics change.
 */

type Listener = (topics: Set<LiveTopic>) => void;
const listeners = new Set<Listener>();

const CHANNEL_NAME = 'sc-live-sync';
let channel: BroadcastChannel | null = null;

function getChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return null;
  if (!channel) {
    try {
      channel = new BroadcastChannel(CHANNEL_NAME);
      channel.onmessage = (ev) => {
        const topics = Array.isArray(ev.data?.topics) ? (ev.data.topics as LiveTopic[]) : [];
        if (topics.length) emitLiveChange(topics);
      };
    } catch {
      channel = null;
    }
  }
  return channel;
}

/** Deliver a change to listeners in this tab. */
export function emitLiveChange(topics: LiveTopic[]) {
  const valid = new Set(topics.filter((t) => (LIVE_TOPICS as readonly string[]).includes(t)));
  if (valid.size === 0) return;
  listeners.forEach((fn) => {
    try {
      fn(valid);
    } catch (err) {
      console.warn('live listener error:', err);
    }
  });
}

/** Call after a successful write made in this browser: updates this tab and the other open tabs right away. */
export function notifyLiveChange(...topics: LiveTopic[]) {
  emitLiveChange(topics);
  try {
    getChannel()?.postMessage({ topics });
  } catch {}
  if (typeof window !== 'undefined') {
    // Ask the poller to check the server soon (keeps its baseline current)
    window.dispatchEvent(new Event('sc-live-sync-poke'));
  }
}

export function subscribeLiveChange(fn: Listener): () => void {
  getChannel();
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

interface LiveRefreshOptions {
  enabled?: boolean;
  /** Second refetch after a change so a request served by another server instance's short cache still settles on fresh data. */
  settleMs?: number;
}

/**
 * Silently re-runs `refetch` whenever one of `topics` changes (in this tab, another tab, or for another user).
 * Bursts are debounced and overlapping fetches are coalesced.
 */
export function useLiveRefresh(
  topics: LiveTopic[],
  refetch: () => unknown | Promise<unknown>,
  options: LiveRefreshOptions = {}
) {
  const { enabled = true, settleMs = 0 } = options;
  const refetchRef = useRef(refetch);
  refetchRef.current = refetch;
  const topicsKey = topics.slice().sort().join(',');

  useEffect(() => {
    if (!enabled || !topicsKey) return;
    const wanted = new Set(topicsKey.split(',') as LiveTopic[]);
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    let settleTimer: ReturnType<typeof setTimeout> | null = null;
    let running = false;
    let pending = false;
    let disposed = false;

    const run = async () => {
      if (disposed) return;
      if (running) {
        pending = true;
        return;
      }
      running = true;
      try {
        await refetchRef.current();
      } catch (err) {
        console.warn('live refetch failed:', err);
      } finally {
        running = false;
        if (pending && !disposed) {
          pending = false;
          run();
        }
      }
    };

    const unsubscribe = subscribeLiveChange((changed) => {
      let hit = false;
      changed.forEach((t) => {
        if (wanted.has(t)) hit = true;
      });
      if (!hit) return;
      if (debounceTimer) clearTimeout(debounceTimer);
      // Random stagger prevents all open user browsers from stampeding the API simultaneously
      const jitter = 250 + Math.floor(Math.random() * 450);
      debounceTimer = setTimeout(run, jitter);
      if (settleMs > 0) {
        if (settleTimer) clearTimeout(settleTimer);
        settleTimer = setTimeout(run, settleMs);
      }
    });

    return () => {
      disposed = true;
      unsubscribe();
      if (debounceTimer) clearTimeout(debounceTimer);
      if (settleTimer) clearTimeout(settleTimer);
    };
  }, [enabled, topicsKey, settleMs]);
}
