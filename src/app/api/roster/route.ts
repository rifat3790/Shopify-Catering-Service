import { NextResponse } from 'next/server';
import { requireUser, isAdminRole } from '@/lib/serverAuth';
import { markChanged } from '@/lib/liveSyncServer';
import { DatabaseUnavailableError } from '@/lib/mongodb';
import { isIsoDate } from '@/lib/rosterEngine';
import { getTelegramSettings, formatClock } from '@/lib/telegramService';
import {
  loadRosterState,
  acceptSuggestion,
  declineSuggestion,
  assignDirect,
  resetDate,
  undoDecline,
  removeUnfinishedDuty,
  addHoliday,
  removeHoliday,
  saveRosterConfig,
  setOffDays,
  addLeave,
  removeLeave,
  setDutyCompleted,
  syncRosterChangesSoon,
  RosterError,
} from '@/lib/rosterService';

const NO_STORE = { 'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0' };

function fail(error: unknown) {
  if (error instanceof RosterError) {
    return NextResponse.json({ success: false, error: error.message, code: error.code }, { status: error.status });
  }
  if (error instanceof DatabaseUnavailableError) {
    return NextResponse.json({ success: false, error: error.message }, { status: 503 });
  }
  console.error('Roster API error:', error);
  return NextResponse.json({ success: false, error: 'Roster request failed. Please try again.' }, { status: 500 });
}

function conflictWarning(name: string, dates: string[]) {
  return dates.length
    ? `${name} is already confirmed on ${dates.join(', ')}, which is now an off-day/leave. Reassign ${dates.length > 1 ? 'those dates' : 'that date'}.`
    : '';
}

// GET: the full roster (assigned days, suggestions, everyone's serial). Any signed-in member.
export async function GET(request: Request) {
  const auth = await requireUser(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const [{ result, config, members, history, unfinished, availability }, tg] = await Promise.all([
      loadRosterState(),
      getTelegramSettings().catch(() => null),
    ]);
    const availByEmail = new Map(availability.map((a) => [a.email, a]));
    const isAdmin = isAdminRole(auth);
    return NextResponse.json(
      {
        success: true,
        data: {
          today: result.today,
          me: auth.email,
          canManage: isAdmin,
          // Suggested days are confirmed automatically at this time on the day
          autoAssignTime: formatClock(tg?.dutyAlertTime || '08:30'),
          config: isAdmin
            ? config
            : { workingDays: config.workingDays, horizonDays: config.horizonDays, excludedEmails: [], holidays: config.holidays },
          // Contact basics only — no balances or other private account data
          members: members.map((m) => ({
            id: m.id,
            name: m.name,
            email: m.email,
            avatar: m.avatar,
            department: m.department,
            inRotation: !config.excludedEmails.includes(m.email),
            offDays: availByEmail.get(m.email)?.offDays || [],
            // Everyone can see who is away when; the reason is only for admins and the member themself
            leaves: (availByEmail.get(m.email)?.leaves || [])
              .filter((l) => l.to >= result.today)
              .sort((a, b) => a.from.localeCompare(b.from))
              .map((l) => ({
                id: l.id,
                from: l.from,
                to: l.to,
                ...(isAdmin || m.email === auth.email ? { reason: l.reason, createdByName: l.createdByName } : {}),
              })),
          })),
          days: result.days.map((d) => ({
            ...d,
            // who declined is only shown to admins; members just see their own decline
            declinedEmails: isAdmin ? d.declinedEmails : d.declinedEmails.filter((e) => e === auth.email),
          })),
          queue: result.queue,
          history: history.map((h) => ({
            date: h.date,
            assignedUserName: h.assignedUserName,
            assignedUserEmail: h.assignedUserEmail,
            assignedUserAvatar: h.assignedUserAvatar,
            assignedByName: h.assignedByName || '',
            status: h.status,
          })),
          // Past duties never marked completed: those members are back at the front of the line
          unfinished: unfinished.map((h) => ({
            date: h.date,
            assignedUserName: h.assignedUserName,
            assignedUserEmail: h.assignedUserEmail,
            assignedUserAvatar: h.assignedUserAvatar,
          })),
        },
      },
      { headers: NO_STORE }
    );
  } catch (error) {
    return fail(error);
  }
}

// POST: { action, date?, email?, config? }
//   member: accept | decline           (only for a date where they are the current suggestion)
//           complete                   (their own duty, today or earlier; admins: anyone's)
//   admin:  uncomplete                 (undo a false "completed")
//   admin:  suggest | assign (force to override availability) | reset | config
//           offdays { email, offDays } | leave_add { email, from, to, reason } | leave_remove { email, leaveId }
export async function POST(request: Request) {
  const auth = await requireUser(request);
  if (auth instanceof NextResponse) return auth;

  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: 'Invalid request body' }, { status: 400 });
  }
  const action = String(body?.action || '');
  const date = body?.date;
  const email = typeof body?.email === 'string' ? body.email.toLowerCase().trim() : '';

  const adminOnly = ['suggest', 'assign', 'reset', 'undecline', 'remove_unfinished', 'holiday_add', 'holiday_remove', 'config', 'offdays', 'leave_add', 'leave_remove'];
  const dateless = ['config', 'offdays', 'leave_add', 'leave_remove'];
  if (adminOnly.includes(action) && !isAdminRole(auth)) {
    return NextResponse.json({ success: false, error: 'Admin access required.' }, { status: 403 });
  }
  if (!dateless.includes(action) && !isIsoDate(date)) {
    return NextResponse.json({ success: false, error: 'A valid date (YYYY-MM-DD) is required' }, { status: 400 });
  }
  if (['suggest', 'assign', 'undecline', 'offdays', 'leave_add', 'leave_remove'].includes(action) && !email) {
    return NextResponse.json({ success: false, error: 'Select a member' }, { status: 400 });
  }

  try {
    let message = '';
    let warning = '';
    switch (action) {
      case 'accept': {
        const duty = await acceptSuggestion(auth, date);
        message = `Duty for ${duty.date} confirmed`;
        break;
      }
      case 'decline':
        await declineSuggestion(auth, date, isAdminRole(auth));
        message = 'Declined — the roster moved to the next member';
        break;
      case 'suggest':
        // Retired: the roster is automatic; use "assign" (swaps two turns) instead
        return NextResponse.json({ success: false, error: 'Suggest is no longer used — use Assign instead.' }, { status: 410 });
      case 'assign': {
        const duty = await assignDirect(auth, date, email, body?.force === true);
        message = `Duty for ${duty.date} assigned to ${duty.assignedUserName}`;
        break;
      }
      case 'complete':
      case 'uncomplete': {
        const duty = await setDutyCompleted(auth, date, isAdminRole(auth), action === 'complete');
        message =
          action === 'complete'
            ? `Duty for ${duty.date} marked completed`
            : `Duty for ${duty.date} marked not completed — ${duty.assignedUserName} goes again on the next available day`;
        break;
      }
      case 'holiday_add': {
        const { removed } = await addHoliday(auth, date, body?.reason);
        message = removed
          ? `${date} is now a holiday — ${removed.assignedUserName}'s duty that day was removed`
          : `${date} is now a holiday — no duty that day`;
        break;
      }
      case 'holiday_remove':
        await removeHoliday(date);
        message = `${date} is a normal day again`;
        break;
      case 'remove_unfinished':
        await removeUnfinishedDuty(date);
        message = `Duty on ${date} removed — nobody is owed a turn for it`;
        break;
      case 'undecline':
        await undoDecline(date, email);
        message = 'Skip undone — the member is back in line for this date';
        break;
      case 'reset':
        await resetDate(date);
        message = 'Date reset to the automatic suggestion';
        break;
      case 'offdays': {
        const { member, conflicts } = await setOffDays(auth, email, body?.offDays);
        message = `Weekly off-days saved for ${member.name}`;
        warning = conflictWarning(member.name, conflicts);
        break;
      }
      case 'leave_add': {
        const { member, conflicts } = await addLeave(auth, email, body?.from, body?.to, body?.reason);
        message = `Leave recorded for ${member.name}`;
        warning = conflictWarning(member.name, conflicts);
        break;
      }
      case 'leave_remove': {
        const { member } = await removeLeave(auth, email, body?.leaveId);
        message = `Leave removed for ${member.name}`;
        break;
      }
      case 'config':
        await saveRosterConfig(body?.config || {});
        message = 'Roster settings saved';
        break;
      default:
        return NextResponse.json({ success: false, error: 'Unknown action' }, { status: 400 });
    }
    await markChanged('duty');
    // Anyone whose duty date moved because of this change gets a notification
    syncRosterChangesSoon();
    return NextResponse.json({ success: true, message, ...(warning ? { warning } : {}) });
  } catch (error) {
    return fail(error);
  }
}
