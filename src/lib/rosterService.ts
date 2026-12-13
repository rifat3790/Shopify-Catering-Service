import { connectToDatabase, DatabaseUnavailableError } from './mongodb';
import RosterPlan from './models/RosterPlan';
import Setting from './models/Setting';
import { getAllUsers, getAllDailyDuties, getDailyDutyForDate, assignDailyDuty, claimDailyDutyIfOpen } from './dataStore';
import { getBangladeshTimeInfo, notifyDutyIfDue } from './telegramService';
import { pushDutyAssigned, pushDutyMovedAway } from './dutyPush';
import { sendPush } from './pushService';
import { createNotification } from './notificationService';
import { runAfterResponse } from './runAfterResponse';
import {
  buildRoster,
  sanitizeConfig,
  suggestionFor,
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
  constructor(message: string, public status = 400) {
    super(message);
  }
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
  history: DailyDutyAssignment[];
}

export async function loadRosterState(): Promise<RosterState> {
  const conn = await connectToDatabase();
  if (!conn || !RosterPlan) throw new DatabaseUnavailableError();
  const { todayStr } = getBangladeshTimeInfo();

  const [users, duties, plans, config] = await Promise.all([
    getAllUsers(),
    getAllDailyDuties(),
    RosterPlan.find({ date: { $gte: todayStr } }).lean(),
    getRosterConfig(),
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
  });

  const history = duties
    .filter((d) => d.date < todayStr)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 30);

  return { result, config, members, history };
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
  const state = await loadRosterState();
  assertActionableDate(state, date);
  const sug = suggestionFor(state.result, date);
  if (!sug) throw new RosterError('This date is already assigned.', 409);
  if (sug.email !== requester.email) throw new RosterError('You are not the suggested member for this date.', 403);
  const me = findMember(state, requester.email);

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

/** Member declines: they are skipped for that date and the rotation picks the next fair member. */
export async function declineSuggestion(requester: Requester, date: string) {
  const state = await loadRosterState();
  assertActionableDate(state, date);
  const sug = suggestionFor(state.result, date);
  if (!sug || sug.email !== requester.email) throw new RosterError('You are not the suggested member for this date.', 403);
  const me = findMember(state, requester.email);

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
      message: `${me.name} can't take catering duty on ${date}; the roster moved to the next member`,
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
export async function assignDirect(requester: Requester, date: string, email: string) {
  const state = await loadRosterState();
  assertActionableDate(state, date);
  const member = findMember(state, email);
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

/** Admin resets a date back to the automatic suggestion (removes pin and declines). */
export async function resetDate(date: string) {
  const conn = await connectToDatabase();
  if (!conn || !RosterPlan) throw new DatabaseUnavailableError();
  await RosterPlan.deleteOne({ date });
}

export async function saveRosterConfig(raw: Partial<RosterConfig>): Promise<RosterConfig> {
  const conn = await connectToDatabase();
  if (!conn || !Setting) throw new DatabaseUnavailableError();
  const config = sanitizeConfig(raw);
  await Setting.updateOne({ key: CONFIG_KEY }, { $set: { value: config } }, { upsert: true });
  return config;
}
