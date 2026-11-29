import { NextResponse } from 'next/server';
import { getRequester, isAdminRole, isSelf, unauthorized, forbidden } from '@/lib/serverAuth';
import { syncUser } from '@/lib/dataStore';
import { markChanged } from '@/lib/liveSyncServer';

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { uid, name, email, avatar, allowRevive } = body;

    if (!email) {
      return NextResponse.json({ success: false, error: 'Email is required' }, { status: 400 });
    }

    // Only the signed-in user may sync their own account; admins may add / revive members
    const who = await getRequester(request);
    if (!who) return unauthorized();
    if (!isAdminRole(who) && !isSelf(who, email, uid)) {
      return forbidden('You can only sync your own account.');
    }

    const user = await syncUser({ uid, name, email, avatar, allowRevive });
    // Runs on every sign-in, so only announce a change when an admin added / revived someone else.
    // Brand-new self sign-ups are announced inside syncUser() at the moment the account is created.
    if (!isSelf(who, email, uid)) {
      await markChanged('users');
    }
    return NextResponse.json({ success: true, data: user });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to sync user' },
      { status: 500 }
    );
  }
}

