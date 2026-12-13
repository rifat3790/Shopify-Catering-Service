import { NextResponse } from 'next/server';
import { requireUser, isAdminRole } from '@/lib/serverAuth';
import { markChanged } from '@/lib/liveSyncServer';
import { DatabaseUnavailableError } from '@/lib/mongodb';
import { isIsoDate } from '@/lib/rosterEngine';
import {
  loadRosterState,
  acceptSuggestion,
  declineSuggestion,
  pinSuggestion,
  assignDirect,
  resetDate,
  saveRosterConfig,
  RosterError,
} from '@/lib/rosterService';

const NO_STORE = { 'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0' };

function fail(error: unknown) {
  if (error instanceof RosterError) {
    return NextResponse.json({ success: false, error: error.message }, { status: error.status });
  }
  if (error instanceof DatabaseUnavailableError) {
    return NextResponse.json({ success: false, error: error.message }, { status: 503 });
  }
  console.error('Roster API error:', error);
  return NextResponse.json({ success: false, error: 'Roster request failed. Please try again.' }, { status: 500 });
}

// GET: the full roster (assigned days, suggestions, everyone's serial). Any signed-in member.
export async function GET(request: Request) {
  const auth = await requireUser(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { result, config, members, history } = await loadRosterState();
    const isAdmin = isAdminRole(auth);
    return NextResponse.json(
      {
        success: true,
        data: {
          today: result.today,
          me: auth.email,
          canManage: isAdmin,
          config: isAdmin ? config : { workingDays: config.workingDays, horizonDays: config.horizonDays, excludedEmails: [] },
          // Contact basics only — no balances or other private account data
          members: members.map((m) => ({
            id: m.id,
            name: m.name,
            email: m.email,
            avatar: m.avatar,
            department: m.department,
            inRotation: !config.excludedEmails.includes(m.email),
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
            status: h.status,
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
//   admin:  suggest | assign | reset | config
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

  const adminOnly = ['suggest', 'assign', 'reset', 'config'];
  if (adminOnly.includes(action) && !isAdminRole(auth)) {
    return NextResponse.json({ success: false, error: 'Admin access required.' }, { status: 403 });
  }
  if (action !== 'config' && !isIsoDate(date)) {
    return NextResponse.json({ success: false, error: 'A valid date (YYYY-MM-DD) is required' }, { status: 400 });
  }
  if ((action === 'suggest' || action === 'assign') && !email) {
    return NextResponse.json({ success: false, error: 'Select a member' }, { status: 400 });
  }

  try {
    let message = '';
    switch (action) {
      case 'accept': {
        const duty = await acceptSuggestion(auth, date);
        message = `Duty for ${duty.date} confirmed`;
        break;
      }
      case 'decline':
        await declineSuggestion(auth, date);
        message = 'Declined — the roster moved to the next member';
        break;
      case 'suggest':
        await pinSuggestion(auth, date, email);
        message = 'Suggestion updated — waiting for the member to accept';
        break;
      case 'assign': {
        const duty = await assignDirect(auth, date, email);
        message = `Duty for ${duty.date} assigned to ${duty.assignedUserName}`;
        break;
      }
      case 'reset':
        await resetDate(date);
        message = 'Date reset to the automatic suggestion';
        break;
      case 'config':
        await saveRosterConfig(body?.config || {});
        message = 'Roster settings saved';
        break;
      default:
        return NextResponse.json({ success: false, error: 'Unknown action' }, { status: 400 });
    }
    await markChanged('duty');
    return NextResponse.json({ success: true, message });
  } catch (error) {
    return fail(error);
  }
}
