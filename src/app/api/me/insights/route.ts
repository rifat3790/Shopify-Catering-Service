import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/serverAuth';
import { getFilteredOrders } from '@/lib/dataStore';
import { computeInsights } from '@/lib/insights';

export const dynamic = 'force-dynamic';

/** GET: the signed-in member's own spending insights (this month, last month, favourites, last order). */
export async function GET(request: Request) {
  const who = await requireUser(request);
  if (who instanceof NextResponse) return who;
  try {
    const orders = await getFilteredOrders({ userEmail: who.email });
    // The email filter also matches by name; keep only orders that are really this member's
    const mine = orders.filter((o) => {
      const e = (o.customerEmail || '').toLowerCase().trim();
      return !e || e === who.email;
    });
    return NextResponse.json(
      { success: true, data: computeInsights(mine) },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (e: any) {
    return NextResponse.json({ success: false, error: e?.message || 'Could not load insights' }, { status: 500 });
  }
}
