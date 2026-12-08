import { NextResponse } from 'next/server';
import { checkAndRunTelegramAutomations } from '@/lib/telegramService';
import { pushTodayDutyIfDue } from '@/lib/dutyPush';

export const dynamic = 'force-dynamic';
// PNG rendering + uploads to several groups can take a while
export const maxDuration = 60;

export async function GET() {
  // Browser push duty reminder runs on its own, even when the Telegram bot is off
  const pushResult = await pushTodayDutyIfDue();
  const result = await checkAndRunTelegramAutomations();
  return NextResponse.json(
    {
      success: true,
      ...result,
      push: pushResult,
      timestamp: new Date().toISOString(),
    },
    {
      headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate' },
    }
  );
}

export async function POST() {
  const pushResult = await pushTodayDutyIfDue();
  const result = await checkAndRunTelegramAutomations();
  return NextResponse.json({
    success: true,
    ...result,
    push: pushResult,
    timestamp: new Date().toISOString(),
  });
}
