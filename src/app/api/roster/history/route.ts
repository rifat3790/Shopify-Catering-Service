import { NextResponse } from 'next/server';
import { requireUser, isAdminRole } from '@/lib/serverAuth';
import { DatabaseUnavailableError } from '@/lib/mongodb';
import { getAllDailyDuties } from '@/lib/dataStore';
import { getBangladeshTimeInfo } from '@/lib/telegramService';
import { isIsoDate, weekdayOf, WEEKDAY_NAMES } from '@/lib/rosterEngine';

export const dynamic = 'force-dynamic';

const STATUS_LABEL: Record<string, string> = {
  assigned: 'Assigned',
  in_progress: 'In progress',
  completed: 'Completed',
};

// Quote every cell; neutralise spreadsheet formulas (=, +, -, @) so a name can never run as a formula.
function cell(v: unknown): string {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

/**
 * GET /api/roster/history?from=YYYY-MM-DD&to=YYYY-MM-DD
 * Full duty history (up to today) as a CSV that opens in Excel / Google Sheets. Any signed-in member;
 * phone numbers are included only for admins.
 */
export async function GET(request: Request) {
  const auth = await requireUser(request);
  if (auth instanceof NextResponse) return auth;

  const url = new URL(request.url);
  const { todayStr } = getBangladeshTimeInfo();
  const fromRaw = url.searchParams.get('from');
  const toRaw = url.searchParams.get('to');
  const from = isIsoDate(fromRaw) ? fromRaw : '';
  const to = isIsoDate(toRaw) && toRaw < todayStr ? toRaw : todayStr;
  if (from && from > to) {
    return NextResponse.json({ success: false, error: '"From" must be on or before "To".' }, { status: 400 });
  }

  try {
    const isAdmin = isAdminRole(auth);
    const duties = (await getAllDailyDuties())
      .filter((d) => d.date && d.date <= to && (!from || d.date >= from))
      .sort((a, b) => b.date.localeCompare(a.date));

    const header = ['#', 'Date', 'Day', 'Member', 'Email', ...(isAdmin ? ['Phone'] : []), 'Assigned by', 'Status'];
    const rows = duties.map((d, i) => [
      duties.length - i,
      d.date,
      WEEKDAY_NAMES[weekdayOf(d.date)],
      d.assignedUserName,
      d.assignedUserEmail,
      ...(isAdmin ? [d.assignedUserPhone || ''] : []),
      d.assignedByName || '',
      d.date < todayStr ? 'Completed' : STATUS_LABEL[d.status] || d.status || '',
    ]);

    // UTF-8 BOM so Excel shows Bangla names correctly; CRLF line endings for Excel on Windows
    const csv = '﻿' + [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
    const filename = `duty-history_${from || 'all'}_to_${to}.csv`;

    return new NextResponse(csv, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (e) {
    if (e instanceof DatabaseUnavailableError) {
      return NextResponse.json({ success: false, error: e.message }, { status: 503 });
    }
    console.error('Duty history export error:', e);
    return NextResponse.json({ success: false, error: 'Could not export the history. Please try again.' }, { status: 500 });
  }
}
