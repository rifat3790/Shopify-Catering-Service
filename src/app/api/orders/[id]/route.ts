import { NextResponse } from 'next/server';
import { updateOrder, deleteOrder } from '@/lib/dataStore';
import { authorizeOrderModify, stripPrivilegedOrderFields, resolveEditorMetadata } from '@/lib/orderAccess';
import { connectToDatabase } from '@/lib/mongodb';
import Order from '@/lib/models/Order';
import { fbFindOrder } from '@/lib/firebaseDb';
import { markChanged } from '@/lib/liveSyncServer';
import { notifyOrderUpdated, notifyOrderDeleted, findOrderSnapshot } from '@/lib/notificationService';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const db = await connectToDatabase();
    let order: any = null;
    if (db && Order) {
      const isObjectId = /^[0-9a-fA-F]{24}$/.test(id);
      const doc: any = await Order.findOne(isObjectId ? { _id: id } : { orderNumber: id }).lean();
      if (doc) order = { ...doc, _id: doc._id.toString() };
    }
    if (!order) {
      order = await fbFindOrder(id).catch(() => null);
    }
    if (!order) {
      return NextResponse.json({ success: false, error: 'Order not found' }, { status: 404 });
    }
    return NextResponse.json({ success: true, data: order });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const who = await authorizeOrderModify(request, id);
    if (who instanceof NextResponse) return who;
    const body = await request.json();
    const safeUpdates = stripPrivilegedOrderFields(who, body);
    const editorMeta = await resolveEditorMetadata(who);
    const before = await findOrderSnapshot(id);
    const updated = await updateOrder(id, { ...safeUpdates, ...editorMeta });
    if (!updated) {
      return NextResponse.json({ success: false, error: 'Order not found' }, { status: 404 });
    }
    await markChanged('orders', 'users');
    await notifyOrderUpdated(before, updated, safeUpdates, who.email);
    return NextResponse.json({ success: true, data: updated });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const who = await authorizeOrderModify(request, id);
    if (who instanceof NextResponse) return who;
    const snapshot = await findOrderSnapshot(id);
    const ok = await deleteOrder(id);
    if (!ok) {
      return NextResponse.json({ success: false, error: 'Order not found or already deleted' }, { status: 404 });
    }
    await markChanged('orders', 'users');
    await notifyOrderDeleted(snapshot);
    return NextResponse.json({ success: true, message: 'Order deleted successfully' });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
