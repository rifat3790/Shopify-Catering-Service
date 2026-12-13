import { connectToDatabase } from './mongodb';
import DutyAssignment from './models/DutyAssignment';
import PushSubscription from './models/PushSubscription';
import { sendPush } from './pushService';
import { getBangladeshTimeInfo, getDutyAlertMinutes, getDutyCompleteReminderMinutes } from './telegramService';
import type { DailyDutyAssignment } from './types';

type DutyLike = Pick<DailyDutyAssignment, 'date' | 'assignedUserEmail' | 'assignedUserName'> &
  Partial<Pick<DailyDutyAssignment, 'tasks' | 'instructions' | 'assignedByName'>>;

/** "2026-12-09" -> "Wed, 9 Dec 2026" */
function prettyDate(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return date;
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

const dutyKey = (d: DutyLike) => `${d.date}|${String(d.assignedUserEmail || '').toLowerCase()}`;

function taskLines(d: DutyLike): string[] {
  const tasks = Array.isArray(d.tasks) && d.tasks.length ? d.tasks : [];
  return tasks.slice(0, 4).map((t) => `• ${t}`);
}

/** The urgent "you are on duty today" alert for the assigned member. */
async function sendTodayAlert(d: DutyLike): Promise<number> {
  return sendPush(
    { emails: [d.assignedUserEmail] },
    {
      title: '🚨 TODAY: You are on catering duty!',
      body: [
        `আজ আপনার ক্যাটারিং ডিউটি — ${prettyDate(d.date)}`,
        ...taskLines(d),
        'Open the app to acknowledge.',
      ].join('\n'),
      url: '/user',
      tag: `sc-duty-today-${d.date}`,
      priority: 'urgent',
    }
  );
}

/**
 * Called when an admin assigns (or reassigns) a duty: the selected member gets a personal alert right away.
 * A duty for today gets the urgent "today" alert (and is marked so the morning reminder doesn't repeat it);
 * a future duty gets an "upcoming duty" alert now and the "today" alert on the day.
 */
export async function pushDutyAssigned(duty: DutyLike | null | undefined): Promise<void> {
  if (!duty?.date || !duty.assignedUserEmail) return;
  const { todayStr } = getBangladeshTimeInfo();

  if (duty.date === todayStr) {
    await sendTodayAlertOnce(duty);
    return;
  }
  if (duty.date < todayStr) return; // past date: nothing to remind about

  await sendPush(
    { emails: [duty.assignedUserEmail] },
    {
      title: `📅 Catering duty assigned: ${prettyDate(duty.date)}`,
      body: [
        `${prettyDate(duty.date)} তারিখে আপনার ক্যাটারিং ডিউটি।`,
        duty.assignedByName ? `Assigned by ${duty.assignedByName}` : '',
        "You'll get a reminder that morning.",
      ]
        .filter(Boolean)
        .join('\n'),
      url: '/user',
      tag: `sc-duty-${duty.date}`,
      priority: 'urgent',
    }
  );
}

/** Tells the previous member that a duty is no longer theirs. */
export async function pushDutyMovedAway(previous: DutyLike, updated: DutyLike): Promise<void> {
  if (!previous?.assignedUserEmail) return;
  await sendPush(
    { emails: [previous.assignedUserEmail] },
    {
      title: `ℹ️ Duty changed: ${prettyDate(previous.date)}`,
      body: [
        `Your catering duty for ${prettyDate(previous.date)} is now with ${updated.assignedUserName}.`,
        `${prettyDate(previous.date)} তারিখের ডিউটি এখন ${updated.assignedUserName}-এর।`,
      ].join('\n'),
      url: '/user',
      tag: `sc-duty-${previous.date}`,
      priority: 'high',
    }
  );
}

/**
 * Sends the "today" alert once per (date + member). Claimed atomically on the duty document, so repeated saves
 * and parallel scheduler runs never send twice; released when nothing was delivered so a later run can retry.
 */
async function sendTodayAlertOnce(d: DutyLike): Promise<'sent' | 'failed' | 'skipped'> {
  const conn = await connectToDatabase();
  if (!conn || !DutyAssignment) return 'skipped';
  const email = String(d.assignedUserEmail || '').toLowerCase();
  // Member has not turned notifications on yet: nothing to send (the scheduler tries again once they do)
  const devices = PushSubscription ? await PushSubscription.countDocuments({ email }) : 0;
  if (!devices) return 'skipped';

  const key = dutyKey(d);
  const claimed = await DutyAssignment.findOneAndUpdate(
    { date: d.date, pushNotifiedFor: { $ne: key } },
    { $set: { pushNotifiedFor: key } },
    { new: true }
  );
  if (!claimed) return 'skipped';

  const delivered = await sendTodayAlert(d);
  if (delivered === 0) {
    await DutyAssignment.updateOne({ date: d.date, pushNotifiedFor: key }, { $set: { pushNotifiedFor: '' } });
    return 'failed';
  }
  return 'sent';
}

/**
 * Scheduler step (runs every few minutes): from the duty alert time (default 8:30 AM Bangladesh time), sends today's duty member
 * the urgent alert once. Claimed atomically so parallel runs never send twice; released if it could not be delivered.
 */
export async function pushTodayDutyIfDue(): Promise<string | null> {
  try {
    const { todayStr, totalMinutes } = getBangladeshTimeInfo();
    if (totalMinutes < (await getDutyAlertMinutes())) return null;
    const conn = await connectToDatabase();
    if (!conn || !DutyAssignment) return null;

    const duty: any = await DutyAssignment.findOne({ date: todayStr }).lean();
    if (!duty?.assignedUserEmail) return null;
    if (duty.pushNotifiedFor === dutyKey(duty)) return null;

    const r = await sendTodayAlertOnce(duty);
    if (r === 'sent') return `sent_duty_push_${todayStr}`;
    if (r === 'failed') return 'duty_push_failed_will_retry';
    return null;
  } catch (e) {
    console.warn('pushTodayDutyIfDue error:', e);
    return null;
  }
}

/**
 * Scheduler step: at the "mark completed" reminder time (default 10:00 AM Bangladesh time) today's duty member
 * gets a push asking them to press "Completed" on the roster. Once per (date + member), only while the duty is
 * not completed yet; claimed atomically and released when nothing could be delivered so a later run retries.
 */
export async function pushCompleteReminderIfDue(): Promise<string | null> {
  try {
    const { todayStr, totalMinutes } = getBangladeshTimeInfo();
    if (totalMinutes < (await getDutyCompleteReminderMinutes())) return null;
    const conn = await connectToDatabase();
    if (!conn || !DutyAssignment) return null;

    const duty: any = await DutyAssignment.findOne({ date: todayStr }).lean();
    if (!duty?.assignedUserEmail || duty.status === 'completed') return null;
    const key = dutyKey(duty);
    if (duty.completeReminderFor === key) return null;
    const devices = PushSubscription ? await PushSubscription.countDocuments({ email: String(duty.assignedUserEmail).toLowerCase() }) : 0;
    if (!devices) return null;

    const claimed = await DutyAssignment.findOneAndUpdate(
      { date: todayStr, status: { $ne: 'completed' }, completeReminderFor: { $ne: key } },
      { $set: { completeReminderFor: key } },
      { new: true }
    );
    if (!claimed) return null;

    const delivered = await sendPush(
      { emails: [duty.assignedUserEmail] },
      {
        title: '✅ Please mark your duty completed',
        body: [
          `আজকের (${prettyDate(todayStr)}) ক্যাটারিং ডিউটি শেষ হলে রোস্টারে "সম্পন্ন" চাপুন।`,
          'Open the roster and press "Completed" once the duty is done — otherwise you stay first in line.',
        ].join('\n'),
        url: '/roster',
        tag: `sc-duty-complete-${todayStr}`,
        priority: 'high',
      }
    );
    if (delivered === 0) {
      await DutyAssignment.updateOne({ date: todayStr, completeReminderFor: key }, { $set: { completeReminderFor: '' } });
      return 'complete_reminder_failed_will_retry';
    }
    return `sent_complete_reminder_${todayStr}`;
  } catch (e) {
    console.warn('pushCompleteReminderIfDue error:', e);
    return null;
  }
}
