import { NextResponse } from 'next/server';
import { requireUser, requireSuperAdmin } from '@/lib/serverAuth';
import { listNotifications, clearNotifications } from '@/lib/notificationService';

export const dynamic = 'force-dynamic';

/** Shared notification feed — every signed-in member sees the same list. */
export async function GET(request: Request) {
  const who = await requireUser(request);
  if (who instanceof NextResponse) return who;

  const { searchParams } = new URL(request.url);
  const limit = Number(searchParams.get('limit')) || 50;
  const data = await listNotifications(limit);
  return NextResponse.json(
    { success: true, data },
    { headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0' } }
  );
}

/** Super admin only: clear the whole feed. */
export async function DELETE(request: Request) {
  const who = await requireSuperAdmin(request);
  if (who instanceof NextResponse) return who;
  await clearNotifications();
  return NextResponse.json({ success: true });
}
