import { connectToDatabase } from './mongodb';
import Setting from './models/Setting';
import { fbGetSetting } from './firebaseDb';

export * from './orderRules';
import { DEFAULT_ORDER_CONTROL, bdTodayStr, type OrderControlData, type HolidayInfo } from './orderRules';

/**
 * The office holiday set on the Duty Roster for today (Bangladesh date), or null. On a holiday ordering is
 * closed for everyone and no Telegram group messages are sent.
 */
export async function getHolidayToday(): Promise<HolidayInfo | null> {
  try {
    const db = await connectToDatabase();
    if (!db || !Setting) return null;
    const doc: any = await Setting.findOne({ key: 'roster_config' }).lean();
    const today = bdTodayStr();
    const h = Array.isArray(doc?.value?.holidays) ? doc.value.holidays.find((x: any) => x && x.date === today) : null;
    return h ? { date: h.date, reason: typeof h.reason === 'string' && h.reason ? h.reason : undefined } : null;
  } catch {
    return null;
  }
}

export async function getOrderControl(): Promise<OrderControlData> {
  try {
    const db = await connectToDatabase();
    if (db && Setting) {
      const doc: any = await Setting.findOne({ key: 'order_control' }).lean();
      if (doc && doc.value) {
        const merged = { ...DEFAULT_ORDER_CONTROL, ...doc.value };
        return merged;
      }
    }
  } catch {
    // fall through to Firebase fallback
  }

  const fbDoc = await fbGetSetting<OrderControlData>('order_control').catch(() => null);
  if (fbDoc) {
    return { ...DEFAULT_ORDER_CONTROL, ...fbDoc };
  }
  return DEFAULT_ORDER_CONTROL;
}
