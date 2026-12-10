import { NextResponse } from 'next/server';
import { checkAndRunTelegramAutomations } from '@/lib/telegramService';
import { pushTodayDutyIfDue } from '@/lib/dutyPush';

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
      const pushResult = await pushTodayDutyIfDue();
      const result = await checkAndRunTelegramAutomations();
      const payload = {
        success: true,
        ...result,
        push: pushResult,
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
