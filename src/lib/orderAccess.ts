import { NextResponse } from 'next/server';
import { connectToDatabase } from './mongodb';
import Order from './models/Order';
import User from './models/User';
import { fbFindOrder, fbFindUser } from './firebaseDb';
import { getRequester, isAdminRole, isSelf, unauthorized, forbidden, Requester } from './serverAuth';
import { evaluateOrderAccess, getOrderControl, getHolidayToday } from './orderControl';

/**
 * Validates an order creation request.
 * - Must be signed in.
 * - Non-admins: blocked after the daily cutoff / when orders are disabled, and can only order for themselves.
 * Returns the (possibly adjusted) body, or a NextResponse to return directly.
 */
export async function authorizeOrderCreate(request: Request, body: any): Promise<{ who: Requester; body: any } | NextResponse> {
  const who = await getRequester(request);
  if (!who) return unauthorized();
  // Holiday: ordering is closed for everyone, admins included
  // (both settings are read in parallel: one round trip instead of two)
  const [holiday, control] = await Promise.all([getHolidayToday(), getOrderControl()]);
  // Closed window: only the super admin (and admins, if the super admin allowed it) may order directly;
  // everyone else sends an order request for the super admin to approve.
  const access = evaluateOrderAccess(control, who.role, holiday);
  if (!access.allowed) {
    const e = access.evaluation;
    return NextResponse.json(
      {
        success: false,
        error: access.canRequest ? `${e.messageEn} Send an order request to the super admin instead.` : e.messageEn,
        errorBn: e.messageBn,
        reason: e.reason,
        code: access.canRequest ? 'ORDER_REQUEST_REQUIRED' : 'ORDERS_CLOSED',
      },
      { status: 403 }
    );
  }
  if (isAdminRole(who)) return { who, body };

  // Regular members always order on their own account
  return {
    who,
    body: { ...body, customerEmail: who.email, userId: who.dbId || who.uid },
  };
}

/** Only an admin or the order's owner may edit / delete it. */
export async function authorizeOrderModify(request: Request, id: string): Promise<Requester | NextResponse> {
  const who = await getRequester(request);
  if (!who) return unauthorized();
  if (isAdminRole(who)) return who;

  try {
    const db = await connectToDatabase();
    if (db && Order) {
      const isObjectId = /^[0-9a-fA-F]{24}$/.test(id);
      const doc: any = await Order.findOne(isObjectId ? { _id: id } : { orderNumber: id })
        .select('customerEmail userId')
        .lean();
      if (!doc) return NextResponse.json({ success: false, error: 'Order not found' }, { status: 404 });
      if (isSelf(who, doc.customerEmail, doc.userId)) return who;
      return forbidden('You can only change your own orders.');
    }
  } catch {
    // Fall through to Firebase Firestore fallback
  }

  const fbDoc = await fbFindOrder(id).catch(() => null);
  if (fbDoc) {
    if (isSelf(who, fbDoc.customerEmail, fbDoc.userId)) return who;
  }
  return forbidden('You can only change your own orders.');
}

/** Fields a caller may never spoof, plus privileged fields restricted to admins. */
export function stripPrivilegedOrderFields(who: Requester, updates: any) {
  const {
    lastEditedByName: _en,
    lastEditedByEmail: _ee,
    lastEditedByAvatar: _ea,
    lastEditedAt: _et,
    ...cleanUpdates
  } = updates || {};

  if (isAdminRole(who)) return cleanUpdates;
  // paymentMethod is locked too: switching Wallet -> Cash would refund the wallet while the order stays "Paid"
  const {
    status,
    paidAmount,
    customerEmail,
    userId,
    customerName,
    customerAvatar,
    customerDepartment,
    paymentMethod,
    depositChangeToWallet,
    ...rest
  } = cleanUpdates;
  // Owners may still mark a cancellation of their own order
  if (status === 'Cancelled') (rest as any).status = 'Cancelled';
  return rest;
}

export interface OrderEditorMetadata {
  lastEditedByName: string;
  lastEditedByEmail: string;
  lastEditedByAvatar: string;
  lastEditedAt: string;
}

/** Resolves the authenticated editor's display profile server-side for order audit tooltips. */
export async function resolveEditorMetadata(who: Requester): Promise<OrderEditorMetadata> {
  const email = (who.email || '').toLowerCase().trim();
  let name = '';
  let avatar = '';

  try {
    const db = await connectToDatabase();
    if (db && User && (email || who.uid)) {
      const or: any[] = [];
      if (email) or.push({ email });
      if (who.uid) or.push({ uid: who.uid });
      const u: any = await User.findOne({ $or: or }).select('name avatar').lean();
      if (u) {
        name = u.name || '';
        avatar = u.avatar || '';
      }
    }
  } catch {
    // Fall through to Firebase fallback
  }

  if (!name) {
    const fbUser = await fbFindUser(email || who.uid).catch(() => null);
    if (fbUser) {
      name = fbUser.name || '';
      avatar = avatar || fbUser.avatar || '';
    }
  }

  if (!name) {
    name = email ? email.split('@')[0] : 'Admin';
  }

  return {
    lastEditedByName: name,
    lastEditedByEmail: email,
    lastEditedByAvatar: avatar,
    lastEditedAt: new Date().toISOString(),
  };
}
