'use client';

/**
 * Retries our own read requests (GET /api/...) when the server briefly can't reach the database.
 *
 * The API answers 5xx instead of an empty list when MongoDB hiccups, so pages keep what they show.
 * Retrying here means a short blip is usually invisible: the page simply gets the data a moment later.
 * Only idempotent GET/HEAD requests are retried; writes are never repeated.
 */

const RETRY_DELAYS_MS = [600, 1500];
const RETRY_STATUSES = new Set([500, 502, 503, 504]);
// Polled endpoints that already re-run on their own schedule
const SKIP_PATHS = [/^\/api\/sync/, /^\/api\/users\/presence/, /^\/api\/telegram\/automate/];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function installFetchRetry() {
  if (typeof window === 'undefined') return;
  const w = window as any;
  if (w.__scFetchRetryInstalled) return;
  w.__scFetchRetryInstalled = true;

  const baseFetch: typeof fetch = window.fetch.bind(window);

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    let retryable = false;
    try {
      const method = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
      const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const url = new URL(rawUrl, window.location.origin);
      retryable =
        (method === 'GET' || method === 'HEAD') &&
        url.origin === window.location.origin &&
        url.pathname.startsWith('/api/') &&
        !SKIP_PATHS.some((re) => re.test(url.pathname));
    } catch {
      retryable = false;
    }
    if (!retryable) return baseFetch(input, init);

    for (let attempt = 0; ; attempt++) {
      const req = input instanceof Request ? input.clone() : input;
      try {
        const res = await baseFetch(req, init);
        if (!RETRY_STATUSES.has(res.status) || attempt >= RETRY_DELAYS_MS.length) return res;
      } catch (err) {
        // Aborted by the caller (timeout / navigation): don't retry
        if ((err as any)?.name === 'AbortError' || init?.signal?.aborted) throw err;
        if (attempt >= RETRY_DELAYS_MS.length) throw err;
      }
      if (init?.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      await sleep(RETRY_DELAYS_MS[attempt]);
    }
  };
}

installFetchRetry();
