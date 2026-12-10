'use client';

/**
 * Retries our own read requests (GET /api/...) when the server briefly can't reach the database.
 *
 * The API answers 5xx instead of an empty list when MongoDB hiccups, so pages keep what they show.
 * Retrying here means a short blip is usually invisible: the page simply gets the data a moment later.
 * Only idempotent GET/HEAD requests are retried; writes are never repeated.
 */

const RETRY_DELAYS_MS = [600];
const DEFAULT_GET_TIMEOUT_MS = 14000;
const DEFAULT_WRITE_TIMEOUT_MS = 25000;
const FAST_FAILURE_THRESHOLD_MS = 6000;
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
    let isSameOriginApi = false;
    let retryable = false;
    try {
      const method = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
      const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const url = new URL(rawUrl, window.location.origin);
      isSameOriginApi = url.origin === window.location.origin && url.pathname.startsWith('/api/');
      retryable =
        isSameOriginApi &&
        (method === 'GET' || method === 'HEAD') &&
        !SKIP_PATHS.some((re) => re.test(url.pathname));
    } catch {
      isSameOriginApi = false;
      retryable = false;
    }

    // Never retry mutations, but enforce a bounded timeout so "Saving..." never spins indefinitely
    if (!retryable) {
      if (!isSameOriginApi || init?.signal) return baseFetch(input, init);
      const controller = new AbortController();
      const tid = setTimeout(() => controller.abort(new DOMException('Save request timed out. Please try again.', 'TimeoutError')), DEFAULT_WRITE_TIMEOUT_MS);
      try {
        return await baseFetch(input, { ...init, signal: controller.signal });
      } finally {
        clearTimeout(tid);
      }
    }

    for (let attempt = 0; ; attempt++) {
      const req = input instanceof Request ? input.clone() : input;
      const startedAt = Date.now();
      const hasCallerSignal = Boolean(init?.signal);
      const controller = hasCallerSignal ? null : new AbortController();
      const timeoutId = controller
        ? setTimeout(() => controller.abort(new DOMException('Request timeout', 'TimeoutError')), DEFAULT_GET_TIMEOUT_MS)
        : null;

      try {
        const res = await baseFetch(req, controller ? { ...init, signal: controller.signal } : init);
        if (!RETRY_STATUSES.has(res.status) || attempt >= RETRY_DELAYS_MS.length) return res;
        // Skip blind retry if this attempt already spent most of the wait budget
        if (Date.now() - startedAt > FAST_FAILURE_THRESHOLD_MS) return res;
      } catch (err) {
        // Aborted by the caller (timeout / navigation): don't retry
        if (init?.signal?.aborted) throw err;
        const isInternalTimeout = controller?.signal.aborted;
        if (isInternalTimeout || attempt >= RETRY_DELAYS_MS.length || Date.now() - startedAt > FAST_FAILURE_THRESHOLD_MS) {
          throw err;
        }
      } finally {
        if (timeoutId) clearTimeout(timeoutId);
      }

      if (init?.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      await sleep(RETRY_DELAYS_MS[attempt]);
    }
  };
}

installFetchRetry();
