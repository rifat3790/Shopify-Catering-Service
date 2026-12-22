import { NextResponse } from 'next/server';
import { requireSuperAdmin } from '@/lib/serverAuth';
import { getTelegramUsernames, setTelegramUsername, cleanTelegramUsername } from '@/lib/telegramUsernames';

export const dynamic = 'force-dynamic';

/** GET: every member's Telegram username (super admin only). */
export async function GET(request: Request) {
  const auth = await requireSuperAdmin(request);
  if (auth instanceof NextResponse) return auth;
  return NextResponse.json({ success: true, data: await getTelegramUsernames() }, { headers: { 'Cache-Control': 'no-store' } });
}

/** POST { email, username }: set or clear ('' ) one member's Telegram username. */
export async function POST(request: Request) {
  const auth = await requireSuperAdmin(request);
  if (auth instanceof NextResponse) return auth;
  const body = await request.json().catch(() => null);
  const email = typeof body?.email === 'string' ? body.email.toLowerCase().trim() : '';
  if (!email || !email.includes('@')) return NextResponse.json({ success: false, error: 'A member email is required' }, { status: 400 });
  const username = cleanTelegramUsername(body?.username);
  if (username === null) {
    return NextResponse.json(
      { success: false, error: 'Invalid Telegram username: 5–32 letters, digits or underscores, starting with a letter.' },
      { status: 400 }
    );
  }
  try {
    const all = await getTelegramUsernames();
    const taken = Object.entries(all).find(([e, u]) => e !== email && username && u.toLowerCase() === username.toLowerCase());
    if (taken) return NextResponse.json({ success: false, error: `@${username} is already set for ${taken[0]}` }, { status: 409 });
    await setTelegramUsername(email, username);
    return NextResponse.json({ success: true, data: { email, username } });
  } catch (e: any) {
    return NextResponse.json({ success: false, error: e?.message || 'Could not save' }, { status: 500 });
  }
}
