import { NextResponse } from 'next/server';
import { getAllOrders, createOrder, updateOrder, deleteOrder, getLastOrdersSource } from '@/lib/dataStore';
import { filterOrdersByDate, DateFilterType } from '@/lib/dateFilterUtils';
import { authorizeOrderCreate, authorizeOrderModify, stripPrivilegedOrderFields, resolveEditorMetadata } from '@/lib/orderAccess';
import { markChanged } from '@/lib/liveSyncServer';
import { runAfterResponse } from '@/lib/runAfterResponse';
import { notifyOrderPlaced, notifyOrderUpdated, notifyOrderDeleted, findOrderSnapshot } from '@/lib/notificationService';

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const search = searchParams.get('search')?.toLowerCase() || '';
    const status = searchParams.get('status') || '';
    const userEmail = searchParams.get('userEmail')?.toLowerCase().trim() || '';
    const dateFilter = (searchParams.get('dateFilter') || '') as DateFilterType;
    
    let orders = await getAllOrders();

    // 1. Strict Personal User Filter if requested
    if (userEmail) {
      orders = orders.filter(o => 
        (o.customerEmail && o.customerEmail.toLowerCase().trim() === userEmail) ||
        (o.customerName && o.customerName.toLowerCase().trim() === userEmail)
      );
    }
    
    // 2. Search query filter
    if (search) {
      orders = orders.filter(
        o =>
          (o.customerName && o.customerName.toLowerCase().includes(search)) ||
          (o.itemsText && o.itemsText.toLowerCase().includes(search)) ||
          (o.orderNumber && o.orderNumber.toLowerCase().includes(search)) ||
          (o.customerPhone && o.customerPhone.toLowerCase().includes(search))
      );
    }

    // 3. Status filter
    if (status && status !== 'All') {
      orders = orders.filter(o => o.status === status);
    }

    // 4. Date period filter
    if (dateFilter) {
      orders = filterOrdersByDate(orders, dateFilter);
    }

    const source = getLastOrdersSource();
    return NextResponse.json(
      { success: true, data: orders, source, degraded: source === 'degraded' },
      { headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0' } }
    );
  } catch (error: any) {
    console.error('API /orders error:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to fetch orders' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const rawBody = await request.json();
    const authz = await authorizeOrderCreate(request, rawBody);
    if (authz instanceof NextResponse) return authz;
    const body = authz.body;
    const finalName = body.customerName || body.name || 'Member';

    const newOrder = await createOrder({
      ...body,
      customerName: finalName,
    });
    await markChanged('orders', 'users');
    runAfterResponse(() => notifyOrderPlaced(newOrder));
    return NextResponse.json({ success: true, data: newOrder }, { status: 201 });
  } catch (error: any) {
    console.error('API /orders POST error:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to create order' },
      { status: 500 }
    );
  }
}

export async function PUT(request: Request) {
  try {
    const body = await request.json();
    const { id, _id, orderNumber, ...updates } = body;
    const targetId = id || _id || orderNumber;

    if (!targetId) {
      return NextResponse.json({ success: false, error: 'Order identifier is required' }, { status: 400 });
    }

    const who = await authorizeOrderModify(request, String(targetId));
    if (who instanceof NextResponse) return who;

    const safeUpdates = stripPrivilegedOrderFields(who, updates);
    const [editorMeta, before] = await Promise.all([
      resolveEditorMetadata(who),
      findOrderSnapshot(String(targetId)),
    ]);
    const updated = await updateOrder(targetId, { ...safeUpdates, ...editorMeta });
    if (!updated) {
      return NextResponse.json({ success: false, error: 'Order not found' }, { status: 404 });
    }

    await markChanged('orders', 'users');
    runAfterResponse(() =>
      notifyOrderUpdated(before, updated, safeUpdates, who.email, {
        name: editorMeta.lastEditedByName,
        email: editorMeta.lastEditedByEmail,
        avatar: editorMeta.lastEditedByAvatar,
      })
    );
    return NextResponse.json({ success: true, data: updated });
  } catch (error: any) {
    console.error('API /orders PUT error:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to update order' },
      { status: 500 }
    );
  }
}

export async function DELETE(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    if (!id) {
      return NextResponse.json({ success: false, error: 'Order ID is required' }, { status: 400 });
    }

    const who = await authorizeOrderModify(request, id);
    if (who instanceof NextResponse) return who;

    const snapshot = await findOrderSnapshot(id);
    const ok = await deleteOrder(id);
    if (!ok) {
      return NextResponse.json({ success: false, error: 'Order not found or already deleted' }, { status: 404 });
    }
    await markChanged('orders', 'users');
    runAfterResponse(() => notifyOrderDeleted(snapshot));
    return NextResponse.json({ success: true, message: 'Order deleted successfully' });
  } catch (error: any) {
    console.error('API /orders DELETE error:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to delete order' },
      { status: 500 }
    );
  }
}

