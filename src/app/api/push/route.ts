import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/serverAuth';
import { getVapidPublicKey, isPushConfigured, saveSubscription, removeSubscription, sendPush } from '@/lib/pushService';

export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0' };

/** Public VAPID key the browser needs to subscribe (safe to expose). */
export async function GET() {
  return NextResponse.json(
    { success: true, enabled: isPushConfigured(), publicKey: getVapidPublicKey() },
    { headers: noStore }
  );
}

/** Saves this browser as a notification device for the signed-in member. `test: true` also sends a test. */
export async function POST(request: Request) {
  const who = await requireUser(request);
  if (who instanceof NextResponse) return who;
  if (!isPushConfigured()) {
    return NextResponse.json({ success: false, error: 'Push notifications are not configured on the server.' }, { status: 503 });
  }

  try {
    const body = await request.json().catch(() => ({}));
    const ok = await saveSubscription(who.email, body?.subscription, request.headers.get('user-agent') || '');
    if (!ok) return NextResponse.json({ success: false, error: 'Invalid subscription' }, { status: 400 });

    if (body?.test) {
      await sendPush(
        { emails: [who.email] },
        {
          title: '✅ Notifications are on',
          body: 'You will now get catering alerts here, even when the site is closed.\nএখন থেকে সাইট বন্ধ থাকলেও নোটিফিকেশন পাবেন।',
          url: '/dashboard',
          tag: 'sc-test',
          priority: 'high',
        }
      );
    }
    return NextResponse.json({ success: true }, { headers: noStore });
  } catch (e: any) {
    return NextResponse.json({ success: false, error: e?.message || 'Failed to save subscription' }, { status: 500 });
  }
}

/** Turns notifications off for this browser. */
export async function DELETE(request: Request) {
  const who = await requireUser(request);
  if (who instanceof NextResponse) return who;
  const { searchParams } = new URL(request.url);
  const endpoint = searchParams.get('endpoint') || '';
  if (endpoint) await removeSubscription(endpoint, who.email).catch(() => {});
  return NextResponse.json({ success: true });
}
