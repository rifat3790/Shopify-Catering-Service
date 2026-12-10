/**
 * Ultra-fast In-Memory + SessionStorage Client Cache for Stale-While-Revalidate (SWR)
 * Allows Next.js pages to render instantly (0ms) from local cache,
 * while revalidating dynamically in the background without blocking the UI.
 */

interface CacheEntry<T> {
  data: T;
  timestamp: number;
}

const memoryCache = new Map<string, CacheEntry<any>>();

const PERSIST_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export function getClientCache<T = any>(key: string, maxAgeMs = PERSIST_MAX_AGE_MS): T | null {
  if (typeof window === 'undefined') return null;

  // 1. Check in-memory Map (0ms lookup)
  const mem = memoryCache.get(key);
  if (mem && (Date.now() - mem.timestamp < maxAgeMs)) {
    return mem.data as T;
  }

  // 2. Check sessionStorage for fast tab state
  try {
    const raw = sessionStorage.getItem(`sc_cache_${key}`);
    if (raw) {
      const parsed = JSON.parse(raw) as CacheEntry<T>;
      if (parsed && (Date.now() - parsed.timestamp < maxAgeMs)) {
        memoryCache.set(key, parsed);
        return parsed.data;
      }
    }
  } catch {
    // sessionStorage unavailable
  }

  // 3. Check durable localStorage snapshot so browser reloads still render instantly without blank states
  try {
    const rawPersist = localStorage.getItem(`sc_persist_${key}`);
    if (rawPersist) {
      const parsed = JSON.parse(rawPersist) as CacheEntry<T>;
      if (parsed && (Date.now() - parsed.timestamp < maxAgeMs)) {
        memoryCache.set(key, parsed);
        return parsed.data;
      }
    }
  } catch {
    // localStorage unavailable
  }

  return null;
}

export function setClientCache<T = any>(key: string, data: T): void {
  if (typeof window === 'undefined') return;

  const entry: CacheEntry<T> = { data, timestamp: Date.now() };
  memoryCache.set(key, entry);
  const serialized = JSON.stringify(entry);
  if (serialized.length > 1_800_000) return;

  try {
    sessionStorage.setItem(`sc_cache_${key}`, serialized);
  } catch {
    // quota exceeded or disabled
  }

  try {
    localStorage.setItem(`sc_persist_${key}`, serialized);
  } catch {
    // quota exceeded or disabled
  }
}

export function clearClientCache(key?: string): void {
  if (typeof window === 'undefined') return;

  if (key) {
    memoryCache.delete(key);
    try {
      sessionStorage.removeItem(`sc_cache_${key}`);
      localStorage.removeItem(`sc_persist_${key}`);
    } catch {}
  } else {
    memoryCache.clear();
    try {
      const keysToRemove: string[] = [];
      for (let i = 0; i < sessionStorage.length; i++) {
        const k = sessionStorage.key(i);
        if (k && k.startsWith('sc_cache_')) keysToRemove.push(k);
      }
      keysToRemove.forEach(k => sessionStorage.removeItem(k));

      const persistToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith('sc_persist_')) persistToRemove.push(k);
      }
      persistToRemove.forEach(k => localStorage.removeItem(k));
    } catch {}
  }
}
