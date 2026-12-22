import { NextResponse } from 'next/server';
import { checkAndRunTelegramAutomations, postDutyCompleteReminderIfDue } from '@/lib/telegramService';
import { pushTodayDutyIfDue, pushCompleteReminderIfDue } from '@/lib/dutyPush';
import { autoAssignTodayFromRoster, runDailyRosterSync } from '@/lib/rosterService';
import { markChanged } from '@/lib/liveSyncServer';
import { runDailyBackupIfDue } from '@/lib/backupService';

export const dynamic = 'force-dynamic';
// PNG rendering + uploads to several groups can take a while
export const maxDuration = 60;

const COOLDOWN_MS = 45 * 1000;
let lastAutoRunAt = 0;
let lastAutoResult: any = null;
let inFlightAuto: Promise<any> | null = null;

async function runAutomationsOnce() {
  if (!inFlightAuto) {
    inFlightAuto = (async () => {
      // 1) confirm today's roster suggestion at the duty time, 2) push the member, 3) Telegram + other automations
      // 0) once a day: missed duty -> member + Telegram group told, everyone whose date moved is notified
      const rosterSync = await runDailyRosterSync();
      const rosterResult = await autoAssignTodayFromRoster();
      if (rosterResult?.startsWith('roster_auto_assigned')) await markChanged('duty').catch(() => {});
      const pushResult = await pushTodayDutyIfDue();
      const completeReminder = await pushCompleteReminderIfDue();
      const completeReminderGroup = await postDutyCompleteReminderIfDue();
      const result = await checkAndRunTelegramAutomations();
      // Once a day after 02:00: copy the database into the backup database (never blocks the rest)
      const backup = await runDailyBackupIfDue().catch(() => null);
      const payload = {
        backup,
        success: true,
        ...result,
        push: pushResult,
        completeReminder,
        completeReminderGroup,
        roster: rosterResult,
        rosterSync,
        timestamp: new Date().toISOString(),
      };
      lastAutoResult = payload;
      lastAutoRunAt = Date.now();
      return payload;
    })().finally(() => {
      inFlightAuto = null;
    });
  }
  return inFlightAuto;
}

export async function GET(request: Request) {
  const force = new URL(request.url).searchParams.get('force') === '1';
  const now = Date.now();
  if (!force && lastAutoResult && now - lastAutoRunAt < COOLDOWN_MS) {
    return NextResponse.json(
      { ...lastAutoResult, throttled: true },
      { headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate' } }
    );
  }
  const payload = await runAutomationsOnce();
  return NextResponse.json(payload, {
    headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate' },
  });
}

export async function POST() {
  const payload = await runAutomationsOnce();
  return NextResponse.json(payload);
}
