import { after } from 'next/server';

/**
 * Runs post-save side effects (notifications, Web Push, Telegram alerts, Firestore mirror)
 * cleanly after the HTTP response is sent, so save clicks stay fast without losing async delivery.
 */
export function runAfterResponse(task: () => unknown | Promise<unknown>): void {
  try {
    after(async () => {
      try {
        await task();
      } catch (err) {
        console.warn('[runAfterResponse] background task warning:', err);
      }
    });
  } catch {
    // Fallback when invoked outside a Next.js request context
    Promise.resolve()
      .then(task)
      .catch((err) => console.warn('[runAfterResponse:fallback] warning:', err));
  }
}
