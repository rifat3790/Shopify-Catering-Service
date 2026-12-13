// Fair-rotation roster engine. Pure functions only (no database / network), shared by the API and tests.
//
// How a suggestion is chosen for an open working day:
//   1. Candidates are the members in rotation, minus anyone who declined that date, anyone whose weekly
//      off-day falls on that date, and anyone on leave that date (availability is a hard rule).
//   2. A member pinned by an admin for that date wins outright (it still has to be accepted) — unless they
//      became unavailable after being pinned, in which case the pin is ignored and flagged.
//   3. Otherwise the member with the FEWEST duties wins; ties go to whoever has waited longest since their
//      last duty, then to whoever joined first, then alphabetically by email (fully deterministic).
//   4. Nobody gets two working days in a row when anyone else is available.
//   5. Members who joined after the rotation started begin at the current lowest duty count, so a newcomer
//      is not handed every duty until they "catch up".
// Every projected pick is fed back into the counts before the next date, so the whole horizon is one
// consistent rotation and each member sees their real serial number.

export interface RosterMember {
  id: string;
  name: string;
  email: string;
  avatar?: string;
  department?: string;
  phone?: string;
  joinedAt?: string; // ISO date
}

export interface RosterDuty {
  id?: string;
  date: string; // YYYY-MM-DD
  assignedUserEmail: string;
  assignedUserName: string;
  assignedUserAvatar?: string;
  assignedByName?: string;
  status?: string;
  acknowledged?: boolean;
}

export interface RosterPlanEntry {
  date: string;
  pinnedEmail?: string;
  pinnedByName?: string;
  declinedEmails?: string[];
}

export interface RosterLeave {
  id: string;
  from: string; // YYYY-MM-DD inclusive
  to: string; // YYYY-MM-DD inclusive
  reason?: string;
  createdByName?: string;
}

export interface RosterAvailabilityEntry {
  email: string;
  offDays: number[]; // 0 = Sunday ... 6 = Saturday
  leaves: RosterLeave[];
}

export type UnavailableReason = 'off_day' | 'leave';

export interface RosterConfig {
  workingDays: number[]; // 0 = Sunday ... 6 = Saturday
  excludedEmails: string[];
  horizonDays: number; // minimum number of working days to project
}

export const DEFAULT_ROSTER_CONFIG: RosterConfig = {
  workingDays: [0, 1, 2, 3, 4], // Sun–Thu (Bangladesh work week)
  excludedEmails: [],
  horizonDays: 14,
};

export const MAX_HORIZON_DAYS = 90;

export type RosterDayKind = 'assigned' | 'suggested' | 'open';

export interface RosterDay {
  date: string;
  weekday: number;
  kind: RosterDayKind;
  duty?: RosterDuty;
  suggestion?: { email: string; source: 'auto' | 'admin'; pinnedByName?: string };
  declinedEmails: string[];
  /** Members in rotation who are unavailable this date (weekly off-day or leave). */
  unavailable: { email: string; reason: UnavailableReason }[];
  /** The confirmed member is unavailable this date (off-day / leave added after assigning). */
  conflict?: UnavailableReason;
  /** An admin pin that could not be used because that member is unavailable. */
  pinIgnored?: { email: string; reason: UnavailableReason };
}

export interface RosterQueueEntry {
  email: string;
  serial: number; // 1 = next in line
  dutyCount: number; // real duties on record (past + already assigned)
  lastDutyDate: string | null; // most recent duty on or before today
  nextDate: string | null;
  nextKind: 'assigned' | 'suggested' | null;
}

export interface RosterResult {
  today: string;
  days: RosterDay[];
  queue: RosterQueueEntry[];
}

const norm = (s?: string | null) => String(s || '').toLowerCase().trim();

export const isIsoDate = (s: unknown): s is string =>
  typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

export function sanitizeConfig(raw: Partial<RosterConfig> | null | undefined): RosterConfig {
  const days = Array.isArray(raw?.workingDays)
    ? Array.from(new Set(raw!.workingDays.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6))).sort()
    : DEFAULT_ROSTER_CONFIG.workingDays;
  const excluded = Array.isArray(raw?.excludedEmails)
    ? Array.from(new Set(raw!.excludedEmails.map(norm).filter(Boolean)))
    : [];
  const horizon = Number(raw?.horizonDays);
  return {
    workingDays: days.length ? days : DEFAULT_ROSTER_CONFIG.workingDays,
    excludedEmails: excluded,
    horizonDays: Number.isFinite(horizon) ? Math.min(MAX_HORIZON_DAYS, Math.max(5, Math.round(horizon))) : DEFAULT_ROSTER_CONFIG.horizonDays,
  };
}

export const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function sanitizeOffDays(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(new Set(raw.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6))).sort();
}

/** Why `email` cannot take duty on `date`, or null when available. */
export function unavailableReason(
  availability: Map<string, RosterAvailabilityEntry> | RosterAvailabilityEntry | undefined,
  email: string,
  date: string
): UnavailableReason | null {
  const a = availability instanceof Map ? availability.get(norm(email)) : availability;
  if (!a) return null;
  if (a.leaves?.some((l) => l.from <= date && date <= l.to)) return 'leave';
  if (a.offDays?.includes(weekdayOf(date))) return 'off_day';
  return null;
}

interface Standing {
  count: number; // effective count used for ordering
  realCount: number;
  last: string; // '' = never
  joined: string;
}

const compareStanding = (a: [string, Standing], b: [string, Standing]) =>
  a[1].count - b[1].count ||
  a[1].last.localeCompare(b[1].last) ||
  a[1].joined.localeCompare(b[1].joined) ||
  a[0].localeCompare(b[0]);

export function buildRoster(input: {
  today: string;
  members: RosterMember[];
  duties: RosterDuty[];
  plans: RosterPlanEntry[];
  config: RosterConfig;
  availability?: RosterAvailabilityEntry[];
}): RosterResult {
  const { today, config } = input;
  const avail = new Map((input.availability || []).map((a) => [norm(a.email), a]));
  const working = new Set(config.workingDays);
  const excluded = new Set(config.excludedEmails.map(norm));
  const memberByEmail = new Map(input.members.map((m) => [norm(m.email), m]));
  const rotation = input.members.filter((m) => !excluded.has(norm(m.email)));

  const dutyByDate = new Map<string, RosterDuty>();
  for (const d of input.duties) if (isIsoDate(d.date) && d.assignedUserEmail) dutyByDate.set(d.date, d);
  const planByDate = new Map(input.plans.map((p) => [p.date, p]));

  // --- standings from every duty on record (past and already-assigned future dates) ---
  const standing = new Map<string, Standing>();
  for (const m of rotation) {
    standing.set(norm(m.email), { count: 0, realCount: 0, last: '', joined: (m.joinedAt || '').slice(0, 10) });
  }
  let firstDutyDate = '';
  for (const d of dutyByDate.values()) {
    if (!firstDutyDate || d.date < firstDutyDate) firstDutyDate = d.date;
    const s = standing.get(norm(d.assignedUserEmail));
    if (!s) continue;
    s.count++;
    s.realCount++;
    if (d.date > s.last) s.last = d.date;
  }
  // Newcomers start level with the least-served existing member
  const served = [...standing.values()].filter((s) => s.realCount > 0).map((s) => s.count);
  if (firstDutyDate && served.length) {
    const floor = Math.min(...served);
    for (const s of standing.values()) {
      if (s.realCount === 0 && s.joined && s.joined > firstDutyDate) s.count = floor;
    }
  }
  const lastDutyOnOrBefore = new Map<string, string>();
  for (const d of dutyByDate.values()) {
    const e = norm(d.assignedUserEmail);
    if (d.date <= today && d.date > (lastDutyOnOrBefore.get(e) || '')) lastDutyOnOrBefore.set(e, d.date);
  }

  // --- horizon: enough working days that every member in rotation gets a projected turn ---
  const target = Math.min(MAX_HORIZON_DAYS, Math.max(config.horizonDays, rotation.length));
  const dates: string[] = [];
  let workingCount = 0;
  for (let i = 0; workingCount < target && i < MAX_HORIZON_DAYS * 3; i++) {
    const date = addDays(today, i);
    const isWorking = working.has(weekdayOf(date));
    if (isWorking) workingCount++;
    if (isWorking || dutyByDate.has(date)) dates.push(date);
  }

  // --- simulate the rotation day by day ---
  const days: RosterDay[] = [];
  let prevEmail = '';
  for (let i = 0; i < dates.length; i++) {
    const date = dates[i];
    const plan = planByDate.get(date);
    const declined = (plan?.declinedEmails || []).map(norm);
    const duty = dutyByDate.get(date);
    const unavailable: RosterDay['unavailable'] = [];
    for (const e of standing.keys()) {
      const reason = unavailableReason(avail, e, date);
      if (reason) unavailable.push({ email: e, reason });
    }
    const blocked = new Set(unavailable.map((u) => u.email));

    if (duty) {
      const conflict = unavailableReason(avail, duty.assignedUserEmail, date) || undefined;
      days.push({ date, weekday: weekdayOf(date), kind: 'assigned', duty, declinedEmails: declined, unavailable, conflict });
      prevEmail = norm(duty.assignedUserEmail);
      continue;
    }

    const pinned = norm(plan?.pinnedEmail);
    let pick: { email: string; source: 'auto' | 'admin'; pinnedByName?: string } | null = null;
    const pinReason = pinned ? unavailableReason(avail, pinned, date) : null;
    const pinIgnored = pinned && pinReason ? { email: pinned, reason: pinReason } : undefined;

    if (pinned && !pinReason && memberByEmail.has(pinned) && !declined.includes(pinned)) {
      pick = { email: pinned, source: 'admin', pinnedByName: plan?.pinnedByName };
    } else {
      const nextDuty = dates[i + 1] ? dutyByDate.get(dates[i + 1]) : undefined;
      const neighbours = new Set([prevEmail, norm(nextDuty?.assignedUserEmail)].filter(Boolean));
      const candidates = [...standing.entries()].filter(([e]) => !declined.includes(e) && !blocked.has(e));
      const rested = candidates.filter(([e]) => !neighbours.has(e));
      const pool = (rested.length ? rested : candidates).sort(compareStanding);
      if (pool.length) pick = { email: pool[0][0], source: 'auto' };
    }

    if (pick) {
      const s = standing.get(pick.email);
      if (s) {
        s.count++;
        s.last = date;
      }
      days.push({ date, weekday: weekdayOf(date), kind: 'suggested', suggestion: pick, declinedEmails: declined, unavailable, pinIgnored });
      prevEmail = pick.email;
    } else {
      days.push({ date, weekday: weekdayOf(date), kind: 'open', declinedEmails: declined, unavailable, pinIgnored });
      prevEmail = '';
    }
  }

  // --- serial numbers: order of each member's next turn ---
  const nextTurn = new Map<string, { date: string; kind: 'assigned' | 'suggested' }>();
  for (const d of days) {
    const e = d.kind === 'assigned' ? norm(d.duty?.assignedUserEmail) : d.kind === 'suggested' ? d.suggestion!.email : '';
    if (e && !nextTurn.has(e)) nextTurn.set(e, { date: d.date, kind: d.kind as 'assigned' | 'suggested' });
  }
  const ordered = [...standing.entries()].sort((a, b) => {
    const na = nextTurn.get(a[0])?.date || '9999-99-99';
    const nb = nextTurn.get(b[0])?.date || '9999-99-99';
    return na.localeCompare(nb) || compareStanding(a, b);
  });
  const queue: RosterQueueEntry[] = ordered.map(([email, s], idx) => ({
    email,
    serial: idx + 1,
    dutyCount: s.realCount,
    lastDutyDate: lastDutyOnOrBefore.get(email) || null,
    nextDate: nextTurn.get(email)?.date || null,
    nextKind: nextTurn.get(email)?.kind || null,
  }));

  return { today, days, queue };
}

/** The suggestion currently shown for a date, or null if the date is assigned / not in the horizon. */
export function suggestionFor(result: RosterResult, date: string) {
  const day = result.days.find((d) => d.date === date);
  return day && day.kind === 'suggested' ? day.suggestion || null : null;
}
