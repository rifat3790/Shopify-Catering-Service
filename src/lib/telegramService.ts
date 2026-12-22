import { connectToDatabase } from './mongodb';
import Setting from './models/Setting';
import { fbGetSetting, fbSetSetting } from './firebaseDb';
import { getAllOrders } from './dataStore';
import { DailyDutyAssignment, OrderData } from './types';
import { generateOrdersTablePngBuffer } from './telegramTableGenerator';
import { summarizeOrderItems } from './itemSummary';
import { markChanged } from './liveSyncServer';
import { runAfterResponse } from './runAfterResponse';
import { DatabaseUnavailableError } from './mongodb';
import DutyAssignment from './models/DutyAssignment';
import { getHolidayToday } from './orderControl';
import { getTelegramUsernames, mentionHtml } from './telegramUsernames';

export const DEFAULT_TELEGRAM_BOT_TOKEN =
  process.env.TELEGRAM_BOT_TOKEN || ''; // real token lives in env or the DB settings — never in source

export const DEFAULT_WEBSITE_URL = process.env.NEXT_PUBLIC_BASE_URL || 'https://shopifycateringservice.vercel.app/';

/** The site moved from shopify-catering-service.vercel.app; saved settings still pointing there use the new domain. */
function migrateWebsiteUrl(url: unknown): string {
  return String(url || '').replace(/shopify-catering-service\.vercel\.app/gi, 'shopifycateringservice.vercel.app');
}

export interface TelegramGroupTarget {
  chatId: string;
  label: string;
  enabled: boolean;
}

export interface TelegramLogEntry {
  id: string;
  timestamp: string;
  type: 'morning' | 'duty' | 'cutoff' | 'test' | 'system';
  status: 'success' | 'error';
  groupId: string;
  message: string;
}

export interface TelegramSettingsData {
  botToken: string;
  botEnabled: boolean;
  groups: TelegramGroupTarget[];
  websiteUrl: string;
  morningAlertEnabled: boolean;
  morningAlertTime: string; // HH:mm in BDT, default '08:20'
  dutyAlertEnabled: boolean;
  dutyAlertTime: string; // HH:mm in BDT, default '08:30' — today's duty is auto-confirmed and announced at this time
  dutyCompleteReminderTime: string; // HH:mm in BDT, default '10:00' — today's member is reminded to mark the duty completed
  cutoffAlertEnabled: boolean;
  sendTableImageOnClose: boolean;
  lastMorningAlertDate?: string; // 'YYYY-MM-DD'
  lastCutoffReportDate?: string; // 'YYYY-MM-DD'
  logs: TelegramLogEntry[];
}

export const DEFAULT_TELEGRAM_SETTINGS: TelegramSettingsData = {
  botToken: DEFAULT_TELEGRAM_BOT_TOKEN,
  botEnabled: true,
  groups: [
    {
      chatId: '-5069052275',
      label: 'Shopify Catering Main Group',
      enabled: true,
    },
  ],
  websiteUrl: DEFAULT_WEBSITE_URL,
  morningAlertEnabled: true,
  morningAlertTime: '08:20',
  dutyAlertEnabled: true,
  dutyAlertTime: '08:30',
  dutyCompleteReminderTime: '10:00',
  cutoffAlertEnabled: true,
  sendTableImageOnClose: true,
  logs: [],
};

export function getBangladeshTimeInfo() {
  const nowUtc = new Date();
  const bdTime = new Date(nowUtc.getTime() + (6 * 60 + nowUtc.getTimezoneOffset()) * 60 * 1000);
  const year = bdTime.getFullYear();
  const month = String(bdTime.getMonth() + 1).padStart(2, '0');
  const day = String(bdTime.getDate()).padStart(2, '0');
  const todayStr = `${year}-${month}-${day}`;
  const hours = bdTime.getHours();
  const minutes = bdTime.getMinutes();
  const totalMinutes = hours * 60 + minutes;
  return { bdTime, todayStr, hours, minutes, totalMinutes };
}

/** "HH:mm" -> minutes after midnight; invalid values fall back to the default. */
export function hhmmToMinutes(value: string | undefined, fallback: string): number {
  const ok = (v?: string) => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
  const [h, m] = (ok(value) ? value! : fallback).split(':').map(Number);
  return h * 60 + m;
}

/** Bangladesh time (minutes after midnight) at which today's duty is auto-confirmed and announced. */
export async function getDutyAlertMinutes(): Promise<number> {
  const settings = await getTelegramSettings().catch(() => DEFAULT_TELEGRAM_SETTINGS);
  return hhmmToMinutes(settings.dutyAlertTime, DEFAULT_TELEGRAM_SETTINGS.dutyAlertTime);
}

export async function getDutyCompleteReminderMinutes(): Promise<number> {
  const settings = await getTelegramSettings().catch(() => DEFAULT_TELEGRAM_SETTINGS);
  return hhmmToMinutes(settings.dutyCompleteReminderTime, DEFAULT_TELEGRAM_SETTINGS.dutyCompleteReminderTime);
}

/** "08:30" -> "8:30 AM" */
export function formatClock(hhmm: string): string {
  const mins = hhmmToMinutes(hhmm, '08:30');
  const h = Math.floor(mins / 60);
  return `${h % 12 || 12}:${String(mins % 60).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
}

export async function getTelegramSettings(): Promise<TelegramSettingsData> {
  try {
    const conn = await connectToDatabase();
    if (conn && Setting) {
      const doc = await Setting.findOne({ key: 'telegram_settings' }).lean();
      if (doc && (doc as any).value) {
        const val = (doc as any).value;
        const formatted: TelegramSettingsData = {
          ...DEFAULT_TELEGRAM_SETTINGS,
          ...val,
          botToken: val.botToken || DEFAULT_TELEGRAM_BOT_TOKEN,
          websiteUrl: migrateWebsiteUrl(val.websiteUrl) || DEFAULT_WEBSITE_URL,
          // An empty list means the admin removed all groups — don't resurrect the default group
          groups: Array.isArray(val.groups) ? val.groups : DEFAULT_TELEGRAM_SETTINGS.groups,
          logs: Array.isArray(val.logs) ? val.logs : [],
        };
        fbSetSetting('telegram_settings', formatted).catch(() => {});
        return formatted;
      }
    }
  } catch (err) {
    console.warn('getTelegramSettings fallback:', err);
  }

  const fbVal = await fbGetSetting<TelegramSettingsData>('telegram_settings').catch(() => null);
  if (fbVal) {
    return {
      ...DEFAULT_TELEGRAM_SETTINGS,
      ...fbVal,
      botToken: fbVal.botToken || DEFAULT_TELEGRAM_BOT_TOKEN,
      websiteUrl: migrateWebsiteUrl(fbVal.websiteUrl) || DEFAULT_WEBSITE_URL,
      groups: Array.isArray(fbVal.groups) ? fbVal.groups : DEFAULT_TELEGRAM_SETTINGS.groups,
      logs: Array.isArray(fbVal.logs) ? fbVal.logs : [],
    };
  }
  return { ...DEFAULT_TELEGRAM_SETTINGS };
}

// Fields an admin may change. Automation locks (lastMorningAlertDate / lastCutoffReportDate) are
// never written from here, so a panel save can't wipe them and cause duplicate alerts.
const EDITABLE_TELEGRAM_FIELDS: (keyof TelegramSettingsData)[] = [
  'botToken',
  'botEnabled',
  'groups',
  'websiteUrl',
  'morningAlertEnabled',
  'morningAlertTime',
  'dutyAlertEnabled',
  'dutyAlertTime',
  'dutyCompleteReminderTime',
  'cutoffAlertEnabled',
  'sendTableImageOnClose',
];

export async function saveTelegramSettings(
  updates: Partial<TelegramSettingsData>
): Promise<TelegramSettingsData> {
  const $set: Record<string, any> = {};
  for (const k of EDITABLE_TELEGRAM_FIELDS) {
    const v = (updates as any)[k];
    if (v === undefined) continue;
    if (k === 'botToken' && !String(v || '').trim()) continue; // never clear the token with an empty value
    $set[`value.${k}`] = v;
  }
  if (updates.logs !== undefined) $set['value.logs'] = updates.logs.slice(0, 30);

  let mongoSaved = false;
  let updatedDoc: any = null;
  try {
    const conn = await connectToDatabase();
    if (conn && Setting && Object.keys($set).length > 0) {
      updatedDoc = await Setting.findOneAndUpdate(
        { key: 'telegram_settings' },
        { $set },
        { upsert: true, new: true }
      ).lean();
      mongoSaved = Boolean(updatedDoc);
    }
  } catch (e) {
    console.warn('saveTelegramSettings Mongo error, mirroring to Firebase:', e);
  }

  let result: TelegramSettingsData;
  if (mongoSaved && updatedDoc?.value) {
    const val = updatedDoc.value;
    result = {
      ...DEFAULT_TELEGRAM_SETTINGS,
      ...val,
      botToken: val.botToken || DEFAULT_TELEGRAM_BOT_TOKEN,
      websiteUrl: migrateWebsiteUrl(val.websiteUrl) || DEFAULT_WEBSITE_URL,
      groups: Array.isArray(val.groups) ? val.groups : DEFAULT_TELEGRAM_SETTINGS.groups,
      logs: Array.isArray(val.logs) ? val.logs : [],
    };
    runAfterResponse(() => fbSetSetting('telegram_settings', result));
    return result;
  }

  const prev = await getTelegramSettings();
  const merged: any = { ...prev };
  for (const k of EDITABLE_TELEGRAM_FIELDS) {
    const v = (updates as any)[k];
    if (v === undefined) continue;
    if (k === 'botToken' && !String(v || '').trim()) continue;
    merged[k] = v;
  }
  if (updates.logs !== undefined) merged.logs = updates.logs.slice(0, 30);
  result = merged as TelegramSettingsData;

  const fbOk = await fbSetSetting('telegram_settings', result).catch(() => false);
  if (!fbOk) {
    throw new DatabaseUnavailableError();
  }
  return result;
}

async function appendTelegramLog(entry: Omit<TelegramLogEntry, 'id' | 'timestamp'>) {
  try {
    const newEntry: TelegramLogEntry = {
      ...entry,
      id: `tglog-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
    };
    // Atomic push: concurrent sends no longer overwrite each other's log entries
    await Setting?.updateOne(
      { key: 'telegram_settings' },
      { $push: { 'value.logs': { $each: [newEntry], $position: 0, $slice: 30 } } }
    );
    await markChanged('telegram');
  } catch (e) {}
}

async function migrateGroupChatIdIfNeeded(oldChatId: string, newChatId: string) {
  try {
    const current = await getTelegramSettings();
    const updatedGroups = current.groups.map((g) =>
      g.chatId === oldChatId ? { ...g, chatId: String(newChatId) } : g
    );
    await saveTelegramSettings({ groups: updatedGroups });
  } catch (e) {}
}

export async function testTelegramBotToken(botToken: string) {
  const res = await fetch(`https://api.telegram.org/bot${botToken}/getMe`, {
    method: 'GET',
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
  });
  return res.json();
}

export async function sendTelegramTextMessage(
  botToken: string,
  chatId: string,
  htmlText: string
): Promise<{ ok: boolean; error?: string; result?: any; migratedTo?: string }> {
  try {
    const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      signal: AbortSignal.timeout(15000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: htmlText,
        parse_mode: 'HTML',
        disable_web_page_preview: false,
      }),
    });
    const data = await res.json();

    // Auto handle Telegram basic group -> supergroup migration
    if (!data.ok && data.parameters?.migrate_to_chat_id) {
      const migratedId = String(data.parameters.migrate_to_chat_id);
      await migrateGroupChatIdIfNeeded(chatId, migratedId);
      const retryRes = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: 'POST',
        signal: AbortSignal.timeout(15000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: migratedId,
          text: htmlText,
          parse_mode: 'HTML',
          disable_web_page_preview: false,
        }),
      });
      const retryData = await retryRes.json();
      return {
        ok: Boolean(retryData.ok),
        error: retryData.description,
        result: retryData.result,
        migratedTo: migratedId,
      };
    }

    return {
      ok: Boolean(data.ok),
      error: data.description,
      result: data.result,
    };
  } catch (err: any) {
    return { ok: false, error: err.message || 'Telegram request failed' };
  }
}

export async function sendTelegramPhotoMessage(
  botToken: string,
  chatId: string,
  pngBuffer: Buffer,
  captionHtml: string
): Promise<{ ok: boolean; error?: string; result?: any; migratedTo?: string }> {
  try {
    const buildForm = (targetChatId: string) => {
      const formData = new FormData();
      formData.append('chat_id', targetChatId);
      if (captionHtml.length <= 1020) {
        formData.append('caption', captionHtml);
        formData.append('parse_mode', 'HTML');
      } else {
        // Never cut an HTML caption mid-tag (Telegram rejects broken entities) — fall back to plain text
        const plain = captionHtml
          .replace(/<[^>]+>/g, '')
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/&amp;/g, '&');
        formData.append('caption', plain.length > 1020 ? `${plain.slice(0, 1017)}...` : plain);
      }
      const blob = new Blob([new Uint8Array(pngBuffer)], { type: 'image/png' });
      formData.append('photo', blob, `Shopify-Catering-Orders-${Date.now()}.png`);
      return formData;
    };

    const res = await fetch(`https://api.telegram.org/bot${botToken}/sendPhoto`, {
      method: 'POST',
      signal: AbortSignal.timeout(30000),
      body: buildForm(chatId),
    });
    const data = await res.json();

    if (!data.ok && data.parameters?.migrate_to_chat_id) {
      const migratedId = String(data.parameters.migrate_to_chat_id);
      await migrateGroupChatIdIfNeeded(chatId, migratedId);
      const retryRes = await fetch(`https://api.telegram.org/bot${botToken}/sendPhoto`, {
        method: 'POST',
        signal: AbortSignal.timeout(30000),
        body: buildForm(migratedId),
      });
      const retryData = await retryRes.json();
      return {
        ok: Boolean(retryData.ok),
        error: retryData.description,
        result: retryData.result,
        migratedTo: migratedId,
      };
    }

    return {
      ok: Boolean(data.ok),
      error: data.description,
      result: data.result,
    };
  } catch (err: any) {
    return { ok: false, error: err.message || 'Telegram photo upload failed' };
  }
}

function escapeHtml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export async function sendMorningOrderReminder(
  cutoffDisplayTime = '09:20 AM',
  isTest = false
): Promise<{ sentCount: number; errors: string[] }> {
  if (!isTest && (await getHolidayToday())) return { sentCount: 0, errors: [] }; // holiday: no group messages
  const settings = await getTelegramSettings();
  if (!settings.botEnabled && !isTest) return { sentCount: 0, errors: [] };

  const activeGroups = (settings.groups || []).filter((g) => g.enabled && g.chatId.trim());
  if (activeGroups.length === 0) {
    return { sentCount: 0, errors: ['No active Telegram Group IDs configured.'] };
  }

  const website = settings.websiteUrl || DEFAULT_WEBSITE_URL;
  const text = [
    `${isTest ? '🧪 <b>[TEST ALERT]</b>\n' : ''}🍽️ <b>GOOD MORNING TEAM!</b> @everyone`,
    ``,
    `⏰ <b>Daily Catering Order Portal is NOW OPEN!</b>`,
    `Please submit your breakfast / snack order before <b>${escapeHtml(cutoffDisplayTime)}</b> (BDT).`,
    ``,
    `🔗 <b>Submit Your Order Here:</b>`,
    `<a href="${escapeHtml(website)}">${escapeHtml(website)}</a>`,
    ``,
    `⚠️ <i>Note: Ordering closes automatically at ${escapeHtml(cutoffDisplayTime)}.</i>`,
  ].join('\n');

  let sentCount = 0;
  const errors: string[] = [];

  for (const grp of activeGroups) {
    const r = await sendTelegramTextMessage(settings.botToken, grp.chatId.trim(), text);
    if (r.ok) {
      sentCount++;
      await appendTelegramLog({
        type: isTest ? 'test' : 'morning',
        status: 'success',
        groupId: r.migratedTo || grp.chatId,
        message: `Morning @everyone order alert sent to ${grp.label || grp.chatId}`,
      });
    } else {
      const errMsg = `${grp.label || grp.chatId}: ${r.error || 'Failed'}`;
      errors.push(errMsg);
      await appendTelegramLog({
        type: isTest ? 'test' : 'morning',
        status: 'error',
        groupId: grp.chatId,
        message: errMsg,
      });
    }
  }

  return { sentCount, errors };
}

/** "⏭️ Next duty (Mon, 15 Dec): Name" — the member on the next working day, from the duty roster. */
async function nextDutyLine(): Promise<string | null> {
  try {
    const { getNextDutyAfterToday } = await import('./rosterService');
    const [n, usernames] = await Promise.all([getNextDutyAfterToday(), getTelegramUsernames()]);
    if (!n) return null;
    const day = new Date(`${n.date}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
    return `⏭️ <b>Next duty</b> (${escapeHtml(day)}): ${mentionHtml(usernames, n.email, n.name)}${n.confirmed ? '' : ' <i>(by roster serial)</i>'}`;
  } catch {
    return null;
  }
}

/** Posts a roster change (a duty that was not completed, and the updated order) to every active group. */
export async function announceRosterChangeOnTelegram(input: {
  missedName: string;
  missedEmail?: string;
  missedDate: string;
  againDate: string;
  upcoming: { day: string; email: string; name: string }[];
}): Promise<number> {
  if (await getHolidayToday()) return 0; // holiday: no group messages
  const settings = await getTelegramSettings();
  if (!settings.botEnabled || !settings.dutyAlertEnabled) return 0;
  const activeGroups = (settings.groups || []).filter((g) => g.enabled && g.chatId.trim());
  if (!activeGroups.length) return 0;
  const website = (settings.websiteUrl || DEFAULT_WEBSITE_URL).replace(/\/+$/, '');
  const usernames = await getTelegramUsernames();
  const text = [
    `🔄 <b>DUTY ROSTER UPDATED</b>`,
    ``,
    `${mentionHtml(usernames, input.missedEmail, input.missedName)}'s duty on ${escapeHtml(input.missedDate)} was not marked completed,`,
    input.againDate
      ? `so ${escapeHtml(input.missedName)} keeps the serial and is on duty again <b>${escapeHtml(input.againDate)}</b>.`
      : `so ${escapeHtml(input.missedName)} keeps the serial and goes on the next available day.`,
    `Everyone after moves one day later.`,
    ``,
    `<b>Updated order</b>`,
    ...input.upcoming.map((l, i) => `${i + 1}. ${escapeHtml(l.day)}: ${mentionHtml(usernames, l.email, l.name)}`),
    ``,
    `🔗 <a href="${escapeHtml(website)}/roster">View duty roster</a>`,
  ].join('\n');

  let sent = 0;
  for (const grp of activeGroups) {
    const r = await sendTelegramTextMessage(settings.botToken, grp.chatId.trim(), text);
    await appendTelegramLog({
      type: 'duty',
      status: r.ok ? 'success' : 'error',
      groupId: r.migratedTo || grp.chatId,
      message: r.ok ? `Roster update sent (${input.missedName} missed ${input.missedDate})` : `${grp.label || grp.chatId}: ${r.error || 'Failed'}`,
    });
    if (r.ok) sent++;
  }
  return sent;
}

/**
 * Group reminder at the "mark completed" time (default 10:00 BDT): today's duty member is mentioned and
 * asked to mark the duty completed on the roster. Posted once per day, only while the duty is still not
 * completed, never on a holiday. Called by the scheduler every minute.
 */
export async function postDutyCompleteReminderIfDue(): Promise<string | null> {
  try {
    const { todayStr, totalMinutes } = getBangladeshTimeInfo();
    if (totalMinutes < (await getDutyCompleteReminderMinutes())) return null;
    await connectToDatabase();
    if (!DutyAssignment) return null;
    const duty: any = await DutyAssignment.findOne({ date: todayStr }).lean();
    if (!duty?.assignedUserEmail || duty.status === 'completed') return null;
    const key = `${todayStr}|${String(duty.assignedUserEmail).toLowerCase()}`;
    if (duty.telegramCompleteReminderFor === key) return null;
    if (await getHolidayToday()) return null;
    const settings = await getTelegramSettings();
    if (!settings.botEnabled || !settings.dutyAlertEnabled) return null;
    const activeGroups = (settings.groups || []).filter((g) => g.enabled && g.chatId.trim());
    if (!activeGroups.length) return null;

    // Claim first so overlapping scheduler runs post it once
    const claimed = await DutyAssignment.findOneAndUpdate(
      { date: todayStr, status: { $ne: 'completed' }, telegramCompleteReminderFor: { $ne: key } },
      { $set: { telegramCompleteReminderFor: key } },
      { new: true }
    );
    if (!claimed) return null;

    const usernames = await getTelegramUsernames();
    const who = mentionHtml(usernames, duty.assignedUserEmail, duty.assignedUserName);
    const website = (settings.websiteUrl || DEFAULT_WEBSITE_URL).replace(/\/+$/, '');
    const text = [
      `✅ <b>DUTY COMPLETION REMINDER</b>`,
      ``,
      `${who}, today's catering duty is not marked <b>completed</b> yet.`,
      `Once it is done, please open the roster and press <b>“Completed”</b>.`,
      `<i>If it stays unmarked, you remain first in line and go again on the next working day.</i>`,
      ``,
      `আজকের ক্যাটারিং ডিউটি শেষ হলে রোস্টারে “সম্পন্ন” চাপুন।`,
      ``,
      `🔗 <a href="${escapeHtml(website)}/roster">Mark completed on the roster</a>`,
    ].join('\n');

    let sent = 0;
    for (const grp of activeGroups) {
      const r = await sendTelegramTextMessage(settings.botToken, grp.chatId.trim(), text);
      await appendTelegramLog({
        type: 'duty',
        status: r.ok ? 'success' : 'error',
        groupId: r.migratedTo || grp.chatId,
        message: r.ok ? `Completion reminder sent for ${duty.assignedUserName} (${todayStr})` : `${grp.label || grp.chatId}: ${r.error || 'Failed'}`,
      });
      if (r.ok) sent++;
    }
    if (!sent) {
      // Nothing delivered: release the claim so the next run retries
      await DutyAssignment.updateOne({ date: todayStr, telegramCompleteReminderFor: key }, { $set: { telegramCompleteReminderFor: '' } });
      return 'telegram_complete_reminder_failed_will_retry';
    }
    return `telegram_complete_reminder_${todayStr}`;
  } catch (e) {
    console.warn('postDutyCompleteReminderIfDue error:', e);
    return null;
  }
}

export async function sendTelegramDutyNotification(
  duty: DailyDutyAssignment,
  isTest = false
): Promise<{ sentCount: number; errors: string[] }> {
  if (!isTest && (await getHolidayToday())) return { sentCount: 0, errors: [] }; // holiday: no group messages
  const settings = await getTelegramSettings();
  if ((!settings.botEnabled || !settings.dutyAlertEnabled) && !isTest) {
    return { sentCount: 0, errors: [] };
  }

  const activeGroups = (settings.groups || []).filter((g) => g.enabled && g.chatId.trim());
  if (activeGroups.length === 0) {
    return { sentCount: 0, errors: ['No active Telegram Group IDs configured.'] };
  }

  const website = (settings.websiteUrl || DEFAULT_WEBSITE_URL).replace(/\/+$/, '');
  const tasks = duty.tasks && duty.tasks.length > 0
    ? duty.tasks
    : ['Collect catering payments from members', 'Purchase fresh refreshments', 'Deliver and distribute on time'];
  const tasksList = tasks.map((t, i) => `   ${i + 1}. ${escapeHtml(t)}`).join('\n');
  const autoAssigned = /roster/i.test(duty.assignedByName || '');
  const prettyDay = (() => {
    const d = new Date(`${duty.date}T00:00:00Z`);
    return Number.isNaN(d.getTime())
      ? duty.date
      : d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  })();
  const [nextLine, usernames] = await Promise.all([nextDutyLine(), getTelegramUsernames()]);
  const who = mentionHtml(usernames, duty.assignedUserEmail, duty.assignedUserName);
  const assignment = autoAssigned
    ? 'Automatically assigned by the duty roster (serial rotation)'
    : `Assigned by ${escapeHtml(duty.assignedByName || 'Administrator')}`;

  const text = [
    isTest ? '🧪 <b>[TEST MESSAGE]</b>\n' : null,
    `🍽️ <b>TODAY'S CATERING DUTY</b>`,
    `<i>${escapeHtml(prettyDay)}</i>`,
    ``,
    `${(() => { const h = getBangladeshTimeInfo().hours; return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Hello'; })()}, team! 👋`,
    `Today's catering duty is with:`,
    ``,
    `👤 ${who}${who.startsWith('@') ? ` (<b>${escapeHtml(duty.assignedUserName)}</b>)` : ''}`,
    duty.assignedUserPhone ? `📞 <code>${escapeHtml(duty.assignedUserPhone)}</code>` : null,
    `🗂️ ${assignment}`,
    ``,
    `<b>Responsibilities for today</b>`,
    tasksList,
    duty.instructions ? `\n📝 <b>Note:</b> <i>${escapeHtml(duty.instructions)}</i>` : null,
    ``,
    `${who}, thank you for taking care of the team today. 🙏`,
    `Everyone else — please keep your payment ready and place your order before the cutoff.`,
    nextLine ? `\n${nextLine}` : null,
    ``,
    `🔗 <a href="${escapeHtml(website)}/roster">View duty roster</a>  •  <a href="${escapeHtml(website)}">Open portal</a>`,
  ]
    .filter((line): line is string => line !== null)
    .join('\n')
    .replace(/\n{3,}/g, '\n\n');

  let sentCount = 0;
  const errors: string[] = [];

  for (const grp of activeGroups) {
    const r = await sendTelegramTextMessage(settings.botToken, grp.chatId.trim(), text);
    if (r.ok) {
      sentCount++;
      await appendTelegramLog({
        type: isTest ? 'test' : 'duty',
        status: 'success',
        groupId: r.migratedTo || grp.chatId,
        message: `Duty alert sent for ${duty.assignedUserName} (${duty.date})`,
      });
    } else {
      const errMsg = `${grp.label || grp.chatId}: ${r.error || 'Failed'}`;
      errors.push(errMsg);
      await appendTelegramLog({
        type: isTest ? 'test' : 'duty',
        status: 'error',
        groupId: grp.chatId,
        message: errMsg,
      });
    }
  }

  return { sentCount, errors };
}

export function getTodaysOrdersBDT(allOrders: OrderData[], todayStr: string): OrderData[] {
  return (allOrders || []).filter((o) => {
    if (!o.orderDate) return false;
    const d = new Date(o.orderDate);
    if (isNaN(d.getTime())) return false;
    const bdDate = new Date(d.getTime() + (6 * 60 + d.getTimezoneOffset()) * 60 * 1000);
    const y = bdDate.getFullYear();
    const m = String(bdDate.getMonth() + 1).padStart(2, '0');
    const day = String(bdDate.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}` === todayStr;
  });
}

export async function sendOrderClosedAndTableReport(
  isTest = false,
  customDateLabel?: string
): Promise<{ sentCount: number; ordersCount: number; errors: string[] }> {
  if (!isTest && (await getHolidayToday())) return { sentCount: 0, ordersCount: 0, errors: [] }; // holiday: no group messages
  const settings = await getTelegramSettings();
  if ((!settings.botEnabled || !settings.cutoffAlertEnabled) && !isTest) {
    return { sentCount: 0, ordersCount: 0, errors: [] };
  }

  const activeGroups = (settings.groups || []).filter((g) => g.enabled && g.chatId.trim());
  if (activeGroups.length === 0) {
    return { sentCount: 0, ordersCount: 0, errors: ['No active Telegram Group IDs configured.'] };
  }

  const { todayStr } = getBangladeshTimeInfo();
  const targetDate = customDateLabel || todayStr;
  const allOrders = await getAllOrders();
  const todaysOrders = getTodaysOrdersBDT(allOrders, targetDate).filter((o) => o.status !== 'Cancelled');

  const totalBill = todaysOrders.reduce((s, o) => s + (Number(o.totalBill) || 0), 0);
  const totalPaid = todaysOrders.reduce((s, o) => s + Math.min(Number(o.paidAmount) || 0, Number(o.totalBill) || 0), 0);
  const totalDue = todaysOrders.reduce((s, o) => s + (o.paymentMethod !== 'Wallet' && o.changeDue < 0 ? Math.abs(o.changeDue) : 0), 0);
  const collRate = totalBill > 0 ? Math.min(100, (totalPaid / totalBill) * 100) : 0;

  // Item-wise totals, e.g. "Singara: 12 pcs" — what needs to be bought / delivered today
  const itemSummary = summarizeOrderItems(todaysOrders);
  const MAX_CAPTION_ITEMS = 12;
  const itemLines = itemSummary.rows
    .slice(0, MAX_CAPTION_ITEMS)
    .map((r) => `• ${escapeHtml(r.name)}: <b>${r.quantity} pcs</b>`);
  if (itemSummary.rows.length > MAX_CAPTION_ITEMS) {
    itemLines.push(`• <i>+${itemSummary.rows.length - MAX_CAPTION_ITEMS} more items (see table)</i>`);
  }
  const nextLine = isTest ? null : await nextDutyLine();
  const itemBlock =
    itemLines.length > 0
      ? [``, `🥟 <b>Item-wise Count (${itemSummary.totalPieces} pcs total):</b>`, ...itemLines]
      : [];

  const captionHtml = [
    `${isTest ? '🧪 <b>[TEST REPORT]</b>\n' : ''}🔒 <b>DAILY ORDERS CLOSED FOR TODAY (${escapeHtml(targetDate)})</b>`,
    ``,
    `📊 <b>Executive Order Summary:</b>`,
    `• Total Orders: <b>${todaysOrders.length}</b>`,
    `• Total Billed: <b>Tk ${totalBill.toFixed(2)}</b>`,
    `• Total Collected: <b>Tk ${totalPaid.toFixed(2)}</b> (${collRate.toFixed(0)}%)`,
    totalDue > 0 ? `• Outstanding Due: <b>Tk ${totalDue.toFixed(2)}</b>` : `• Status: <b>All Accounts Settled</b>`,
    ...itemBlock,
    ...(nextLine ? [``, nextLine] : []),
    ``,
    `👇 <i>Complete Master Order Table attached below</i>`,
  ].join('\n');

  let pngBuffer: Buffer | null = null;
  if (settings.sendTableImageOnClose || isTest) {
    try {
      pngBuffer = await generateOrdersTablePngBuffer(
        todaysOrders,
        targetDate,
        'Shopify Catering - Closed Orders Summary'
      );
    } catch (imgErr) {
      console.error('Failed to render table PNG image:', imgErr);
    }
  }

  let sentCount = 0;
  const errors: string[] = [];

  for (const grp of activeGroups) {
    let res = pngBuffer
      ? await sendTelegramPhotoMessage(settings.botToken, grp.chatId.trim(), pngBuffer, captionHtml)
      : await sendTelegramTextMessage(settings.botToken, grp.chatId.trim(), captionHtml);
    if (!res.ok && pngBuffer) {
      // Image upload failed (size / timeout) — still deliver the summary as text
      res = await sendTelegramTextMessage(settings.botToken, grp.chatId.trim(), captionHtml);
    }

    if (res.ok) {
      sentCount++;
      await appendTelegramLog({
        type: isTest ? 'test' : 'cutoff',
        status: 'success',
        groupId: res.migratedTo || grp.chatId,
        message: `Orders closed & table image report sent (${todaysOrders.length} orders)`,
      });
    } else {
      const errMsg = `${grp.label || grp.chatId}: ${res.error || 'Failed'}`;
      errors.push(errMsg);
      await appendTelegramLog({
        type: isTest ? 'test' : 'cutoff',
        status: 'error',
        groupId: grp.chatId,
        message: errMsg,
      });
    }
  }

  return { sentCount, ordersCount: todaysOrders.length, errors };
}

/**
 * Sends today's duty alert once per (date + assignee). Atomic claim on the duty document,
 * so repeated saves / concurrent scheduler runs never duplicate it; a reassignment sends again.
 * Future-dated duties are sent on their own day by the scheduler.
 */
export async function notifyDutyIfDue(duty: DailyDutyAssignment | null | undefined): Promise<boolean> {
  try {
    if (!duty || !duty.date || !duty.assignedUserEmail) return false;
    const { todayStr, totalMinutes } = getBangladeshTimeInfo();
    if (duty.date !== todayStr) return false;
    // Announced at the configured duty time (default 8:30 AM); earlier assignments wait for the scheduler
    if (totalMinutes < (await getDutyAlertMinutes())) return false;

    await connectToDatabase();
    if (!DutyAssignment) return false;
    const key = `${duty.date}|${duty.assignedUserEmail.toLowerCase()}`;
    const claimed = await DutyAssignment.findOneAndUpdate(
      { date: duty.date, telegramNotifiedFor: { $ne: key } },
      { $set: { telegramNotifiedFor: key } },
      { new: true }
    );
    if (!claimed) return false;

    const r = await sendTelegramDutyNotification(duty, false);
    if (r.sentCount === 0) {
      // roll back so the scheduler can retry later
      await DutyAssignment.updateOne({ date: duty.date, telegramNotifiedFor: key }, { $set: { telegramNotifiedFor: '' } });
      return false;
    }
    return true;
  } catch (e) {
    console.warn('notifyDutyIfDue error:', e);
    return false;
  }
}

/**
 * Idempotent daily scheduler (called every few minutes by the server-side scheduler):
 * (1) Morning order reminder  (2) Today's duty alert  (3) Cutoff "orders closed" report + table image.
 * Each send is claimed atomically per day; if delivery fails the claim is released so the next run retries.
 */
export async function checkAndRunTelegramAutomations() {
  const actions: string[] = [];
  try {
    await connectToDatabase();
    const settings = await getTelegramSettings();
    if (!settings.botEnabled || !settings.groups?.some((g) => g.enabled)) {
      return { executed: actions, skipped: 'Bot disabled or no active groups' };
    }
    const holiday = await getHolidayToday();
    if (holiday) {
      return { executed: actions, skipped: `Holiday ${holiday.date}: no order reminder / cutoff report` };
    }

    const orderControlDoc = Setting ? await Setting.findOne({ key: 'order_control' }).lean() : null;
    const orderCtrl = (orderControlDoc as any)?.value || {
      ordersEnabled: true,
      dailyCutoffTime: '09:20',
      cutoffEnabled: true,
    };

    const { todayStr, totalMinutes } = getBangladeshTimeInfo();

    const [mH, mM] = (settings.morningAlertTime || '08:20').split(':').map(Number);
    const morningMins = (isNaN(mH) ? 8 : mH) * 60 + (isNaN(mM) ? 20 : mM);

    const [cH, cM] = (orderCtrl.dailyCutoffTime || '09:20').split(':').map(Number);
    const cutoffMins = (isNaN(cH) ? 9 : cH) * 60 + (isNaN(cM) ? 20 : cM);

    const ampm = (isNaN(cH) ? 9 : cH) >= 12 ? 'PM' : 'AM';
    const dHour = ((isNaN(cH) ? 9 : cH) % 12) || 12;
    const cutoffDisplay = `${String(dHour).padStart(2, '0')}:${String(isNaN(cM) ? 20 : cM).padStart(2, '0')} ${ampm}`;

    // Ensure telegram_settings exists before atomic lock attempts
    if (Setting) {
      const exists = await Setting.findOne({ key: 'telegram_settings' }).lean();
      if (!exists) {
        await Setting.updateOne(
          { key: 'telegram_settings' },
          { $setOnInsert: { value: { ...settings, logs: [] } } },
          { upsert: true }
        );
      }
    }

    const claim = async (field: 'lastMorningAlertDate' | 'lastCutoffReportDate') => {
      if (!Setting) return null;
      const prev = (settings as any)[field] || '';
      const doc = await Setting.findOneAndUpdate(
        { key: 'telegram_settings', [`value.${field}`]: { $ne: todayStr } },
        { $set: { [`value.${field}`]: todayStr } },
        { new: true }
      );
      return doc ? { prev } : null;
    };
    const release = async (field: 'lastMorningAlertDate' | 'lastCutoffReportDate', prev: string) => {
      await Setting?.updateOne(
        { key: 'telegram_settings', [`value.${field}`]: todayStr },
        { $set: { [`value.${field}`]: prev } }
      ).catch(() => {});
    };

    // 1. Morning reminder (once per day, inside [morningTime .. cutoffTime])
    if (
      settings.morningAlertEnabled &&
      orderCtrl.ordersEnabled !== false &&
      totalMinutes >= morningMins &&
      totalMinutes < cutoffMins &&
      settings.lastMorningAlertDate !== todayStr
    ) {
      const lock = await claim('lastMorningAlertDate');
      if (lock) {
        const r = await sendMorningOrderReminder(cutoffDisplay, false).catch(() => ({ sentCount: 0, errors: ['exception'] }));
        if (r.sentCount > 0) actions.push(`sent_morning_alert_${todayStr}`);
        else {
          await release('lastMorningAlertDate', lock.prev);
          actions.push(`morning_alert_failed_will_retry`);
        }
      }
    }

    // 2. Today's duty alert (for duties assigned in advance)
    if (settings.dutyAlertEnabled && DutyAssignment) {
      // Duties saved before this field existed were already announced at assignment time — skip them
      const todayDuty: any = await DutyAssignment.findOne({ date: todayStr, telegramNotifiedFor: { $exists: true } }).lean();
      if (todayDuty) {
        const sent = await notifyDutyIfDue({ ...todayDuty, id: todayDuty._id?.toString() } as DailyDutyAssignment);
        if (sent) actions.push(`sent_duty_alert_${todayStr}`);
      }
    }

    // 3. Cutoff report (once per day, AT the cutoff minute; skipped when orders are disabled e.g. holidays)
    if (
      settings.cutoffAlertEnabled &&
      orderCtrl.cutoffEnabled !== false &&
      orderCtrl.ordersEnabled !== false &&
      totalMinutes >= cutoffMins &&
      settings.lastCutoffReportDate !== todayStr
    ) {
      const lock = await claim('lastCutoffReportDate');
      if (lock) {
        const r = await sendOrderClosedAndTableReport(false, todayStr).catch(() => ({ sentCount: 0, ordersCount: 0, errors: ['exception'] }));
        if (r.sentCount > 0) actions.push(`sent_cutoff_report_${todayStr}`);
        else {
          await release('lastCutoffReportDate', lock.prev);
          actions.push(`cutoff_report_failed_will_retry`);
        }
      }
    }

    return { executed: actions, todayStr, bdMinutes: totalMinutes };
  } catch (err: any) {
    console.warn('checkAndRunTelegramAutomations error:', err);
    return { executed: actions, error: err.message };
  }
}
