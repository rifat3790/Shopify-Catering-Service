import { NextResponse } from 'next/server';
import { requireAdmin, getRequester } from '@/lib/serverAuth';
import { connectToDatabase } from '@/lib/mongodb';
import Setting from '@/lib/models/Setting';
import { fbGetSetting, fbSetSetting } from '@/lib/firebaseDb';
import { sendOrderClosedAndTableReport, getBangladeshTimeInfo } from '@/lib/telegramService';
import { OrderControlData, DEFAULT_ORDER_CONTROL, evaluateOrderAllowed, evaluateOrderAccess, getHolidayToday, getOrderControl } from '@/lib/orderControl';
import { markChanged } from '@/lib/liveSyncServer';
import { createNotification } from '@/lib/notificationService';
import { runAfterResponse } from '@/lib/runAfterResponse';

const DEFAULT_SETTINGS = DEFAULT_ORDER_CONTROL;

export async function GET(request: Request) {
  try {
    const db = await connectToDatabase();
    let currentSettings = DEFAULT_SETTINGS;
    let source = 'default';

    if (db && Setting) {
      const doc = await Setting.findOne({ key: 'order_control' }).lean();
      if (doc && doc.value) {
        currentSettings = { ...DEFAULT_SETTINGS, ...doc.value };
        source = 'mongodb';
      }
    }

    if (source === 'default') {
      const fbDoc = await fbGetSetting<OrderControlData>('order_control').catch(() => null);
      if (fbDoc) {
        currentSettings = { ...DEFAULT_SETTINGS, ...fbDoc };
        source = 'firebase';
      }
    }

    const [holiday, who] = await Promise.all([getHolidayToday(), getRequester(request).catch(() => null)]);
    const evaluation = evaluateOrderAllowed(currentSettings, holiday);
    // What the signed-in member may do right now (order directly / send a request / nothing)
    const access = evaluateOrderAccess(currentSettings, who?.role, holiday);
    const displayTime = evaluation.cutoffTime || currentSettings.dailyCutoffTime || '09:20 AM';
    const dynamicNoticeEn =
      !currentSettings.noticeMessageEn ||
      currentSettings.noticeMessageEn.includes('09:20 AM') ||
      currentSettings.noticeMessageEn.startsWith('Catering orders must be placed by')
        ? `Catering orders must be placed by ${displayTime} daily.`
        : currentSettings.noticeMessageEn;

    // Telegram automations run from the server-side scheduler (/api/telegram/automate), not inside user polls.

    return NextResponse.json({
      success: true,
      data: {
        ...currentSettings,
        noticeMessageEn: dynamicNoticeEn,
        evaluation,
        isOrderAllowedNow: evaluation.allowed,
        holidayToday: holiday,
        access: { allowed: access.allowed, canRequest: access.canRequest, override: access.override, role: who?.role || null },
        serverTime: Date.now(),
      }
    }, {
      headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0' }
    });
  } catch (error: any) {
    console.error('API /settings/orders GET error:', error);
    const evaluation = evaluateOrderAllowed(DEFAULT_SETTINGS);
    return NextResponse.json({
      success: true,
      data: {
        ...DEFAULT_SETTINGS,
        evaluation,
        isOrderAllowedNow: evaluation.allowed,
      }
    });
  }
}

export async function POST(request: Request) {
  const __auth = await requireAdmin(request);
  if (__auth instanceof NextResponse) return __auth;

  try {
    const body = await request.json();
    const { ordersEnabled, dailyCutoffTime, cutoffEnabled, noticeMessageBn, noticeMessageEn, adminsCanOrderAfterCutoff } = body;
    const saved = await getOrderControl();
    // Only the super admin decides whether admins may order after the cutoff
    if (adminsCanOrderAfterCutoff !== undefined && __auth.role !== 'super_admin' && Boolean(adminsCanOrderAfterCutoff) !== Boolean(saved.adminsCanOrderAfterCutoff)) {
      return NextResponse.json({ success: false, error: 'Only the super admin can change who may order after the cutoff.' }, { status: 403 });
    }

    const newSettings: OrderControlData = {
      ordersEnabled: ordersEnabled !== undefined ? Boolean(ordersEnabled) : true,
      adminsCanOrderAfterCutoff:
        adminsCanOrderAfterCutoff !== undefined ? Boolean(adminsCanOrderAfterCutoff) : Boolean(saved.adminsCanOrderAfterCutoff),
      dailyCutoffTime: dailyCutoffTime || '09:20',
      cutoffEnabled: cutoffEnabled !== undefined ? Boolean(cutoffEnabled) : true,
      noticeMessageBn: noticeMessageBn || DEFAULT_SETTINGS.noticeMessageBn,
      noticeMessageEn: noticeMessageEn || DEFAULT_SETTINGS.noticeMessageEn,
    };

    const newEval = evaluateOrderAllowed(newSettings);
    const displayTime = newEval.cutoffTime || newSettings.dailyCutoffTime || '09:20 AM';
    if (
      !newSettings.noticeMessageEn ||
      newSettings.noticeMessageEn.includes('09:20 AM') ||
      newSettings.noticeMessageEn.startsWith('Catering orders must be placed by')
    ) {
      newSettings.noticeMessageEn = `Catering orders must be placed by ${displayTime} daily.`;
    }

    let prevSettings: OrderControlData = DEFAULT_SETTINGS;
    const db = await connectToDatabase();

    if (db && Setting) {
      const prevDoc = await Setting.findOne({ key: 'order_control' }).lean();
      if ((prevDoc as any)?.value) {
        prevSettings = { ...DEFAULT_SETTINGS, ...(prevDoc as any).value };
      }

      await Setting.findOneAndUpdate(
        { key: 'order_control' },
        { value: newSettings },
        { upsert: true, new: true }
      );
    } else {
      const fbPrev = await fbGetSetting<OrderControlData>('order_control').catch(() => null);
      if (fbPrev) prevSettings = { ...DEFAULT_SETTINGS, ...fbPrev };
    }

    const wasAllowed = evaluateOrderAllowed(prevSettings).allowed;
    const isNowAllowed = newEval.allowed;
    const evaluation = newEval;

    await markChanged('settings');

    const { todayStr } = getBangladeshTimeInfo();
    runAfterResponse(async () => {
      await fbSetSetting('order_control', newSettings).catch(() => {});

      if (wasAllowed !== isNowAllowed) {
        await createNotification({
          type: isNowAllowed ? 'orders_open' : 'orders_closed',
          title: isNowAllowed ? 'Ordering is open' : 'Ordering is closed',
          message: isNowAllowed
            ? `Orders are open now — place yours before ${displayTime}.`
            : 'Ordering has been closed for today.',
          link: '/orders',
        }).catch(() => {});
      }

      if (db && Setting) {
        if (wasAllowed && !isNowAllowed) {
          const claimed = await Setting.findOneAndUpdate(
            { key: 'telegram_settings', 'value.lastCutoffReportDate': { $ne: todayStr } },
            { $set: { 'value.lastCutoffReportDate': todayStr } },
            { new: true }
          ).catch(() => null);
          if (claimed) {
            await sendOrderClosedAndTableReport(false, todayStr).catch((err) =>
              console.warn('Telegram close alert warning:', err)
            );
          }
        } else if (!wasAllowed && isNowAllowed) {
          await Setting.findOneAndUpdate(
            { key: 'telegram_settings' },
            { $set: { 'value.lastCutoffReportDate': '' } }
          ).catch(() => {});
        }
      }
    });

    return NextResponse.json({
      success: true,
      data: {
        ...newSettings,
        evaluation,
        isOrderAllowedNow: evaluation.allowed,
      },
      message: 'Order settings updated successfully in database'
    });
  } catch (error: any) {
    console.error('API /settings/orders POST error:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to update order settings' },
      { status: 500 }
    );
  }
}
