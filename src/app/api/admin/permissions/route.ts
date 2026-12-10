import { NextResponse } from 'next/server';
import { requireSuperAdmin } from '@/lib/serverAuth';
import { persistentStore } from '@/lib/persistentStore';
import { SUPER_ADMIN_EMAIL, RoutePermissions, DEFAULT_ROUTE_PERMISSIONS } from '@/lib/types';
import { connectToDatabase } from '@/lib/mongodb';
import Setting from '@/lib/models/Setting';
import { fbGetSetting, fbSetSetting } from '@/lib/firebaseDb';
import { markChanged } from '@/lib/liveSyncServer';
import { runAfterResponse } from '@/lib/runAfterResponse';

export async function GET() {
  try {
    const db = await connectToDatabase();
    if (db && Setting) {
      const doc = await Setting.findOne({ key: 'route_permissions' }).lean();
      if (doc && doc.value) {
        persistentStore.setRoutePermissions(doc.value);
        fbSetSetting('route_permissions', doc.value).catch(() => {});
        return NextResponse.json(
          { success: true, data: doc.value, source: 'mongodb' },
          { headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0' } }
        );
      }
    }
  } catch (e) {
    console.warn('MongoDB route_permissions fetch fallback:', e);
  }

  const fbPerms = await fbGetSetting<RoutePermissions>('route_permissions').catch(() => null);
  if (fbPerms) {
    persistentStore.setRoutePermissions(fbPerms);
    return NextResponse.json(
      { success: true, data: fbPerms, source: 'firebase' },
      { headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0' } }
    );
  }

  try {
    const perms = persistentStore.getRoutePermissions();
    return NextResponse.json({ success: true, data: perms, source: 'cache' });
  } catch (error: any) {
    return NextResponse.json({ success: true, data: DEFAULT_ROUTE_PERMISSIONS, source: 'default' });
  }
}

export async function POST(request: Request) {
  const __auth = await requireSuperAdmin(request);
  if (__auth instanceof NextResponse) return __auth;

  try {
    const body = await request.json();
    const { permissions, requesterEmail } = body;

    // Security check: Only Super Admin can change permissions
    if (requesterEmail && requesterEmail.toLowerCase().trim() !== SUPER_ADMIN_EMAIL.toLowerCase().trim()) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized: Only Super Admin can configure route permissions' },
        { status: 403 }
      );
    }

    if (!permissions || !Array.isArray(permissions.admin) || !Array.isArray(permissions.user)) {
      return NextResponse.json(
        { success: false, error: 'Invalid permissions payload' },
        { status: 400 }
      );
    }

    const updated = persistentStore.setRoutePermissions(permissions);

    let mongoSaved = false;
    try {
      const db = await connectToDatabase();
      if (db && Setting) {
        await Setting.findOneAndUpdate(
          { key: 'route_permissions' },
          { key: 'route_permissions', value: permissions },
          { upsert: true, new: true }
        );
        mongoSaved = true;
      }
    } catch (e) {
      console.warn('MongoDB route_permissions save error:', e);
    }

    if (mongoSaved) {
      runAfterResponse(() => fbSetSetting('route_permissions', permissions));
    } else {
      await fbSetSetting('route_permissions', permissions).catch(() => {});
    }

    await markChanged('permissions');
    return NextResponse.json({ success: true, data: updated, message: 'Permissions updated successfully' });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to update route permissions' },
      { status: 500 }
    );
  }
}
