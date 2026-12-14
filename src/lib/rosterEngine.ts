// Strict round-robin roster engine. Pure functions only (no database / network), shared by the API and tests.
//
// How a suggestion is chosen for an open working day:
//   1. The queue is ordered by each member's most recent duty: whoever served longest ago is next
//      (never served = front). Past duty COUNTS do not matter — only the order of turns.
//   2. A duty only counts once it is marked COMPLETED: then that member moves to the back of the line.
//      A past duty that was never completed (holiday, busy...) makes that member "owed": they go to the
//      FRONT of the line and take the next working day they are available.
//   3. Members who declined that date, or whose weekly off-day / leave falls on it, are skipped for that
//      date only; they keep their place and take the next date they are available.
//   4. An admin choice for a future date ("Assign" or "Suggest") SWAPS two turns: the chosen member takes
//      that date and whoever the serial had there takes the chosen member's own date. Everyone else keeps
//      their serial, nobody is listed twice and no date is left empty.
//   5. New members (joined after STRICT_ROTATION_START) join at the back of the line automatically.
// The projection covers exactly one round from today, so each member appears once.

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

export interface RosterHoliday {
  date: string; // YYYY-MM-DD
  reason?: string;
}

export interface RosterConfig {
  workingDays: number[]; // 0 = Sunday ... 6 = Saturday
  excludedEmails: string[];
  horizonDays: number; // minimum number of working days to project
  /** Full off-days for everyone (office holiday): nobody has duty, the serial simply continues the next day. */
  holidays: RosterHoliday[];
}

export const DEFAULT_ROSTER_CONFIG: RosterConfig = {
  workingDays: [0, 1, 2, 3, 4], // Sun–Thu (Bangladesh work week)
  excludedEmails: [],
  horizonDays: 14,
  holidays: [],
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
  dutyCount: number; // completed duties on record
  missedDate: string | null; // oldest past duty not completed -> this member is at the front of the line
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
  const holidayMap = new Map<string, RosterHoliday>();
  if (Array.isArray(raw?.holidays)) {
    for (const h of raw!.holidays as any[]) {
      if (!h || !isIsoDate(h.date)) continue;
      const reason = typeof h.reason === 'string' ? h.reason.trim().slice(0, 80) : '';
      holidayMap.set(h.date, reason ? { date: h.date, reason } : { date: h.date });
    }
  }
  const holidays = [...holidayMap.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-366);
  return {
    holidays,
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

/**
 * The day the strict round-robin took over. Members who joined after this date enter the queue at the
 * back (as if their "last duty" was the day they joined); members who were already here keep the order
 * given by their last duty (never served = front of the line).
 */
export const STRICT_ROTATION_START = '2026-12-13';

/**
 * Whether a duty counts as done. From STRICT_ROTATION_START on a duty must be marked "completed";
 * older duties (before completion tracking existed) all count as done.
 */
export const isDutyDone = (d: { date: string; status?: string }) =>
  d.status === 'completed' || d.date < STRICT_ROTATION_START;

/**
 * Whether a duty is shown in history / counted in totals: completed on or after STRICT_ROTATION_START.
 * Older duties are hidden, but still decide the order of members who have not served since then.
 */
export const isCountedDuty = (d: { date: string; status?: string }) =>
  d.date >= STRICT_ROTATION_START && d.status === 'completed';

interface Standing {
  realCount: number;
  last: string; // queue key: most recent completed duty (or join date for newcomers); '' = never -> front
  joined: string;
  missed: string; // oldest past duty not completed ('' = none) -> front of the line
}

// Strict queue order: members owed a missed duty first (oldest miss first), then whoever served longest
// ago; ties by join date, then email.
const compareStanding = (a: [string, Standing], b: [string, Standing]) =>
  (a[1].missed ? 0 : 1) - (b[1].missed ? 0 : 1) ||
  a[1].missed.localeCompare(b[1].missed) ||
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
  const holidaySet = new Set((config.holidays || []).map((h) => h.date));
  const excluded = new Set(config.excludedEmails.map(norm));
  const memberByEmail = new Map(input.members.map((m) => [norm(m.email), m]));
  const rotation = input.members.filter((m) => !excluded.has(norm(m.email)));

  const dutyByDate = new Map<string, RosterDuty>();
  for (const d of input.duties) if (isIsoDate(d.date) && d.assignedUserEmail) dutyByDate.set(d.date, d);
  const planByDate = new Map(input.plans.map((p) => [p.date, p]));

  // --- queue position from the duty record (past duties and already-confirmed future dates) ---
  const standing = new Map<string, Standing>();
  for (const m of rotation) {
    standing.set(norm(m.email), { realCount: 0, last: '', joined: (m.joinedAt || '').slice(0, 10), missed: '' });
  }
  const sorted = [...dutyByDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  for (const d of sorted) {
    const e = norm(d.assignedUserEmail);
    const s = standing.get(e);
    if (!s) continue;
    if (d.date >= today) continue; // today / future: not finished yet, handled in the walk below
    if (isDutyDone(d)) {
      if (isCountedDuty(d)) s.realCount++;
      if (d.date > s.last) s.last = d.date;
      s.missed = ''; // a later completed duty settles any earlier miss
    } else if (!s.missed) {
      s.missed = d.date; // not completed -> owed, back to the front
    }
  }
  // Newcomers (joined after the strict rotation began) go to the back of the line
  for (const s of standing.values()) {
    if (s.joined && s.joined > STRICT_ROTATION_START && s.joined > s.last) s.last = s.joined;
  }
  const lastDutyOnOrBefore = new Map<string, string>();
  for (const d of dutyByDate.values()) {
    const e = norm(d.assignedUserEmail);
    if (d.date <= today && isDutyDone(d) && d.date > (lastDutyOnOrBefore.get(e) || '')) lastDutyOnOrBefore.set(e, d.date);
  }
  // Today's completed duty counts in the totals shown
  const todayDuty = dutyByDate.get(today);
  if (todayDuty && isCountedDuty(todayDuty)) {
    const s = standing.get(norm(todayDuty.assignedUserEmail));
    if (s) s.realCount++;
  }
  const missedAtStart = new Map([...standing.entries()].map(([e, s]) => [e, s.missed || null]));

  // --- pass 1: pure serial, exactly ONE round from today, so every member appears once ---
  // Future confirmed duties and admin pins are NOT used here (they are applied as swaps in pass 2), so
  // they can never push the line out of order or leave a gap. A member whose weekly off-day / leave falls
  // on a date (or who said "can't make it") is skipped for that date only; they keep their place and take
  // the next date they are available. Whoever serves moves to the back of the line.
  const days: RosterDay[] = [];
  const appeared = new Set<string>();
  for (let i = 0; i < MAX_HORIZON_DAYS * 3; i++) {
    const date = addDays(today, i);
    const todaysDuty = date === today ? todayDuty : undefined;
    // Weekly non-working day or office holiday: nobody has duty, the serial continues the next day
    if ((!working.has(weekdayOf(date)) || holidaySet.has(date)) && !todaysDuty) continue;

    const due = [...standing.keys()].filter((e) => !appeared.has(e));
    // Round complete (or everyone left is on leave) -> stop. Today is always shown.
    if (date !== today && (!due.length || due.every((e) => unavailableReason(avail, e, date) === 'leave'))) break;

    const plan = planByDate.get(date);
    const declined = (plan?.declinedEmails || []).map(norm);
    const unavailable: RosterDay['unavailable'] = [];
    for (const e of standing.keys()) {
      const reason = unavailableReason(avail, e, date);
      if (reason) unavailable.push({ email: e, reason });
    }
    const blocked = new Set(unavailable.map((u) => u.email));

    if (todaysDuty) {
      const conflict = unavailableReason(avail, todaysDuty.assignedUserEmail, date) || undefined;
      days.push({ date, weekday: weekdayOf(date), kind: 'assigned', duty: todaysDuty, declinedEmails: declined, unavailable, conflict });
      const e = norm(todaysDuty.assignedUserEmail);
      appeared.add(e);
      const s = standing.get(e);
      if (s) {
        s.last = date; // projection assumes today's duty gets done
        s.missed = '';
      }
      continue;
    }

    const free = (e: string) => !declined.includes(e) && !blocked.has(e);
    // 1) next in line among those who have not had their turn this round
    let pool = [...standing.entries()].filter(([e]) => free(e) && !appeared.has(e));
    // 2) everyone still due is off / declined today -> the nearest earlier scheduled member who CAN work
    //    today moves here, and everyone scheduled after them moves up one date, keeping their serial.
    //    (Falls back to a plain swap if someone can't take their moved-up date.) Nobody gets a second turn.
    if (!pool.length) {
      const waiting = due.filter((e) => !free(e)).sort((a, b) => compareStanding([a, standing.get(a)!], [b, standing.get(b)!]));
      const movable = (d: RosterDay) => d.kind === 'suggested' && d.suggestion?.source === 'auto' && d.date !== today;
      const canTake = (e: string, d: RosterDay) => !unavailableReason(avail, e, d.date) && !d.declinedEmails.includes(e);
      let moved = false;
      for (const x of waiting) {
        for (const mode of ['shift', 'swap'] as const) {
          for (let j = days.length - 1; j >= 0 && !moved; j--) {
            const d = days[j];
            if (!movable(d) || !free(d.suggestion!.email)) continue;
            const p = d.suggestion!.email;
            if (mode === 'shift') {
              const later = days.slice(j + 1);
              if (!later.every(movable)) continue;
              const order = [...later.map((l) => l.suggestion!.email), x]; // same serial, one date earlier
              const slots = [d, ...later];
              if (!order.every((e, k) => canTake(e, slots[k]))) continue;
              order.forEach((e, k) => {
                slots[k].suggestion = { email: e, source: 'auto' };
                standing.get(e)!.last = slots[k].date;
              });
            } else {
              if (!canTake(x, d)) continue;
              d.suggestion = { email: x, source: 'auto' };
              standing.get(x)!.last = d.date;
            }
            standing.get(x)!.missed = '';
            appeared.add(x);
            standing.get(p)!.last = date;
            days.push({ date, weekday: weekdayOf(date), kind: 'suggested', suggestion: { email: p, source: 'auto' }, declinedEmails: declined, unavailable });
            moved = true;
          }
          if (moved) break;
        }
        if (moved) break;
      }
      if (moved) continue;
    }
    // 3) no swap possible -> next in line among the rest (starts the next round early)
    if (!pool.length) pool = [...standing.entries()].filter(([e]) => free(e));
    pool.sort(compareStanding);
    if (pool.length) {
      const email = pool[0][0];
      const s = standing.get(email)!;
      s.last = date; // served -> back of the line
      s.missed = '';
      appeared.add(email);
      days.push({ date, weekday: weekdayOf(date), kind: 'suggested', suggestion: { email, source: 'auto' }, declinedEmails: declined, unavailable });
    } else {
      days.push({ date, weekday: weekdayOf(date), kind: 'open', declinedEmails: declined, unavailable });
    }
  }

  // --- pass 2: admin choices for future dates SWAP two turns (everyone else keeps their serial) ---
  // A future confirmed duty (admin "Assign") or an admin pin ("Suggest") puts member X on date D; whoever
  // the serial had on D takes X's own date instead. Nobody is listed twice and no date is left empty.
  type Override = { date: string; email: string; duty?: RosterDuty; pinnedByName?: string };
  const overrides: Override[] = [];
  for (const d of sorted) {
    if (d.date > today && memberByEmail.has(norm(d.assignedUserEmail))) overrides.push({ date: d.date, email: norm(d.assignedUserEmail), duty: d });
  }
  for (const p of input.plans) {
    const e = norm(p.pinnedEmail);
    if (!e || p.date <= today || dutyByDate.has(p.date) || !memberByEmail.has(e)) continue;
    overrides.push({ date: p.date, email: e, pinnedByName: p.pinnedByName });
  }
  overrides.sort((a, b) => a.date.localeCompare(b.date));
  const locked = new Set<string>(days.filter((d) => d.kind === 'assigned').map((d) => d.date));
  const personOn = (d: RosterDay) => (d.kind === 'assigned' ? norm(d.duty?.assignedUserEmail) : d.kind === 'suggested' ? d.suggestion!.email : '');
  for (const o of overrides) {
    const target = days.find((d) => d.date === o.date);
    if (!target || locked.has(o.date)) continue; // outside this round: applied once the round reaches it
    if (!o.duty) {
      // a pin is ignored when that member cannot take the date (it is flagged on the day instead)
      const reason = unavailableReason(avail, o.email, o.date);
      if (reason || target.declinedEmails.includes(o.email)) {
        if (reason) target.pinIgnored = { email: o.email, reason };
        continue;
      }
    }
    const displaced = personOn(target);
    const own = days.find((d) => d.date !== o.date && !locked.has(d.date) && personOn(d) === o.email);
    // X goes to D
    if (o.duty) {
      target.kind = 'assigned';
      target.duty = o.duty;
      target.suggestion = undefined;
      target.conflict = unavailableReason(avail, o.email, o.date) || undefined;
    } else {
      target.kind = 'suggested';
      target.suggestion = { email: o.email, source: 'admin', pinnedByName: o.pinnedByName };
    }
    locked.add(o.date);
    // ...and whoever the serial had on D takes X's own date
    if (own && displaced && displaced !== o.email) {
      const canTake = !unavailableReason(avail, displaced, own.date) && !own.declinedEmails.includes(displaced);
      if (canTake) {
        own.kind = 'suggested';
        own.suggestion = { email: displaced, source: 'auto' };
      } else {
        own.kind = 'open';
        own.suggestion = undefined;
      }
    } else if (own) {
      own.kind = 'open';
      own.suggestion = undefined;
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
    missedDate: missedAtStart.get(email) || null,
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
