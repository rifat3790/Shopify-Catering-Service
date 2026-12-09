import * as admin from 'firebase-admin';

const projectId = process.env.FIREBASE_PROJECT_ID || 'shopify-catering-service';
const clientEmail = process.env.FIREBASE_CLIENT_EMAIL || 'firebase-adminsdk-fbsvc@shopify-catering-service.iam.gserviceaccount.com';

// The service-account key comes only from the environment. Never hard-code it: this file is committed to GitHub.

let rawKey = process.env.FIREBASE_PRIVATE_KEY;
if (rawKey && rawKey.startsWith('"') && rawKey.endsWith('"')) {
  rawKey = rawKey.slice(1, -1);
}

const privateKey = rawKey && rawKey.includes('PRIVATE KEY') ? rawKey.replace(/\\n/g, '\n') : '';

if (!privateKey) {
  console.error('FIREBASE_PRIVATE_KEY is not set. Firebase Admin features (user list, storage) are disabled.');
}

const hasDefaultApp = () => admin.apps.some((a) => a?.name === '[DEFAULT]');

if (!hasDefaultApp() && privateKey) {
  try {
    admin.initializeApp({
      credential: admin.credential.cert({
        projectId,
        clientEmail,
        privateKey,
      }),
      storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET || 'shopify-catering-service.firebasestorage.app',
    });
    console.log('✅ Firebase Admin SDK initialized successfully.');
  } catch (error) {
    console.error('Firebase admin initialization error:', error);
  }
}

export const adminAuth = hasDefaultApp() ? admin.auth() : null;
export const adminStorage = hasDefaultApp() ? admin.storage() : null;

let _firestoreInstance: admin.firestore.Firestore | null = null;
export function getAdminFirestore(): admin.firestore.Firestore | null {
  if (_firestoreInstance) return _firestoreInstance;
  if (!hasDefaultApp()) return null;
  try {
    const db = admin.firestore();
    try {
      db.settings({ ignoreUndefinedProperties: true });
    } catch {
      // settings() may already have been called in this module instance
    }
    _firestoreInstance = db;
    return db;
  } catch (err) {
    console.warn('Firestore init skipped:', err);
    return null;
  }
}

export const adminFirestore = getAdminFirestore();

export async function getFirebaseUsersList(): Promise<Array<{
  uid: string;
  email: string;
  displayName?: string;
  photoURL?: string;
  role?: string;
  createdAt?: string;
  lastLoginAt?: string;
}>> {
  if (!adminAuth) {
    console.warn("adminAuth is not initialized");
    return [];
  }
  try {
    const listResult = await adminAuth.listUsers(1000);
    return listResult.users.map(u => ({
      uid: u.uid,
      email: u.email || '',
      displayName: u.displayName || u.email?.split('@')[0] || 'Member',
      photoURL: u.photoURL || undefined,
      role: (u.customClaims?.role as string) || undefined,
      createdAt: u.metadata?.creationTime,
      lastLoginAt: u.metadata?.lastSignInTime,
    })).filter(u => !!u.email);
  } catch (err) {
    console.warn("Failed to fetch Firebase Auth users:", err);
    return [];
  }
}

export default admin;
