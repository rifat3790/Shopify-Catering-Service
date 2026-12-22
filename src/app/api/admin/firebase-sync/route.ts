import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/serverAuth';
import { syncAllMongoToFirebase } from '@/lib/dataStore';
import { getFirebaseDbStatus, testAndCheckFirestore } from '@/lib/firebaseDb';
import { cloudBackupService } from '@/lib/cloudBackupService';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const __auth = await requireAdmin(request);
  if (__auth instanceof NextResponse) return __auth;

  const health = await testAndCheckFirestore();
  return NextResponse.json({
    success: true,
    health,
    firebaseStatus: getFirebaseDbStatus(),
    backupStatus: cloudBackupService.getStatus(),
  });
}

export async function POST(request: Request) {
  const __auth = await requireAdmin(request);
  if (__auth instanceof NextResponse) return __auth;

  // Check Firestore first: if the API / database is not set up yet, say so plainly instead of failing mid-sync
  const before = await testAndCheckFirestore();
  if (!before.ok) {
    const raw = before.error || '';
    const notEnabled = /PERMISSION_DENIED|has not been used|is disabled|NOT_FOUND|does not exist/i.test(raw);
    return NextResponse.json({
      success: false,
      code: notEnabled ? 'FIRESTORE_NOT_ENABLED' : 'FIRESTORE_UNAVAILABLE',
      error: notEnabled
        ? 'Cloud Firestore is not enabled for this Firebase project yet.'
        : raw || 'Firestore is not reachable right now.',
      health: before,
      firebaseStatus: getFirebaseDbStatus(),
      backupStatus: cloudBackupService.getStatus(),
    });
  }
  const result = await syncAllMongoToFirebase();
  const health = await testAndCheckFirestore();
  return NextResponse.json({
    ...result,
    health,
    firebaseStatus: getFirebaseDbStatus(),
    backupStatus: cloudBackupService.getStatus(),
  });
}
