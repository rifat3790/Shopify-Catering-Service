import { connectToDatabase } from './mongodb';
import Setting from './models/Setting';
import { fbGetSetting, fbSetSetting } from './firebaseDb';
import { LIVE_TOPICS, LiveTopic, LiveVersions } from './liveTopics';

export type { LiveTopic, LiveVersions };

/**
 * Server-side change feed for live (no-refresh) updates.
 *
 * Every mutating API route calls markChanged('orders', ...) after a successful write.
 * Each topic keeps a version stamp in one small MongoDB document; clients poll /api/sync
 * and silently re-fetch only the topics whose stamp changed.
 */

const DOC_KEY = 'live_sync_versions';
const VERSIONS_CACHE_MS = 1000;

// Fallback for when MongoDB is unreachable (single instance / local dev)
const g = globalThis as unknown as {
  __liveSyncMem?: LiveVersions;
  __liveSyncReadCache?: { value: LiveVersions; expiresAt: number } | null;
  __liveSyncInFlight?: Promise<LiveVersions> | null;
};
const memVersions: LiveVersions = g.__liveSyncMem || (g.__liveSyncMem = {});

/** Records that data for the given topics changed. Never throws — a write must not fail because of this. */
export async function markChanged(...topics: LiveTopic[]): Promise<void> {
  const unique = Array.from(new Set(topics)).filter((t) => (LIVE_TOPICS as readonly string[]).includes(t));
  if (unique.length === 0) return;

  g.__liveSyncReadCache = null;

  // Monotonic stamp: never goes backwards even if two instances race
  const stamp = Date.now();
  const $max: Record<string, number> = {};
  for (const t of unique) {
    memVersions[t] = Math.max(stamp, (memVersions[t] || 0) + 1);
    $max[`value.${t}`] = memVersions[t]!;
  }

  try {
    const conn = await connectToDatabase();
    if (conn && Setting) {
      await Setting.updateOne({ key: DOC_KEY }, { $max }, { upsert: true });
      return;
    }
  } catch (err) {
    console.warn('markChanged Mongo failed, mirroring to Firebase:', err);
  }

  // Fallback to Firebase Firestore when MongoDB is unavailable
  const current = (await fbGetSetting<LiveVersions>(DOC_KEY).catch(() => null)) || {};
  const next: LiveVersions = { ...current };
  for (const t of LIVE_TOPICS) {
    const v = Math.max(Number(current[t]) || 0, memVersions[t] || 0);
    if (v) next[t] = v;
  }
  fbSetSetting(DOC_KEY, next).catch(() => {});
}

async function fetchVersionsFresh(): Promise<LiveVersions> {
  try {
    const conn = await connectToDatabase();
    if (conn && Setting) {
      const doc: any = await Setting.findOne({ key: DOC_KEY }, { value: 1 }).lean();
      const value: LiveVersions = (doc && doc.value) || {};
      const out: LiveVersions = {};
      for (const t of LIVE_TOPICS) {
        const v = Math.max(Number(value[t]) || 0, memVersions[t] || 0);
        if (v) out[t] = v;
      }
      g.__liveSyncReadCache = { value: out, expiresAt: Date.now() + VERSIONS_CACHE_MS };
      return out;
    }
  } catch (err) {
    console.warn('getVersions fallback:', err);
  }

  const fbVal = (await fbGetSetting<LiveVersions>(DOC_KEY).catch(() => null)) || {};
  const out: LiveVersions = {};
  for (const t of LIVE_TOPICS) {
    const v = Math.max(Number(fbVal[t]) || 0, memVersions[t] || 0);
    if (v) out[t] = v;
  }
  g.__liveSyncReadCache = { value: out, expiresAt: Date.now() + VERSIONS_CACHE_MS };
  return out;
}

/** Current version stamps for every topic (coalesced & 1s cached per lambda to absorb polling bursts). */
export async function getVersions(): Promise<LiveVersions> {
  const cached = g.__liveSyncReadCache;
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }
  if (!g.__liveSyncInFlight) {
    g.__liveSyncInFlight = fetchVersionsFresh().finally(() => {
      g.__liveSyncInFlight = null;
    });
  }
  return g.__liveSyncInFlight;
}
