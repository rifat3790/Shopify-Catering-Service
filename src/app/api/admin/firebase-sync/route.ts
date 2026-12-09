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

  const result = await syncAllMongoToFirebase();
  const health = await testAndCheckFirestore();
  return NextResponse.json({
    ...result,
    health,
    firebaseStatus: getFirebaseDbStatus(),
    backupStatus: cloudBackupService.getStatus(),
  });
}
