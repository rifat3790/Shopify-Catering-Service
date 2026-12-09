import webpush from 'web-push';
import { connectToDatabase } from './mongodb';
import PushSubscription from './models/PushSubscription';
import { FB_COLLECTIONS, fbDeleteDoc, fbGetPushSubscriptions, fbUpsertDoc, safeDocId } from './firebaseDb';

/**
 * Web Push: notifications that appear as system notifications (outside the browser tab),
 * even when the site is closed. Keys come only from the environment.
 */
const PUBLIC_KEY = (process.env.VAPID_PUBLIC_KEY || '').trim();
const PRIVATE_KEY = (process.env.VAPID_PRIVATE_KEY || '').trim();
const SUBJECT = (process.env.VAPID_SUBJECT || 'https://shopifycateringservice.vercel.app').trim();

let configured = false;
function ensureConfigured(): boolean {
  if (configured) return true;
  if (!PUBLIC_KEY || !PRIVATE_KEY) return false;
  try {
    webpush.setVapidDetails(SUBJECT, PUBLIC_KEY, PRIVATE_KEY);
    configured = true;
  } catch (e) {
    console.error('Web Push keys are invalid:', e);
  }
  return configured;
}

export function getVapidPublicKey(): string {
  return PUBLIC_KEY;
}

export function isPushConfigured(): boolean {
  return ensureConfigured();
}

export interface PushPayload {
  title: string;
  body: string;
  /** Page to open when the notification is clicked. */
  url?: string;
  /** Same tag replaces an older notification instead of stacking a duplicate. */
  tag?: string;
  /** 'urgent' stays on screen until the person acts on it, with a longer vibration. */
  priority?: 'urgent' | 'high';
  image?: string;
}

interface Target {
  /** Only these members (by email). Omit to send to everyone. */
  emails?: string[];
  /** Never these members (e.g. whoever caused the notification). */
  excludeEmails?: string[];
}

const norm = (e: string | undefined | null) => String(e || '').toLowerCase().trim();

/** Sends to every saved device of the target members. Never throws; returns how many devices got it. */
export async function sendPush(target: Target, payload: PushPayload): Promise<number> {
  if (!ensureConfigured()) return 0;
  try {
    const conn = await connectToDatabase();
    let subs: any[] = [];
    let fromMongo = false;

    const only = (target.emails || []).map(norm).filter(Boolean);
    const exclude = (target.excludeEmails || []).map(norm).filter(Boolean);
    if (target.emails && only.length === 0) return 0;

    if (conn && PushSubscription) {
      const query: Record<string, unknown> = {};
      if (only.length) query.email = { $in: only };
      if (exclude.length) query.email = { ...(query.email as object), $nin: exclude };
      subs = await PushSubscription.find(query).lean();
      fromMongo = true;
    } else {
      const allFbSubs = (await fbGetPushSubscriptions().catch(() => null)) || [];
      subs = allFbSubs.filter((s: any) => {
        const em = norm(s.email);
        if (only.length && !only.includes(em)) return false;
        if (exclude.length && exclude.includes(em)) return false;
        return true;
      });
    }
    if (subs.length === 0) return 0;

    const body = JSON.stringify({
      title: String(payload.title || '').slice(0, 120),
      body: String(payload.body || '').slice(0, 400),
      url: payload.url || '/',
      tag: payload.tag || `sc-${Date.now()}`,
      priority: payload.priority || 'high',
      image: payload.image || '',
      ts: Date.now(),
    });

    const gone: string[] = [];
    const delivered: string[] = [];
    await Promise.allSettled(
      subs.map(async (s) => {
        try {
          await webpush.sendNotification(
            { endpoint: s.endpoint, keys: { p256dh: s.keys?.p256dh, auth: s.keys?.auth } },
            body,
            { TTL: 60 * 60 * 12, urgency: 'high', timeout: 8000 }
          );
          delivered.push(s.endpoint);
        } catch (err: any) {
          // 404 / 410: the browser unsubscribed or the device is gone — forget it
          if (err?.statusCode === 404 || err?.statusCode === 410) gone.push(s.endpoint);
          else console.warn('Push send failed:', err?.statusCode || err?.message || err);
        }
      })
    );

    if (gone.length) {
      if (fromMongo && PushSubscription) {
        await PushSubscription.deleteMany({ endpoint: { $in: gone } }).catch(() => {});
      }
      gone.forEach((ep) => fbDeleteDoc(FB_COLLECTIONS.pushSubscriptions, safeDocId(ep)).catch(() => {}));
    }
    if (delivered.length && fromMongo && PushSubscription) {
      await PushSubscription.updateMany(
        { endpoint: { $in: delivered } },
        { $set: { lastSuccessAt: new Date() } }
      ).catch(() => {});
    }
    return delivered.length;
  } catch (e) {
    console.warn('sendPush error:', e);
    return 0;
  }
}

export async function saveSubscription(
  email: string,
  sub: { endpoint?: string; keys?: { p256dh?: string; auth?: string } },
  userAgent: string
): Promise<boolean> {
  const endpoint = String(sub?.endpoint || '');
  const p256dh = String(sub?.keys?.p256dh || '');
  const auth = String(sub?.keys?.auth || '');
  if (!/^https:\/\//.test(endpoint) || !p256dh || !auth || endpoint.length > 1000) return false;
  const subRecord = {
    endpoint,
    keys: { p256dh, auth },
    email: norm(email),
    userAgent: String(userAgent || '').slice(0, 300),
  };
  let saved = false;
  try {
    const conn = await connectToDatabase();
    if (conn && PushSubscription) {
      // One row per device; if someone else signs in on the same browser, the device moves to them
      await PushSubscription.updateOne({ endpoint }, { $set: subRecord }, { upsert: true });
      saved = true;
    }
  } catch {}
  const fbOk = await fbUpsertDoc(FB_COLLECTIONS.pushSubscriptions, safeDocId(endpoint), subRecord).catch(() => false);
  return saved || fbOk;
}

export async function removeSubscription(endpoint: string, email: string): Promise<void> {
  try {
    const conn = await connectToDatabase();
    if (conn && PushSubscription) {
      await PushSubscription.deleteOne({ endpoint: String(endpoint || ''), email: norm(email) });
    }
  } catch {}
  await fbDeleteDoc(FB_COLLECTIONS.pushSubscriptions, safeDocId(String(endpoint || ''))).catch(() => {});
}
