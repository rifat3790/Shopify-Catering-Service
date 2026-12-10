import { NextResponse } from 'next/server';
import { requireAdmin, requireUser } from '@/lib/serverAuth';
import { 
  getAllDailyDuties, 
  getDailyDutyForDate, 
  assignDailyDuty, 
  updateDailyDutyStatus,
  deleteDailyDuty,
  reassignDailyDuty,
} from '@/lib/dataStore';
import { notifyDutyIfDue } from '@/lib/telegramService';
import { markChanged } from '@/lib/liveSyncServer';
import { createNotification } from '@/lib/notificationService';
import { pushDutyAssigned, pushDutyMovedAway } from '@/lib/dutyPush';
import { runAfterResponse } from '@/lib/runAfterResponse';

// GET: fetch duties (all or for a specific date)
export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const date = searchParams.get('date');

    if (date) {
      const duty = await getDailyDutyForDate(date);
      return NextResponse.json(
        { success: true, data: duty },
        { headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0' } }
      );
    }

    const allDuties = await getAllDailyDuties();
    return NextResponse.json({ 
      success: true, 
      data: allDuties,
      timestamp: new Date().toISOString()
    }, {
      headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0' }
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to fetch duty assignments' },
      { status: 500 }
    );
  }
}

// POST: Admin / Super Admin assigns or updates daily duty
export async function POST(request: Request) {
  const __auth = await requireAdmin(request);
  if (__auth instanceof NextResponse) return __auth;

  try {
    const body = await request.json();
    const { 
      date, 
      assignedUserId, 
      assignedUserName, 
      assignedUserEmail, 
      assignedUserAvatar, 
      assignedUserPhone, 
      assignedByUserId, 
      assignedByName, 
      instructions, 
      tasks 
    } = body;

    if (!date || !assignedUserId || !assignedUserEmail) {
      return NextResponse.json(
        { success: false, error: 'Date, assigned user ID and email are required' },
        { status: 400 }
      );
    }

    const duty = await assignDailyDuty({
      date,
      assignedUserId,
      assignedUserName: assignedUserName || assignedUserEmail.split('@')[0],
      assignedUserEmail,
      assignedUserAvatar: assignedUserAvatar || '',
      assignedUserPhone: assignedUserPhone || '',
      assignedByUserId,
      assignedByName: assignedByName || 'Administrator',
      instructions,
      tasks,
    });

    await markChanged('duty');
    runAfterResponse(async () => {
      await notifyDutyIfDue(duty).catch((e) => console.warn('Telegram duty notify skipped:', e));
      await pushDutyAssigned(duty).catch((e) => console.warn('Duty push skipped:', e));
      await createNotification({
        type: 'duty',
        title: 'Catering duty assigned',
        message: `${duty.assignedUserName} is on catering duty for ${date}`,
        actorName: duty.assignedUserName,
        actorEmail: duty.assignedUserEmail,
        actorAvatar: duty.assignedUserAvatar || '',
        link: '/user',
      });
    });
    return NextResponse.json({
      success: true,
      data: duty,
      message: `Duty assigned to ${duty.assignedUserName} for ${date}`,
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to assign daily duty' },
      { status: 500 }
    );
  }
}

// PATCH: User acknowledges or updates status
export async function PATCH(request: Request) {
  const __auth = await requireUser(request);
  if (__auth instanceof NextResponse) return __auth;

  try {
    const body = await request.json();
    const { dutyId, date, status, acknowledged } = body;

    const target = dutyId || date;
    if (!target) {
      return NextResponse.json({ success: false, error: 'Duty ID or date is required' }, { status: 400 });
    }

    const updated = await updateDailyDutyStatus(target, status, acknowledged);
    await markChanged('duty');
    return NextResponse.json({
      success: true,
      data: updated,
      message: 'Duty status updated',
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to update duty status' },
      { status: 500 }
    );
  }
}

// PUT: Admin / Super Admin changes the member on an existing roster entry
export async function PUT(request: Request) {
  const __auth = await requireAdmin(request);
  if (__auth instanceof NextResponse) return __auth;

  try {
    const body = await request.json();
    const {
      dutyId,
      date,
      assignedUserId,
      assignedUserName,
      assignedUserEmail,
      assignedUserAvatar,
      assignedUserPhone,
      assignedByUserId,
      assignedByName,
    } = body || {};

    const target = dutyId || date;
    if (!target) {
      return NextResponse.json({ success: false, error: 'Duty ID or date is required' }, { status: 400 });
    }
    if (!assignedUserId || !assignedUserEmail) {
      return NextResponse.json({ success: false, error: 'New member is required' }, { status: 400 });
    }

    const result = await reassignDailyDuty(String(target), {
      assignedUserId,
      assignedUserName: assignedUserName || String(assignedUserEmail).split('@')[0],
      assignedUserEmail,
      assignedUserAvatar,
      assignedUserPhone,
      assignedByUserId,
      assignedByName,
    });
    if (!result) {
      return NextResponse.json({ success: false, error: 'Duty assignment not found' }, { status: 404 });
    }
    const { previous, updated } = result;
    const sameMember =
      (previous.assignedUserEmail || '').toLowerCase() === (updated.assignedUserEmail || '').toLowerCase();

    await markChanged('duty');
    if (!sameMember) {
      runAfterResponse(async () => {
        await notifyDutyIfDue(updated).catch((e) => console.warn('Telegram duty notify skipped:', e));
        await pushDutyAssigned(updated).catch((e) => console.warn('Duty push skipped:', e));
        await pushDutyMovedAway(previous, updated).catch((e) => console.warn('Duty push skipped:', e));
        await createNotification({
          type: 'duty',
          title: 'Catering duty changed',
          message: `Catering duty for ${updated.date} changed from ${previous.assignedUserName} to ${updated.assignedUserName}`,
          actorName: updated.assignedUserName,
          actorEmail: updated.assignedUserEmail,
          actorAvatar: updated.assignedUserAvatar || '',
          link: '/user',
          changes: [{ field: 'name', from: previous.assignedUserName, to: updated.assignedUserName }],
        });
      });
    }

    return NextResponse.json({
      success: true,
      data: updated,
      message: `Duty for ${updated.date} is now with ${updated.assignedUserName}`,
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to change duty member' },
      { status: 500 }
    );
  }
}

// DELETE: Cancel / remove duty assignment
export async function DELETE(request: Request) {
  const __auth = await requireAdmin(request);
  if (__auth instanceof NextResponse) return __auth;

  try {
    const { searchParams } = new URL(request.url);
    const date = searchParams.get('date');
    const id = searchParams.get('id');

    const target = id || date;
    if (!target) {
      return NextResponse.json({ success: false, error: 'Duty ID or date is required' }, { status: 400 });
    }

    const ok = await deleteDailyDuty(target);
    if (!ok) {
      return NextResponse.json({ success: false, error: 'Duty assignment not found' }, { status: 404 });
    }
    await markChanged('duty');
    return NextResponse.json({ success: true, message: 'Duty assignment deleted' });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Failed to delete duty' },
      { status: 500 }
    );
  }
}
