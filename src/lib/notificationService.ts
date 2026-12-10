import { connectToDatabase } from './mongodb';
import Notification, { NotificationType } from './models/Notification';
import {
  FB_COLLECTIONS,
  fbClearNotifications,
  fbFindOrder,
  fbGetNotifications,
  fbUpsertDoc,
} from './firebaseDb';
import { markChanged } from './liveSyncServer';
import { runAfterResponse } from './runAfterResponse';
import { OrderData } from './types';
import { sendPush } from './pushService';
import { formatNotification, formatChange } from './notificationFormat';

/** One "what changed" row on an order-update notification (values are display strings). */
export interface NotificationChange {
  field: 'item' | 'items' | 'total' | 'paid' | 'payment' | 'status' | 'note' | 'name' | 'department' | 'wallet';
  label?: string; // item name for field 'item'
  from: string;
  to: string;
}

export interface NotificationData {
  id: string;
  type: NotificationType;
  title: string;
  message: string;
  actorName: string;
  actorEmail: string;
  actorAvatar: string;
  orderNumber: string;
  itemsText: string;
  amount: number;
  link: string;
  targetName: string; // whose order it is, when someone else made the change
  changes: NotificationChange[];
  createdAt: string;
}

type NewNotification = Partial<Omit<NotificationData, 'id' | 'createdAt'>> & { type: NotificationType };

// Fallback when MongoDB is unreachable (single instance / local dev)
const g = globalThis as unknown as { __notifMem?: NotificationData[] };
const memNotifications: NotificationData[] = g.__notifMem || (g.__notifMem = []);

function toData(doc: any): NotificationData {
  return {
    id: String(doc._id || doc.id),
    type: doc.type,
    title: doc.title || '',
    message: doc.message || '',
    actorName: doc.actorName || '',
    actorEmail: doc.actorEmail || '',
    actorAvatar: doc.actorAvatar || '',
    orderNumber: doc.orderNumber || '',
    itemsText: doc.itemsText || '',
    amount: Number(doc.amount) || 0,
    link: doc.link || '',
    targetName: doc.targetName || '',
    changes: Array.isArray(doc.changes)
      ? doc.changes.map((c: any) => ({
          field: c.field,
          label: c.label || '',
          from: String(c.from ?? ''),
          to: String(c.to ?? ''),
        }))
      : [],
    createdAt: new Date(doc.createdAt || Date.now()).toISOString(),
  };
}

/** Stores a notification for everyone and pushes it to all open screens. Never throws. */
export async function createNotification(input: NewNotification): Promise<NotificationData | null> {
  const payload = {
    type: input.type,
    title: String(input.title || '').slice(0, 140),
    message: String(input.message || '').slice(0, 500),
    actorName: String(input.actorName || '').slice(0, 80),
    actorEmail: String(input.actorEmail || '').toLowerCase().slice(0, 120),
    actorAvatar: String(input.actorAvatar || '').slice(0, 1000),
    orderNumber: String(input.orderNumber || '').slice(0, 40),
    itemsText: String(input.itemsText || '').slice(0, 400),
    amount: Number(input.amount) || 0,
    link: String(input.link || '').slice(0, 200),
    targetName: String(input.targetName || '').slice(0, 80),
    changes: (Array.isArray(input.changes) ? input.changes : []).slice(0, 20).map((c) => ({
      field: c.field,
      label: String(c.label || '').slice(0, 80),
      from: String(c.from ?? '').slice(0, 300),
      to: String(c.to ?? '').slice(0, 300),
    })),
  };

  let saved: NotificationData | null = null;
  try {
    const conn = await connectToDatabase();
    if (conn && Notification) {
      const doc = await Notification.create(payload);
      saved = toData(doc.toObject());
    }
  } catch (err) {
    console.warn('createNotification DB write failed:', err);
  }
  if (!saved) {
    saved = { ...payload, id: `mem-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, createdAt: new Date().toISOString() };
    memNotifications.unshift(saved);
    memNotifications.splice(200);
  }
  fbUpsertDoc(FB_COLLECTIONS.notifications, saved.id, saved).catch(() => {});
  await markChanged('notifications');
  const savedCopy = saved;
  runAfterResponse(() => pushNotificationToDevices(savedCopy));
  return saved;
}

const PUSH_ICONS: Record<string, string> = {
  order_new: '🛒',
  order_updated: '✏️',
  order_deleted: '🗑️',
  duty: '🚨',
  menu: '🍽️',
  orders_open: '🟢',
  orders_closed: '🔴',
};

/**
 * Sends a notification-center entry as a system notification (outside the browser) to every member's
 * devices, except the person who caused it. English first, then Bangla, so everyone understands it.
 */
async function pushNotificationToDevices(n: NotificationData): Promise<void> {
  const en = formatNotification(n as any, 'en');
  const bn = formatNotification(n as any, 'bn');
  const cancelled = n.type === 'order_updated' && /cancel/i.test(n.title);
  const icon = cancelled ? '❌' : PUSH_ICONS[n.type] || '🔔';

  const lines: string[] = [en.body];
  if (n.amount > 0 && n.type.startsWith('order')) lines.push(`Bill: ৳${n.amount.toFixed(0)}`);
  (n.changes || []).slice(0, 3).forEach((c) => {
    const r = formatChange(c as any, 'en');
    lines.push(`${r.label}: ${r.from} → ${r.to}`);
  });
  if (bn.body && bn.body !== en.body) lines.push(bn.body);

  await sendPush(
    { excludeEmails: n.actorEmail ? [n.actorEmail] : [] },
    {
      title: `${icon} ${en.title}${n.orderNumber ? ` · ${n.orderNumber}` : ''}`,
      body: lines.join('\n'),
      url: n.link || '/',
      tag: `sc-${n.id}`,
      priority: n.type === 'duty' ? 'urgent' : 'high',
    }
  );
}

export async function listNotifications(limit = 50): Promise<NotificationData[]> {
  const safeLimit = Math.min(100, Math.max(1, Math.floor(limit) || 50));
  try {
    const conn = await connectToDatabase();
    if (conn && Notification) {
      const docs = await Notification.find({}).sort({ createdAt: -1 }).limit(safeLimit).lean();
      return (docs as any[]).map(toData);
    }
    throw new Error('Database is temporarily unreachable');
  } catch (err) {
    console.warn('listNotifications Mongo failed, trying Firebase fallback:', err);
    const fbList = await fbGetNotifications(safeLimit).catch(() => null);
    if (fbList) return fbList;
    if (memNotifications.length > 0) return memNotifications.slice(0, safeLimit);
    return [];
  }
}

export async function clearNotifications(): Promise<void> {
  try {
    const conn = await connectToDatabase();
    if (conn && Notification) await Notification.deleteMany({});
  } catch (err) {
    console.warn('clearNotifications failed:', err);
  }
  fbClearNotifications().catch(() => {});
  memNotifications.splice(0);
  await markChanged('notifications');
}

export function describeOrderItems(order: Partial<OrderData> | null | undefined): string {
  if (!order) return '';
  if (Array.isArray(order.items) && order.items.length > 0) {
    return order.items
      .filter((i) => i && i.name && Number(i.quantity) > 0)
      .map((i) => `${Number(i.quantity)}x ${String(i.name).split('(')[0].trim()}`)
      .join(' + ');
  }
  return String(order.itemsText || '').trim();
}

/** "New order" notification — shown as a popup on everyone's screen. */
export async function notifyOrderPlaced(order: Partial<OrderData> | null | undefined) {
  if (!order) return;
  const name = order.customerName || 'A member';
  const items = describeOrderItems(order) || 'Catering order';
  await createNotification({
    type: 'order_new',
    title: 'New order placed',
    message: `${name} ordered ${items}`,
    actorName: name,
    actorEmail: order.customerEmail || '',
    actorAvatar: order.customerAvatar || '',
    orderNumber: order.orderNumber || '',
    itemsText: items,
    amount: Number(order.totalBill) || 0,
    link: '/orders',
  });
}

/** Loads an order (by Mongo id or order number) — used to describe an order before it is deleted. */
export async function findOrderSnapshot(id: string): Promise<Partial<OrderData> | null> {
  try {
    const conn = await connectToDatabase();
    if (conn) {
      const Order = (await import('./models/Order')).default;
      if (Order) {
        const isObjectId = /^[0-9a-fA-F]{24}$/.test(id);
        const doc: any = await Order.findOne(isObjectId ? { _id: id } : { orderNumber: id }).lean();
        if (doc) return doc;
      }
    }
  } catch {
    // fallback to Firestore
  }
  return await fbFindOrder(id).catch(() => null);
}

const cleanItemName = (name: string) => String(name || '').split('(')[0].trim();
const money = (n: unknown) => `৳${(Number(n) || 0).toFixed(0)}`;

/** Field-by-field differences between an order before and after an edit. */
export function diffOrder(before: Partial<OrderData>, after: Partial<OrderData>): NotificationChange[] {
  const changes: NotificationChange[] = [];

  // Items: compare quantities per dish so "1x Singara -> 2x Singara" and added / removed dishes all show
  const qtyMap = (o: Partial<OrderData>) => {
    const m = new Map<string, { label: string; qty: number }>();
    (Array.isArray(o.items) ? o.items : []).forEach((i) => {
      if (!i || !i.name) return;
      const label = cleanItemName(i.name);
      const key = label.toLowerCase();
      const prev = m.get(key);
      m.set(key, { label, qty: (prev?.qty || 0) + (Number(i.quantity) || 0) });
    });
    return m;
  };
  const hasItemArrays =
    Array.isArray(before.items) && before.items.length > 0 && Array.isArray(after.items) && after.items.length > 0;
  if (hasItemArrays) {
    const a = qtyMap(before);
    const b = qtyMap(after);
    const keys = Array.from(new Set([...Array.from(a.keys()), ...Array.from(b.keys())]));
    keys.forEach((k) => {
      const from = a.get(k)?.qty || 0;
      const to = b.get(k)?.qty || 0;
      if (from !== to) {
        changes.push({ field: 'item', label: b.get(k)?.label || a.get(k)?.label || k, from: String(from), to: String(to) });
      }
    });
  } else {
    const fromText = describeOrderItems(before);
    const toText = describeOrderItems(after);
    if (fromText !== toText) changes.push({ field: 'items', from: fromText || '-', to: toText || '-' });
  }

  const num = (v: unknown) => Number(v) || 0;
  const txt = (v: unknown) => String(v || '').trim();
  if (num(before.totalBill) !== num(after.totalBill))
    changes.push({ field: 'total', from: money(before.totalBill), to: money(after.totalBill) });
  if (num(before.paidAmount) !== num(after.paidAmount))
    changes.push({ field: 'paid', from: money(before.paidAmount), to: money(after.paidAmount) });
  if (txt(before.paymentMethod) !== txt(after.paymentMethod))
    changes.push({ field: 'payment', from: txt(before.paymentMethod) || '-', to: txt(after.paymentMethod) || '-' });
  if (txt(before.status) !== txt(after.status))
    changes.push({ field: 'status', from: txt(before.status) || '-', to: txt(after.status) || '-' });
  if (Boolean(before.depositChangeToWallet) !== Boolean(after.depositChangeToWallet))
    changes.push({
      field: 'wallet',
      from: before.depositChangeToWallet ? 'Yes' : 'No',
      to: after.depositChangeToWallet ? 'Yes' : 'No',
    });
  if (txt(before.notes) !== txt(after.notes))
    changes.push({ field: 'note', from: txt(before.notes) || '-', to: txt(after.notes) || '-' });
  if (txt(before.customerName) !== txt(after.customerName))
    changes.push({ field: 'name', from: txt(before.customerName) || '-', to: txt(after.customerName) || '-' });
  if (txt(before.customerDepartment) !== txt(after.customerDepartment))
    changes.push({ field: 'department', from: txt(before.customerDepartment) || '-', to: txt(after.customerDepartment) || '-' });

  return changes;
}

/** Name + photo of whoever made a change (falls back to the order's owner). */
async function resolveEditor(
  editorEmail: string | undefined,
  order: Partial<OrderData>
): Promise<{ name: string; email: string; avatar: string }> {
  const email = (editorEmail || '').toLowerCase().trim();
  const ownerEmail = (order.customerEmail || '').toLowerCase().trim();
  const owner = { name: order.customerName || 'A member', email: ownerEmail, avatar: order.customerAvatar || '' };
  if (!email || email === ownerEmail) return owner;
  try {
    const { getUserById } = await import('./dataStore');
    const u = await getUserById(email);
    if (u) return { name: u.name || email.split('@')[0], email, avatar: u.avatar || '' };
  } catch {}
  return { name: email.split('@')[0], email, avatar: '' };
}

/**
 * Order edited or cancelled: records who changed it and exactly what changed (old -> new value),
 * so everyone sees it in the notification center.
 */
export async function notifyOrderUpdated(
  before: Partial<OrderData> | null | undefined,
  updated: Partial<OrderData> | null | undefined,
  updates: any,
  editorEmail?: string,
  preResolvedEditor?: { name: string; email: string; avatar: string }
) {
  if (!updated) return;
  const changes = before ? diffOrder(before, updated) : [];
  const cancelled =
    updated.status === 'Cancelled' && (before ? before.status !== 'Cancelled' : updates?.status === 'Cancelled');
  if (before && changes.length === 0) return; // nothing actually changed
  if (!before) {
    // No snapshot (database offline): only announce item edits / cancellations, as before
    const itemsChanged = updates && (Array.isArray(updates.items) || typeof updates.itemsText === 'string');
    if (!cancelled && !itemsChanged) return;
  }

  const owner = updated.customerName || 'A member';
  const editor =
    preResolvedEditor && preResolvedEditor.name
      ? preResolvedEditor
      : await resolveEditor(editorEmail, updated);
  const ownerEmail = (updated.customerEmail || '').toLowerCase().trim();
  const self = editor.email && ownerEmail ? editor.email === ownerEmail : editor.name === owner;
  const whose = self ? 'their' : `${owner}'s`;
  const items = describeOrderItems(updated) || 'Catering order';

  await createNotification({
    type: 'order_updated',
    title: cancelled ? 'Order cancelled' : 'Order updated',
    message: cancelled
      ? `${editor.name} cancelled ${whose} order ${updated.orderNumber || ''}`.replace(/\s+/g, ' ').trim()
      : `${editor.name} updated ${whose} order`,
    actorName: editor.name,
    actorEmail: editor.email,
    actorAvatar: editor.avatar,
    targetName: self ? '' : owner,
    orderNumber: updated.orderNumber || '',
    itemsText: items,
    amount: Number(updated.totalBill) || 0,
    link: '/orders',
    changes,
  });
}

export async function notifyOrderDeleted(snapshot: Partial<OrderData> | null | undefined) {
  if (!snapshot) return;
  const name = snapshot.customerName || 'A member';
  await createNotification({
    type: 'order_deleted',
    title: 'Order removed',
    message: `${name}'s order ${snapshot.orderNumber || ''} (${describeOrderItems(snapshot) || 'items'}) was removed`.replace(/\s+/g, ' '),
    actorName: name,
    actorEmail: snapshot.customerEmail || '',
    actorAvatar: snapshot.customerAvatar || '',
    orderNumber: snapshot.orderNumber || '',
    itemsText: describeOrderItems(snapshot),
    amount: Number(snapshot.totalBill) || 0,
    link: '/orders',
  });
}
