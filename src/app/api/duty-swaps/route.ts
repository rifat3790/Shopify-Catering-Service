import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/serverAuth';
import { createDutySwap, listDutySwaps, actOnDutySwap, DutySwapError, type DutySwapAction } from '@/lib/dutySwapService';
import { RosterError } from '@/lib/rosterService';
import { rateLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';

const fail = (e: any) =>
  NextResponse.json(
    { success: false, error: e?.message || 'Request failed' },
    { status: e instanceof DutySwapError || e instanceof RosterError ? e.status : 500 }
  );

/** GET: swap requests the caller can see (admins: all open + recent). */
export async function GET(request: Request) {
  const who = await requireUser(request);
  if (who instanceof NextResponse) return who;
  try {
    return NextResponse.json({ success: true, data: await listDutySwaps(who) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return fail(e);
  }
}

/**
 * POST { date, toEmail, note? }             -> new request
 * POST { id, action: agree|decline|approve|reject|cancel, note? }
 */
export async function POST(request: Request) {
  const who = await requireUser(request);
  if (who instanceof NextResponse) return who;
  const limited = await rateLimit(`swap:${who.email}`, 20, 60);
  if (limited) return limited;
  const body = await request.json().catch(() => null);
  try {
    if (body?.id) {
      const data = await actOnDutySwap(who, String(body.id), String(body.action || '') as DutySwapAction, body.note);
      return NextResponse.json({ success: true, data });
    }
    const data = await createDutySwap(who, body?.date, body?.toEmail, body?.note);
    return NextResponse.json({ success: true, data }, { status: 201 });
  } catch (e) {
    return fail(e);
  }
}
