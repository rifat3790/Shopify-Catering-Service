import { connectToDatabase } from './mongodb';
import Notification, { NotificationType } from './models/Notification';
import { markChanged } from './liveSyncServer';
import { OrderData } from './types';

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
  await markChanged('notifications');
  return saved;
}

export async function listNotifications(limit = 50): Promise<NotificationData[]> {
  const safeLimit = Math.min(100, Math.max(1, Math.floor(limit) || 50));
  try {
    const conn = await connectToDatabase();
    if (conn && Notification) {
      const docs = await Notification.find({}).sort({ createdAt: -1 }).limit(safeLimit).lean();
      return (docs as any[]).map(toData);
    }
  } catch (err) {
    console.warn('listNotifications fallback:', err);
  }
  return memNotifications.slice(0, safeLimit);
}

export async function clearNotifications(): Promise<void> {
  try {
    const conn = await connectToDatabase();
    if (conn && Notification) await Notification.deleteMany({});
  } catch (err) {
    console.warn('clearNotifications failed:', err);
  }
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
    if (!conn) return null;
    const Order = (await import('./models/Order')).default;
    if (!Order) return null;
    const isObjectId = /^[0-9a-fA-F]{24}$/.test(id);
    const doc: any = await Order.findOne(isObjectId ? { _id: id } : { orderNumber: id }).lean();
    return doc || null;
  } catch {
    return null;
  }
}

/** Order edited (items changed) or cancelled. Plain status changes (Delivered, Paid ...) are not announced. */
export async function notifyOrderUpdated(updated: Partial<OrderData> | null | undefined, updates: any) {
  if (!updated) return;
  const cancelled = updates?.status === 'Cancelled';
  const itemsChanged = updates && (Array.isArray(updates.items) || typeof updates.itemsText === 'string');
  if (!cancelled && !itemsChanged) return;
  const name = updated.customerName || 'A member';
  const items = describeOrderItems(updated) || 'Catering order';
  await createNotification({
    type: 'order_updated',
    title: cancelled ? 'Order cancelled' : 'Order updated',
    message: cancelled
      ? `${name}'s order ${updated.orderNumber || ''} was cancelled`.replace(/\s+/g, ' ')
      : `${name} updated the order to ${items}`,
    actorName: name,
    actorEmail: updated.customerEmail || '',
    actorAvatar: updated.customerAvatar || '',
    orderNumber: updated.orderNumber || '',
    itemsText: items,
    amount: Number(updated.totalBill) || 0,
    link: '/orders',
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
