import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/serverAuth';
import { connectToDatabase } from '@/lib/mongodb';
import User from '@/lib/models/User';

export const dynamic = 'force-dynamic';

/** A member counts as online when their heartbeat (sent every ~45 s while a tab is open) is this recent. */
const ONLINE_MS = 150 * 1000;
/** Members seen within this window are listed as "recently active". */
const RECENT_MS = 60 * 60 * 1000;

/**
 * GET /api/users/online
 * Approved members active in the last hour, newest first: `online` (heartbeat in the last 2.5 min) and
 * `recent` (the rest). Only public profile basics are returned.
 */
export async function GET(request: Request) {
  const auth = await requireUser(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const conn = await connectToDatabase();
    if (!conn || !User) return NextResponse.json({ success: true, data: { online: [], recent: [], serverTime: Date.now() } });

    const now = Date.now();
    const docs: any[] = await User.find({
      lastSeen: { $gte: new Date(now - RECENT_MS) },
      status: { $nin: ['pending', 'rejected'] },
    })
      .select('name email avatar department role lastSeen')
      .sort({ lastSeen: -1 })
      .limit(100)
      .lean();

    const rows = docs.map((d) => ({
      email: String(d.email || '').toLowerCase(),
      name: d.name || String(d.email || '').split('@')[0],
      avatar: d.avatar || '',
      department: d.department || '',
      role: d.role || 'user',
      lastSeen: d.lastSeen ? new Date(d.lastSeen).getTime() : 0,
    }));
    return NextResponse.json(
      {
        success: true,
        data: {
          online: rows.filter((r) => now - r.lastSeen <= ONLINE_MS),
          recent: rows.filter((r) => now - r.lastSeen > ONLINE_MS),
          serverTime: now,
        },
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (e: any) {
    return NextResponse.json({ success: false, error: e?.message || 'Could not load active members' }, { status: 500 });
  }
}
