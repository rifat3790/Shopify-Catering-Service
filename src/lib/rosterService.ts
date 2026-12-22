import { connectToDatabase, DatabaseUnavailableError } from './mongodb';
import RosterPlan from './models/RosterPlan';
import RosterAvailability from './models/RosterAvailability';
import Setting from './models/Setting';
import DutyAssignment from './models/DutyAssignment';
import {
  getAllUsers,
  getAllDailyDuties,
  getDailyDutyForDate,
  assignDailyDuty,
  claimDailyDutyIfOpen,
  updateDailyDutyStatus,
} from './dataStore';
import { getBangladeshTimeInfo, notifyDutyIfDue, getDutyAlertMinutes } from './telegramService';
import { pushDutyAssigned, pushDutyMovedAway } from './dutyPush';
import { sendPush } from './pushService';
import { createNotification } from './notificationService';
import { runAfterResponse } from './runAfterResponse';
import {
  buildRoster,
  sanitizeConfig,
  sanitizeOffDays,
  suggestionFor,
  unavailableReason,
  addDays,
  isIsoDate,
  isDutyDone,
  isCountedDuty,
  STRICT_ROTATION_START,
  WEEKDAY_NAMES,
  RosterAvailabilityEntry,
  UnavailableReason,
  RosterConfig,
  RosterMember,
  RosterPlanEntry,
  RosterResult,
} from './rosterEngine';
import type { DailyDutyAssignment, UserRecord } from './types';
import type { Requester } from './serverAuth';

const CONFIG_KEY = 'roster_config';
const norm = (s?: string | null) => String(s || '').toLowerCase().trim();

export class RosterError extends Error {
  constructor(message: string, public status = 400, public code?: string) {
    super(message);
  }
}

const MAX_LEAVE_DAYS = 120;
const LEAVE_HISTORY_DAYS = 90; // ended leaves older than this are pruned on the next edit

const reasonText = (r: UnavailableReason, date: string) =>
  r === 'leave' ? `on leave on ${date}` : `off every ${WEEKDAY_NAMES[new Date(`${date}T00:00:00Z`).getUTCDay()]}`;

async function loadAvailability(): Promise<RosterAvailabilityEntry[]> {
  if (!RosterAvailability) return [];
  const docs: any[] = await RosterAvailability.find({}).lean();
  return docs.map((d) => ({
    email: norm(d.email),
    offDays: sanitizeOffDays(d.offDays),
    leaves: (d.leaves || []).map((l: any) => ({
      id: String(l.id),
      from: l.from,
      to: l.to,
      reason: l.reason || '',
      createdByName: l.createdByName || '',
    })),
  }));
}

function toMember(u: UserRecord): RosterMember {
  return {
    id: u.id,
    name: u.name || u.email.split('@')[0],
    email: norm(u.email),
    avatar: u.avatar || '',
    department: u.department || '',
    phone: u.phone || '',
    joinedAt: u.createdAt || '',
  };
}

export async function getRosterConfig(): Promise<RosterConfig> {
  const conn = await connectToDatabase();
  if (!conn || !Setting) return sanitizeConfig(null);
  const doc: any = await Setting.findOne({ key: CONFIG_KEY }).lean().catch(() => null);
  return sanitizeConfig(doc?.value);
}

export interface RosterState {
  result: RosterResult;
  config: RosterConfig;
  members: RosterMember[];
  history: DailyDutyAssignment[]; // completed duties, newest first
  unfinished: DailyDutyAssignment[]; // past duties never marked completed (those members are owed a turn)
  availability: RosterAvailabilityEntry[];
  duties: DailyDutyAssignment[];
}

export async function loadRosterState(): Promise<RosterState> {
  const conn = await connectToDatabase();
  if (!conn || !RosterPlan) throw new DatabaseUnavailableError();
  const { todayStr } = getBangladeshTimeInfo();

  const [users, duties, plans, config, availability] = await Promise.all([
    getAllUsers(),
    getAllDailyDuties(),
    RosterPlan.find({ date: { $gte: todayStr } }).lean(),
    getRosterConfig(),
    loadAvailability(),
  ]);

  // Only approved members take part (pending / rejected sign-ups never appear in the rotation)
  const members = users
    .filter((u) => u.email && (!u.status || u.status === 'approved'))
    .map(toMember);

  const result = buildRoster({
    today: todayStr,
    members,
    duties: duties.map((d) => ({ ...d, assignedUserEmail: norm(d.assignedUserEmail) })),
    plans: (plans as any[]).map(
      (p): RosterPlanEntry => ({
        date: p.date,
        pinnedEmail: p.pinnedEmail,
        pinnedByName: p.pinnedByName,
        declinedEmails: p.declinedEmails || [],
      })
    ),
    config,
    availability,
  });

  // Only completed duties are history; past duties never completed are listed separately
  const history = duties
    .filter((d) => d.date <= todayStr && isCountedDuty(d)) // history starts at STRICT_ROTATION_START
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 30);
  const unfinished = duties
    .filter((d) => d.date < todayStr && d.date >= STRICT_ROTATION_START && !isDutyDone(d))
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 30);

  return { result, config, members, history, unfinished, availability, duties };
}

function assertActionableDate(state: RosterState, date: string) {
  if (date < state.result.today) throw new RosterError('This date has already passed.');
  if (!state.result.days.some((d) => d.date === date)) {
    throw new RosterError('This date is not part of the current roster (check the working days).');
  }
}

function findMember(state: RosterState, email: string): RosterMember {
  const m = state.members.find((x) => x.email === norm(email));
  if (!m) throw new RosterError('Member not found or not approved.', 404);
  return m;
}

function availOf(state: RosterState, email: string) {
  return state.availability.find((a) => a.email === norm(email));
}

function actorName(state: RosterState, requester: Requester) {
  return state.members.find((m) => m.email === requester.email)?.name || requester.email.split('@')[0];
}

function afterAssigned(duty: DailyDutyAssignment, previous: DailyDutyAssignment | null, message: string) {
  runAfterResponse(async () => {
    await notifyDutyIfDue(duty).catch((e) => console.warn('Telegram duty notify skipped:', e));
    await pushDutyAssigned(duty).catch((e) => console.warn('Duty push skipped:', e));
    if (previous && norm(previous.assignedUserEmail) !== norm(duty.assignedUserEmail)) {
      await pushDutyMovedAway(previous, duty).catch((e) => console.warn('Duty push skipped:', e));
    }
    await createNotification({
      type: 'duty',
      title: 'Catering duty confirmed',
      message,
      actorName: duty.assignedUserName,
      actorEmail: duty.assignedUserEmail,
      actorAvatar: duty.assignedUserAvatar || '',
      link: '/roster',
    });
  });
}

/** Member accepts the suggestion shown for them on `date` -> becomes the assignment (first come, first served). */
export async function acceptSuggestion(requester: Requester, date: string) {
  // The roster is automatic now: a scheduled member is assigned on the day itself. Accepting a future date
  // used to fix that member there and pushed the rest of the line out of serial order.
  if (date > getBangladeshTimeInfo().todayStr) {
    throw new RosterError('No need to accept: the roster assigns you automatically on the day.', 409);
  }
  const state = await loadRosterState();
  assertActionableDate(state, date);
  const sug = suggestionFor(state.result, date);
  if (!sug) throw new RosterError('This date is already assigned.', 409);
  if (sug.email !== requester.email) throw new RosterError('You are not the suggested member for this date.', 403);
  const me = findMember(state, requester.email);
  const myReason = unavailableReason(availOf(state, me.email), me.email, date);
  if (myReason) throw new RosterError(`You are ${reasonText(myReason, date)}.`, 409, 'UNAVAILABLE');

  const duty = await claimDailyDutyIfOpen({
    date,
    assignedUserId: me.id,
    assignedUserName: me.name,
    assignedUserEmail: me.email,
    assignedUserAvatar: me.avatar,
    assignedUserPhone: me.phone,
    assignedByUserId: me.id,
    assignedByName: `${me.name} (accepted roster)`,
  });
  if (!duty) throw new RosterError('Someone else was just assigned to this date.', 409);
  await RosterPlan.deleteOne({ date }).catch(() => {});
  afterAssigned(duty, null, `${me.name} accepted catering duty for ${date}`);
  return duty;
}

/**
 * "Can't make it": the scheduled member is skipped for that date and the next member in line takes it.
 * The member themself, or an admin / super admin on their behalf.
 */
export async function declineSuggestion(requester: Requester, date: string, isAdmin = false) {
  const state = await loadRosterState();
  assertActionableDate(state, date);
  const sug = suggestionFor(state.result, date);
  if (!sug) throw new RosterError('Nobody is scheduled on this date (it may already be confirmed).', 409);
  if (!isAdmin && sug.email !== requester.email) throw new RosterError('You are not the scheduled member for this date.', 403);
  const me = findMember(state, sug.email);
  const by = sug.email === requester.email ? '' : actorName(state, requester);

  const plan: any = await RosterPlan.findOne({ date }).lean();
  const unpin = norm(plan?.pinnedEmail) === me.email ? { pinnedEmail: '', pinnedByEmail: '', pinnedByName: '' } : {};
  await RosterPlan.updateOne(
    { date },
    { $addToSet: { declinedEmails: me.email }, $set: unpin },
    { upsert: true }
  );
  runAfterResponse(() =>
    createNotification({
      type: 'duty',
      title: 'Roster suggestion declined',
      message: by
        ? `${by} skipped ${me.name} for catering duty on ${date}; the roster moved to the next member`
        : `${me.name} can't take catering duty on ${date}; the roster moved to the next member`,
      actorName: me.name,
      actorEmail: me.email,
      actorAvatar: me.avatar || '',
      link: '/roster',
    })
  );
}

/** Admin changes the suggested member for a date. The member still has to accept. */
export async function pinSuggestion(requester: Requester, date: string, email: string) {
  const state = await loadRosterState();
  assertActionableDate(state, date);
  if (!suggestionFor(state.result, date)) {
    const day = state.result.days.find((d) => d.date === date);
    if (day?.kind === 'assigned') throw new RosterError('This date is already assigned. Use "Assign" to change it.', 409);
  }
  const member = findMember(state, email);
  const pinReason = unavailableReason(availOf(state, member.email), member.email, date);
  if (pinReason) {
    throw new RosterError(`${member.name} is ${reasonText(pinReason, date)} and can't be suggested.`, 409, 'UNAVAILABLE');
  }
  const by = actorName(state, requester);
  await RosterPlan.updateOne(
    { date },
    {
      $set: { pinnedEmail: member.email, pinnedByEmail: requester.email, pinnedByName: by },
      $pull: { declinedEmails: member.email },
    },
    { upsert: true }
  );
  runAfterResponse(() =>
    sendPush(
      { emails: [member.email] },
      {
        title: `📋 Roster: you are suggested for ${date}`,
        body: `${by} suggested you for catering duty on ${date}. Open the roster to accept.\n${date} তারিখের ডিউটির জন্য আপনাকে সাজেস্ট করা হয়েছে।`,
        url: '/roster',
        tag: `sc-roster-${date}`,
        priority: 'high',
      }
    ).catch((e) => console.warn('Roster push skipped:', e))
  );
}

/** Admin assigns directly: confirmed immediately (auto-accepted), replacing any suggestion / assignment. */
export async function assignDirect(requester: Requester, date: string, email: string, force = false) {
  const state = await loadRosterState();
  assertActionableDate(state, date);
  const member = findMember(state, email);
  const r = unavailableReason(availOf(state, member.email), member.email, date);
  if (r && !force) {
    throw new RosterError(`${member.name} is ${reasonText(r, date)}. Assign anyway?`, 409, 'UNAVAILABLE');
  }
  const by = actorName(state, requester);
  const previous = await getDailyDutyForDate(date).catch(() => null);

  const duty = await assignDailyDuty({
    date,
    assignedUserId: member.id,
    assignedUserName: member.name,
    assignedUserEmail: member.email,
    assignedUserAvatar: member.avatar,
    assignedUserPhone: member.phone,
    assignedByUserId: requester.dbId || requester.uid,
    assignedByName: by,
  });
  await RosterPlan.deleteOne({ date }).catch(() => {});
  afterAssigned(duty, previous, `${by} assigned catering duty for ${date} to ${member.name}`);
  return duty;
}

/**
 * Admin marks a date as a full holiday: nobody has duty that day. Any unfinished assignment for that date is
 * removed (with its skips / picks), and the serial continues on the next working day.
 */
export async function addHoliday(requester: Requester, date: string, reason: unknown) {
  const { todayStr } = getBangladeshTimeInfo();
  if (date < todayStr) throw new RosterError('This date has already passed.');
  const config = await getRosterConfig();
  const text = typeof reason === 'string' ? reason.trim().slice(0, 80) : '';
  const holidays = [...config.holidays.filter((h) => h.date !== date), text ? { date, reason: text } : { date }];
  await saveRosterConfig({ ...config, holidays });

  let removed: DailyDutyAssignment | null = null;
  const existing = await getDailyDutyForDate(date).catch(() => null);
  if (existing && existing.status !== 'completed' && DutyAssignment) {
    await DutyAssignment.deleteOne({ date, status: { $ne: 'completed' } });
    removed = existing;
  }
  await RosterPlan.deleteOne({ date }).catch(() => {});

  const state = await loadRosterState().catch(() => null);
  const by = state ? actorName(state, requester) : requester.email.split('@')[0];
  runAfterResponse(async () => {
    if (removed) {
      await sendPush(
        { emails: [norm(removed.assignedUserEmail)] },
        {
          title: `🏖️ ${date} is a holiday: no duty`,
          body: `${by} marked ${date} as a holiday${text ? ` (${text})` : ''}. Your duty that day was removed; the roster moved on.\n${date} ছুটির দিন, আপনার ডিউটি বাতিল হয়েছে।`,
          url: '/roster',
          tag: `sc-roster-${date}`,
        }
      ).catch((e) => console.warn('Holiday push skipped:', e));
    }
    await createNotification({
      type: 'duty',
      title: 'Holiday added to the roster',
      message: `${by} marked ${date} as a holiday${text ? ` (${text})` : ''}: no catering duty that day`,
      actorName: by,
      actorEmail: requester.email,
      actorAvatar: '',
      link: '/roster',
    }).catch(() => null);
  });
  return { removed };
}

/** Admin removes a holiday: the date is a normal working day again (if it is one of the working weekdays). */
export async function removeHoliday(date: string) {
  const config = await getRosterConfig();
  if (!config.holidays.some((h) => h.date === date)) throw new RosterError('That holiday was not found.', 404);
  await saveRosterConfig({ ...config, holidays: config.holidays.filter((h) => h.date !== date) });
}

/** Admin undoes one "Can't make it" / Skip: that member is back in line for the date. */
export async function undoDecline(date: string, email: string) {
  const conn = await connectToDatabase();
  if (!conn || !RosterPlan) throw new DatabaseUnavailableError();
  const r = await RosterPlan.updateOne({ date }, { $pull: { declinedEmails: norm(email) } });
  if (!r.modifiedCount) throw new RosterError('That skip was not found (it may already be undone).', 404);
}

/** Admin resets a date back to the automatic suggestion (removes pin and declines). */
export async function resetDate(date: string) {
  const conn = await connectToDatabase();
  if (!conn || !RosterPlan) throw new DatabaseUnavailableError();
  await RosterPlan.deleteOne({ date });
}

export async function saveRosterConfig(raw: Partial<RosterConfig>): Promise<RosterConfig> {
  const conn = await connectToDatabase();
  if (!conn || !Setting) throw new DatabaseUnavailableError();
  // Holidays are edited separately: keep the saved list unless the caller sends one
  const holidays = Array.isArray(raw?.holidays) ? raw.holidays : (await getRosterConfig()).holidays;
  const config = sanitizeConfig({ ...raw, holidays });
  await Setting.updateOne({ key: CONFIG_KEY }, { $set: { value: config } }, { upsert: true });
  return config;
}

/** Confirmed upcoming duties of `email` that clash with their availability (to warn the admin). */
function upcomingConflicts(state: RosterState, entry: RosterAvailabilityEntry): string[] {
  return state.duties
    .filter((d) => d.date >= state.result.today && norm(d.assignedUserEmail) === entry.email)
    .filter((d) => unavailableReason(entry, entry.email, d.date))
    .map((d) => d.date)
    .sort();
}

function notifyAvailabilityChanged(member: RosterMember, by: string, text: string) {
  runAfterResponse(() =>
    sendPush(
      { emails: [member.email] },
      { title: '📋 Roster availability updated', body: `${by}: ${text}`, url: '/roster', tag: 'sc-roster-availability', priority: 'high' }
    ).catch((e) => console.warn('Roster push skipped:', e))
  );
}

/** Admin sets a member's recurring weekly off-days. Returns confirmed duties that now clash. */
export async function setOffDays(requester: Requester, email: string, rawDays: unknown) {
  const state = await loadRosterState();
  const member = findMember(state, email);
  const offDays = sanitizeOffDays(rawDays);
  if (offDays.length >= 7) throw new RosterError('A member must be available on at least one day.');
  const by = actorName(state, requester);
  await RosterAvailability.updateOne(
    { email: member.email },
    { $set: { offDays, updatedByName: by }, $setOnInsert: { leaves: [] } },
    { upsert: true }
  );
  const entry = { ...(availOf(state, member.email) || { email: member.email, leaves: [] }), offDays };
  const text = offDays.length
    ? `your weekly off-day${offDays.length > 1 ? 's are' : ' is'} ${offDays.map((d) => WEEKDAY_NAMES[d]).join(', ')}`
    : 'you have no weekly off-days';
  notifyAvailabilityChanged(member, by, text);
  return { member, conflicts: upcomingConflicts(state, entry) };
}

/** Admin records leave for a member (inclusive date range). Returns confirmed duties that now clash. */
export async function addLeave(requester: Requester, email: string, from: unknown, to: unknown, reason: unknown) {
  if (!isIsoDate(from) || !isIsoDate(to)) throw new RosterError('Valid from/to dates are required.');
  if (from > to) throw new RosterError('"From" must be on or before "To".');
  const state = await loadRosterState();
  if (to < state.result.today) throw new RosterError('This leave is entirely in the past.');
  if (addDays(from, MAX_LEAVE_DAYS) < to) throw new RosterError(`Leave can be at most ${MAX_LEAVE_DAYS} days.`);
  const member = findMember(state, email);
  const current = availOf(state, member.email);
  if (current?.leaves.some((l) => l.from <= to && from <= l.to)) {
    throw new RosterError(`${member.name} already has leave overlapping these dates.`, 409);
  }
  const by = actorName(state, requester);
  const leave = {
    id: `lv_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
    from,
    to,
    reason: String(reason || '').trim().slice(0, 200),
    createdByName: by,
    createdAt: new Date(),
  };
  const pruneBefore = addDays(state.result.today, -LEAVE_HISTORY_DAYS);
  await RosterAvailability.updateOne(
    { email: member.email },
    { $setOnInsert: { offDays: [] }, $set: { updatedByName: by } },
    { upsert: true }
  );
  await RosterAvailability.updateOne({ email: member.email }, { $pull: { leaves: { to: { $lt: pruneBefore } } } });
  await RosterAvailability.updateOne({ email: member.email }, { $push: { leaves: leave } });
  const entry = { email: member.email, offDays: current?.offDays || [], leaves: [...(current?.leaves || []), leave] };
  notifyAvailabilityChanged(member, by, `leave recorded ${from === to ? `on ${from}` : `from ${from} to ${to}`}`);
  return { member, conflicts: upcomingConflicts(state, entry) };
}

export async function removeLeave(requester: Requester, email: string, leaveId: unknown) {
  const state = await loadRosterState();
  const member = findMember(state, email);
  const id = String(leaveId || '');
  if (!id) throw new RosterError('Leave id is required.');
  const res = await RosterAvailability.updateOne(
    { email: member.email },
    { $pull: { leaves: { id } }, $set: { updatedByName: actorName(state, requester) } }
  );
  if (!res.modifiedCount) throw new RosterError('Leave not found.', 404);
  return { member };
}

/**
 * Mark a duty completed (assigned member, admin or super admin) or undo it (admin / super admin only),
 * only for today or a past date. A completed duty sends that member to the back of the line and adds it to the history; a duty
 * left uncompleted keeps them at the front, so they take the next working day they are available.
 */
export async function setDutyCompleted(requester: Requester, date: string, isAdmin: boolean, done: boolean) {
  const conn = await connectToDatabase();
  if (!conn) throw new DatabaseUnavailableError();
  const { todayStr } = getBangladeshTimeInfo();
  if (date > todayStr) throw new RosterError('A duty can only be marked completed on or after its date.');
  const duty = await getDailyDutyForDate(date);
  if (!duty) throw new RosterError('No duty is assigned on this date.', 404);
  if (!isAdmin && norm(duty.assignedUserEmail) !== requester.email) {
    throw new RosterError('Only the assigned member or an admin can change this duty.', 403);
  }
  // Undoing a completion (e.g. a false "completed") is for admins / super admins only
  if (!done && !isAdmin) throw new RosterError('Only an admin can undo a completed duty.', 403);
  if ((duty.status === 'completed') === done) return duty;
  const updated = await updateDailyDutyStatus(date, done ? 'completed' : 'in_progress');
  if (!updated) throw new RosterError('Could not update this duty. Please try again.', 500);
  // Marked completed late: the make-up day the roster gave this member in the meantime is not needed
  if (done) await reconcileMakeUpDuties().catch((e) => console.warn('Make-up cleanup skipped:', e));
  if (done) {
    runAfterResponse(() =>
      createNotification({
        type: 'duty',
        title: 'Catering duty completed',
        message: `${duty.assignedUserName} completed catering duty for ${date}`,
        actorName: duty.assignedUserName,
        actorEmail: duty.assignedUserEmail,
        actorAvatar: duty.assignedUserAvatar || '',
        link: '/roster',
      })
    );
  }
  return updated;
}

/**
 * A make-up duty is the extra day the roster gives a member when their previous duty was not marked
 * completed in time. If that previous duty is marked completed afterwards, the make-up day was never owed:
 * remove it (only while it is itself unfinished). Detected as two consecutive duties of the same member,
 * the first completed and the second auto-assigned and unfinished — with a full rotation that only happens
 * through a make-up. If today's duty is removed, the scheduler assigns the next in line on its next run.
 */
export async function reconcileMakeUpDuties(): Promise<string[]> {
  if (!DutyAssignment) return [];
  const { todayStr } = getBangladeshTimeInfo();
  const sorted = (await getAllDailyDuties()).filter((d) => d.date && d.date <= todayStr).sort((a, b) => a.date.localeCompare(b.date));
  const removed: string[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    const cur = sorted[i];
    if (
      cur.date >= STRICT_ROTATION_START &&
      norm(prev.assignedUserEmail) === norm(cur.assignedUserEmail) &&
      prev.status === 'completed' &&
      cur.status !== 'completed' &&
      cur.assignedByName === ROSTER_AUTO_ASSIGNER
    ) {
      const r = await DutyAssignment.deleteOne({ date: cur.date, status: { $ne: 'completed' } });
      if (r.deletedCount) {
        removed.push(cur.date);
        sorted.splice(i, 1);
        i--;
      }
    }
  }
  if (removed.length) {
    const who = sorted.find((d) => d.date < removed[0])?.assignedUserName || 'A member';
    runAfterResponse(() =>
      createNotification({
        type: 'duty',
        title: 'Make-up duty removed',
        message: `${who} completed their earlier duty, so the extra day (${removed.join(', ')}) was removed from the roster`,
        actorName: who,
        actorEmail: '',
        actorAvatar: '',
        link: '/roster',
      }).catch(() => null)
    );
  }
  return removed;
}

/** Admin removes an unfinished past duty (nobody actually had to do it, e.g. a duplicate day). */
export async function removeUnfinishedDuty(date: string) {
  const conn = await connectToDatabase();
  if (!conn || !DutyAssignment) throw new DatabaseUnavailableError();
  const { todayStr } = getBangladeshTimeInfo();
  if (date >= todayStr) throw new RosterError('Only a past, unfinished duty can be removed here.');
  const r = await DutyAssignment.deleteOne({ date, status: { $ne: 'completed' } });
  if (!r.deletedCount) throw new RosterError('No unfinished duty on this date (it may be completed already).', 404);
}

/** Orders switched off by an admin (holiday / no catering today). */
async function ordersOffToday(): Promise<boolean> {
  if (!Setting) return false;
  const doc: any = await Setting.findOne({ key: 'order_control' }).lean().catch(() => null);
  return doc?.value?.ordersEnabled === false;
}

export const ROSTER_AUTO_ASSIGNER = 'Duty Roster (auto-assigned)';

/**
 * Scheduler step: at the duty alert time (default 8:30 AM Bangladesh time) today's roster suggestion is
 * confirmed automatically if nobody has accepted or been assigned yet. The insert is atomic on the date,
 * so overlapping scheduler runs, a member accepting at the same moment, or an admin assignment can never
 * produce two duties. Then the member gets the push alert and the Telegram group gets the announcement.
 */
export async function autoAssignTodayFromRoster(): Promise<string | null> {
  try {
    const { todayStr, totalMinutes } = getBangladeshTimeInfo();
    if (totalMinutes < (await getDutyAlertMinutes())) return null;
    const conn = await connectToDatabase();
    if (!conn || !RosterPlan) return null;

    // Cheap exit on every later run of the day
    const existing = await getDailyDutyForDate(todayStr).catch(() => null);
    if (existing) return null;
    // Holiday (orders switched off): nobody is assigned, so nobody loses their place in the line
    if (await ordersOffToday()) return 'roster_skipped_orders_off';

    const state = await loadRosterState();
    const today = state.result.days.find((d) => d.date === todayStr);
    if (!today || today.kind === 'assigned') return null; // not a working day / already taken
    if (today.kind === 'open' || !today.suggestion) return 'roster_no_eligible_member_today';

    const member = state.members.find((m) => m.email === today.suggestion!.email);
    if (!member) return null;

    const duty = await claimDailyDutyIfOpen({
      date: todayStr,
      assignedUserId: member.id,
      assignedUserName: member.name,
      assignedUserEmail: member.email,
      assignedUserAvatar: member.avatar,
      assignedUserPhone: member.phone,
      assignedByUserId: 'roster',
      assignedByName: ROSTER_AUTO_ASSIGNER,
    });
    if (!duty) return null; // someone else got there first
    await RosterPlan.deleteOne({ date: todayStr }).catch(() => {});

    // Awaited (not deferred): this runs inside the scheduler request
    await pushDutyAssigned(duty).catch((e) => console.warn('Duty push skipped:', e));
    await notifyDutyIfDue(duty).catch((e) => console.warn('Telegram duty notify skipped:', e));
    await createNotification({
      type: 'duty',
      title: "Today's catering duty confirmed",
      message: `${member.name} was automatically assigned today's catering duty by the roster`,
      actorName: member.name,
      actorEmail: member.email,
      actorAvatar: member.avatar || '',
      link: '/roster',
    }).catch(() => null);
    return `roster_auto_assigned_${todayStr}`;
  } catch (e) {
    console.warn('autoAssignTodayFromRoster error:', e);
    return null;
  }
}

// ---------------------------------------------------------------------------------------------------------
// Automatic roster-change notifications
// ---------------------------------------------------------------------------------------------------------

const SNAPSHOT_KEY = 'roster_snapshot';
/** Daily check (missed duty -> group announcement + shifted dates) runs at the first scheduler run after this. */
export const ROSTER_DAILY_SYNC_MINUTES = 7 * 60; // 07:00 BDT, before the duty alert / auto-assignment

const shortDay = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

interface RosterSnapshot {
  sig: string; // JSON of `next`, used for compare-and-swap so parallel runs never notify twice
  next: Record<string, string>; // email -> next duty date
  dailyDate?: string; // last day the daily check ran
}

function nameFor(state: RosterState, email: string) {
  return state.members.find((m) => m.email === email)?.name || email.split('@')[0];
}

/** The member on the next working day after today (confirmed or scheduled), for announcements. */
export async function getNextDutyAfterToday(): Promise<{ date: string; name: string; email: string; confirmed: boolean } | null> {
  try {
    const state = await loadRosterState();
    const d = state.result.days.find((x) => x.date > state.result.today && x.kind !== 'open');
    if (!d) return null;
    if (d.kind === 'assigned' && d.duty) return { date: d.date, name: d.duty.assignedUserName, email: norm(d.duty.assignedUserEmail), confirmed: true };
    if (d.suggestion) return { date: d.date, name: nameFor(state, d.suggestion.email), email: d.suggestion.email, confirmed: false };
    return null;
  } catch {
    return null;
  }
}

function nextDatesOf(state: RosterState): Record<string, string> {
  const next: Record<string, string> = {};
  for (const q of state.result.queue) if (q.nextDate) next[q.email] = q.nextDate;
  return next;
}

/**
 * Compares everyone's next duty date with the last saved roster and pushes each member whose date moved
 * (e.g. someone missed a duty and goes again, so everyone after them shifts by a day). The first run only
 * saves the roster. Saved with compare-and-swap, so overlapping runs never send the same change twice.
 */
export async function syncRosterChanges(opts: { daily?: boolean } = {}): Promise<number> {
  const conn = await connectToDatabase();
  if (!conn || !Setting) return 0;
  const state = await loadRosterState();
  const today = state.result.today;
  const next = nextDatesOf(state);
  const sig = JSON.stringify(next);

  const doc: any = await Setting.findOne({ key: SNAPSHOT_KEY }).lean();
  const prev: RosterSnapshot | null = doc?.value || null;
  const value: RosterSnapshot = { sig, next, dailyDate: opts.daily ? today : prev?.dailyDate };

  if (!prev) {
    await Setting.updateOne({ key: SNAPSHOT_KEY }, { $setOnInsert: { value } }, { upsert: true }).catch(() => null);
    return 0;
  }
  if (prev.sig === sig && !opts.daily) return 0;

  const swapped = await Setting.updateOne({ key: SNAPSHOT_KEY, 'value.sig': prev.sig }, { $set: { value } });
  if (!swapped.modifiedCount) return 0; // another run already handled this change

  const moved = Object.entries(next).filter(([email, date]) => {
    const was = prev.next?.[email];
    return was && was !== date && was >= today && date >= today;
  });
  for (const [email, date] of moved) {
    const was = prev.next[email];
    const later = date > was;
    await sendPush(
      { emails: [email] },
      {
        title: `📋 Roster updated: your duty is now ${shortDay(date)}`,
        body: [
          `Your catering duty moved from ${shortDay(was)} to ${shortDay(date)}${later ? ' because the line shifted.' : '.'}`,
          `আপনার ক্যাটারিং ডিউটি ${shortDay(was)} থেকে ${shortDay(date)}-এ সরানো হয়েছে।`,
        ].join('\n'),
        url: '/roster',
        tag: `sc-roster-moved-${email}`,
        priority: 'high',
      }
    ).catch((e) => console.warn('Roster change push skipped:', e));
  }
  return moved.length;
}

/** Fire-and-forget sync after a roster change made on the website. */
export function syncRosterChangesSoon() {
  runAfterResponse(() => syncRosterChanges().then(() => undefined).catch((e) => console.warn('Roster sync skipped:', e)));
}

/**
 * Scheduler step, once a day at ROSTER_DAILY_SYNC_MINUTES: if the last duty was not marked completed,
 * that member is told they go again (push) and the Telegram group gets the updated order; then everyone
 * whose date moved is notified.
 */
export async function runDailyRosterSync(): Promise<string | null> {
  try {
    const { todayStr, totalMinutes } = getBangladeshTimeInfo();
    const conn = await connectToDatabase();
    if (!conn || !Setting) return null;
    // Old "accepted roster" confirmations for future dates broke the strict serial: clear them so those
    // dates follow the rotation again (admin "Assign" choices are kept; they swap turns instead).
    if (DutyAssignment) {
      const cleared = await DutyAssignment.deleteMany({
        date: { $gt: todayStr },
        assignedByName: { $regex: /\(accepted roster\)$/ },
        status: { $ne: 'completed' },
      }).catch(() => null);
      if (cleared?.deletedCount) await syncRosterChanges().catch(() => 0);
    }
    const madeUp = await reconcileMakeUpDuties().catch(() => [] as string[]);
    if (madeUp.length) await syncRosterChanges().catch(() => 0);
    const doc: any = await Setting.findOne({ key: SNAPSHOT_KEY }).lean();
    if (!doc) {
      // First run ever: save the current roster right away so the next change can be detected
      await syncRosterChanges();
      return 'roster_snapshot_created';
    }
    if (totalMinutes < ROSTER_DAILY_SYNC_MINUTES) return null;
    if (doc.value?.dailyDate === todayStr) return null;

    // Claim today's run first so parallel scheduler calls do it once
    const claim = doc
      ? await Setting.updateOne({ key: SNAPSHOT_KEY, 'value.dailyDate': { $ne: todayStr } }, { $set: { 'value.dailyDate': todayStr } })
      : null;
    if (doc && !claim?.modifiedCount) return null;

    const state = await loadRosterState();
    const lastDuty = state.duties
      .filter((d) => d.date < todayStr)
      .sort((a, b) => b.date.localeCompare(a.date))[0];
    const missed = lastDuty && lastDuty.date >= STRICT_ROTATION_START && !isDutyDone(lastDuty) ? lastDuty : null;

    if (missed) {
      const email = norm(missed.assignedUserEmail);
      const nextDate = state.result.queue.find((q) => q.email === email)?.nextDate;
      await sendPush(
        { emails: [email] },
        {
          title: '⚠️ Your duty was not marked completed',
          body: [
            `${shortDay(missed.date)}: duty not completed, so you keep your place at the front of the line.`,
            nextDate ? `You are on duty again on ${shortDay(nextDate)}.` : '',
            `${shortDay(missed.date)} এর ডিউটি সম্পন্ন হয়নি — ${nextDate ? `${shortDay(nextDate)} আবার আপনার ডিউটি।` : 'পরের উপলব্ধ দিনে আবার আপনার ডিউটি।'}`,
            'If you did it, open the roster and press "Completed".',
          ]
            .filter(Boolean)
            .join('\n'),
          url: '/roster',
          tag: `sc-duty-missed-${missed.date}`,
          priority: 'urgent',
        }
      ).catch((e) => console.warn('Missed-duty push skipped:', e));

      const upcoming = state.result.days
        .filter((d) => d.kind !== 'open')
        .slice(0, 5)
        .map((d) => {
          const email = d.kind === 'assigned' ? norm(d.duty!.assignedUserEmail) : d.suggestion!.email;
          const name = d.kind === 'assigned' ? d.duty!.assignedUserName : nameFor(state, d.suggestion!.email);
          return { day: d.date === todayStr ? 'Today' : shortDay(d.date), email, name };
        });
      const { announceRosterChangeOnTelegram } = await import('./telegramService');
      await announceRosterChangeOnTelegram({
        missedName: missed.assignedUserName,
        missedEmail: norm(missed.assignedUserEmail),
        missedDate: shortDay(missed.date),
        againDate: nextDate ? (nextDate === todayStr ? 'today' : shortDay(nextDate)) : '',
        upcoming,
      }).catch((e) => console.warn('Telegram roster change skipped:', e));
    }

    const moved = await syncRosterChanges({ daily: true });
    return missed ? `roster_missed_${missed.date}_moved_${moved}` : `roster_daily_sync_moved_${moved}`;
  } catch (e) {
    console.warn('runDailyRosterSync error:', e);
    return null;
  }
}
