/**
 * Duty swap requests: a member asks a teammate to take their duty date, the teammate agrees,
 * then an admin approves. Approval uses the normal admin "assign", which swaps the two turns in the
 * roster, so the serial order stays correct for everyone else.
 */
import { connectToDatabase, DatabaseUnavailableError } from './mongodb';
import DutySwap from './models/DutySwap';
import User from './models/User';
import { loadRosterState, assignDirect, RosterError, type RosterState } from './rosterService';
import { isAdminRole, type Requester } from './serverAuth';
import { markChanged } from './liveSyncServer';
import { createNotification } from './notificationService';
import { sendPush } from './pushService';
import { runAfterResponse } from './runAfterResponse';

export class DutySwapError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

const norm = (s?: string | null) => String(s || '').toLowerCase().trim();
const OPEN = ['pending_partner', 'pending_admin', 'approving'];

export interface DutySwapView {
  id: string;
  date: string;
  fromEmail: string;
  fromName: string;
  fromAvatar: string;
  toEmail: string;
  toName: string;
  toAvatar: string;
  toDate: string;
  note: string;
  status: string;
  decidedByName: string;
  decisionNote: string;
  createdAt: string;
}

function toView(d: any): DutySwapView {
  return {
    id: String(d._id),
    date: d.date,
    fromEmail: d.fromEmail,
    fromName: d.fromName,
    fromAvatar: d.fromAvatar || '',
    toEmail: d.toEmail,
    toName: d.toName,
    toAvatar: d.toAvatar || '',
    toDate: d.toDate || '',
    note: d.note || '',
    status: d.status,
    decidedByName: d.decidedByName || '',
    decisionNote: d.decisionNote || '',
    createdAt: new Date(d.createdAt).toISOString(),
  };
}

async function ready() {
  const conn = await connectToDatabase();
  if (!conn || !DutySwap) throw new DatabaseUnavailableError();
}

/** The member's scheduled (assigned or suggested) dates from today on. */
function datesOf(state: RosterState, email: string): string[] {
  const e = norm(email);
  return state.result.days
    .filter((d) => d.date >= state.result.today)
    .filter((d) => norm(d.duty?.assignedUserEmail) === e || (!d.duty && norm(d.suggestion?.email) === e))
    .map((d) => d.date);
}

async function adminEmails(except: string[] = []): Promise<string[]> {
  const docs: any[] = await User.find({ role: { $in: ['admin', 'super_admin'] } }, { email: 1 }).lean();
  return docs.map((d) => norm(d.email)).filter((e) => e && !except.includes(e));
}

async function push(emails: string[], title: string, body: string, id: string) {
  if (!emails.length) return;
  await sendPush({ emails }, { title, body, url: '/roster', tag: `sc-duty-swap-${id}`, priority: 'high' }).catch(() => 0);
}

/** Old open requests whose date has passed can no longer happen. */
async function expireOld(today: string) {
  await DutySwap.updateMany({ status: { $in: OPEN }, date: { $lt: today } }, { $set: { status: 'expired' } }).catch(() => null);
}

export async function createDutySwap(who: Requester, date: unknown, toEmail: unknown, note: unknown) {
  await ready();
  const state = await loadRosterState();
  const today = state.result.today;
  if (typeof date !== 'string' || date < today) throw new DutySwapError('Pick one of your upcoming duty dates.');
  const partnerEmail = norm(typeof toEmail === 'string' ? toEmail : '');
  if (!partnerEmail || partnerEmail === who.email) throw new DutySwapError('Choose a teammate to swap with.');

  if (!datesOf(state, who.email).includes(date)) {
    throw new DutySwapError('That date is not your duty in the current roster.');
  }
  const day = state.result.days.find((d) => d.date === date);
  if (day?.duty && ['completed', 'done'].includes(String(day.duty.status || '').toLowerCase())) {
    throw new DutySwapError('This duty is already completed.');
  }
  const me = state.members.find((m) => m.email === who.email);
  const partner = state.members.find((m) => m.email === partnerEmail);
  if (!me) throw new DutySwapError('You are not in the duty roster.', 403);
  if (!partner) throw new DutySwapError('That member is not in the duty roster.', 404);

  const existing = await DutySwap.findOne({ date, fromEmail: who.email, status: { $in: OPEN } }).lean();
  if (existing) throw new DutySwapError('You already have an open swap request for this date.', 409);

  const toDate = datesOf(state, partnerEmail).find((d) => d !== date) || '';
  const doc: any = await DutySwap.create({
    date,
    fromEmail: me.email,
    fromName: me.name,
    fromAvatar: me.avatar || '',
    toEmail: partner.email,
    toName: partner.name,
    toAvatar: partner.avatar || '',
    toDate,
    note: typeof note === 'string' ? note.trim().slice(0, 200) : '',
  });
  await markChanged('duty', 'notifications');

  runAfterResponse(async () => {
    await createNotification({
      type: 'duty_swap',
      title: 'Duty swap request',
      message: `${me.name} asked ${partner.name} to take the duty on ${date}${toDate ? ` (and give ${toDate} in return)` : ''}.`,
      actorName: me.name,
      actorEmail: me.email,
      actorAvatar: me.avatar || '',
      link: '/roster',
    }).catch(() => null);
    await push(
      [partner.email],
      `🔄 ${me.name} wants to swap duty`,
      `Can you take ${date}?${toDate ? ` ${me.name} takes your ${toDate}.` : ''} Open the roster to agree or decline.`,
      String(doc._id)
    );
  });
  return toView(doc.toObject());
}

/** Admins: every open request + recent ones. Members: requests they sent or received. */
export async function listDutySwaps(who: Requester) {
  await ready();
  const today = new Date(Date.now() + 6 * 3600 * 1000).toISOString().slice(0, 10);
  await expireOld(today);
  const recent = { createdAt: { $gte: new Date(Date.now() - 14 * 86400000) } };
  const filter = isAdminRole(who)
    ? { $or: [{ status: { $in: OPEN } }, recent] }
    : { $and: [{ $or: [{ fromEmail: who.email }, { toEmail: who.email }] }, { $or: [{ status: { $in: OPEN } }, recent] }] };
  const docs: any[] = await DutySwap.find(filter).sort({ createdAt: -1 }).limit(60).lean();
  return docs.map(toView);
}

export type DutySwapAction = 'agree' | 'decline' | 'approve' | 'reject' | 'cancel';

export async function actOnDutySwap(who: Requester, id: string, action: DutySwapAction, note: unknown) {
  await ready();
  if (!/^[0-9a-fA-F]{24}$/.test(id)) throw new DutySwapError('Request not found.', 404);
  const doc: any = await DutySwap.findById(id).lean();
  if (!doc) throw new DutySwapError('Request not found.', 404);
  const decisionNote = typeof note === 'string' ? note.trim().slice(0, 200) : '';
  const today = new Date(Date.now() + 6 * 3600 * 1000).toISOString().slice(0, 10);
  if (OPEN.includes(doc.status) && doc.date < today) {
    await DutySwap.updateOne({ _id: id }, { $set: { status: 'expired' } });
    throw new DutySwapError('This date has already passed.', 409);
  }

  // Atomic transition: only succeeds if the request is still in the expected state
  const move = async (from: string, set: Record<string, any>) => {
    const updated: any = await DutySwap.findOneAndUpdate({ _id: id, status: from }, { $set: set }, { new: true }).lean();
    if (!updated) throw new DutySwapError('This request was already handled.', 409);
    return updated;
  };

  let result: any;
  switch (action) {
    case 'cancel': {
      if (doc.fromEmail !== who.email && !isAdminRole(who)) throw new DutySwapError('Only the sender can cancel.', 403);
      if (!['pending_partner', 'pending_admin'].includes(doc.status)) throw new DutySwapError('This request was already handled.', 409);
      result = await move(doc.status, { status: 'cancelled' });
      break;
    }
    case 'agree':
    case 'decline': {
      if (doc.toEmail !== who.email) throw new DutySwapError('Only the teammate who was asked can answer.', 403);
      if (action === 'decline') {
        result = await move('pending_partner', { status: 'declined', partnerRespondedAt: new Date(), decisionNote });
        runAfterResponse(() =>
          push([doc.fromEmail], `❌ ${doc.toName} can't swap`, `${doc.toName} declined taking your duty on ${doc.date}.`, id)
        );
      } else {
        result = await move('pending_partner', { status: 'pending_admin', partnerRespondedAt: new Date() });
        runAfterResponse(async () => {
          await push([doc.fromEmail], `✅ ${doc.toName} agreed`, `Waiting for an admin to approve the swap for ${doc.date}.`, id);
          const admins = await adminEmails([doc.fromEmail, doc.toEmail]);
          await push(admins, '🔄 Duty swap needs approval', `${doc.fromName} ⇄ ${doc.toName} for ${doc.date}. Open the roster to approve.`, id);
        });
      }
      break;
    }
    case 'approve':
    case 'reject': {
      if (!isAdminRole(who)) throw new DutySwapError('Only an admin can approve or reject swaps.', 403);
      const byName = (await User.findOne({ email: who.email }, { name: 1 }).lean() as any)?.name || who.email.split('@')[0];
      if (action === 'reject') {
        result = await move('pending_admin', { status: 'rejected', decidedByEmail: who.email, decidedByName: byName, decidedAt: new Date(), decisionNote });
        runAfterResponse(() =>
          push([doc.fromEmail, doc.toEmail], '❌ Duty swap rejected', `${byName} rejected the swap for ${doc.date}.${decisionNote ? ` Note: ${decisionNote}` : ''}`, id)
        );
        break;
      }
      // Claim first so two admins can't approve twice
      await move('pending_admin', { status: 'approving', decidedByEmail: who.email, decidedByName: byName });
      try {
        // Partner agreed, so their off-day/leave warnings don't block it
        await assignDirect(who, doc.date, doc.toEmail, true);
      } catch (e: any) {
        await DutySwap.updateOne({ _id: id, status: 'approving' }, { $set: { status: 'pending_admin' } });
        throw e instanceof RosterError ? new DutySwapError(e.message, e.status) : e;
      }
      result = await DutySwap.findOneAndUpdate(
        { _id: id },
        { $set: { status: 'approved', decidedAt: new Date(), decisionNote } },
        { new: true }
      ).lean();
      runAfterResponse(() =>
        push([doc.fromEmail, doc.toEmail], '✅ Duty swap approved', `${doc.toName} now has the duty on ${doc.date}. The roster is updated.`, id)
      );
      break;
    }
    default:
      throw new DutySwapError('Unknown action.');
  }
  await markChanged('duty', 'notifications');
  return toView(result);
}
