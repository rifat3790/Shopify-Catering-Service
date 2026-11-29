import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/serverAuth';
import { toggleBlockUser } from '@/lib/dataStore';
import { markChanged } from '@/lib/liveSyncServer';

export async function POST(request: Request) {
  const __auth = await requireAdmin(request);
  if (__auth instanceof NextResponse) return __auth;

  try {
    const body = await request.json();
    const { currentUserId, targetUserId } = body;

    if (!currentUserId || !targetUserId) {
      return NextResponse.json(
        { success: false, error: 'currentUserId and targetUserId are required' },
        { status: 400 }
      );
    }

    if (currentUserId === targetUserId) {
      return NextResponse.json(
        { success: false, error: 'Cannot block yourself' },
        { status: 400 }
      );
    }

    const result = await toggleBlockUser(currentUserId, targetUserId);
    await markChanged('users');
    return NextResponse.json({ success: true, ...result });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to toggle block status' },
      { status: 500 }
    );
  }
}
