import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/serverAuth';
import { getAllMenuItems, getLastMenuSource, createMenuItem, updateMenuItem, deleteMenuItem } from '@/lib/dataStore';
import { markChanged } from '@/lib/liveSyncServer';
import { createNotification } from '@/lib/notificationService';
import { runAfterResponse } from '@/lib/runAfterResponse';

export async function GET() {
  try {
    const items = await getAllMenuItems();
    const source = getLastMenuSource();
    return NextResponse.json(
      { success: true, data: items, source, degraded: source === 'degraded' },
      { headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0' } }
    );
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to fetch menu items' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  const __auth = await requireAdmin(request);
  if (__auth instanceof NextResponse) return __auth;

  try {
    const body = await request.json();
    if (!body.name || !body.price) {
      return NextResponse.json({ success: false, error: 'Name and price are required' }, { status: 400 });
    }
    const created = await createMenuItem(body);
    await markChanged('menu');
    runAfterResponse(() =>
      createNotification({
        type: 'menu',
        title: 'New dish on the menu',
        message: `${String(body.name).split('(')[0].trim()} was added to the menu (৳${Number(body.price) || 0})`,
        amount: Number(body.price) || 0,
        link: '/menu',
      })
    );
    return NextResponse.json({ success: true, data: created }, { status: 201 });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message || 'Failed to create menu item' }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  const __auth = await requireAdmin(request);
  if (__auth instanceof NextResponse) return __auth;

  try {
    const body = await request.json();
    const { id, ...updates } = body;
    if (!id) {
      return NextResponse.json({ success: false, error: 'Item ID is required' }, { status: 400 });
    }
    const updated = await updateMenuItem(id, updates);
    if (!updated) {
      return NextResponse.json({ success: false, error: 'Menu item not found' }, { status: 404 });
    }
    await markChanged('menu');
    return NextResponse.json({ success: true, data: updated });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message || 'Failed to update menu item' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const __auth = await requireAdmin(request);
  if (__auth instanceof NextResponse) return __auth;

  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    if (!id) {
      return NextResponse.json({ success: false, error: 'Item ID is required' }, { status: 400 });
    }
    const ok = await deleteMenuItem(id);
    if (!ok) {
      return NextResponse.json({ success: false, error: 'Menu item not found or already deleted' }, { status: 404 });
    }
    await markChanged('menu');
    return NextResponse.json({ success: true, message: 'Menu item deleted' });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message || 'Failed to delete menu item' }, { status: 500 });
  }
}
