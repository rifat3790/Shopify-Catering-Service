import { NextResponse } from 'next/server';
import { getVersions } from '@/lib/liveSyncServer';

export const dynamic = 'force-dynamic';

/** Lightweight change feed polled by every open tab (see LiveSyncProvider). */
export async function GET() {
  const versions = await getVersions();
  return NextResponse.json(
    { success: true, versions, serverTime: Date.now() },
    { headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0' } }
  );
}
