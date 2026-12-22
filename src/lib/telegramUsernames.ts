import { connectToDatabase } from './mongodb';
import Setting from './models/Setting';

/** email -> Telegram username (without "@"), set by the super admin. Stored as one Setting document. */
const KEY = 'telegram_usernames';

const norm = (s?: string | null) => String(s || '').toLowerCase().trim();

/** Telegram usernames: 5–32 chars, letters, digits and underscores (a leading "@" or t.me link is accepted). */
export function cleanTelegramUsername(raw: unknown): string | null {
  let s = String(raw ?? '').trim();
  if (!s) return '';
  s = s.replace(/^https?:\/\/(www\.)?t(elegram)?\.me\//i, '').replace(/^@+/, '').trim();
  return /^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(s) ? s : null;
}

let cache: { at: number; map: Record<string, string> } | null = null;

export async function getTelegramUsernames(): Promise<Record<string, string>> {
  if (cache && Date.now() - cache.at < 30_000) return cache.map;
  try {
    const conn = await connectToDatabase();
    if (!conn || !Setting) return cache?.map || {};
    const doc: any = await Setting.findOne({ key: KEY }).lean();
    const map: Record<string, string> = {};
    for (const [k, v] of Object.entries(doc?.value || {})) if (typeof v === 'string' && v) map[norm(k)] = v;
    cache = { at: Date.now(), map };
    return map;
  } catch {
    return cache?.map || {};
  }
}

/** Saves (or clears, with '') one member's username. */
export async function setTelegramUsername(email: string, username: string): Promise<void> {
  const conn = await connectToDatabase();
  if (!conn || !Setting) throw new Error('Database unavailable');
  // Emails contain "." (a Mongo path separator), so the whole map is written at once
  const current = await getTelegramUsernames();
  const next = { ...current };
  if (username) next[norm(email)] = username;
  else delete next[norm(email)];
  await Setting.updateOne({ key: KEY }, { $set: { value: next } }, { upsert: true });
  cache = { at: Date.now(), map: next };
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * How a member is named in a Telegram group message (HTML parse mode): "@username" (a real mention that
 * notifies them) when the super admin set one, otherwise their name in bold.
 */
export function mentionHtml(map: Record<string, string>, email: string | null | undefined, name: string): string {
  const u = map[norm(email)];
  return u ? `@${escapeHtml(u)}` : `<b>${escapeHtml(name || 'Member')}</b>`;
}
