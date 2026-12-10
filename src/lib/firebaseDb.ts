import { adminAuth, getAdminFirestore } from './firebaseAdmin';
import {
  OrderData,
  MenuItemData,
  UserRecord,
  UserRole,
  DailyDutyAssignment,
  ChatMessage,
  ChatGroup,
  PasswordResetRequest,
  UserAuditLog,
  SUPER_ADMIN_EMAIL,
} from './types';

export const FB_COLLECTIONS = {
  orders: 'sc_orders',
  users: 'sc_users',
  menu: 'sc_menu_items',
  duties: 'sc_duties',
  settings: 'sc_settings',
  notifications: 'sc_notifications',
  messages: 'sc_messages',
  groups: 'sc_groups',
  passwordResets: 'sc_password_resets',
  auditLogs: 'sc_audit_logs',
  pushSubscriptions: 'sc_push_subscriptions',
} as const;

export type FirestoreHealthState = 'unknown' | 'ready' | 'disabled' | 'error';

interface FirebaseDbStatus {
  state: FirestoreHealthState;
  lastError: string | null;
  disabledUntil: number;
  lastCheckedAt: string | null;
  lastMirrorAt: string | null;
  lastFailoverAt: string | null;
}

const g = globalThis as unknown as {
  __scFbDbStatus?: FirebaseDbStatus;
  __scFbSnapshotTimes?: Record<string, number>;
};

const fbStatus: FirebaseDbStatus = g.__scFbDbStatus || (g.__scFbDbStatus = {
  state: 'unknown',
  lastError: null,
  disabledUntil: 0,
  lastCheckedAt: null,
  lastMirrorAt: null,
  lastFailoverAt: null,
});

const snapshotTimes: Record<string, number> = g.__scFbSnapshotTimes || (g.__scFbSnapshotTimes = {});

const DISABLED_COOLDOWN_MS = 5 * 60 * 1000; // Wait 5 min between probes when Firestore API is disabled
const SNAPSHOT_INTERVAL_MS = 10 * 60 * 1000; // Throttled background mirror interval per collection
const FIRESTORE_OP_TIMEOUT_MS = 2500;

function withFirestoreTimeout<T>(promise: Promise<T>, ms = FIRESTORE_OP_TIMEOUT_MS): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error(`Firestore operation timed out after ${ms}ms`)), ms)
    ),
  ]);
}

export function getFirebaseDbStatus(): FirebaseDbStatus & { configured: boolean } {
  return {
    ...fbStatus,
    configured: Boolean(getAdminFirestore()),
  };
}

export function resetFirebaseDbCircuitBreaker() {
  fbStatus.disabledUntil = 0;
  fbStatus.state = 'unknown';
}

function getFirestoreIfUsable(bypassCooldown = false) {
  const db = getAdminFirestore();
  if (!db) return null;
  if (!bypassCooldown && fbStatus.disabledUntil > Date.now()) {
    return null;
  }
  return db;
}

function handleFirestoreError(err: any, op: string) {
  const msg = String(err?.message || err || 'Unknown error');
  const code = err?.code;
  fbStatus.lastCheckedAt = new Date().toISOString();
  fbStatus.lastError = msg;

  // Code 7 = PERMISSION_DENIED (Firestore API disabled), Code 5 = NOT_FOUND (database not created yet)
  if (
    code === 7 ||
    code === 5 ||
    msg.includes('PERMISSION_DENIED') ||
    msg.includes('has not been used in project') ||
    msg.includes('NOT_FOUND')
  ) {
    fbStatus.state = 'disabled';
    fbStatus.disabledUntil = Date.now() + DISABLED_COOLDOWN_MS;
  } else {
    fbStatus.state = 'error';
    fbStatus.disabledUntil = Date.now() + 15 * 1000;
  }
  console.warn(`[FirebaseDB:${op}] ${msg.slice(0, 180)}`);
}

function markFirestoreReady() {
  fbStatus.state = 'ready';
  fbStatus.lastError = null;
  fbStatus.disabledUntil = 0;
  fbStatus.lastCheckedAt = new Date().toISOString();
}

export function markFailoverReadWrite() {
  fbStatus.lastFailoverAt = new Date().toISOString();
}

/** Ensures safe Firestore document IDs (no '/', empty, '.', '..'). */
export function safeDocId(raw: string): string {
  const clean = String(raw || '').trim().replace(/[/\\#?[\]]+/g, '_');
  if (!clean || clean === '.' || clean === '..') {
    return `id_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  }
  return clean.slice(0, 400);
}

/** Converts Mongo/Mongoose docs & JS Dates into clean plain JSON safe for Firestore (<1MB per doc). */
export function sanitizeForFirestore(val: any, depth = 0): any {
  if (val === null || val === undefined) return undefined;
  if (depth > 8) return String(val);

  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'string') {
    // Guard against >800KB inline base64 strings that would exceed Firestore's 1MB limit
    if (val.length > 800000 && val.startsWith('data:image/')) {
      return '';
    }
    return val;
  }
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (typeof val === 'boolean') return val;
  if (typeof val === 'function' || typeof val === 'symbol') return undefined;

  if (typeof val === 'object') {
    // Handle Mongoose ObjectId or objects with custom toHexString
    if (typeof val.toHexString === 'function') {
      return val.toHexString();
    }
    if (Array.isArray(val)) {
      return val
        .map((item) => sanitizeForFirestore(item, depth + 1))
        .filter((item) => item !== undefined);
    }
    const plain: Record<string, any> = {};
    for (const [k, v] of Object.entries(val)) {
      if (k === '__v') continue;
      if (k === '_id' && v !== undefined && v !== null) {
        plain._id = typeof (v as any).toHexString === 'function' ? (v as any).toHexString() : String(v);
        continue;
      }
      const clean = sanitizeForFirestore(v, depth + 1);
      if (clean !== undefined) {
        plain[k] = clean;
      }
    }
    return plain;
  }
  return undefined;
}

// ==================== GENERIC FIRESTORE OPERATIONS ====================

export async function fbGetCollection<T = any>(
  collectionName: string,
  options?: { orderByField?: string; desc?: boolean; limit?: number; bypassCooldown?: boolean }
): Promise<T[] | null> {
  const db = getFirestoreIfUsable(options?.bypassCooldown);
  if (!db) return null;

  try {
    let ref: any = db.collection(collectionName);
    if (options?.orderByField) {
      ref = ref.orderBy(options.orderByField, options.desc ? 'desc' : 'asc');
    }
    if (options?.limit) {
      ref = ref.limit(options.limit);
    }
    const snap: any = await withFirestoreTimeout(ref.get(), 4000);
    markFirestoreReady();
    return snap.docs.map((d: any) => d.data() as T);
  } catch (err: any) {
    // If orderBy failed due to missing index or field, retry unordered
    if (options?.orderByField && String(err?.message || '').includes('index')) {
      try {
        const snap: any = await withFirestoreTimeout(db.collection(collectionName).get(), 4000);
        markFirestoreReady();
        return snap.docs.map((d: any) => d.data() as T);
      } catch (e2) {
        handleFirestoreError(e2, `get:${collectionName}`);
        return null;
      }
    }
    handleFirestoreError(err, `get:${collectionName}`);
    return null;
  }
}

export async function fbGetDoc<T = any>(collectionName: string, docId: string): Promise<T | null> {
  const db = getFirestoreIfUsable();
  if (!db || !docId) return null;

  try {
    const snap: any = await withFirestoreTimeout(db.collection(collectionName).doc(safeDocId(docId)).get());
    markFirestoreReady();
    return snap.exists ? (snap.data() as T) : null;
  } catch (err) {
    handleFirestoreError(err, `getOne:${collectionName}`);
    return null;
  }
}

export async function fbUpsertDoc(
  collectionName: string,
  docId: string,
  data: any,
  merge = true
): Promise<boolean> {
  const db = getFirestoreIfUsable();
  if (!db || !docId) return false;

  try {
    const clean = sanitizeForFirestore(data);
    if (!clean || typeof clean !== 'object') return false;
    await withFirestoreTimeout(
      db
        .collection(collectionName)
        .doc(safeDocId(docId))
        .set({ ...clean, _fbUpdatedAt: new Date().toISOString() }, { merge })
    );
    markFirestoreReady();
    fbStatus.lastMirrorAt = new Date().toISOString();
    return true;
  } catch (err) {
    handleFirestoreError(err, `upsert:${collectionName}`);
    return false;
  }
}

export async function fbDeleteDoc(collectionName: string, docId: string): Promise<boolean> {
  const db = getFirestoreIfUsable();
  if (!db || !docId) return false;

  try {
    await withFirestoreTimeout(db.collection(collectionName).doc(safeDocId(docId)).delete());
    markFirestoreReady();
    return true;
  } catch (err) {
    handleFirestoreError(err, `delete:${collectionName}`);
    return false;
  }
}

export async function fbBatchUpsert(
  collectionName: string,
  entries: Array<{ id: string; data: any }>
): Promise<number> {
  const db = getFirestoreIfUsable();
  if (!db || entries.length === 0) return 0;

  let written = 0;
  const CHUNK_SIZE = 400;
  const nowIso = new Date().toISOString();

  try {
    for (let i = 0; i < entries.length; i += CHUNK_SIZE) {
      const chunk = entries.slice(i, i + CHUNK_SIZE);
      const batch = db.batch();
      for (const entry of chunk) {
        if (!entry.id) continue;
        const clean = sanitizeForFirestore(entry.data);
        if (!clean || typeof clean !== 'object') continue;
        const docRef = db.collection(collectionName).doc(safeDocId(entry.id));
        batch.set(docRef, { ...clean, _fbUpdatedAt: nowIso }, { merge: true });
        written++;
      }
      await withFirestoreTimeout(batch.commit(), 8000);
    }
    markFirestoreReady();
    fbStatus.lastMirrorAt = nowIso;
    return written;
  } catch (err) {
    handleFirestoreError(err, `batch:${collectionName}`);
    return 0;
  }
}

// ==================== THROTTLED MIRROR SNAPSHOTS ====================

export function shouldRunSnapshotSync(key: string): boolean {
  const last = snapshotTimes[key] || 0;
  if (Date.now() - last < SNAPSHOT_INTERVAL_MS) return false;
  if (fbStatus.disabledUntil > Date.now()) return false;
  return Boolean(getAdminFirestore());
}

export function markSnapshotSynced(key: string) {
  snapshotTimes[key] = Date.now();
}

export async function mirrorOrdersSnapshot(orders: OrderData[]) {
  if (!shouldRunSnapshotSync('orders') || orders.length === 0) return;
  markSnapshotSynced('orders');
  await fbBatchUpsert(
    FB_COLLECTIONS.orders,
    orders.map((o) => ({
      id: o._id || o.orderNumber,
      data: { ...o, _pendingMongoSync: false },
    }))
  );
}

export async function mirrorUsersSnapshot(users: UserRecord[]) {
  if (!shouldRunSnapshotSync('users') || users.length === 0) return;
  markSnapshotSynced('users');
  await fbBatchUpsert(
    FB_COLLECTIONS.users,
    users.map((u) => ({
      id: u.email.toLowerCase().trim(),
      data: { ...u, _pendingMongoSync: false },
    }))
  );
}

export async function mirrorMenuSnapshot(items: MenuItemData[]) {
  if (!shouldRunSnapshotSync('menu') || items.length === 0) return;
  markSnapshotSynced('menu');
  await fbBatchUpsert(
    FB_COLLECTIONS.menu,
    items.map((m) => ({
      id: m._id || m.name,
      data: { ...m, _pendingMongoSync: false },
    }))
  );
}

export async function mirrorDutiesSnapshot(duties: DailyDutyAssignment[]) {
  if (!shouldRunSnapshotSync('duties') || duties.length === 0) return;
  markSnapshotSynced('duties');
  await fbBatchUpsert(
    FB_COLLECTIONS.duties,
    duties.map((d) => ({
      id: d.date || d.id,
      data: { ...d, _pendingMongoSync: false },
    }))
  );
}

// ==================== SETTINGS HELPERS ====================

export async function fbGetSetting<T = any>(key: string): Promise<T | null> {
  const doc = await fbGetDoc<{ key: string; value: T }>(FB_COLLECTIONS.settings, key);
  return doc && doc.value !== undefined ? doc.value : null;
}

export async function fbSetSetting(key: string, value: any): Promise<boolean> {
  return fbUpsertDoc(FB_COLLECTIONS.settings, key, { key, value, updatedAt: new Date().toISOString() });
}

// ==================== DOMAIN FAILOVER: ORDERS ====================

export async function fbGetAllOrders(): Promise<OrderData[] | null> {
  const docs = await fbGetCollection<OrderData>(FB_COLLECTIONS.orders);
  if (!docs) return null;
  markFailoverReadWrite();
  return docs
    .filter((o) => !(o as any)._deleted)
    .sort((a, b) => new Date(b.createdAt || b.orderDate || 0).getTime() - new Date(a.createdAt || a.orderDate || 0).getTime());
}

export async function fbFindOrder(idOrNumber: string): Promise<OrderData | null> {
  const direct = await fbGetDoc<OrderData>(FB_COLLECTIONS.orders, idOrNumber);
  if (direct && !(direct as any)._deleted) return direct;

  const all = await fbGetAllOrders();
  if (!all) return null;
  return all.find((o) => o._id === idOrNumber || o.orderNumber === idOrNumber) || null;
}

export async function fbMirrorOrder(order: OrderData): Promise<boolean> {
  const id = order._id || order.orderNumber;
  return fbUpsertDoc(FB_COLLECTIONS.orders, id, { ...order, _pendingMongoSync: false });
}

export async function fbSaveFallbackOrder(order: OrderData): Promise<boolean> {
  markFailoverReadWrite();
  const id = order._id || order.orderNumber;
  return fbUpsertDoc(FB_COLLECTIONS.orders, id, {
    ...order,
    _pendingMongoSync: true,
    _syncOrigin: 'firebase_fallback',
  });
}

export async function fbRemoveOrder(idOrNumber: string): Promise<boolean> {
  const existing = await fbFindOrder(idOrNumber);
  const targetId = existing?._id || existing?.orderNumber || idOrNumber;
  return fbDeleteDoc(FB_COLLECTIONS.orders, targetId);
}

export async function fbRecalcCustomerTotals(custEmailRaw: string, custUserId: string, custNameRaw: string) {
  try {
    const allOrders = await fbGetAllOrders();
    const allUsers = await fbGetAllUsers();
    if (!allOrders || !allUsers) return;

    const custEmail = (custEmailRaw || '').toLowerCase().trim();
    const custName = (custNameRaw || '').toLowerCase().trim();

    const remaining = allOrders.filter((o) => {
      if (o.status === 'Cancelled') return false;
      const oMail = (o.customerEmail || '').toLowerCase().trim();
      const oUid = o.userId || '';
      const oName = (o.customerName || '').toLowerCase().trim();
      if (custEmail && oMail === custEmail) return true;
      if (custUserId && oUid === custUserId) return true;
      if (!custEmail && !custUserId && custName && oName === custName) return true;
      return false;
    });

    const realSpent = remaining.reduce((s, o) => s + (Number(o.totalBill) || 0), 0);
    const realDue = remaining
      .filter((o) => o.status === 'Due' || o.status === 'Partial' || Number(o.changeDue) < 0)
      .reduce((s, o) => s + Math.max(0, (Number(o.totalBill) || 0) - (Number(o.paidAmount) || 0)), 0);

    const user = allUsers.find(
      (u) =>
        (custEmail && u.email.toLowerCase() === custEmail) ||
        (custUserId && u.id === custUserId) ||
        (!custEmail && !custUserId && custName && u.name.toLowerCase() === custName)
    );
    if (user) {
      await fbUpsertDoc(FB_COLLECTIONS.users, user.email.toLowerCase().trim(), {
        totalSpent: realSpent,
        currentDue: realDue,
        _pendingMongoSync: true,
      });
    }
  } catch (e) {
    console.warn('fbRecalcCustomerTotals error:', e);
  }
}

// ==================== DOMAIN FAILOVER: USERS ====================

export async function fbGetAllUsers(): Promise<UserRecord[] | null> {
  const docs = await fbGetCollection<UserRecord>(FB_COLLECTIONS.users);
  if (!docs) return null;
  markFailoverReadWrite();
  return docs
    .filter((u) => !(u as any)._deleted)
    .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
}

export async function fbFindUser(idOrEmailOrName: string): Promise<UserRecord | null> {
  const raw = (idOrEmailOrName || '').trim();
  if (!raw) return null;
  const search = raw.toLowerCase();

  if (search.includes('@')) {
    const byEmail = await fbGetDoc<UserRecord>(FB_COLLECTIONS.users, search);
    if (byEmail && !(byEmail as any)._deleted) return byEmail;
  }

  const all = await fbGetAllUsers();
  if (!all) return null;
  return (
    all.find(
      (u) =>
        u.id === raw ||
        (u as any).uid === raw ||
        u.email.toLowerCase() === search ||
        u.name.toLowerCase() === search
    ) || null
  );
}

export async function fbMirrorUser(user: UserRecord): Promise<boolean> {
  if (!user.email) return false;
  return fbUpsertDoc(FB_COLLECTIONS.users, user.email.toLowerCase().trim(), {
    ...user,
    _pendingMongoSync: false,
  });
}

export async function fbSaveFallbackUser(user: UserRecord, pendingSync = true): Promise<boolean> {
  if (!user.email) return false;
  markFailoverReadWrite();
  return fbUpsertDoc(FB_COLLECTIONS.users, user.email.toLowerCase().trim(), {
    ...user,
    _pendingMongoSync: pendingSync,
  });
}

export async function fbUpdateUserBalance(
  idOrEmail: string,
  amount: number,
  action: 'add' | 'deduct' | 'set' = 'add'
): Promise<UserRecord | null> {
  const existing = await fbFindUser(idOrEmail);
  if (!existing) return null;

  const amt = Number(amount) || 0;
  let nextBal = Number(existing.balance) || 0;
  if (action === 'add') nextBal += amt;
  else if (action === 'deduct') nextBal = Math.max(0, nextBal - amt);
  else if (action === 'set') nextBal = Math.max(0, amt);

  const updated: UserRecord = { ...existing, balance: nextBal };
  await fbSaveFallbackUser(updated, true);

  if (adminAuth && existing.email) {
    adminAuth
      .getUserByEmail(existing.email)
      .then((fbUser) =>
        adminAuth!.setCustomUserClaims(fbUser.uid, {
          ...(fbUser.customClaims || {}),
          balance: nextBal,
          totalSpent: updated.totalSpent,
          role: updated.role,
        })
      )
      .catch(() => {});
  }
  return updated;
}

export async function fbUpdateUserDue(
  idOrEmail: string,
  amount: number,
  action: 'add' | 'deduct' | 'set' | 'clear' = 'set'
): Promise<UserRecord | null> {
  const existing = await fbFindUser(idOrEmail);
  if (!existing) return null;

  const amt = Number(amount) || 0;
  let nextDue = Number(existing.currentDue) || 0;
  if (action === 'clear') nextDue = 0;
  else if (action === 'add') nextDue += amt;
  else if (action === 'deduct') nextDue = Math.max(0, nextDue - amt);
  else if (action === 'set') nextDue = Math.max(0, amt);

  const updated: UserRecord = { ...existing, currentDue: nextDue };
  await fbSaveFallbackUser(updated, true);
  return updated;
}

export async function fbDeleteUser(idOrEmail: string): Promise<boolean> {
  const existing = await fbFindUser(idOrEmail);
  const key = existing?.email?.toLowerCase().trim() || idOrEmail.toLowerCase().trim();
  return fbDeleteDoc(FB_COLLECTIONS.users, key);
}

// ==================== DOMAIN FAILOVER: MENU, DUTIES, CHAT, NOTIFS, AUDIT ====================

export async function fbGetAllMenuItems(): Promise<MenuItemData[] | null> {
  const docs = await fbGetCollection<MenuItemData>(FB_COLLECTIONS.menu);
  if (!docs) return null;
  markFailoverReadWrite();
  return docs.filter((m) => !(m as any)._deleted);
}

export async function fbGetAllDailyDuties(): Promise<DailyDutyAssignment[] | null> {
  const docs = await fbGetCollection<DailyDutyAssignment>(FB_COLLECTIONS.duties);
  if (!docs) return null;
  markFailoverReadWrite();
  return docs
    .filter((d) => !(d as any)._deleted)
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
}

export async function fbGetChatMessages(): Promise<ChatMessage[] | null> {
  const docs = await fbGetCollection<ChatMessage>(FB_COLLECTIONS.messages);
  if (!docs) return null;
  return docs.sort((a, b) => new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime());
}

export async function fbGetChatGroups(): Promise<ChatGroup[] | null> {
  const docs = await fbGetCollection<ChatGroup>(FB_COLLECTIONS.groups);
  if (!docs) return null;
  return docs.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
}

export async function fbGetNotifications(limit = 60): Promise<any[] | null> {
  const docs = await fbGetCollection<any>(FB_COLLECTIONS.notifications);
  if (!docs) return null;
  return docs
    .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime())
    .slice(0, limit);
}

export async function fbClearNotifications(): Promise<boolean> {
  const db = getFirestoreIfUsable();
  if (!db) return false;
  try {
    const snap = await db.collection(FB_COLLECTIONS.notifications).get();
    const docs = snap.docs;
    for (let i = 0; i < docs.length; i += 400) {
      const batch = db.batch();
      docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
    return true;
  } catch (err) {
    handleFirestoreError(err, 'clear:notifications');
    return false;
  }
}

export async function fbGetAuditLogs(limit = 100): Promise<UserAuditLog[] | null> {
  const docs = await fbGetCollection<UserAuditLog>(FB_COLLECTIONS.auditLogs);
  if (!docs) return null;
  return docs
    .sort((a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime())
    .slice(0, limit);
}

export async function fbGetActiveResetRequests(): Promise<PasswordResetRequest[] | null> {
  const docs = await fbGetCollection<PasswordResetRequest>(FB_COLLECTIONS.passwordResets);
  if (!docs) return null;
  const now = Date.now();
  return docs
    .filter((r) => r.status === 'pending' && new Date(r.expiresAt || 0).getTime() > now)
    .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
}

export async function fbGetPushSubscriptions(): Promise<any[] | null> {
  return fbGetCollection<any>(FB_COLLECTIONS.pushSubscriptions);
}

/** Checks live Firestore connectivity without mutating user data. */
export async function testAndCheckFirestore(): Promise<{
  ok: boolean;
  status: FirestoreHealthState;
  error?: string;
  counts?: Record<string, number>;
}> {
  resetFirebaseDbCircuitBreaker();
  const db = getFirestoreIfUsable(true);
  if (!db) {
    return { ok: false, status: 'error', error: 'Firebase Admin SDK is not initialized.' };
  }
  try {
    await withFirestoreTimeout(db.collection(FB_COLLECTIONS.settings).doc('__probe').get(), 4000);
    markFirestoreReady();

    const [ordersSnap, usersSnap, menuSnap, dutiesSnap, settingsSnap] = await Promise.all([
      db.collection(FB_COLLECTIONS.orders).count().get().catch(() => null),
      db.collection(FB_COLLECTIONS.users).count().get().catch(() => null),
      db.collection(FB_COLLECTIONS.menu).count().get().catch(() => null),
      db.collection(FB_COLLECTIONS.duties).count().get().catch(() => null),
      db.collection(FB_COLLECTIONS.settings).count().get().catch(() => null),
    ]);

    return {
      ok: true,
      status: 'ready',
      counts: {
        orders: ordersSnap?.data().count || 0,
        users: usersSnap?.data().count || 0,
        menu: menuSnap?.data().count || 0,
        duties: dutiesSnap?.data().count || 0,
        settings: settingsSnap?.data().count || 0,
      },
    };
  } catch (err: any) {
    handleFirestoreError(err, 'healthcheck');
    return {
      ok: false,
      status: fbStatus.state,
      error: String(err?.message || err),
    };
  }
}

export { SUPER_ADMIN_EMAIL };
