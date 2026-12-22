import { NextResponse } from 'next/server';
import { requireSuperAdmin } from '@/lib/serverAuth';
import { createBackup, exportBackupJson, listBackups } from '@/lib/backupService';
import { rateLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * GET                    -> list of daily backups (super admin)
 * GET ?download=live     -> JSON export of the live database
 * GET ?download=YYYY-MM-DD -> JSON export of that day's backup
 */
export async function GET(request: Request) {
  const who = await requireSuperAdmin(request);
  if (who instanceof NextResponse) return who;
  const download = new URL(request.url).searchParams.get('download');
  try {
    if (download) {
      const limited = await rateLimit(`backup-download:${who.email}`, 6, 300);
      if (limited) return limited;
      const date = /^\d{4}-\d{2}-\d{2}$/.test(download) ? download : undefined;
      const data = await exportBackupJson(date);
      const name = `shopify-catering-backup-${date || new Date(Date.now() + 6 * 3600 * 1000).toISOString().slice(0, 16).replace(':', '')}.json`;
      return new NextResponse(JSON.stringify({ exportedAt: new Date().toISOString(), source: date || 'live', collections: data }), {
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': `attachment; filename="${name}"`,
          'Cache-Control': 'no-store',
        },
      });
    }
    return NextResponse.json({ success: true, data: await listBackups() }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e: any) {
    return NextResponse.json({ success: false, error: e?.message || 'Backup request failed' }, { status: 500 });
  }
}

/** POST -> take a backup now (replaces today's copy). */
export async function POST(request: Request) {
  const who = await requireSuperAdmin(request);
  if (who instanceof NextResponse) return who;
  const limited = await rateLimit(`backup-now:${who.email}`, 3, 600);
  if (limited) return limited;
  try {
    return NextResponse.json({ success: true, data: await createBackup() });
  } catch (e: any) {
    return NextResponse.json({ success: false, error: e?.message || 'Backup failed' }, { status: 500 });
  }
}
