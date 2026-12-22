import { connectToDatabase, DatabaseUnavailableError } from './mongodb';
import OrderRequest from './models/OrderRequest';
import User from './models/User';
import { createOrder } from './dataStore';
import { evaluateOrderAccess, getOrderControl, getHolidayToday, bdTodayStr } from './orderControl';
import { isAdminRole, type Requester } from './serverAuth';
import { markChanged } from './liveSyncServer';
import { createNotification, notifyOrderPlaced } from './notificationService';
import { sendPush } from './pushService';
import { runAfterResponse } from './runAfterResponse';
import { SUPER_ADMIN_EMAIL } from './types';

export class OrderRequestError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

const MAX_PENDING_PER_MEMBER = 3;
const norm = (s?: string | null) => String(s || '').toLowerCase().trim();

export interface OrderRequestView {
  id: string;
  date: string;
  requesterEmail: string;
  requesterName: string;
  requesterAvatar: string;
  requesterRole: string;
  itemsText: string;
  totalBill: number;
  paymentMethod: string;
  customerName: string;
  note: string;
  status: string;
  decidedByName: string;
  decidedAt: string | null;
  decisionNote: string;
  orderNumber: string;
  createdAt: string;
}

function toView(d: any): OrderRequestView {
  return {
    id: String(d._id),
    date: d.date,
    requesterEmail: d.requesterEmail,
    requesterName: d.requesterName,
    requesterAvatar: d.requesterAvatar,
    requesterRole: d.requesterRole,
    itemsText: d.itemsText,
    totalBill: Number(d.totalBill) || 0,
    paymentMethod: String(d.order?.paymentMethod || ''),
    customerName: String(d.order?.customerName || d.requesterName || ''),
    note: d.note || '',
    status: d.status,
    decidedByName: d.decidedByName || '',
    decidedAt: d.decidedAt ? new Date(d.decidedAt).toISOString() : null,
    decisionNote: d.decisionNote || '',
    orderNumber: d.orderNumber || '',
    createdAt: new Date(d.createdAt).toISOString(),
  };
}

async function ready() {
  const conn = await connectToDatabase();
  if (!conn || !OrderRequest || !User) throw new DatabaseUnavailableError();
}

async function profileOf(email: string) {
  const doc: any = await User.findOne({ email: norm(email) }).select('name avatar').lean().catch(() => null);
  return { name: doc?.name || email.split('@')[0], avatar: doc?.avatar || '' };
}

async function superAdminEmails(): Promise<string[]> {
  const docs: any[] = await User.find({ role: 'super_admin' }).select('email').lean().catch(() => []);
  return Array.from(new Set([norm(SUPER_ADMIN_EMAIL), ...docs.map((d) => norm(d.email))].filter(Boolean)));
}

/** A member whose ordering window is closed sends their order to the super admin for approval. */
export async function createOrderRequest(who: Requester, rawOrder: any, note: unknown) {
  await ready();
  const [control, holiday] = await Promise.all([getOrderControl(), getHolidayToday()]);
  const access = evaluateOrderAccess(control, who.role, holiday);
  if (access.allowed) throw new OrderRequestError('Ordering is open for you — place the order directly.', 409);
  if (!access.canRequest) throw new OrderRequestError(access.evaluation.messageEn, 403);

  const order = { ...(rawOrder || {}) };
  for (const k of ['_id', 'orderNumber', 'lastEditedByName', 'lastEditedByEmail', 'lastEditedByAvatar', 'lastEditedAt']) delete order[k];
  // Members always request for themselves; admins may request on behalf of a member
  if (!isAdminRole(who)) {
    order.customerEmail = who.email;
    order.userId = who.dbId || who.uid;
  }
  const items = Array.isArray(order.items) ? order.items : [];
  const totalBill = Number(order.totalBill) || 0;
  if (!items.length && !String(order.itemsText || '').trim()) throw new OrderRequestError('Add at least one item to the order.');
  if (totalBill < 0 || totalBill > 100000) throw new OrderRequestError('Invalid order total.');

  const today = bdTodayStr();
  const pending = await OrderRequest.countDocuments({ requesterEmail: who.email, status: 'pending', date: today });
  if (pending >= MAX_PENDING_PER_MEMBER) {
    throw new OrderRequestError(`You already have ${pending} requests waiting. Please wait for the super admin.`, 429);
  }

  const me = await profileOf(who.email);
  const doc: any = await OrderRequest.create({
    date: today,
    requesterEmail: who.email,
    requesterName: me.name,
    requesterAvatar: me.avatar,
    requesterRole: who.role,
    order,
    itemsText: String(order.itemsText || items.map((i: any) => `${i.quantity}x ${i.name}`).join(' + ')).slice(0, 400),
    totalBill,
    note: typeof note === 'string' ? note.trim().slice(0, 200) : '',
  });
  await markChanged('orders', 'notifications');

  runAfterResponse(async () => {
    const supers = (await superAdminEmails()).filter((e) => e !== who.email);
    await createNotification({
      type: 'order_request',
      title: 'Order request after cutoff',
      message: `${me.name} requested an order (৳${totalBill.toFixed(0)}): ${doc.itemsText}`,
      actorName: me.name,
      actorEmail: who.email,
      actorAvatar: me.avatar,
      itemsText: doc.itemsText,
      amount: totalBill,
      link: '/orders',
    }).catch(() => null);
    if (supers.length) {
      await sendPush(
        { emails: supers },
        {
          title: `🕒 Order request: ${me.name}`,
          body: `${doc.itemsText} — ৳${totalBill.toFixed(0)}\nOpen Orders to approve or reject.`,
          url: '/orders',
          tag: `sc-order-request-${doc._id}`,
          priority: 'high',
        }
      ).catch(() => 0);
    }
  });
  return toView(doc.toObject());
}

/** Super admin: every pending request + today's decided ones. Others: their own recent requests. */
export async function listOrderRequests(who: Requester) {
  await ready();
  const today = bdTodayStr();
  const filter =
    who.role === 'super_admin'
      ? { $or: [{ status: { $in: ['pending', 'approving'] } }, { date: today }] }
      : { requesterEmail: who.email, $or: [{ status: { $in: ['pending', 'approving'] } }, { date: today }] };
  const docs: any[] = await OrderRequest.find(filter).sort({ createdAt: -1 }).limit(100).lean();
  return docs.map(toView);
}

async function decidedPush(doc: any, title: string, body: string) {
  await sendPush({ emails: [doc.requesterEmail] }, { title, body, url: '/orders', tag: `sc-order-request-${doc._id}`, priority: 'high' }).catch(() => 0);
}

/** Super admin approves (the order is created now, wallet included) or rejects a request. */
export async function decideOrderRequest(who: Requester, id: string, action: 'approve' | 'reject', note: unknown) {
  await ready();
  if (who.role !== 'super_admin') throw new OrderRequestError('Only the super admin can approve or reject order requests.', 403);
  if (!/^[0-9a-fA-F]{24}$/.test(id)) throw new OrderRequestError('Request not found.', 404);
  const decisionNote = typeof note === 'string' ? note.trim().slice(0, 200) : '';
  const by = await profileOf(who.email);

  if (action === 'reject') {
    const doc: any = await OrderRequest.findOneAndUpdate(
      { _id: id, status: 'pending' },
      { $set: { status: 'rejected', decidedByEmail: who.email, decidedByName: by.name, decidedAt: new Date(), decisionNote } },
      { new: true }
    ).lean();
    if (!doc) throw new OrderRequestError('This request was already handled.', 409);
    await markChanged('orders');
    runAfterResponse(() =>
      decidedPush(doc, '❌ Order request declined', `${by.name} declined your order request${decisionNote ? `: ${decisionNote}` : '.'}`)
    );
    return { request: toView(doc), order: null };
  }

  // Claim the request first so a double click / two super admins never create two orders
  const claimed: any = await OrderRequest.findOneAndUpdate({ _id: id, status: 'pending' }, { $set: { status: 'approving' } }, { new: true }).lean();
  if (!claimed) throw new OrderRequestError('This request was already handled.', 409);
  let created: any;
  try {
    created = await createOrder({ ...claimed.order, customerName: claimed.order?.customerName || claimed.requesterName });
  } catch (e: any) {
    await OrderRequest.updateOne({ _id: id, status: 'approving' }, { $set: { status: 'pending' } }).catch(() => {});
    throw new OrderRequestError(e?.message || 'The order could not be created.', 500);
  }
  const doc: any = await OrderRequest.findOneAndUpdate(
    { _id: id },
    {
      $set: {
        status: 'approved',
        orderNumber: created?.orderNumber || '',
        decidedByEmail: who.email,
        decidedByName: by.name,
        decidedAt: new Date(),
        decisionNote,
      },
    },
    { new: true }
  ).lean();
  await markChanged('orders', 'users');
  runAfterResponse(async () => {
    await notifyOrderPlaced(created).catch(() => {});
    await decidedPush(
      doc,
      '✅ Order request approved',
      `${by.name} approved your order${created?.orderNumber ? ` ${created.orderNumber}` : ''}: ${claimed.itemsText} — ৳${(Number(claimed.totalBill) || 0).toFixed(0)}`
    );
  });
  return { request: toView(doc), order: created };
}

/** The requester withdraws a request that is still waiting. */
export async function cancelOrderRequest(who: Requester, id: string) {
  await ready();
  if (!/^[0-9a-fA-F]{24}$/.test(id)) throw new OrderRequestError('Request not found.', 404);
  const doc: any = await OrderRequest.findOneAndUpdate(
    { _id: id, status: 'pending', requesterEmail: who.email },
    { $set: { status: 'cancelled', decidedAt: new Date() } },
    { new: true }
  ).lean();
  if (!doc) throw new OrderRequestError('This request can no longer be cancelled.', 409);
  await markChanged('orders');
  return toView(doc);
}
