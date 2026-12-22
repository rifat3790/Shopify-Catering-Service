import { NextResponse } from 'next/server';
import { rateLimit } from '@/lib/rateLimit';
import { requireUser } from '@/lib/serverAuth';
import { decideOrderRequest, cancelOrderRequest, OrderRequestError } from '@/lib/orderRequestService';

export const dynamic = 'force-dynamic';

/** POST { action: 'approve' | 'reject' | 'cancel', note? } */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const who = await requireUser(request);
  if (who instanceof NextResponse) return who;
  const limited = await rateLimit(`order-request-act:${who.email}`, 40, 60);
  if (limited) return limited;
  const { id } = await params;
  const body = await request.json().catch(() => null);
  const action = String(body?.action || '');
  try {
    if (action === 'cancel') return NextResponse.json({ success: true, data: { request: await cancelOrderRequest(who, id) } });
    if (action !== 'approve' && action !== 'reject') {
      return NextResponse.json({ success: false, error: 'Unknown action' }, { status: 400 });
    }
    return NextResponse.json({ success: true, data: await decideOrderRequest(who, id, action, body?.note) });
  } catch (e: any) {
    return NextResponse.json(
      { success: false, error: e?.message || 'Request failed' },
      { status: e instanceof OrderRequestError ? e.status : 500 }
    );
  }
}
