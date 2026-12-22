import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/serverAuth';
import { createOrderRequest, listOrderRequests, OrderRequestError } from '@/lib/orderRequestService';
import { rateLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';

const fail = (e: any) =>
  NextResponse.json({ success: false, error: e?.message || 'Request failed' }, { status: e instanceof OrderRequestError ? e.status : 500 });

/** GET: super admin -> all pending + today's requests; others -> their own. */
export async function GET(request: Request) {
  const who = await requireUser(request);
  if (who instanceof NextResponse) return who;
  try {
    return NextResponse.json({ success: true, data: await listOrderRequests(who) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return fail(e);
  }
}

/** POST { order, note? }: send an order to the super admin when ordering is closed for you. */
export async function POST(request: Request) {
  const who = await requireUser(request);
  if (who instanceof NextResponse) return who;
  const limited = await rateLimit(`order-request:${who.email}`, 5, 60);
  if (limited) return limited;
  const body = await request.json().catch(() => null);
  try {
    const data = await createOrderRequest(who, body?.order, body?.note);
    return NextResponse.json({ success: true, data }, { status: 201 });
  } catch (e) {
    return fail(e);
  }
}
