import { connectToDatabase, DatabaseUnavailableError } from './mongodb';
import { adminAuth, getFirebaseUsersList } from './firebaseAdmin';
import { persistentStore } from './persistentStore';
import { cloudBackupService } from './cloudBackupService';
import Order from './models/Order';
import MenuItem from './models/MenuItem';
import Customer from './models/Customer';
import User from './models/User';
import Message from './models/Message';
import Group from './models/Group';
import PasswordReset from './models/PasswordReset';
import Setting from './models/Setting';
import AuditLog from './models/AuditLog';
import DutyAssignment from './models/DutyAssignment';
import { 
  OrderData, 
  MenuItemData, 
  UserRecord, 
  UserRole,
  ChatMessage,
  ChatGroup,
  PasswordResetRequest,
  DailyDutyAssignment,
  UserAuditLog,
  SUPER_ADMIN_EMAIL,
  initialOrders, 
  initialMenuItems,
  initialUsers 
} from './types';
import { markChanged } from './liveSyncServer';
import { runAfterResponse } from './runAfterResponse';
import { filterOrdersByDate, getDateFilterRange, calculateStatsFromOrders, DateFilterType } from './dateFilterUtils';
import {
  FB_COLLECTIONS,
  fbBatchUpsert,
  fbDeleteDoc,
  fbFindOrder,
  fbFindUser,
  fbGetActiveResetRequests,
  fbGetAllDailyDuties,
  fbGetAllMenuItems,
  fbGetAllOrders,
  fbGetAllUsers,
  fbGetAuditLogs,
  fbGetChatGroups,
  fbGetChatMessages,
  fbGetCollection,
  fbGetSetting,
  fbMirrorOrder,
  fbMirrorUser,
  fbRecalcCustomerTotals,
  fbRemoveOrder,
  fbSaveFallbackOrder,
  fbSaveFallbackUser,
  fbSetSetting,
  fbUpdateUserBalance,
  fbUpdateUserDue,
  fbDeleteUser,
  fbUpsertDoc,
  mirrorDutiesSnapshot,
  mirrorMenuSnapshot,
  mirrorOrdersSnapshot,
  mirrorUsersSnapshot,
  resetFirebaseDbCircuitBreaker,
} from './firebaseDb';

export type DataSourceType = 'mongodb' | 'firebase' | 'cache' | 'degraded';
let _lastOrdersSource: DataSourceType = 'mongodb';
let _lastUsersSource: DataSourceType = 'mongodb';
let _lastMenuSource: DataSourceType = 'mongodb';
export const getLastOrdersSource = (): DataSourceType => _lastOrdersSource;
export const getLastUsersSource = (): DataSourceType => _lastUsersSource;
export const getLastMenuSource = (): DataSourceType => _lastMenuSource;

export { 
  type OrderData, 
  type MenuItemData, 
  type UserRecord, 
  type UserRole,
  type ChatMessage,
  type ChatGroup,
  type PasswordResetRequest,
  SUPER_ADMIN_EMAIL,
  initialOrders, 
  initialMenuItems,
  initialUsers 
};

// In-memory fallback caches - completely clean, no dummy users
let ordersCache: OrderData[] = [];
let menuItemsCache: MenuItemData[] = [];
let usersCache: UserRecord[] = [];
let messagesCache: ChatMessage[] = [];
let groupsCache: ChatGroup[] = [];
let resetRequestsCache: PasswordResetRequest[] = [];

// Apply persistent overrides (name, username, avatar, department, etc.) and ensure @username exists
export function applyUserOverridesAndUsername(user: UserRecord): UserRecord {
  const overrides = persistentStore.getUserOverrides();
  const emailKey = user.email.toLowerCase().trim();
  const idKey = (user.id || '').toLowerCase().trim();
  const ov = overrides[emailKey] || overrides[idKey] || {};

  const cleanEmail = user.email.toLowerCase().trim();
  const defaultUsername = '@' + cleanEmail.split('@')[0].replace(/[^a-z0-9_]/g, '');

  let rawUsername = user.username || ov.username || defaultUsername;
  if (!rawUsername.startsWith('@')) {
    rawUsername = '@' + rawUsername;
  }

  const isSuper = cleanEmail === SUPER_ADMIN_EMAIL.toLowerCase();

  return {
    ...user,
    name: user.name || ov.name,
    username: rawUsername.toLowerCase(),
    avatar: (user.avatar && user.avatar.trim()) ? user.avatar : (ov.avatar || user.avatar),
    department: user.department || ov.department,
    phone: user.phone !== undefined ? user.phone : (ov.phone !== undefined ? ov.phone : ''),
    balance: user.balance !== undefined ? user.balance : (ov.balance !== undefined ? ov.balance : 0),
    role: isSuper ? 'super_admin' : (user.role || ov.role || 'user'),
  };
}

// Cached Firebase Auth users to prevent throttling Google APIs on every request
let cachedFbUsers: Array<{ uid: string; email: string; displayName?: string; photoURL?: string; role?: string; createdAt?: string }> = [];
let lastFbFetch = 0;
const FB_USERS_TTL = 5 * 60 * 1000;

// In-flight coalescing prevents duplicate concurrent DB queries on burst page mounts
// while keeping TTL at 0 so cross-instance edits on serverless never return stale data.
let cachedUsersResult: UserRecord[] | null = null;
let inFlightUsersPromise: Promise<UserRecord[]> | null = null;

let cachedOrdersResult: OrderData[] | null = null;
let inFlightOrdersPromise: Promise<OrderData[]> | null = null;

let cachedMenuResult: MenuItemData[] | null = null;
let inFlightMenuPromise: Promise<MenuItemData[]> | null = null;

export function invalidateUsersCache() {
  cachedUsersResult = null;
  inFlightUsersPromise = null;
}

export function invalidateOrdersCache() {
  cachedOrdersResult = null;
  inFlightOrdersPromise = null;
}

export function invalidateMenuCache() {
  cachedMenuResult = null;
  inFlightMenuPromise = null;
}

async function getCachedFbUsers() {
  const now = Date.now();
  if (cachedFbUsers.length > 0 && (now - lastFbFetch) < FB_USERS_TTL) {
    return cachedFbUsers;
  }
  try {
    cachedFbUsers = await getFirebaseUsersList();
    lastFbFetch = now;
  } catch (err) {
    console.warn("Could not fetch Firebase Auth users:", err);
  }
  return cachedFbUsers;
}

/** Syncs any brand-new Firebase Auth accounts into MongoDB asynchronously after a response. */
async function syncMissingFirebaseUsersInBackground(
  existingEmailSet: Set<string>,
  deletedSet: Set<string>
) {
  try {
    const now = Date.now();
    if (now - lastFbFetch < FB_USERS_TTL) return;
    const fbUsers = await getCachedFbUsers();
    if (!User || fbUsers.length === 0) return;

    for (const fb of fbUsers) {
      if (!fb.email) continue;
      const emailClean = fb.email.toLowerCase().trim();
      const uidClean = (fb.uid || '').toLowerCase().trim();
      if (deletedSet.has(emailClean) || (uidClean && deletedSet.has(uidClean))) continue;
      if (existingEmailSet.has(emailClean)) continue;

      const isSuper = emailClean === SUPER_ADMIN_EMAIL.toLowerCase();
      const targetRole = isSuper ? 'super_admin' : (fb.role === 'admin' ? 'admin' : 'user');
      await User.create({
        uid: fb.uid,
        name: fb.displayName || emailClean.split('@')[0],
        email: emailClean,
        role: targetRole,
        balance: 0,
        currentDue: 0,
        totalSpent: 0,
        department: isSuper ? 'Executive Management' : (targetRole === 'admin' ? 'Admin Team' : 'Shopify Member'),
        avatar: fb.photoURL || `https://ui-avatars.com/api/?name=${encodeURIComponent(fb.displayName || 'Member')}&background=047857&color=fff`,
        createdAt: fb.createdAt ? new Date(fb.createdAt) : new Date(),
      }).catch(() => {});
      existingEmailSet.add(emailClean);
    }
  } catch {}
}

// User Management - ALL REGISTERED USERS (FROM FIREBASE AUTH & DATABASE)
export async function getAllUsers(): Promise<UserRecord[]> {
  if (inFlightUsersPromise) {
    return inFlightUsersPromise;
  }
  const promise = _getAllUsersUncached().finally(() => {
    if (inFlightUsersPromise === promise) inFlightUsersPromise = null;
  });
  inFlightUsersPromise = promise;
  return promise;
}

async function _getAllUsersUncached(): Promise<UserRecord[]> {
  const now = Date.now();

  let fbUsers: Awaited<ReturnType<typeof getCachedFbUsers>> = [];
  let mongoDocs: any[] = [];
  let deletedSet = new Set<string>();
  const orderStatsMap = new Map<string, { totalSpent: number; currentDue: number }>();
  let orderStatsOk = false;

  try {
    const conn = await connectToDatabase();
    if (!conn) throw new DatabaseUnavailableError();

    // Fetch tombstones, users, and aggregated per-customer order financials in ONE parallel MongoDB round-trip
    const [delDoc, rawDocs, rawOrderStats] = await Promise.all([
      Setting ? Setting.findOne({ key: 'deleted_users' }).lean().catch(() => null) : Promise.resolve(null),
      User ? User.find().sort({ createdAt: -1 }).lean() : Promise.resolve([]),
      Order
        ? Order.aggregate([
            { $match: { status: { $ne: 'Cancelled' } } },
            {
              $group: {
                _id: {
                  mail: { $toLower: { $trim: { input: { $ifNull: ['$customerEmail', ''] } } } },
                  uid: { $toLower: { $trim: { input: { $ifNull: ['$userId', ''] } } } },
                  name: { $toLower: { $trim: { input: { $ifNull: ['$customerName', ''] } } } },
                },
                totalSpent: { $sum: { $ifNull: ['$totalBill', 0] } },
                due: {
                  $sum: {
                    $cond: [
                      {
                        $or: [
                          { $in: ['$status', ['Due', 'Partial']] },
                          { $lt: [{ $ifNull: ['$changeDue', 0] }, 0] },
                        ],
                      },
                      {
                        $max: [
                          0,
                          {
                            $subtract: [
                              { $ifNull: ['$totalBill', 0] },
                              { $ifNull: ['$paidAmount', 0] },
                            ],
                          },
                        ],
                      },
                      0,
                    ],
                  },
                },
              },
            },
          ]).catch(() => null)
        : Promise.resolve(null),
    ]);

    if (Array.isArray(rawOrderStats)) {
      orderStatsOk = true;
      for (const row of rawOrderStats as any[]) {
        const kObj = row._id || {};
        const bill = Number(row.totalSpent) || 0;
        const due = Number(row.due) || 0;

        const keys = [kObj.mail, kObj.uid, kObj.name].filter(Boolean);
        for (const k of keys) {
          const current = orderStatsMap.get(k) || { totalSpent: 0, currentDue: 0 };
          current.totalSpent += bill;
          current.currentDue += due;
          orderStatsMap.set(k, current);
        }
      }
    }

    if (delDoc && Array.isArray((delDoc as any).value)) {
      deletedSet = new Set((delDoc as any).value.map((x: any) => String(x).toLowerCase().trim()));
    }

    if (User && Array.isArray(rawDocs)) {
      mongoDocs = rawDocs.filter((d: any) => {
        const mEmail = (d.email || '').toLowerCase().trim();
        const mUid = (d.uid || '').toLowerCase().trim();
        if (deletedSet.has(mEmail) || (mUid && deletedSet.has(mUid))) {
          User.deleteOne({ _id: d._id }).catch(() => {});
          return false;
        }
        return true;
      });

      const existingEmailSet = new Set(mongoDocs.map((d: any) => (d.email || '').toLowerCase().trim()));
      if (mongoDocs.length === 0) {
        // Empty MongoDB collection: bootstrap from Firebase Auth synchronously
        fbUsers = await getCachedFbUsers().catch(() => []);
        for (const fb of fbUsers) {
          if (!fb.email) continue;
          const emailClean = fb.email.toLowerCase().trim();
          const uidClean = (fb.uid || '').toLowerCase().trim();
          if (deletedSet.has(emailClean) || (uidClean && deletedSet.has(uidClean))) continue;
          if (!existingEmailSet.has(emailClean)) {
            const isSuper = emailClean === SUPER_ADMIN_EMAIL.toLowerCase();
            const targetRole = isSuper ? 'super_admin' : (fb.role === 'admin' ? 'admin' : 'user');
            try {
              const newDoc = await User.create({
                uid: fb.uid,
                name: fb.displayName || emailClean.split('@')[0],
                email: emailClean,
                role: targetRole,
                balance: 0,
                currentDue: 0,
                totalSpent: 0,
                department: isSuper ? 'Executive Management' : (targetRole === 'admin' ? 'Admin Team' : 'Shopify Member'),
                avatar: fb.photoURL || `https://ui-avatars.com/api/?name=${encodeURIComponent(fb.displayName || 'Member')}&background=047857&color=fff`,
                createdAt: fb.createdAt ? new Date(fb.createdAt) : new Date(),
              });
              mongoDocs.push(newDoc.toObject ? newDoc.toObject() : newDoc);
              existingEmailSet.add(emailClean);
            } catch {
              break;
            }
          }
        }
      } else if (now - lastFbFetch >= FB_USERS_TTL) {
        // MongoDB already has users: discover any missing Firebase Auth users cleanly in background
        runAfterResponse(() => syncMissingFirebaseUsersInBackground(existingEmailSet, deletedSet));
      }
    }
  } catch (err: any) {
    cloudBackupService.setMongoHealthy(false, err?.message);
    console.warn('MongoDB getAllUsers failed, switching to Firebase fallback:', err?.message || err);
    fbUsers = await getCachedFbUsers().catch(() => []);

    const fbDbUsers = await fbGetAllUsers().catch(() => null);
    if (fbDbUsers && fbDbUsers.length > 0) {
      const merged = [...fbDbUsers];
      const existingEmails = new Set(merged.map((m) => m.email.toLowerCase().trim()));
      for (const fb of fbUsers) {
        if (!fb.email) continue;
        const emailClean = fb.email.toLowerCase().trim();
        if (!existingEmails.has(emailClean)) {
          const isSuper = emailClean === SUPER_ADMIN_EMAIL.toLowerCase();
          merged.push({
            id: fb.uid,
            name: fb.displayName || emailClean.split('@')[0],
            email: fb.email,
            role: (isSuper ? 'super_admin' : fb.role === 'admin' ? 'admin' : 'user') as UserRole,
            status: 'approved',
            balance: 0,
            currentDue: 0,
            totalSpent: 0,
            department: isSuper ? 'Executive Management' : 'Shopify Member',
            avatar: fb.photoURL || `https://ui-avatars.com/api/?name=${encodeURIComponent(fb.displayName || 'Member')}&background=047857&color=fff`,
            phone: '',
            lastSeen: new Date().toISOString(),
            isOnline: false,
            blockedUsers: [],
            createdAt: fb.createdAt || new Date().toISOString(),
          });
        }
      }
      const finalizedFb = merged.map((u) => applyUserOverridesAndUsername(u));
      usersCache = finalizedFb;
      cachedUsersResult = finalizedFb;
      _lastUsersSource = 'firebase';
      return finalizedFb;
    }

    if (cachedUsersResult && cachedUsersResult.length > 0) {
      _lastUsersSource = 'cache';
      return cachedUsersResult;
    }

    if (fbUsers.length > 0) {
      const fromAuth: UserRecord[] = fbUsers
        .filter((fb) => !!fb.email)
        .map((fb) => {
          const emailClean = fb.email.toLowerCase().trim();
          const cached = usersCache.find((u) => u.email.toLowerCase() === emailClean);
          const isSuper = emailClean === SUPER_ADMIN_EMAIL.toLowerCase();
          return applyUserOverridesAndUsername({
            id: fb.uid,
            name: cached?.name || fb.displayName || emailClean.split('@')[0],
            email: fb.email,
            role: (isSuper ? 'super_admin' : (cached?.role || (fb.role === 'admin' ? 'admin' : 'user'))) as UserRole,
            status: (isSuper ? 'approved' : (cached?.status || 'approved')) as any,
            balance: cached?.balance ?? 0,
            currentDue: cached?.currentDue ?? 0,
            totalSpent: cached?.totalSpent ?? 0,
            department: cached?.department || (isSuper ? 'Executive Management' : 'Shopify Member'),
            avatar: cached?.avatar || fb.photoURL || `https://ui-avatars.com/api/?name=${encodeURIComponent(fb.displayName || 'Member')}&background=047857&color=fff`,
            phone: cached?.phone || '',
            lastSeen: new Date().toISOString(),
            isOnline: false,
            blockedUsers: [],
            createdAt: fb.createdAt || new Date().toISOString(),
          });
        });
      _lastUsersSource = 'firebase';
      return fromAuth;
    }

    _lastUsersSource = 'degraded';
    return [];
  }

  // 3. If MongoDB has records, map them
  if (mongoDocs && mongoDocs.length > 0) {
    const mapped: UserRecord[] = mongoDocs.map((d: any) => {
      const lastSeenTime = d.lastSeen ? new Date(d.lastSeen).getTime() : (d.updatedAt ? new Date(d.updatedAt).getTime() : now);
      // Heartbeats run every 15-25s; a user is online only if seen in the last 90s (closing a tab never sends "offline")
      const isRecentlyActive = (now - lastSeenTime) < (90 * 1000);
      const isSuper = d.email.toLowerCase() === SUPER_ADMIN_EMAIL.toLowerCase();

      const userMail = (d.email || '').toLowerCase().trim();
      const userUid = (d.uid || '').toLowerCase().trim();
      const userName = (d.name || '').toLowerCase().trim();

      const stats = orderStatsMap.get(userMail) || (userUid ? orderStatsMap.get(userUid) : undefined) || (userName ? orderStatsMap.get(userName) : undefined);
      // If the stats query failed, keep the stored numbers instead of showing (and saving) zeros
      const realSpent = orderStatsOk ? (stats ? stats.totalSpent : 0) : Number(d.totalSpent) || 0;
      const realDue = typeof d.currentDue === 'number' && d.currentDue > 0
        ? d.currentDue
        : (orderStatsOk ? (stats ? stats.currentDue : 0) : Number(d.currentDue) || 0);

      // Auto-heal User record in MongoDB Atlas if stale (only from a successful stats read)
      if (orderStatsOk && User && (Number(d.totalSpent) !== realSpent || Number(d.currentDue) !== realDue)) {
        User.updateOne({ _id: d._id }, { $set: { totalSpent: realSpent, currentDue: realDue } }).catch(() => {});
      }

      return {
        id: d.uid || d._id.toString(),
        name: d.name,
        username: d.username || ('@' + d.email.split('@')[0].replace(/[^a-z0-9_]/g, '')),
        email: d.email,
        role: (isSuper ? 'super_admin' : d.role) as UserRole,
        status: (isSuper ? 'approved' : (d.status || 'approved')) as any,
        balance: Number(d.balance) || 0,
        currentDue: realDue,
        totalSpent: realSpent,
        department: d.department || (isSuper ? 'Executive Management' : 'Shopify Team'),
        avatar: d.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(d.name || 'User')}&background=047857&color=fff`,
        phone: d.phone || '',
        lastSeen: d.lastSeen?.toISOString?.() || new Date(lastSeenTime).toISOString(),
        isOnline: isRecentlyActive,
        blockedUsers: d.blockedUsers || [],
        themeColor: d.themeColor || 'emerald',
        customTheme: d.customTheme,
        createdAt: d.createdAt?.toISOString?.() || new Date().toISOString()
      };
    });

    const finalized = mapped.map(u => applyUserOverridesAndUsername(u));
    usersCache = finalized;
    cachedUsersResult = finalized;
    _lastUsersSource = 'mongodb';
    cloudBackupService.setMongoHealthy(true);
    runAfterResponse(() => mirrorUsersSnapshot(finalized));
    return finalized;
  }

  // 4. If MongoDB is empty, return empty or Firebase fallback
  if (fbUsers.length === 0) fbUsers = await getCachedFbUsers().catch(() => []);
  const combinedList: UserRecord[] = [];
  for (const fb of fbUsers) {
    if (!fb.email) continue;
    const emailClean = fb.email.toLowerCase();
    const cached = usersCache.find(u => u.email.toLowerCase() === emailClean);
    const isSuper = emailClean === SUPER_ADMIN_EMAIL.toLowerCase();

    if (cached) {
      combinedList.push({
        ...cached,
        id: fb.uid || cached.id,
        name: cached.name || fb.displayName || emailClean.split('@')[0],
        avatar: cached.avatar || fb.photoURL || `https://ui-avatars.com/api/?name=${encodeURIComponent(fb.displayName || 'Member')}&background=047857&color=fff`,
        role: isSuper ? 'super_admin' : (cached.role || 'user'),
      });
    } else {
      combinedList.push({
        id: fb.uid,
        name: fb.displayName || emailClean.split('@')[0],
        email: fb.email,
        role: isSuper ? 'super_admin' : 'user',
        balance: 0,
        currentDue: 0,
        totalSpent: 0,
        department: isSuper ? 'Executive Management' : 'Shopify Member',
        avatar: fb.photoURL || `https://ui-avatars.com/api/?name=${encodeURIComponent(fb.displayName || 'Member')}&background=047857&color=fff`,
        phone: '',
        lastSeen: new Date().toISOString(),
        isOnline: false,
        blockedUsers: [],
        createdAt: fb.createdAt || new Date().toISOString()
      });
    }
  }

  for (const c of usersCache) {
    if (!combinedList.some(u => u.email.toLowerCase() === c.email.toLowerCase())) {
      combinedList.push(c);
    }
  }

  const finalized = combinedList.map(u => applyUserOverridesAndUsername(u));
  usersCache = finalized;
  cachedUsersResult = finalized;
  return finalized;
}

// Presence & Heartbeat update (throttled per instance to avoid redundant focus/visibility burst writes)
const presenceWriteAt = new Map<string, number>();

export async function updateUserPresence(idOrEmail: string, isOnline: boolean = true): Promise<void> {
  const search = idOrEmail.toLowerCase().trim();
  const nowMs = Date.now();
  const lastWritten = presenceWriteAt.get(search) || 0;
  if (isOnline && nowMs - lastWritten < 25000) {
    return;
  }
  presenceWriteAt.set(search, nowMs);
  if (presenceWriteAt.size > 500) presenceWriteAt.clear();

  const now = new Date(nowMs);

  try {
    await connectToDatabase();
    if (User) {
      const isObjectId = idOrEmail.match(/^[0-9a-fA-F]{24}$/);
      const query = isObjectId 
        ? { _id: idOrEmail } 
        : { $or: [{ uid: idOrEmail }, { email: search }, { name: search }] };
      await User.updateOne(query, { $set: { lastSeen: now, isOnline } });
    }
  } catch (e) {
    // fallback
  }

  const idx = usersCache.findIndex(u => u.id === idOrEmail || u.email.toLowerCase() === search || u.name.toLowerCase() === search);
  if (idx !== -1) {
    usersCache[idx].lastSeen = now.toISOString();
    usersCache[idx].isOnline = isOnline;
  }
}

// Update User Profile (Name, @Username, Avatar, Department, Phone)
export async function updateUserProfile(
  userIdOrEmail: string,
  updates: Partial<UserRecord>,
  fallbackEmail?: string
): Promise<UserRecord | null> {
  invalidateUsersCache();
  if (typeof updates.avatar === 'string' && updates.avatar.startsWith('data:') && updates.avatar.length > 150000) {
    throw new Error('Profile photo is too large. Please upload a smaller image.');
  }
  if (updates.username) {
    let un = updates.username.trim();
    if (!un.startsWith('@')) un = '@' + un;
    updates.username = un.toLowerCase().replace(/[^a-z0-9_@]/g, '');
  }

  const cleanEmail = (fallbackEmail || (userIdOrEmail.includes('@') ? userIdOrEmail : '')).toLowerCase().trim();
  const isObjectId = userIdOrEmail.match(/^[0-9a-fA-F]{24}$/);

  // 1. Authoritative update in MongoDB Atlas
  let updatedDoc: any = null;
  try {
    const db = await connectToDatabase();
    if (db && User) {
      const orConditions: any[] = [];
      if (cleanEmail) orConditions.push({ email: cleanEmail });
      orConditions.push({ uid: userIdOrEmail });
      if (isObjectId) orConditions.push({ _id: userIdOrEmail });
      if (userIdOrEmail.toLowerCase().trim() !== cleanEmail) {
        orConditions.push({ email: userIdOrEmail.toLowerCase().trim() });
      }

      const query = orConditions.length === 1 ? orConditions[0] : { $or: orConditions };
      updatedDoc = await User.findOneAndUpdate(query, { $set: updates }, { new: true });
      if (!updatedDoc && cleanEmail) {
        updatedDoc = await User.findOneAndUpdate({ email: cleanEmail }, { $set: updates }, { new: true });
      }
    }
  } catch (e) {
    console.error('MongoDB updateUserProfile error:', e);
  }

  // 2. Update persistentStore with email key
  const storeKey = cleanEmail || updatedDoc?.email || userIdOrEmail;
  persistentStore.updateUserProfile(storeKey, updates);

  // 3. Update in-memory cache and run Firebase Auth / Firestore mirror asynchronously
  if (updatedDoc) {
    const freshRecord: UserRecord = {
      id: updatedDoc.uid || updatedDoc._id.toString(),
      name: updatedDoc.name,
      username: updatedDoc.username,
      email: updatedDoc.email,
      role: updatedDoc.role as UserRole,
      balance: Number(updatedDoc.balance) || 0,
      currentDue: Number(updatedDoc.currentDue) || 0,
      totalSpent: Number(updatedDoc.totalSpent) || 0,
      department: updatedDoc.department,
      avatar: updatedDoc.avatar,
      phone: updatedDoc.phone,
      themeColor: updatedDoc.themeColor || 'emerald',
      customTheme: updatedDoc.customTheme,
      createdAt: updatedDoc.createdAt?.toISOString?.() || new Date().toISOString()
    };
    usersCache = usersCache.map(u => 
      (u.id === freshRecord.id || u.email.toLowerCase() === freshRecord.email.toLowerCase()) ? freshRecord : u
    );
    const finalizedProfile = applyUserOverridesAndUsername(freshRecord);

    const targetUid = updatedDoc.uid || (userIdOrEmail.length > 20 && !userIdOrEmail.includes('@') ? userIdOrEmail : null);
    runAfterResponse(async () => {
      if (adminAuth && targetUid) {
        const fbUpdates: any = {};
        if (updates.name) fbUpdates.displayName = updates.name;
        if (updates.avatar && (updates.avatar.startsWith('http://') || updates.avatar.startsWith('https://')) && updates.avatar.length <= 2000) {
          fbUpdates.photoURL = updates.avatar;
        }
        if (Object.keys(fbUpdates).length > 0) {
          await adminAuth.updateUser(targetUid, fbUpdates).catch(() => {});
        }
      }
      await fbMirrorUser(finalizedProfile).catch(() => {});
    });

    return finalizedProfile;
  }

  // MongoDB unavailable: persist into Firebase Firestore + cache
  const fbTarget = await fbFindUser(cleanEmail || userIdOrEmail).catch(() => null);
  if (fbTarget) {
    const updatedFb: UserRecord = applyUserOverridesAndUsername({ ...fbTarget, ...updates });
    const fbOk = await fbSaveFallbackUser(updatedFb, true).catch(() => false);
    if (!fbOk) throw new DatabaseUnavailableError();
    usersCache = usersCache.map(u =>
      (u.id === updatedFb.id || u.email.toLowerCase() === updatedFb.email.toLowerCase()) ? updatedFb : u
    );
    return updatedFb;
  }

  throw new DatabaseUnavailableError();
}

export async function getUserById(idOrEmailOrName: string): Promise<UserRecord | null> {
  const users = await getAllUsers();
  const search = idOrEmailOrName.toLowerCase().trim();
  return users.find(u => 
    u.id === idOrEmailOrName || 
    u.email.toLowerCase() === search || 
    u.name.toLowerCase() === search
  ) || null;
}

export async function syncUser(userData: {
  uid?: string;
  name?: string | null;
  email: string;
  avatar?: string | null;
  allowRevive?: boolean;
}): Promise<UserRecord> {
  invalidateUsersCache();
  const emailClean = userData.email.toLowerCase().trim();
  const uidClean = (userData.uid || '').toLowerCase().trim();
  const isSuper = emailClean === SUPER_ADMIN_EMAIL.toLowerCase();

  try {
    await connectToDatabase();

    if (User) {
      // Run fast read queries first so session sync never blocks on a write lock when the user isn't tombstoned
      const [delDoc, existingDoc] = await Promise.all([
        Setting ? Setting.findOne({ key: 'deleted_users' }).lean().catch(() => null) : Promise.resolve(null),
        User.findOne({
          $or: [
            { email: emailClean },
            ...(userData.uid ? [{ uid: userData.uid }] : [])
          ]
        }),
      ]);

      if (Setting && delDoc && Array.isArray((delDoc as any).value)) {
        const hasTombstone = (delDoc as any).value.some((v: any) => {
          const s = String(v).toLowerCase().trim();
          return s === emailClean || (uidClean && s === uidClean);
        });
        if (hasTombstone) {
          Setting.findOneAndUpdate(
            { key: 'deleted_users' },
            { $pull: { value: { $in: [emailClean, uidClean].filter(Boolean) } } }
          ).catch(() => {});
        }
      }

      let doc = existingDoc;
      let shouldMirrorFb = false;
      if (!doc) {
        // Create new real authenticated user in MongoDB
        doc = await User.create({
          uid: userData.uid || '',
          name: userData.name || emailClean.split('@')[0],
          email: emailClean,
          role: isSuper ? 'super_admin' : 'user',
          status: isSuper ? 'approved' : 'pending',
          balance: 0,
          currentDue: 0,
          totalSpent: 0,
          department: isSuper ? 'Super Admin & Executive' : 'Shopify Member',
          avatar: userData.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(userData.name || 'User')}&background=047857&color=fff`,
        });
        shouldMirrorFb = true;
        // New member: let open admin screens show them live
        await markChanged('users');
      } else {
        // If super admin email, enforce super_admin role
        let changed = false;
        if (isSuper && doc.role !== 'super_admin') {
          doc.role = 'super_admin';
          changed = true;
        }
        // CRITICAL FIX: Only set avatar if doc.avatar is empty! NEVER overwrite a user's chosen custom avatar with Firebase default
        if (!doc.avatar && userData.avatar) {
          doc.avatar = userData.avatar;
          changed = true;
        }
        if (userData.uid && !doc.uid) {
          doc.uid = userData.uid;
          changed = true;
        }
        if (userData.name && !doc.name) {
          doc.name = userData.name;
          changed = true;
        }
        if (changed) {
          await doc.save();
          shouldMirrorFb = true;
        }
      }

      const syncedRecord: UserRecord = {
        id: doc.uid || doc._id.toString(),
        name: doc.name,
        username: doc.username,
        email: doc.email,
        role: (isSuper ? 'super_admin' : doc.role) as UserRole,
        status: (isSuper ? 'approved' : (doc.status || 'approved')) as any,
        balance: Number(doc.balance) || 0,
        currentDue: Number(doc.currentDue) || 0,
        totalSpent: Number(doc.totalSpent) || 0,
        department: doc.department || 'Shopify Team',
        avatar: doc.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(doc.name || 'User')}&background=047857&color=fff`,
        phone: doc.phone || '',
        blockedUsers: doc.blockedUsers || [],
        themeColor: doc.themeColor || 'emerald',
        customTheme: doc.customTheme,
        createdAt: doc.createdAt?.toISOString?.() || new Date().toISOString()
      };

      const finalized = applyUserOverridesAndUsername(syncedRecord);
      const idx = usersCache.findIndex(u => u.email.toLowerCase() === emailClean);
      if (idx !== -1) {
        usersCache[idx] = finalized;
      } else {
        usersCache = [finalized, ...usersCache];
      }

      if (shouldMirrorFb) {
        runAfterResponse(() => fbMirrorUser(finalized));
      }
      return finalized;
    }
  } catch (err) {
    console.error("MongoDB user sync failed, switching to Firebase fallback:", err);
  }

  // Firebase Firestore fallback
  const fbExisting = await fbFindUser(emailClean).catch(() => null);
  if (fbExisting) {
    const mergedFb = applyUserOverridesAndUsername({
      ...fbExisting,
      role: (isSuper ? 'super_admin' : fbExisting.role) as UserRole,
      status: (isSuper ? 'approved' : (fbExisting.status || 'approved')) as any,
      avatar: fbExisting.avatar || userData.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(fbExisting.name || 'User')}&background=047857&color=fff`,
    });
    const idx = usersCache.findIndex(u => u.email.toLowerCase() === emailClean);
    if (idx !== -1) usersCache[idx] = mergedFb;
    else usersCache = [mergedFb, ...usersCache];
    return mergedFb;
  }

  // Memory + Firestore creation fallback
  const existing = usersCache.find(u => u.email.toLowerCase() === emailClean);
  if (existing) {
    if (isSuper) existing.role = 'super_admin';
    const finalized = applyUserOverridesAndUsername(existing);
    await fbSaveFallbackUser(finalized, true).catch(() => {});
    return finalized;
  }

  const newRec: UserRecord = applyUserOverridesAndUsername({
    id: userData.uid || `usr-${Date.now()}`,
    name: userData.name || emailClean.split('@')[0],
    email: emailClean,
    role: isSuper ? 'super_admin' : 'user',
    status: isSuper ? 'approved' : 'pending',
    balance: 0,
    currentDue: 0,
    totalSpent: 0,
    department: isSuper ? 'Super Admin & Executive' : 'Shopify Member',
    avatar: userData.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(userData.name || 'User')}&background=047857&color=fff`,
    phone: '',
    createdAt: new Date().toISOString()
  });
  await fbSaveFallbackUser(newRec, true).catch(() => {});
  usersCache = [newRec, ...usersCache];
  return newRec;
}

export async function createUser(data: Partial<UserRecord>): Promise<UserRecord> {
  const emailClean = (data.email || `${(data.name || 'member').toLowerCase().replace(/\s+/g, '')}@shopify.com`).toLowerCase().trim();
  const isSuper = emailClean === SUPER_ADMIN_EMAIL.toLowerCase();

  const newUser: UserRecord = {
    id: `usr-${Date.now()}`,
    name: data.name || 'New Member',
    email: emailClean,
    role: isSuper ? 'super_admin' : (data.role || 'user'),
    balance: Number(data.balance) || 0,
    currentDue: Number(data.currentDue) || 0,
    totalSpent: 0,
    department: data.department || 'Shopify Member',
    avatar: data.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(data.name || 'User')}&background=047857&color=fff`,
    phone: data.phone || '',
    createdAt: new Date().toISOString()
  };

  try {
    await connectToDatabase();
    if (User) {
      const doc = await User.create({
        name: newUser.name,
        email: newUser.email,
        role: newUser.role,
        balance: newUser.balance,
        currentDue: newUser.currentDue,
        totalSpent: newUser.totalSpent,
        department: newUser.department,
        avatar: newUser.avatar,
        phone: newUser.phone,
      });
      if (doc) newUser.id = doc._id.toString();
    }
  } catch (err) {
    console.warn("MongoDB create user failed, using cache:", err);
  }

  fbSaveFallbackUser(newUser, true).catch(() => {});
  usersCache = [newUser, ...usersCache];
  return newUser;
}

export async function updateUserRole(
  idOrEmail: string,
  newRole: UserRole,
  fallbackEmail?: string
): Promise<UserRecord | null> {
  invalidateUsersCache();
  const search = idOrEmail.toLowerCase().trim();
  const cleanEmail = (fallbackEmail || (idOrEmail.includes('@') ? idOrEmail : '')).toLowerCase().trim();
  
  // Primary super admin cannot be demoted
  if ((search === SUPER_ADMIN_EMAIL.toLowerCase() || cleanEmail === SUPER_ADMIN_EMAIL.toLowerCase()) && newRole !== 'super_admin') {
    newRole = 'super_admin';
  }

  try {
    await connectToDatabase();
    if (User) {
      const isObjectId = idOrEmail.match(/^[0-9a-fA-F]{24}$/);
      const orConditions: any[] = [];
      if (cleanEmail) orConditions.push({ email: cleanEmail });
      orConditions.push({ uid: idOrEmail });
      if (isObjectId) orConditions.push({ _id: idOrEmail });
      if (search && search !== cleanEmail) {
        orConditions.push({ email: search });
        orConditions.push({ name: search });
      }

      const query = orConditions.length === 1 ? orConditions[0] : { $or: orConditions };
      let doc = await User.findOneAndUpdate(query, { role: newRole }, { new: true });
      if (!doc && cleanEmail) {
        doc = await User.findOneAndUpdate({ email: cleanEmail }, { role: newRole }, { new: true });
      }

      if (doc) {
        lastFbFetch = 0; // Invalidate cached Firebase users
        // Also update Firebase custom claims asynchronously so role save returns fast
        if (adminAuth) {
          const targetUid = doc.uid || (idOrEmail.length > 20 && !idOrEmail.includes('@') ? idOrEmail : '');
          const docId = doc._id;
          const docEmail = doc.email;
          runAfterResponse(async () => {
            try {
              if (targetUid) {
                await adminAuth!.setCustomUserClaims(targetUid, { role: newRole });
              } else if (docEmail) {
                const fbUser = await adminAuth!.getUserByEmail(docEmail).catch(() => null);
                if (fbUser?.uid) {
                  await adminAuth!.setCustomUserClaims(fbUser.uid, { role: newRole });
                  await User.updateOne({ _id: docId }, { $set: { uid: fbUser.uid } }).catch(() => {});
                }
              }
            } catch {}
          });
        }

        // Also update persistentStore overrides
        persistentStore.updateUserProfile(doc.email, { role: newRole });

        const updated: UserRecord = {
          id: doc.uid || doc._id.toString(),
          name: doc.name,
          username: doc.username,
          email: doc.email,
          role: doc.role as UserRole,
          balance: Number(doc.balance) || 0,
          currentDue: Number(doc.currentDue) || 0,
          totalSpent: Number(doc.totalSpent) || 0,
          department: doc.department,
          avatar: doc.avatar,
          phone: doc.phone,
          createdAt: doc.createdAt?.toISOString?.() || new Date().toISOString()
        };
        usersCache = usersCache.map(u => (u.id === updated.id || u.email.toLowerCase() === doc.email.toLowerCase()) ? updated : u);
        fbMirrorUser(updated).catch(() => {});
        return updated;
      }
    }
  } catch (err) {
    console.warn("MongoDB update role failed, using Firebase fallback:", err);
  }

  const fbUserDoc = await fbFindUser(cleanEmail || idOrEmail).catch(() => null);
  if (fbUserDoc) {
    const nextUser = applyUserOverridesAndUsername({ ...fbUserDoc, role: newRole });
    await fbSaveFallbackUser(nextUser, true).catch(() => {});
    persistentStore.updateUserProfile(nextUser.email, { role: newRole });
    usersCache = usersCache.map(u => (u.id === nextUser.id || u.email.toLowerCase() === nextUser.email.toLowerCase()) ? nextUser : u);
    return nextUser;
  }

  const idx = usersCache.findIndex(u => 
    u.id === idOrEmail || 
    (cleanEmail && u.email.toLowerCase() === cleanEmail) || 
    u.email.toLowerCase() === search || 
    u.name.toLowerCase() === search
  );
  if (idx !== -1) {
    usersCache[idx].role = newRole;
    persistentStore.updateUserProfile(usersCache[idx].email, { role: newRole });
    fbSaveFallbackUser(usersCache[idx], true).catch(() => {});
    return usersCache[idx];
  }
  return null;
}

// Update User Approval Status ('approved' | 'pending' | 'rejected')
export async function updateUserStatus(
  idOrEmail: string,
  newStatus: 'approved' | 'pending' | 'rejected',
  fallbackEmail?: string
): Promise<UserRecord | null> {
  invalidateUsersCache();
  const search = idOrEmail.toLowerCase().trim();
  const cleanEmail = (fallbackEmail || (idOrEmail.includes('@') ? idOrEmail : '')).toLowerCase().trim();

  // Primary super admin is always approved
  if (search === SUPER_ADMIN_EMAIL.toLowerCase() || cleanEmail === SUPER_ADMIN_EMAIL.toLowerCase()) {
    newStatus = 'approved';
  }

  try {
    await connectToDatabase();
    if (User) {
      const isObjectId = idOrEmail.match(/^[0-9a-fA-F]{24}$/);
      const orConditions: any[] = [];
      if (cleanEmail) orConditions.push({ email: cleanEmail });
      orConditions.push({ uid: idOrEmail });
      if (isObjectId) orConditions.push({ _id: idOrEmail });
      if (search && search !== cleanEmail) {
        orConditions.push({ email: search });
        orConditions.push({ name: search });
      }

      const query = orConditions.length === 1 ? orConditions[0] : { $or: orConditions };
      let doc = await User.findOneAndUpdate(query, { status: newStatus }, { new: true });
      if (!doc && cleanEmail) {
        doc = await User.findOneAndUpdate({ email: cleanEmail }, { status: newStatus }, { new: true });
      }

      if (doc) {
        lastFbFetch = 0;
        persistentStore.updateUserProfile(doc.email, { status: newStatus } as any);

        const updated: UserRecord = {
          id: doc.uid || doc._id.toString(),
          name: doc.name,
          username: doc.username,
          email: doc.email,
          role: (doc.email.toLowerCase() === SUPER_ADMIN_EMAIL.toLowerCase() ? 'super_admin' : doc.role) as UserRole,
          status: (doc.email.toLowerCase() === SUPER_ADMIN_EMAIL.toLowerCase() ? 'approved' : doc.status) as any,
          balance: Number(doc.balance) || 0,
          currentDue: Number(doc.currentDue) || 0,
          totalSpent: Number(doc.totalSpent) || 0,
          department: doc.department || 'Shopify Team',
          avatar: doc.avatar,
          phone: doc.phone || '',
          blockedUsers: doc.blockedUsers || [],
          themeColor: doc.themeColor || 'emerald',
          customTheme: doc.customTheme,
          createdAt: doc.createdAt?.toISOString?.() || new Date().toISOString()
        };

        const idx = usersCache.findIndex(u => u.id === idOrEmail || u.email.toLowerCase() === cleanEmail || u.email.toLowerCase() === search);
        if (idx !== -1) {
          usersCache[idx] = { ...usersCache[idx], status: newStatus };
        }
        const finalizedSt = applyUserOverridesAndUsername(updated);
        fbMirrorUser(finalizedSt).catch(() => {});
        return finalizedSt;
      }
    }
  } catch (e) {
    console.warn('updateUserStatus error:', e);
  }

  const fbUserSt = await fbFindUser(cleanEmail || idOrEmail).catch(() => null);
  if (fbUserSt) {
    const nextSt = applyUserOverridesAndUsername({ ...fbUserSt, status: newStatus });
    await fbSaveFallbackUser(nextSt, true).catch(() => {});
    persistentStore.updateUserProfile(nextSt.email, { status: newStatus } as any);
    return nextSt;
  }

  const idx = usersCache.findIndex(u => u.id === idOrEmail || u.email.toLowerCase() === cleanEmail || u.email.toLowerCase() === search);
  if (idx !== -1) {
    usersCache[idx].status = newStatus;
    persistentStore.updateUserProfile(usersCache[idx].email, { status: newStatus } as any);
    fbSaveFallbackUser(usersCache[idx], true).catch(() => {});
    return usersCache[idx];
  }

  return null;
}

// Delete Member permanently from Database, Firebase Auth & Memory Cache
export async function deleteUser(idOrEmail: string, fallbackEmail?: string): Promise<boolean> {
  invalidateUsersCache();
  const search = idOrEmail.toLowerCase().trim();
  const cleanFallback = fallbackEmail ? fallbackEmail.toLowerCase().trim() : '';

  // Root Super Admin account cannot be deleted!
  if (search === SUPER_ADMIN_EMAIL.toLowerCase() || cleanFallback === SUPER_ADMIN_EMAIL.toLowerCase()) {
    throw new Error('Primary Root Super Admin account cannot be deleted');
  }

  // Check if target user in cache is root super admin
  const cachedUser = usersCache.find(u => 
    u.id === idOrEmail || 
    (cleanFallback && u.email.toLowerCase() === cleanFallback) ||
    u.email.toLowerCase() === search || 
    u.name.toLowerCase() === search
  );
  if (cachedUser && cachedUser.email.toLowerCase() === SUPER_ADMIN_EMAIL.toLowerCase()) {
    throw new Error('Primary Root Super Admin account cannot be deleted');
  }

  let deleted = false;
  let mongoSucceeded = false;
  let targetEmail = cachedUser?.email?.toLowerCase().trim() || cleanFallback || (search.includes('@') ? search : '');
  let targetUid = (cachedUser && !cachedUser.id.startsWith('usr-') ? cachedUser.id : '') || (idOrEmail.length > 20 && !idOrEmail.includes('@') ? idOrEmail : '');

  try {
    const conn = await connectToDatabase();
    if (conn && User) {
      const isObjectId = idOrEmail.match(/^[0-9a-fA-F]{24}$/);
      const orList: any[] = [{ uid: idOrEmail }, { email: search }];
      if (isObjectId) orList.push({ _id: idOrEmail });
      if (targetEmail) orList.push({ email: targetEmail });
      if (cleanFallback) orList.push({ email: cleanFallback });
      if (targetUid) orList.push({ uid: targetUid });
      // Match by display name only as a last resort (names are not unique)
      if (!isObjectId && !search.includes('@') && !targetEmail && !targetUid) orList.push({ name: search });

      const query = { $or: orList };
      const target = await User.findOne(query).lean();
      if (target) {
        if ((target as any).email?.toLowerCase() === SUPER_ADMIN_EMAIL.toLowerCase()) {
          throw new Error('Primary Root Super Admin account cannot be deleted');
        }
        if (!targetEmail && (target as any).email) targetEmail = (target as any).email.toLowerCase().trim();
        if (!targetUid && (target as any).uid) targetUid = (target as any).uid;
      }

      const identifiers = [targetEmail, targetUid, search, cleanFallback].filter(Boolean);

      // Run MongoDB purge, tombstone record, and Firebase Auth purge IN PARALLEL for instant deletion speed
      const ops: Promise<any>[] = [
        User.deleteMany(query).then((res: any) => {
          if (res && res.deletedCount && res.deletedCount > 0) deleted = true;
        }),
      ];

      if (Setting && identifiers.length > 0) {
        ops.push(
          Setting.findOneAndUpdate(
            { key: 'deleted_users' },
            { $addToSet: { value: { $each: identifiers } } },
            { upsert: true, new: true }
          )
        );
      }

      if (adminAuth) {
        if (targetUid) {
          ops.push(adminAuth.deleteUser(targetUid).catch(() => {}));
        }
        if (targetEmail) {
          ops.push(
            adminAuth
              .getUserByEmail(targetEmail)
              .then((fbUser) => (fbUser?.uid ? adminAuth!.deleteUser(fbUser.uid) : null))
              .catch(() => {})
          );
        }
      }

      await Promise.allSettled(ops);
      mongoSucceeded = true;
    }
  } catch (err: any) {
    if (err.message?.includes('Super Admin')) {
      throw err;
    }
    console.warn("MongoDB delete user failed, checking Firebase fallback:", err);
  }

  if (mongoSucceeded) {
    runAfterResponse(() => fbDeleteUser(targetEmail || search));
  } else {
    const fbOk = await fbDeleteUser(targetEmail || search).catch(() => false);
    if (!fbOk) {
      throw new DatabaseUnavailableError();
    }
    if (adminAuth) {
      if (targetUid) await adminAuth.deleteUser(targetUid).catch(() => {});
      if (targetEmail) {
        await adminAuth
          .getUserByEmail(targetEmail)
          .then((fbUser) => (fbUser?.uid ? adminAuth!.deleteUser(fbUser.uid) : null))
          .catch(() => {});
      }
    }
    deleted = true;
  }

  // Purge from persistentStore & cached Firebase list immediately so deleted user never flickers back
  cachedFbUsers = cachedFbUsers.filter(
    (fb) =>
      fb.uid !== idOrEmail &&
      (targetUid ? fb.uid !== targetUid : true) &&
      (fb.email || '').toLowerCase() !== search &&
      (cleanFallback ? (fb.email || '').toLowerCase() !== cleanFallback : true) &&
      (targetEmail ? (fb.email || '').toLowerCase() !== targetEmail : true)
  );

  persistentStore.deleteUser(search);
  if (targetEmail) persistentStore.deleteUser(targetEmail);
  if (cleanFallback) persistentStore.deleteUser(cleanFallback);
  if (targetUid) persistentStore.deleteUser(targetUid);

  // 4. Purge from in-memory cache
  const initialLen = usersCache.length;
  usersCache = usersCache.filter(u => 
    u.id !== idOrEmail && 
    (targetUid ? u.id !== targetUid : true) &&
    u.email.toLowerCase() !== search && 
    (cleanFallback ? u.email.toLowerCase() !== cleanFallback : true) &&
    (targetEmail ? u.email.toLowerCase() !== targetEmail : true) &&
    u.name.toLowerCase() !== search
  );
  if (usersCache.length < initialLen) {
    deleted = true;
  }

  return deleted || mongoSucceeded;
}

// Block / Unblock a User
export async function toggleBlockUser(
  currentUserId: string,
  targetUserId: string
): Promise<{ isBlocked: boolean; blockedUsers: string[] }> {
  let isBlocked = false;
  let updatedList: string[] = [];

  try {
    await connectToDatabase();
    if (User) {
      const isObjectId = currentUserId.match(/^[0-9a-fA-F]{24}$/);
      const query = isObjectId ? { _id: currentUserId } : { email: currentUserId.toLowerCase().trim() };
      const doc = await User.findOne(query);
      if (doc) {
        const list: string[] = doc.blockedUsers || [];
        const idx = list.indexOf(targetUserId);
        if (idx !== -1) {
          list.splice(idx, 1);
          isBlocked = false;
        } else {
          list.push(targetUserId);
          isBlocked = true;
        }
        doc.blockedUsers = list;
        await doc.save();
        updatedList = list;
      }
    }
  } catch (err) {
    console.warn("MongoDB toggle block failed:", err);
  }

  // Also update memory cache
  const idx = usersCache.findIndex(u => u.id === currentUserId || u.email.toLowerCase() === currentUserId.toLowerCase());
  if (idx !== -1) {
    const list = usersCache[idx].blockedUsers || [];
    const bIdx = list.indexOf(targetUserId);
    if (bIdx !== -1) {
      list.splice(bIdx, 1);
      isBlocked = false;
    } else {
      list.push(targetUserId);
      isBlocked = true;
    }
    usersCache[idx].blockedUsers = list;
    updatedList = list;
  }

  return { isBlocked, blockedUsers: updatedList };
}

// Balance Add, Remove, and Edit (Direct Set)
export async function updateUserBalance(
  idOrEmail: string, 
  amount: number, 
  action: 'add' | 'deduct' | 'set' = 'add'
): Promise<UserRecord | null> {
  invalidateUsersCache();
  const search = idOrEmail.toLowerCase().trim();
  const amt = Number(amount) || 0;

  try {
    await connectToDatabase();
    if (User) {
      const isObjectId = idOrEmail.match(/^[0-9a-fA-F]{24}$/);
      const escapeRegex = (s: string) => s.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
      const query = isObjectId 
        ? { _id: idOrEmail } 
        : { 
            $or: [
              { uid: idOrEmail }, 
              { email: { $regex: new RegExp(`^${escapeRegex(search)}$`, 'i') } }, 
              { name: { $regex: new RegExp(`^${escapeRegex(search)}$`, 'i') } }
            ] 
          };
      // Atomic balance update — concurrent orders can no longer overwrite each other's deduction
      const update =
        action === 'add'
          ? { $inc: { balance: amt } }
          : action === 'deduct'
          ? [{ $set: { balance: { $max: [0, { $subtract: [{ $ifNull: ['$balance', 0] }, amt] }] } } }]
          : { $set: { balance: Math.max(0, amt) } };
      const userDoc: any = await User.findOneAndUpdate(query, update as any, { new: true });
      if (userDoc) {

        // Sync customClaims & cloud mirror asynchronously so wallet updates return immediately
        if (adminAuth) {
          const claimPayload = {
            uid: userDoc.uid || '',
            email: userDoc.email,
            balance: userDoc.balance,
            totalSpent: userDoc.totalSpent,
            role: userDoc.role,
          };
          runAfterResponse(async () => {
            try {
              const fbUser = await adminAuth!.getUser(claimPayload.uid).catch(() =>
                adminAuth!.getUserByEmail(claimPayload.email).catch(() => null)
              );
              if (fbUser) {
                await adminAuth!.setCustomUserClaims(fbUser.uid, {
                  ...(fbUser.customClaims || {}),
                  balance: claimPayload.balance,
                  totalSpent: claimPayload.totalSpent,
                  role: claimPayload.role,
                });
              }
            } catch {}
          });
        }

        // Persist to store
        persistentStore.updateUserProfile(userDoc.email, {
          balance: userDoc.balance,
          totalSpent: userDoc.totalSpent,
        });

        const updated: UserRecord = {
          id: userDoc._id.toString(),
          name: userDoc.name,
          email: userDoc.email,
          role: userDoc.role,
          balance: userDoc.balance,
          currentDue: userDoc.currentDue,
          totalSpent: userDoc.totalSpent,
          department: userDoc.department,
          avatar: userDoc.avatar,
          phone: userDoc.phone,
          createdAt: userDoc.createdAt?.toISOString?.() || new Date().toISOString()
        };
        usersCache = usersCache.map(u => (u.id === updated.id || u.email.toLowerCase() === updated.email.toLowerCase()) ? updated : u);
        cloudBackupService.setMongoHealthy(true);
        cloudBackupService.backupUser(updated);
        return applyUserOverridesAndUsername(updated);
      }
    }
  } catch (err: any) {
    cloudBackupService.setMongoHealthy(false, err?.message);
    console.warn("MongoDB update balance failed, using Firebase fallback:", err);
  }

  const fbUpdatedBal = await fbUpdateUserBalance(idOrEmail, amt, action).catch(() => null);
  if (fbUpdatedBal) {
    persistentStore.updateUserProfile(fbUpdatedBal.email, { balance: fbUpdatedBal.balance });
    const finalizedBal = applyUserOverridesAndUsername(fbUpdatedBal);
    const existingIdx = usersCache.findIndex(u => u.email.toLowerCase() === finalizedBal.email.toLowerCase());
    if (existingIdx !== -1) usersCache[existingIdx] = finalizedBal;
    else usersCache.push(finalizedBal);
    return finalizedBal;
  }

  const idx = usersCache.findIndex(u => u.id === idOrEmail || u.email.toLowerCase() === search || u.name.toLowerCase() === search);
  if (idx !== -1) {
    if (action === 'add') {
      usersCache[idx].balance += amt;
    } else if (action === 'deduct') {
      usersCache[idx].balance = Math.max(0, usersCache[idx].balance - amt);
    } else if (action === 'set') {
      usersCache[idx].balance = Math.max(0, amt);
    }
    persistentStore.updateUserProfile(usersCache[idx].email, {
      balance: usersCache[idx].balance,
    });
    cloudBackupService.backupUser(usersCache[idx]);
    return applyUserOverridesAndUsername(usersCache[idx]);
  }
  return null;
}

// Due Amount Add, Deduct, Set, and Clear
export async function updateUserDue(
  idOrEmail: string,
  amount: number,
  action: 'add' | 'deduct' | 'set' | 'clear' = 'set'
): Promise<UserRecord | null> {
  invalidateUsersCache();
  const search = idOrEmail.toLowerCase().trim();
  const amt = Number(amount) || 0;

  try {
    await connectToDatabase();
    if (User) {
      const isObjectId = idOrEmail.match(/^[0-9a-fA-F]{24}$/);
      const escapeRegex = (s: string) => s.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
      const query = isObjectId
        ? { _id: idOrEmail }
        : {
            $or: [
              { uid: idOrEmail },
              { email: { $regex: new RegExp(`^${escapeRegex(search)}$`, 'i') } },
              { name: { $regex: new RegExp(`^${escapeRegex(search)}$`, 'i') } }
            ]
          };
      const userDoc = await User.findOne(query);
      if (userDoc) {
        if (action === 'clear') {
          userDoc.currentDue = 0;
        } else if (action === 'add') {
          userDoc.currentDue = (userDoc.currentDue || 0) + amt;
        } else if (action === 'deduct') {
          userDoc.currentDue = Math.max(0, (userDoc.currentDue || 0) - amt);
        } else if (action === 'set') {
          userDoc.currentDue = Math.max(0, amt);
        }
        await userDoc.save();

        persistentStore.updateUserProfile(userDoc.email, {
          currentDue: userDoc.currentDue,
        });

        const updated: UserRecord = {
          id: userDoc._id.toString(),
          name: userDoc.name,
          email: userDoc.email,
          role: userDoc.role,
          balance: userDoc.balance,
          currentDue: userDoc.currentDue,
          totalSpent: userDoc.totalSpent,
          department: userDoc.department,
          avatar: userDoc.avatar,
          phone: userDoc.phone,
          createdAt: userDoc.createdAt?.toISOString?.() || new Date().toISOString()
        };
        usersCache = usersCache.map(u => (u.id === updated.id || u.email.toLowerCase() === updated.email.toLowerCase()) ? updated : u);
        cloudBackupService.setMongoHealthy(true);
        cloudBackupService.backupUser(updated);
        return applyUserOverridesAndUsername(updated);
      }
    }
  } catch (err: any) {
    cloudBackupService.setMongoHealthy(false, err?.message);
    console.warn("MongoDB update due failed, using Firebase fallback:", err);
  }

  const fbUpdatedDue = await fbUpdateUserDue(idOrEmail, amt, action).catch(() => null);
  if (fbUpdatedDue) {
    persistentStore.updateUserProfile(fbUpdatedDue.email, { currentDue: fbUpdatedDue.currentDue });
    return applyUserOverridesAndUsername(fbUpdatedDue);
  }

  const idx = usersCache.findIndex(u => u.id === idOrEmail || u.email.toLowerCase() === search || u.name.toLowerCase() === search);
  if (idx !== -1) {
    if (action === 'clear') {
      usersCache[idx].currentDue = 0;
    } else if (action === 'add') {
      usersCache[idx].currentDue = (usersCache[idx].currentDue || 0) + amt;
    } else if (action === 'deduct') {
      usersCache[idx].currentDue = Math.max(0, (usersCache[idx].currentDue || 0) - amt);
    } else if (action === 'set') {
      usersCache[idx].currentDue = Math.max(0, amt);
    }
    persistentStore.updateUserProfile(usersCache[idx].email, {
      currentDue: usersCache[idx].currentDue,
    });
    cloudBackupService.backupUser(usersCache[idx]);
    return applyUserOverridesAndUsername(usersCache[idx]);
  }
  return null;
}

// Order Management APIs
const escapeRegexStr = (s: string) => s.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');

function mapOrderDoc(d: any): OrderData {
  let avatar = d.customerAvatar;
  let mail = d.customerEmail;
  if ((!avatar || !mail) && d.customerName) {
    const u = usersCache.find(usr =>
      (d.customerEmail && usr.email.toLowerCase() === d.customerEmail.toLowerCase()) ||
      usr.name.toLowerCase() === d.customerName.toLowerCase()
    );
    if (u) {
      if (!avatar) avatar = u.avatar;
      if (!mail) mail = u.email;
    }
  }
  if (!avatar && d.customerName) {
    avatar = `https://ui-avatars.com/api/?name=${encodeURIComponent(d.customerName)}&background=047857&color=fff`;
  }
  return {
    ...d,
    customerAvatar: avatar,
    customerEmail: mail || '',
    _id: d._id.toString(),
    orderDate: d.orderDate?.toISOString?.() || new Date().toISOString(),
    lastEditedAt: d.lastEditedAt?.toISOString?.() || d.lastEditedAt || undefined,
    createdAt: d.createdAt?.toISOString?.() || new Date().toISOString(),
  } as unknown as OrderData;
}

function applyOrderFiltersInMemory(
  list: OrderData[],
  filters: { userEmail?: string; status?: string; dateFilter?: DateFilterType }
): OrderData[] {
  let orders = list;
  const userEmail = filters.userEmail?.toLowerCase().trim() || '';
  if (userEmail) {
    orders = orders.filter(o =>
      (o.customerEmail && o.customerEmail.toLowerCase().trim() === userEmail) ||
      (o.customerName && o.customerName.toLowerCase().trim() === userEmail)
    );
  }
  if (filters.status && filters.status !== 'All') {
    orders = orders.filter(o => o.status === filters.status);
  }
  if (filters.dateFilter) {
    orders = filterOrdersByDate(orders, filters.dateFilter);
  }
  return orders;
}

/**
 * Fetches orders filtered by user, status, and/or date range directly in MongoDB when possible,
 * so multi-user views (?userEmail=..., ?dateFilter=today) don't transfer all historical orders on every request.
 */
export async function getFilteredOrders(filters: {
  userEmail?: string;
  status?: string;
  dateFilter?: DateFilterType;
}): Promise<OrderData[]> {
  const userEmail = filters.userEmail?.trim() || '';
  const status = filters.status?.trim() || '';
  const dateFilter = filters.dateFilter;
  const hasNarrowing =
    Boolean(userEmail) ||
    Boolean(status && status !== 'All') ||
    Boolean(dateFilter && dateFilter !== 'lifetime');

  if (!hasNarrowing) {
    return getAllOrders();
  }

  try {
    const db = await connectToDatabase();
    if (db && Order) {
      const andClauses: any[] = [];
      if (userEmail) {
        const cleanLower = userEmail.toLowerCase();
        const exactNameRe = new RegExp(`^${escapeRegexStr(userEmail)}$`, 'i');
        andClauses.push({
          $or: [
            { customerEmail: cleanLower },
            { customerEmail: exactNameRe },
            { customerName: exactNameRe },
          ],
        });
      }
      if (status && status !== 'All') {
        andClauses.push({ status });
      }
      if (dateFilter && dateFilter !== 'lifetime') {
        const range = getDateFilterRange(dateFilter);
        if (range) {
          andClauses.push({
            $or: [
              { orderDate: { $gte: range.start, $lte: range.end } },
              { orderDate: { $exists: false }, createdAt: { $gte: range.start, $lte: range.end } },
            ],
          });
        }
      }
      const mongoQuery = andClauses.length === 1 ? andClauses[0] : { $and: andClauses };
      const docs = await Order.find(mongoQuery).sort({ createdAt: -1 }).lean();
      _lastOrdersSource = 'mongodb';
      cloudBackupService.setMongoHealthy(true);
      return docs.map(mapOrderDoc);
    }
  } catch (err: any) {
    console.warn('MongoDB getFilteredOrders fallback to getAllOrders:', err?.message || err);
  }

  const all = await getAllOrders();
  return applyOrderFiltersInMemory(all, filters);
}

export async function getAllOrders(): Promise<OrderData[]> {
  if (inFlightOrdersPromise) {
    return inFlightOrdersPromise;
  }
  const promise = _getAllOrdersUncached().finally(() => {
    if (inFlightOrdersPromise === promise) inFlightOrdersPromise = null;
  });
  inFlightOrdersPromise = promise;
  return promise;
}

async function _getAllOrdersUncached(): Promise<OrderData[]> {
  let lastErr: any = null;
  try {
    const db = await connectToDatabase();
    if (!db) throw new DatabaseUnavailableError();

    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        if (Order) {
          const docs = await Order.find().sort({ createdAt: -1 }).lean();
          const mapped = docs.map(mapOrderDoc);
          ordersCache = mapped;
          cachedOrdersResult = mapped;
          _lastOrdersSource = 'mongodb';
          cloudBackupService.setMongoHealthy(true);
          runAfterResponse(() => mirrorOrdersSnapshot(mapped));
          return mapped;
        }
      } catch (err: any) {
        lastErr = err;
        console.warn(`MongoDB getAllOrders query attempt ${attempt} failed:`, err?.message || err);
        if (attempt < 2) await new Promise((r) => setTimeout(r, 200));
      }
    }
  } catch (err: any) {
    lastErr = err;
  }

  // MongoDB unavailable -> Auto-switch seamlessly to Firebase Firestore fallback
  cloudBackupService.setMongoHealthy(false, lastErr?.message || 'Database unreachable');
  const fbOrders = await fbGetAllOrders().catch(() => null);
  if (fbOrders !== null) {
    ordersCache = fbOrders;
    cachedOrdersResult = fbOrders;
    _lastOrdersSource = 'firebase';
    return fbOrders;
  }

  // Resilient in-instance or local snapshot fallback if Firebase Firestore is not yet enabled
  if (cachedOrdersResult && cachedOrdersResult.length > 0) {
    _lastOrdersSource = 'cache';
    return cachedOrdersResult;
  }
  const persisted = persistentStore.getOrders();
  if (persisted && persisted.length > 0) {
    ordersCache = persisted;
    _lastOrdersSource = 'cache';
    return persisted;
  }

  _lastOrdersSource = 'degraded';
  return [];
}

// ---------- Order helpers ----------

function bdDateStringOf(d: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  } catch {
    return new Date(d.getTime() + 6 * 3600 * 1000).toISOString().split('T')[0];
  }
}

// Collision-safe order number (old scheme only had 10,000 values and collided)
function generateOrderNumber(): string {
  const ts = Date.now().toString(36).toUpperCase().slice(-5);
  const rnd = Math.random().toString(36).slice(2, 4).toUpperCase().padEnd(2, '0');
  return `ORD-${ts}${rnd}`;
}

function userQueryForId(idOrEmail: string): any {
  const v = (idOrEmail || '').trim();
  if (/^[0-9a-fA-F]{24}$/.test(v)) return { $or: [{ _id: v }, { uid: v }] };
  if (v.includes('@')) return { email: v.toLowerCase() };
  return { $or: [{ uid: v }, { name: { $regex: new RegExp(`^${escapeRegexStr(v)}$`, 'i') } }] };
}

// Recompute a customer's totalSpent / currentDue from their remaining orders (excluding cancelled)
async function recalcCustomerTotals(custEmailRaw: string, custUserId: string, custNameRaw: string) {
  try {
    const db = await connectToDatabase();
    if (!db || !Order || !User) return;
    const custEmail = (custEmailRaw || '').toLowerCase().trim();
    const custName = (custNameRaw || '').trim();
    const nameRe = custName ? new RegExp(`^${escapeRegexStr(custName)}$`, 'i') : null;

    const orderFilterList: any[] = [];
    if (custEmail) orderFilterList.push({ customerEmail: custEmail });
    if (custUserId) orderFilterList.push({ userId: custUserId });
    if (!custEmail && !custUserId && nameRe) orderFilterList.push({ customerName: nameRe });
    if (orderFilterList.length === 0) return;

    const remaining = await Order.find({ $or: orderFilterList, status: { $ne: 'Cancelled' } })
      .select('totalBill status changeDue paidAmount').lean();
    const realTotalSpent = remaining.reduce((s: number, o: any) => s + (Number(o.totalBill) || 0), 0);
    const realCurrentDue = remaining
      .filter((o: any) => o.status === 'Due' || o.status === 'Partial' || Number(o.changeDue) < 0)
      .reduce((s: number, o: any) => s + Math.max(0, (Number(o.totalBill) || 0) - (Number(o.paidAmount) || 0)), 0);

    const userFilterList: any[] = [];
    if (custEmail) userFilterList.push({ email: custEmail });
    if (custUserId) {
      userFilterList.push({ uid: custUserId });
      if (/^[0-9a-fA-F]{24}$/.test(custUserId)) userFilterList.push({ _id: custUserId });
    }
    if (userFilterList.length === 0 && nameRe) userFilterList.push({ name: nameRe });
    if (userFilterList.length > 0) {
      await User.updateMany({ $or: userFilterList }, { $set: { totalSpent: realTotalSpent, currentDue: realCurrentDue } });
    }
    if (Customer && nameRe) {
      await Customer.updateOne(
        { name: nameRe },
        { $set: { totalSpent: realTotalSpent, totalOrders: remaining.length, currentDue: realCurrentDue } }
      ).catch(() => {});
    }

    const matched = usersCache.find(u =>
      (custEmail && u.email.toLowerCase() === custEmail) ||
      (custUserId && u.id === custUserId)
    );
    if (matched) {
      matched.totalSpent = realTotalSpent;
      matched.currentDue = realCurrentDue;
      persistentStore.updateUserProfile(matched.email, { totalSpent: realTotalSpent, currentDue: realCurrentDue });
    }
  } catch (e) {
    console.warn('recalcCustomerTotals error:', e);
  }
}

// Money a cash order credited to the wallet as change
function depositedChangeOf(o: Partial<OrderData> | null | undefined): number {
  if (!o || !o.depositChangeToWallet || o.paymentMethod === 'Wallet') return 0;
  return Math.max(0, Number(o.changeDue) || 0);
}

/** Looks up the canonical member profile for an order by email, userId, or case-insensitive name. */
async function lookupOrderCustomer(
  emailRaw?: string,
  userIdRaw?: string,
  nameRaw?: string,
  existingDb?: any
): Promise<UserRecord | undefined> {
  const custEmail = (emailRaw || '').toLowerCase().trim();
  const uId = (userIdRaw || '').trim();
  const custNameRaw = (nameRaw || '').trim();
  const custName = custNameRaw.toLowerCase();

  let matchedUser = usersCache.find(
    u => (custEmail && u.email.toLowerCase() === custEmail) ||
         (uId && u.id === uId) ||
         (!custEmail && !uId && custName && u.name.toLowerCase() === custName)
  );
  if (matchedUser) return matchedUser;

  let db = existingDb;
  if (db === undefined) {
    try { db = await connectToDatabase(); } catch { db = null; }
  }

  if (db && User) {
    try {
      const or: any[] = [];
      if (custEmail) or.push({ email: custEmail });
      if (uId) { or.push({ uid: uId }); if (/^[0-9a-fA-F]{24}$/.test(uId)) or.push({ _id: uId }); }
      if (!custEmail && !uId && custNameRaw) or.push({ name: { $regex: new RegExp(`^${escapeRegexStr(custNameRaw)}$`, 'i') } });
      const uDoc: any = or.length ? await User.findOne({ $or: or }).lean() : null;
      if (uDoc) {
        return {
          id: uDoc.uid || uDoc._id.toString(),
          name: uDoc.name,
          email: uDoc.email,
          avatar: uDoc.avatar,
          role: uDoc.role,
          balance: Number(uDoc.balance) || 0,
          currentDue: Number(uDoc.currentDue) || 0,
          totalSpent: Number(uDoc.totalSpent) || 0,
          department: uDoc.department,
          createdAt: uDoc.createdAt?.toISOString?.() || new Date().toISOString()
        };
      }
    } catch {}
  }

  const fbMatch = await fbFindUser(custEmail || uId || custNameRaw).catch(() => null);
  return fbMatch || undefined;
}

export async function createOrder(data: Partial<OrderData>): Promise<OrderData> {
  const totalBill = Number(data.totalBill) || 0;
  const isWallet = data.paymentMethod === 'Wallet';
  // Wallet orders are always fully charged from the wallet — never leave a phantom due
  const paidAmount = isWallet ? totalBill : Number(data.paidAmount) || 0;
  const changeDue = paidAmount - totalBill;

  let status: OrderData['status'] = data.status || 'Pending';
  if (totalBill > 0 && (paidAmount >= totalBill || isWallet)) {
    status = 'Paid';
  } else if (totalBill > 0 && paidAmount > 0 && paidAmount < totalBill) {
    status = 'Partial';
  } else if (totalBill > 0 && paidAmount === 0) {
    status = 'Due';
  }

  let custAvatar = data.customerAvatar || '';
  let uId = data.userId || '';
  let custEmail = (data.customerEmail || '').toLowerCase().trim();

  let db: any = null;
  try { db = await connectToDatabase(); } catch { db = null; }

  const matchedUser = await lookupOrderCustomer(custEmail, uId, data.customerName, db);

  if (matchedUser) {
    custAvatar = custAvatar || matchedUser.avatar || '';
    uId = uId || matchedUser.id;
    custEmail = custEmail || matchedUser.email.toLowerCase();
  }

  if (!custAvatar && data.customerName) {
    custAvatar = `https://ui-avatars.com/api/?name=${encodeURIComponent(data.customerName)}&background=047857&color=fff`;
  }

  const shouldDepositChange = Boolean(!isWallet && data.depositChangeToWallet && changeDue > 0 && matchedUser);
  const orderDateIso = data.orderDate || new Date().toISOString();

  const newOrder: OrderData = {
    _id: `ord-${Date.now()}`,
    orderNumber: generateOrderNumber(),
    customerName: data.customerName || "Customer",
    customerPhone: data.customerPhone || "",
    customerDepartment: data.customerDepartment || "General",
    customerEmail: custEmail,
    customerAvatar: custAvatar,
    userId: uId,
    itemsText: data.itemsText || (data.items?.map(i => `${i.quantity}x ${i.name}`).join(' + ') || "Quick Order"),
    items: data.items || [],
    totalBill,
    paidAmount,
    changeDue,
    status,
    paymentMethod: data.paymentMethod || 'Cash',
    depositChangeToWallet: shouldDepositChange,
    notes: data.notes || '',
    orderDate: orderDateIso,
    createdAt: new Date().toISOString()
  };

  const walletUserQuery = matchedUser
    ? (matchedUser.email ? { email: matchedUser.email.toLowerCase() } : userQueryForId(matchedUser.id))
    : null;

  // 1. Wallet: atomically deduct ONLY if the balance covers the bill
  let walletCharged = false;
  if (isWallet && totalBill > 0) {
    if (!matchedUser || !walletUserQuery) {
      throw new Error('Wallet payment needs a registered member account.');
    }
    if (db && User) {
      const charged: any = await User.findOneAndUpdate(
        { ...walletUserQuery, balance: { $gte: totalBill } },
        { $inc: { balance: -totalBill } },
        { new: true }
      ).lean();
      if (!charged) {
        const cur: any = await User.findOne(walletUserQuery).select('balance').lean();
        throw new Error(`Insufficient wallet balance (available ৳${(Number(cur?.balance) || 0).toFixed(2)}, bill ৳${totalBill.toFixed(2)}).`);
      }
      walletCharged = true;
      invalidateUsersCache();
    } else {
      const latestFbUser = await fbFindUser(matchedUser.email || matchedUser.id).catch(() => null);
      const availBal = Number(latestFbUser?.balance ?? matchedUser.balance) || 0;
      if (availBal < totalBill) {
        throw new Error(`Insufficient wallet balance (available ৳${availBal.toFixed(2)}, bill ৳${totalBill.toFixed(2)}).`);
      }
      await updateUserBalance(matchedUser.email || matchedUser.id, totalBill, 'deduct');
      walletCharged = true;
    }
  }

  // 2. Persist the order. If MongoDB is unavailable or fails, failover to Firebase Firestore cleanly.
  let savedToMongo = false;
  if (db && Order) {
    try {
      const doc = await Order.create({
        ...newOrder,
        _id: undefined,
        orderDate: new Date(orderDateIso),
        dateString: bdDateStringOf(new Date(orderDateIso)),
      });
      if (doc) newOrder._id = doc._id.toString();
      savedToMongo = true;
      cloudBackupService.setMongoHealthy(true);
    } catch (e: any) {
      cloudBackupService.setMongoHealthy(false, e?.message);
      console.warn('MongoDB Order.create failed, falling back to Firebase Firestore:', e?.message);
      if (walletCharged && walletUserQuery && User) {
        await User.updateOne(walletUserQuery, { $inc: { balance: totalBill } }).catch(() => {});
      }
      const fbOk = await fbSaveFallbackOrder(newOrder).catch(() => false);
      if (!fbOk) {
        throw new DatabaseUnavailableError();
      }
      if (isWallet && totalBill > 0 && matchedUser) {
        await fbUpdateUserBalance(matchedUser.email || matchedUser.id, totalBill, 'deduct').catch(() => {});
      }
    }
  } else {
    cloudBackupService.setMongoHealthy(false, 'MongoDB unavailable during createOrder');
    const fbOk = await fbSaveFallbackOrder(newOrder).catch(() => false);
    if (!fbOk) {
      throw new DatabaseUnavailableError();
    }
  }

  // 3. Credit cash change to wallet (after the order is safely stored)
  if (shouldDepositChange && matchedUser) {
    await updateUserBalance(matchedUser.email || matchedUser.id, changeDue, 'add').catch(() => {});
  }

  // 4. totalSpent
  if (totalBill > 0 && matchedUser) {
    if (savedToMongo && walletUserQuery && db && User) {
      await User.updateOne(walletUserQuery, { $inc: { totalSpent: totalBill } }).catch(() => {});
    } else {
      await fbRecalcCustomerTotals(custEmail, uId, newOrder.customerName).catch(() => {});
    }
    persistentStore.updateUserProfile(matchedUser.email, {
      totalSpent: (matchedUser.totalSpent || 0) + totalBill
    });
  }

  persistentStore.saveOrder(newOrder);
  if (savedToMongo) {
    runAfterResponse(() => cloudBackupService.backupOrder(newOrder));
  } else {
    cloudBackupService.saveLocalSnapshot();
  }
  ordersCache = [newOrder, ...ordersCache];
  invalidateOrdersCache();
  invalidateUsersCache();

  return newOrder;
}

function computeOrderUpdateFields(prevOrder: OrderData, updates: Partial<OrderData>) {
  const enrichedUpdates: Partial<OrderData> = { ...updates };
  delete (enrichedUpdates as any)._id;
  delete (enrichedUpdates as any).orderNumber;

  const finalMethod = enrichedUpdates.paymentMethod ?? prevOrder.paymentMethod ?? 'Cash';
  const finalBill = enrichedUpdates.totalBill !== undefined ? Number(enrichedUpdates.totalBill) || 0 : Number(prevOrder.totalBill) || 0;
  let finalPaid = enrichedUpdates.paidAmount !== undefined ? Number(enrichedUpdates.paidAmount) || 0 : Number(prevOrder.paidAmount) || 0;

  if (finalMethod === 'Wallet') {
    finalPaid = finalBill;
    enrichedUpdates.paidAmount = finalPaid;
  }

  const moneyChanged =
    enrichedUpdates.totalBill !== undefined ||
    enrichedUpdates.paidAmount !== undefined ||
    enrichedUpdates.paymentMethod !== undefined;

  const finalChange = finalPaid - finalBill;
  if (moneyChanged) {
    enrichedUpdates.changeDue = finalChange;
    if (!enrichedUpdates.status || ['Paid', 'Due', 'Partial', 'Pending'].includes(enrichedUpdates.status)) {
      if (finalBill > 0 && (finalPaid >= finalBill || finalMethod === 'Wallet')) enrichedUpdates.status = 'Paid';
      else if (finalBill > 0 && finalPaid > 0 && finalPaid < finalBill) enrichedUpdates.status = 'Partial';
      else if (finalBill > 0 && finalPaid === 0) enrichedUpdates.status = 'Due';
      else enrichedUpdates.status = 'Pending';
    }
  }

  const depositFlag = finalMethod !== 'Wallet' && (
    enrichedUpdates.depositChangeToWallet !== undefined ? Boolean(enrichedUpdates.depositChangeToWallet) : Boolean(prevOrder.depositChangeToWallet)
  );
  enrichedUpdates.depositChangeToWallet = depositFlag && finalChange > 0;

  const cancelledNow = (enrichedUpdates.status ?? prevOrder.status) === 'Cancelled';
  const wasCancelled = prevOrder.status === 'Cancelled';

  const effectOf = (method: string | undefined, bill: number, dep: number, cancelled: boolean) =>
    cancelled ? 0 : (method === 'Wallet' ? -bill : 0) + dep;
  const oldEffect = effectOf(prevOrder.paymentMethod, Number(prevOrder.totalBill) || 0, depositedChangeOf(prevOrder), wasCancelled);
  const newEffect = effectOf(finalMethod, finalBill, enrichedUpdates.depositChangeToWallet ? Math.max(0, finalChange) : 0, cancelledNow);
  const walletDelta = newEffect - oldEffect;

  return { enrichedUpdates, walletDelta };
}

/**
 * Ensures an edit never overwrites the order owner's photo/department with an admin editor's profile.
 * If customer identity wasn't changed, keep prevOrder's avatar/department (upgrading placeholders from the true owner).
 * If customer identity changed, resolve the new customer's real avatar/department from DB/Firebase.
 */
async function preserveOrResolveOrderOwnerFields(
  prevOrder: OrderData,
  updates: Partial<OrderData>,
  enrichedUpdates: Partial<OrderData>,
  db?: any
) {
  const prevEmail = (prevOrder.customerEmail || '').trim().toLowerCase();
  const prevUid = (prevOrder.userId || '').trim();
  const prevName = (prevOrder.customerName || '').trim().toLowerCase();

  const nextEmail = updates.customerEmail !== undefined ? updates.customerEmail.trim().toLowerCase() : '';
  const nextUid = updates.userId !== undefined ? updates.userId.trim() : '';
  const nextName = updates.customerName !== undefined ? updates.customerName.trim().toLowerCase() : '';

  const customerChanged = Boolean(
    (nextEmail && nextEmail !== prevEmail) ||
    (nextUid && nextUid !== prevUid) ||
    (nextName && nextName !== prevName)
  );

  if (!customerChanged) {
    delete enrichedUpdates.customerAvatar;
    delete enrichedUpdates.customerDepartment;
    const isPlaceholder = !prevOrder.customerAvatar || prevOrder.customerAvatar.includes('ui-avatars.com');
    if (isPlaceholder) {
      const owner = await lookupOrderCustomer(prevEmail, prevUid, prevOrder.customerName, db);
      if (owner?.avatar) enrichedUpdates.customerAvatar = owner.avatar;
      if (!prevEmail && owner?.email) enrichedUpdates.customerEmail = owner.email.toLowerCase();
      if (!prevUid && owner?.id) enrichedUpdates.userId = owner.id;
    }
    return;
  }

  const newOwner = await lookupOrderCustomer(nextEmail, nextUid, updates.customerName, db);
  if (newOwner) {
    enrichedUpdates.customerAvatar = newOwner.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(newOwner.name || updates.customerName || 'Customer')}&background=047857&color=fff`;
    enrichedUpdates.customerEmail = newOwner.email.toLowerCase();
    enrichedUpdates.userId = newOwner.id;
    enrichedUpdates.customerDepartment = newOwner.department || enrichedUpdates.customerDepartment || 'Shopify Member';
  } else if (updates.customerName) {
    enrichedUpdates.customerAvatar = `https://ui-avatars.com/api/?name=${encodeURIComponent(updates.customerName)}&background=047857&color=fff`;
  }
}

export async function updateOrder(id: string, updates: Partial<OrderData>): Promise<OrderData | null> {
  const isObjectId = /^[0-9a-fA-F]{24}$/.test(id);
  const query = isObjectId ? { _id: id } : { orderNumber: id };

  let db: any = null;
  try { db = await connectToDatabase(); } catch { db = null; }

  if (db && Order) {
    try {
      const prevOrder = (await Order.findOne(query).lean()) as unknown as OrderData | null;
      if (!prevOrder) return null;

      const { enrichedUpdates, walletDelta } = computeOrderUpdateFields(prevOrder, updates);
      await preserveOrResolveOrderOwnerFields(prevOrder, updates, enrichedUpdates, db);

      const mongoUpdates: any = { ...enrichedUpdates };
      if (mongoUpdates.lastEditedAt) {
        mongoUpdates.lastEditedAt = new Date(mongoUpdates.lastEditedAt);
      }

      const doc = await Order.findOneAndUpdate(query, mongoUpdates, { new: true }).lean();
      if (!doc) return null;

      const walletTarget =
        (prevOrder.customerEmail || '').toLowerCase().trim() ||
        prevOrder.userId ||
        (prevOrder.customerName || '').trim();
      if (walletDelta !== 0 && walletTarget) {
        await updateUserBalance(walletTarget, Math.abs(walletDelta), walletDelta > 0 ? 'add' : 'deduct').catch(() => {});
      }

      const formatted: OrderData = {
        ...(doc as any),
        _id: (doc as any)._id.toString(),
        orderDate: (doc as any).orderDate?.toISOString?.() || new Date().toISOString(),
        lastEditedAt: (doc as any).lastEditedAt?.toISOString?.() || (doc as any).lastEditedAt || undefined,
        createdAt: (doc as any).createdAt?.toISOString?.() || new Date().toISOString(),
      } as unknown as OrderData;

      persistentStore.updateOrder(id, formatted);
      ordersCache = ordersCache.map(o => (o._id === formatted._id) ? formatted : o);
      runAfterResponse(() => cloudBackupService.backupOrder(formatted));

      await recalcCustomerTotals(formatted.customerEmail || '', formatted.userId || '', formatted.customerName || '');
      invalidateOrdersCache();
      invalidateUsersCache();
      return formatted;
    } catch (e) {
      console.warn('MongoDB updateOrder failed, switching to Firebase fallback:', e);
    }
  }

  // Firebase Firestore + persistent fallback
  const fbPrev =
    (await fbFindOrder(id).catch(() => null)) ||
    ordersCache.find(o => o._id === id || o.orderNumber === id) ||
    persistentStore.getOrders().find(o => o._id === id || o.orderNumber === id) ||
    null;
  if (!fbPrev) return null;

  const { enrichedUpdates, walletDelta } = computeOrderUpdateFields(fbPrev, updates);
  await preserveOrResolveOrderOwnerFields(fbPrev, updates, enrichedUpdates, null);
  const updatedOrder: OrderData = {
    ...fbPrev,
    ...enrichedUpdates,
    updatedAt: new Date().toISOString(),
  } as OrderData;

  const fbOk = await fbSaveFallbackOrder(updatedOrder).catch(() => false);
  if (!fbOk) {
    throw new DatabaseUnavailableError();
  }
  const walletTarget =
    (fbPrev.customerEmail || '').toLowerCase().trim() ||
    fbPrev.userId ||
    (fbPrev.customerName || '').trim();
  if (walletDelta !== 0 && walletTarget) {
    await updateUserBalance(walletTarget, Math.abs(walletDelta), walletDelta > 0 ? 'add' : 'deduct').catch(() => {});
  }
  await fbRecalcCustomerTotals(updatedOrder.customerEmail || '', updatedOrder.userId || '', updatedOrder.customerName || '').catch(() => {});

  persistentStore.updateOrder(id, updatedOrder);
  ordersCache = ordersCache.map(o => (o._id === updatedOrder._id || o.orderNumber === updatedOrder.orderNumber) ? updatedOrder : o);
  invalidateOrdersCache();
  invalidateUsersCache();
  return updatedOrder;
}

export async function deleteOrder(id: string): Promise<boolean> {
  invalidateOrdersCache();
  invalidateUsersCache();

  const isObjectId = /^[0-9a-fA-F]{24}$/.test(id);
  const query = isObjectId ? { _id: id } : { orderNumber: id };

  let db: any = null;
  try { db = await connectToDatabase(); } catch { db = null; }

  let existing: any = null;
  let removedFromMongo = false;
  if (db && Order) {
    try {
      existing = await Order.findOneAndDelete(query).lean();
      if (existing) removedFromMongo = true;
    } catch (e) {
      console.warn('MongoDB deleteOrder failed, trying Firebase fallback:', e);
    }
  }

  if (!existing && !removedFromMongo) {
    existing =
      (await fbFindOrder(id).catch(() => null)) ||
      persistentStore.getOrders().find(o => o._id === id || o.orderNumber === id) ||
      ordersCache.find(o => o._id === id || o.orderNumber === id) ||
      null;
    if (!existing) return false;
  }

  const custEmail = (existing.customerEmail || '').toLowerCase().trim();
  const custNameRaw = (existing.customerName || '').trim();
  const custUserId = existing.userId || '';
  const walletTarget = custEmail || custUserId || custNameRaw;
  const bill = Number(existing.totalBill) || 0;

  if (walletTarget && existing.status !== 'Cancelled') {
    if (existing.paymentMethod === 'Wallet' && bill > 0) {
      await updateUserBalance(walletTarget, bill, 'add').catch((e) => console.warn('Wallet refund failed:', e));
    }
    const dep = depositedChangeOf(existing);
    if (dep > 0) {
      await updateUserBalance(walletTarget, dep, 'deduct').catch((e) => console.warn('Deposit reversal failed:', e));
    }
  }

  const sid = existing._id?.toString?.() || id;
  if (removedFromMongo) {
    runAfterResponse(() => fbRemoveOrder(sid));
  } else {
    const fbOk = await fbRemoveOrder(sid).catch(() => false);
    if (!fbOk) {
      throw new DatabaseUnavailableError();
    }
  }
  persistentStore.deleteOrder(sid);
  if (sid !== id) persistentStore.deleteOrder(id);
  ordersCache = ordersCache.filter(o => o._id !== sid && o._id !== id);

  if (removedFromMongo) {
    await recalcCustomerTotals(custEmail, custUserId, custNameRaw);
  } else {
    await fbRecalcCustomerTotals(custEmail, custUserId, custNameRaw).catch(() => {});
  }

  invalidateOrdersCache();
  invalidateUsersCache();
  return true;
}

// Menu Management APIs
export async function getAllMenuItems(): Promise<MenuItemData[]> {
  if (inFlightMenuPromise) {
    return inFlightMenuPromise;
  }
  const promise = _getAllMenuItemsUncached().finally(() => {
    if (inFlightMenuPromise === promise) inFlightMenuPromise = null;
  });
  inFlightMenuPromise = promise;
  return promise;
}

async function _getAllMenuItemsUncached(): Promise<MenuItemData[]> {
  try {
    const db = await connectToDatabase();
    if (db && MenuItem) {
      const docs = await MenuItem.find().sort({ createdAt: -1 }).lean();
      const mapped = docs.map((d: any) => ({
        ...d,
        _id: d._id.toString()
      })) as unknown as MenuItemData[];
      menuItemsCache = mapped;
      cachedMenuResult = mapped;
      _lastMenuSource = 'mongodb';
      runAfterResponse(() => mirrorMenuSnapshot(mapped));
      return mapped;
    }
  } catch (err) {
    console.warn("MongoDB getAllMenuItems error, switching to Firebase fallback:", err);
  }

  const fbItems = await fbGetAllMenuItems().catch(() => null);
  if (fbItems !== null) {
    menuItemsCache = fbItems;
    cachedMenuResult = fbItems;
    _lastMenuSource = 'firebase';
    return fbItems;
  }

  const pItems = persistentStore.getMenuItems();
  cachedMenuResult = pItems;
  _lastMenuSource = pItems.length > 0 ? 'cache' : 'degraded';
  return pItems;
}

export async function createMenuItem(data: Partial<MenuItemData>): Promise<MenuItemData> {
  const newItem: MenuItemData = {
    _id: `menu-${Date.now()}`,
    name: data.name || 'New Dish',
    nameBn: data.nameBn || data.name || 'নতুন খাবার',
    category: data.category || 'Refreshments',
    price: Number(data.price) || 0,
    description: data.description || '',
    descriptionBn: data.descriptionBn || '',
    imageUrl: data.imageUrl || 'https://images.unsplash.com/photo-1601050690597-df0568f70950?w=600&auto=format&fit=crop&q=80',
    isAvailable: data.isAvailable !== undefined ? data.isAvailable : true,
    popular: !!data.popular,
    calories: Number(data.calories) || 0,
  };

  let savedMongo = false;
  try {
    const db = await connectToDatabase();
    if (db && MenuItem) {
      const doc = await MenuItem.create({ ...newItem, _id: undefined });
      if (doc) newItem._id = doc._id.toString();
      savedMongo = true;
    }
  } catch (e) {
    console.error('MongoDB MenuItem.create error:', e);
  }

  if (savedMongo) {
    runAfterResponse(() => fbUpsertDoc(FB_COLLECTIONS.menu, newItem._id!, newItem));
  } else {
    const fbOk = await fbUpsertDoc(FB_COLLECTIONS.menu, newItem._id!, { ...newItem, _pendingMongoSync: true }).catch(() => false);
    if (!fbOk) {
      throw new DatabaseUnavailableError();
    }
  }
  persistentStore.saveMenuItem(newItem);
  menuItemsCache = [newItem, ...menuItemsCache];
  invalidateMenuCache();

  return newItem;
}

export async function updateMenuItem(id: string, updates: Partial<MenuItemData>): Promise<MenuItemData | null> {
  invalidateMenuCache();
  let mongoConnected = false;
  try {
    const db = await connectToDatabase();
    if (db && MenuItem) {
      mongoConnected = true;
      const isObjectId = id.match(/^[0-9a-fA-F]{24}$/);
      const query = isObjectId ? { _id: id } : { name: id };
      const doc = await MenuItem.findOneAndUpdate(query, updates, { new: true }).lean();
      if (!doc) return null;
      const formatted: MenuItemData = {
        ...doc,
        _id: (doc as any)._id.toString(),
      } as unknown as MenuItemData;
      persistentStore.saveMenuItem(formatted);
      menuItemsCache = menuItemsCache.map(m => m._id === id ? formatted : m);
      runAfterResponse(() => fbUpsertDoc(FB_COLLECTIONS.menu, formatted._id!, formatted));
      return formatted;
    }
  } catch (err) {
    mongoConnected = false;
    console.error('MongoDB MenuItem.findOneAndUpdate error:', err);
  }

  if (mongoConnected) return null;

  const fbList = await fbGetAllMenuItems().catch(() => null);
  const fbCurrent = fbList?.find(m => m._id === id || m.name === id);
  const current = fbCurrent || persistentStore.getMenuItems().find(m => m._id === id);
  if (!current) return null;

  const updated = { ...current, ...updates };
  const fbOk = await fbUpsertDoc(FB_COLLECTIONS.menu, updated._id || id, { ...updated, _pendingMongoSync: true }).catch(() => false);
  if (!fbOk) {
    throw new DatabaseUnavailableError();
  }
  persistentStore.saveMenuItem(updated);
  menuItemsCache = menuItemsCache.map(m => m._id === id ? updated : m);
  return updated;
}

export async function deleteMenuItem(id: string): Promise<boolean> {
  invalidateMenuCache();
  let mongoDeleted = false;
  let mongoReachable = false;

  try {
    const db = await connectToDatabase();
    if (db && MenuItem) {
      mongoReachable = true;
      const isObjectId = id.match(/^[0-9a-fA-F]{24}$/);
      const query = isObjectId ? { _id: id } : { name: id };
      const deletedDoc = await MenuItem.findOneAndDelete(query);
      mongoDeleted = Boolean(deletedDoc);
    }
  } catch (err) {
    mongoReachable = false;
    console.error('MongoDB MenuItem.findOneAndDelete error:', err);
  }

  if (mongoReachable) {
    if (!mongoDeleted) return false;
    persistentStore.deleteMenuItem(id);
    menuItemsCache = menuItemsCache.filter(m => m._id !== id);
    runAfterResponse(() => fbDeleteDoc(FB_COLLECTIONS.menu, id));
    return true;
  }

  const fbOk = await fbDeleteDoc(FB_COLLECTIONS.menu, id).catch(() => false);
  if (!fbOk) {
    throw new DatabaseUnavailableError();
  }
  persistentStore.deleteMenuItem(id);
  menuItemsCache = menuItemsCache.filter(m => m._id !== id);
  return true;
}

export async function getStatsSummary(dateFilter?: DateFilterType) {
  let orders: Partial<OrderData>[] | null = null;
  let totalMemberBalance = 0;

  try {
    const db = await connectToDatabase();
    if (db && Order && User) {
      const range = dateFilter ? getDateFilterRange(dateFilter) : null;
      const orderFilter = range
        ? {
            $or: [
              { orderDate: { $gte: range.start, $lte: range.end } },
              { orderDate: { $exists: false }, createdAt: { $gte: range.start, $lte: range.end } },
            ],
          }
        : {};
      const [orderDocs, userDocs] = await Promise.all([
        Order.find(orderFilter).select('totalBill paidAmount changeDue status orderDate dateString createdAt').lean(),
        User.find().select('balance').lean(),
      ]);
      orders = (orderDocs as any[]).map((d) => ({
        ...d,
        _id: d._id?.toString?.() || '',
        orderDate: d.orderDate?.toISOString?.() || d.orderDate || new Date().toISOString(),
        createdAt: d.createdAt?.toISOString?.() || d.createdAt || new Date().toISOString(),
      }));
      totalMemberBalance = (userDocs as any[]).reduce((acc, u) => acc + (Number(u.balance) || 0), 0);
    }
  } catch {
    orders = null;
  }

  if (!orders) {
    const [allOrders, allUsers] = await Promise.all([getAllOrders(), getAllUsers()]);
    orders = allOrders;
    totalMemberBalance = allUsers.reduce((acc, u) => acc + (Number(u.balance) || 0), 0);
  }

  const scopedOrders = dateFilter
    ? filterOrdersByDate(orders as OrderData[], dateFilter)
    : (orders as OrderData[]);

  const calculated = calculateStatsFromOrders(scopedOrders, totalMemberBalance);
  const completedOrdersCount = scopedOrders.filter(o => o.status === 'Paid').length;

  return {
    ...calculated,
    completedOrdersCount,
  };
}

// Chat & Group APIs
export async function getChatMessages(query: { 
  userId1?: string; 
  userId2?: string; 
  groupId?: string 
}): Promise<ChatMessage[]> {
  // 1. Query MongoDB first to get live, real-time messages across all clients
  try {
    const db = await connectToDatabase();
    if (db && Message) {
      let filter: any = {};
      if (query.groupId) {
        filter = { groupId: query.groupId };
      } else if (query.userId1 && query.userId2) {
        // Resolve participant identifiers with a single lightweight projection instead of scanning all users & orders
        const q1Lower = query.userId1.toLowerCase();
        const q2Lower = query.userId2.toLowerCase();
        let u1 = usersCache.find(u => u.id === query.userId1 || u.email.toLowerCase() === q1Lower);
        let u2 = usersCache.find(u => u.id === query.userId2 || u.email.toLowerCase() === q2Lower);

        if ((!u1 || !u2) && User) {
          const lightUsers: any[] = await User.find({
            $or: [
              { uid: { $in: [query.userId1, query.userId2] } },
              { email: { $in: [q1Lower, q2Lower] } },
              ...(/^[0-9a-fA-F]{24}$/.test(query.userId1) ? [{ _id: query.userId1 }] : []),
              ...(/^[0-9a-fA-F]{24}$/.test(query.userId2) ? [{ _id: query.userId2 }] : []),
            ],
          })
            .select('_id uid email')
            .lean()
            .catch(() => []);
          for (const d of lightUsers) {
            const mapped = { id: d.uid || d._id?.toString(), email: d.email || '' };
            if (!u1 && (mapped.id === query.userId1 || mapped.email.toLowerCase() === q1Lower)) u1 = mapped as any;
            if (!u2 && (mapped.id === query.userId2 || mapped.email.toLowerCase() === q2Lower)) u2 = mapped as any;
          }
        }

        const u1List = Array.from(new Set([query.userId1, u1?.id, u1?.email].filter(Boolean))) as string[];
        const u2List = Array.from(new Set([query.userId2, u2?.id, u2?.email].filter(Boolean))) as string[];

        filter = {
          $or: [
            { senderId: { $in: u1List }, receiverId: { $in: u2List } },
            { senderId: { $in: u2List }, receiverId: { $in: u1List } },
          ]
        };
      }
      // Newest 200 messages, returned oldest-first for display
      const docs = (await Message.find(filter).sort({ createdAt: -1 }).limit(200).lean()).reverse();
      if (docs && docs.length > 0) {
        const mapped: ChatMessage[] = docs.map((d: any) => ({
          id: d._id.toString(),
          senderId: d.senderId,
          senderName: d.senderName,
          senderAvatar: d.senderAvatar,
          receiverId: d.receiverId,
          groupId: d.groupId,
          text: d.text,
          createdAt: d.createdAt?.toISOString?.() || new Date().toISOString()
        }));
        mapped.forEach(m => persistentStore.addMessage(m));
        return mapped;
      }
    }
  } catch (err) {
    console.warn("MongoDB getChatMessages error, trying Firebase fallback:", err);
  }

  // 2. Firebase Firestore fallback
  const fbMsgs = await fbGetChatMessages().catch(() => null);
  if (fbMsgs && fbMsgs.length > 0) {
    if (query.groupId) return fbMsgs.filter(m => m.groupId === query.groupId).slice(-200);
    if (query.userId1 && query.userId2) {
      const allUsers = usersCache.length > 0 ? usersCache : await getAllUsers();
      const u1 = allUsers.find(u => u.id === query.userId1 || u.email.toLowerCase() === query.userId1?.toLowerCase());
      const u2 = allUsers.find(u => u.id === query.userId2 || u.email.toLowerCase() === query.userId2?.toLowerCase());
      const u1List = Array.from(new Set([query.userId1, u1?.id, u1?.email].filter(Boolean))) as string[];
      const u2List = Array.from(new Set([query.userId2, u2?.id, u2?.email].filter(Boolean))) as string[];
      return fbMsgs.filter(m =>
        (u1List.includes(m.senderId) && u2List.includes(m.receiverId || '')) ||
        (u2List.includes(m.senderId) && u1List.includes(m.receiverId || ''))
      ).slice(-200);
    }
    return fbMsgs.slice(-200);
  }

  // 3. Fallback to persistentStore and in-memory cache
  const stored = persistentStore.getMessages(query);
  if (stored && stored.length > 0) {
    return stored;
  }

  if (query.groupId) {
    return messagesCache.filter(m => m.groupId === query.groupId);
  }
  if (query.userId1 && query.userId2) {
    const allUsers = usersCache;
    const u1 = allUsers.find(u => u.id === query.userId1 || u.email.toLowerCase() === query.userId1?.toLowerCase());
    const u2 = allUsers.find(u => u.id === query.userId2 || u.email.toLowerCase() === query.userId2?.toLowerCase());
    const u1List = Array.from(new Set([query.userId1, u1?.id, u1?.email].filter(Boolean))) as string[];
    const u2List = Array.from(new Set([query.userId2, u2?.id, u2?.email].filter(Boolean))) as string[];

    return messagesCache.filter(m => 
      (u1List.includes(m.senderId) && u2List.includes(m.receiverId || '')) ||
      (u2List.includes(m.senderId) && u1List.includes(m.receiverId || ''))
    );
  }
  return messagesCache;
}

export async function sendChatMessage(data: {
  senderId: string;
  senderName: string;
  senderAvatar?: string;
  receiverId?: string;
  groupId?: string;
  text: string;
}): Promise<ChatMessage> {
  // Check if either sender or receiver is blocked in 1-on-1 chat (lightweight 2-user lookup)
  if (data.receiverId) {
    try {
      const db = await connectToDatabase();
      if (db && User) {
        const sLower = data.senderId.toLowerCase();
        const rLower = data.receiverId.toLowerCase();
        const participants: any[] = await User.find({
          $or: [
            { uid: { $in: [data.senderId, data.receiverId] } },
            { email: { $in: [sLower, rLower] } },
            ...(/^[0-9a-fA-F]{24}$/.test(data.senderId) ? [{ _id: data.senderId }] : []),
            ...(/^[0-9a-fA-F]{24}$/.test(data.receiverId) ? [{ _id: data.receiverId }] : []),
          ],
        })
          .select('_id uid email blockedUsers')
          .lean();
        const matchUser = (doc: any, rawId: string) =>
          doc.uid === rawId || doc._id?.toString() === rawId || (doc.email && doc.email.toLowerCase() === rawId.toLowerCase());
        const sender = participants.find((u) => matchUser(u, data.senderId));
        const receiver = participants.find((u) => matchUser(u, data.receiverId!));

        if (sender?.blockedUsers?.includes(data.receiverId)) {
          throw new Error("You have blocked this member. Unblock to send messages.");
        }
        if (receiver?.blockedUsers?.includes(data.senderId)) {
          throw new Error("You cannot send messages to this member as you are blocked.");
        }
      }
    } catch (err: any) {
      if (err?.message?.includes('blocked')) throw err;
    }
  }

  const newMsg: ChatMessage = {
    id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    senderId: data.senderId,
    senderName: data.senderName,
    senderAvatar: data.senderAvatar,
    receiverId: data.receiverId,
    groupId: data.groupId,
    text: data.text,
    createdAt: new Date().toISOString()
  };

  // 1. Instantly store to persistentStore & memory
  persistentStore.addMessage(newMsg);
  messagesCache.push(newMsg);

  // 2. Await MongoDB persistence to guarantee message is saved in serverless environments
  try {
    const db = await connectToDatabase();
    if (db && Message) {
      const doc = await Message.create({
        senderId: data.senderId,
        senderName: data.senderName,
        senderAvatar: data.senderAvatar,
        receiverId: data.receiverId,
        groupId: data.groupId,
        text: data.text
      });
      if (doc) newMsg.id = doc._id.toString();
    }
  } catch (e) {
    console.warn("MongoDB Message.create error:", e);
  }

  fbUpsertDoc(FB_COLLECTIONS.messages, newMsg.id, newMsg).catch(() => {});
  runAfterResponse(() => markChanged('chat'));
  return newMsg;
}

export async function getAllChatGroups(): Promise<ChatGroup[]> {
  try {
    const db = await connectToDatabase();
    if (db && Group) {
      const docs = await Group.find().sort({ createdAt: -1 }).lean();
      if (docs && docs.length > 0) {
        const mapped: ChatGroup[] = docs.map((d: any) => ({
          id: d._id.toString(),
          name: d.name,
          description: d.description || '',
          createdBy: d.createdBy,
          createdByName: d.createdByName || 'Member',
          admins: (d.admins && d.admins.length > 0) ? d.admins : [d.createdBy],
          members: d.members || [],
          avatar: d.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(d.name)}&background=047857&color=fff`,
          createdAt: d.createdAt?.toISOString?.() || new Date().toISOString(),
          updatedAt: d.updatedAt?.toISOString?.() || new Date().toISOString()
        }));
        persistentStore.setGroups(mapped);
        groupsCache = mapped;
        return mapped;
      }
    }
  } catch (err) {
    console.warn("MongoDB groups fetch failed, using Firebase fallback:", err);
  }

  const fbGroups = await fbGetChatGroups().catch(() => null);
  if (fbGroups && fbGroups.length > 0) {
    groupsCache = fbGroups;
    return fbGroups;
  }

  const stored = persistentStore.getGroups();
  if (stored && stored.length > 0) {
    return stored;
  }

  return groupsCache;
}

export async function createChatGroup(data: {
  name: string;
  description?: string;
  createdBy: string;
  createdByName?: string;
  members: string[];
  avatar?: string;
}): Promise<ChatGroup> {
  const membersList = Array.from(new Set([data.createdBy, ...(data.members || [])]));
  const adminsList = [data.createdBy];

  const newGroup: ChatGroup = {
    id: `grp-${Date.now()}`,
    name: data.name.trim(),
    description: (data.description || '').trim(),
    createdBy: data.createdBy,
    createdByName: data.createdByName || 'Team Member',
    admins: adminsList,
    members: membersList,
    avatar: data.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(data.name)}&background=047857&color=fff`,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };

  try {
    await connectToDatabase();
    if (Group) {
      const doc = await Group.create({
        name: newGroup.name,
        description: newGroup.description,
        createdBy: newGroup.createdBy,
        createdByName: newGroup.createdByName,
        admins: adminsList,
        members: membersList,
        avatar: newGroup.avatar
      });
      if (doc) newGroup.id = doc._id.toString();
    }
  } catch (err) {
    console.warn("Group save to DB failed, using memory:", err);
  }

  fbUpsertDoc(FB_COLLECTIONS.groups, newGroup.id, newGroup).catch(() => {});
  persistentStore.addGroup(newGroup);
  groupsCache.unshift(newGroup);
  return newGroup;
}

export async function updateChatGroup(
  groupId: string,
  data: { name?: string; description?: string; avatar?: string },
  requesterId: string
): Promise<ChatGroup | null> {
  const groups = await getAllChatGroups();
  const group = groups.find(g => g.id === groupId);
  if (!group) return null;

  const isSuper = requesterId === SUPER_ADMIN_EMAIL;
  const isAdmin = (group.admins || []).includes(requesterId) || group.createdBy === requesterId || isSuper;
  if (!isAdmin) {
    throw new Error("Unauthorized: Only group admins or owners can edit group settings.");
  }

  const updatedName = data.name !== undefined ? data.name.trim() : group.name;
  const updatedDesc = data.description !== undefined ? data.description.trim() : group.description;
  const updatedAvatar = data.avatar !== undefined ? data.avatar.trim() : group.avatar;

  try {
    await connectToDatabase();
    if (Group) {
      const isObjectId = groupId.match(/^[0-9a-fA-F]{24}$/);
      if (isObjectId) {
        await Group.findByIdAndUpdate(groupId, {
          $set: {
            name: updatedName,
            description: updatedDesc,
            avatar: updatedAvatar,
            updatedAt: new Date()
          }
        });
      }
    }
  } catch (err) {
    console.warn("MongoDB update group failed:", err);
  }

  const idx = groupsCache.findIndex(g => g.id === groupId);
  const updatedGroup: ChatGroup = {
    ...group,
    name: updatedName,
    description: updatedDesc,
    avatar: updatedAvatar,
    updatedAt: new Date().toISOString()
  };

  if (idx !== -1) {
    groupsCache[idx] = updatedGroup;
  } else {
    groupsCache.unshift(updatedGroup);
  }

  return updatedGroup;
}

export async function addMembersToGroup(
  groupId: string,
  memberIds: string[],
  requesterId: string
): Promise<ChatGroup | null> {
  const groups = await getAllChatGroups();
  const group = groups.find(g => g.id === groupId);
  if (!group) return null;

  const isSuper = requesterId === SUPER_ADMIN_EMAIL;
  const isAdmin = (group.admins || []).includes(requesterId) || group.createdBy === requesterId || isSuper;
  const isMember = group.members.includes(requesterId);

  if (!isAdmin && !isMember) {
    throw new Error("Unauthorized: You must be a member of this group to invite colleagues.");
  }

  const newMembers = Array.from(new Set([...group.members, ...memberIds]));

  try {
    await connectToDatabase();
    if (Group) {
      const isObjectId = groupId.match(/^[0-9a-fA-F]{24}$/);
      if (isObjectId) {
        await Group.findByIdAndUpdate(groupId, {
          $set: { members: newMembers, updatedAt: new Date() }
        });
      }
    }
  } catch (err) {
    console.warn("MongoDB add group members failed:", err);
  }

  const idx = groupsCache.findIndex(g => g.id === groupId);
  const updated: ChatGroup = { ...group, members: newMembers, updatedAt: new Date().toISOString() };
  if (idx !== -1) groupsCache[idx] = updated;

  return updated;
}

export async function removeMemberFromGroup(
  groupId: string,
  targetUserId: string,
  requesterId: string
): Promise<ChatGroup | null> {
  const groups = await getAllChatGroups();
  const group = groups.find(g => g.id === groupId);
  if (!group) return null;

  const isSuper = requesterId === SUPER_ADMIN_EMAIL;
  const isOwner = group.createdBy === requesterId || isSuper;
  const isAdmin = (group.admins || []).includes(requesterId) || isOwner;
  const isSelf = requesterId === targetUserId;

  if (!isAdmin && !isSelf) {
    throw new Error("Unauthorized: Only group admins can remove members.");
  }

  if (targetUserId === group.createdBy && !isSelf && !isSuper) {
    throw new Error("Cannot remove the creator/owner of the group.");
  }

  const updatedMembers = group.members.filter(id => id !== targetUserId);
  const updatedAdmins = (group.admins || []).filter(id => id !== targetUserId);

  try {
    await connectToDatabase();
    if (Group) {
      const isObjectId = groupId.match(/^[0-9a-fA-F]{24}$/);
      if (isObjectId) {
        await Group.findByIdAndUpdate(groupId, {
          $set: { members: updatedMembers, admins: updatedAdmins, updatedAt: new Date() }
        });
      }
    }
  } catch (err) {
    console.warn("MongoDB remove member failed:", err);
  }

  const idx = groupsCache.findIndex(g => g.id === groupId);
  const updated: ChatGroup = {
    ...group,
    members: updatedMembers,
    admins: updatedAdmins,
    updatedAt: new Date().toISOString()
  };
  if (idx !== -1) groupsCache[idx] = updated;

  return updated;
}

export async function toggleGroupAdmin(
  groupId: string,
  targetUserId: string,
  requesterId: string
): Promise<ChatGroup | null> {
  const groups = await getAllChatGroups();
  const group = groups.find(g => g.id === groupId);
  if (!group) return null;

  const isSuper = requesterId === SUPER_ADMIN_EMAIL;
  const isOwner = group.createdBy === requesterId || isSuper;

  if (!isOwner) {
    throw new Error("Unauthorized: Only the group owner can promote or demote group admins.");
  }

  let updatedAdmins = [...(group.admins || [group.createdBy])];
  if (updatedAdmins.includes(targetUserId)) {
    // Cannot demote owner
    if (targetUserId === group.createdBy) return group;
    updatedAdmins = updatedAdmins.filter(id => id !== targetUserId);
  } else {
    updatedAdmins.push(targetUserId);
  }

  try {
    await connectToDatabase();
    if (Group) {
      const isObjectId = groupId.match(/^[0-9a-fA-F]{24}$/);
      if (isObjectId) {
        await Group.findByIdAndUpdate(groupId, {
          $set: { admins: updatedAdmins, updatedAt: new Date() }
        });
      }
    }
  } catch (err) {
    console.warn("MongoDB toggle admin failed:", err);
  }

  const idx = groupsCache.findIndex(g => g.id === groupId);
  const updated: ChatGroup = {
    ...group,
    admins: updatedAdmins,
    updatedAt: new Date().toISOString()
  };
  if (idx !== -1) groupsCache[idx] = updated;

  return updated;
}

export async function deleteChatGroup(
  groupId: string,
  requesterId: string,
  requesterEmail?: string
): Promise<boolean> {
  const groups = await getAllChatGroups();
  const group = groups.find(g => g.id === groupId);
  if (!group) return false;

  const cleanReqEmail = (requesterEmail || '').toLowerCase().trim();
  const cleanReqId = (requesterId || '').toLowerCase().trim();

  // Find user to check role
  const allUsers = await getAllUsers();
  const reqUser = allUsers.find(u => 
    (cleanReqEmail && u.email.toLowerCase() === cleanReqEmail) ||
    (cleanReqId && (u.id.toLowerCase() === cleanReqId || u.email.toLowerCase() === cleanReqId))
  );

  const isSuper = cleanReqEmail === SUPER_ADMIN_EMAIL.toLowerCase() ||
                  cleanReqId === SUPER_ADMIN_EMAIL.toLowerCase() ||
                  reqUser?.role === 'super_admin' ||
                  reqUser?.role === 'admin';

  const isOwner = isSuper ||
                  group.createdBy === requesterId ||
                  (cleanReqEmail && group.createdBy.toLowerCase() === cleanReqEmail) ||
                  (reqUser && (group.createdBy === reqUser.id || group.createdBy.toLowerCase() === reqUser.email.toLowerCase()));

  if (!isOwner) {
    throw new Error("Unauthorized: Only the group owner or Super Admin can delete this group.");
  }

  try {
    await connectToDatabase();
    if (Group) {
      const isObjectId = groupId.match(/^[0-9a-fA-F]{24}$/);
      if (isObjectId) {
        await Group.findByIdAndDelete(groupId);
      } else {
        await Group.deleteOne({ _id: groupId });
      }
    }
    if (Message) {
      await Message.deleteMany({ groupId });
    }
  } catch (err) {
    console.warn("MongoDB delete group failed:", err);
  }

  groupsCache = groupsCache.filter(g => g.id !== groupId);
  messagesCache = messagesCache.filter(m => m.groupId !== groupId);

  return true;
}

// ==================== WEBRTC CALL SIGNALING SYSTEM ====================

export interface ActiveCallSession {
  callId: string;
  callerId: string;
  callerEmail?: string;
  callerName: string;
  callerAvatar?: string;
  receiverId: string;
  receiverEmail?: string;
  receiverName: string;
  receiverAvatar?: string;
  status: 'ringing' | 'accepted' | 'rejected' | 'ended';
  endedBy?: string;
  endedAt?: number;
  isGroup?: boolean;
  groupId?: string;
  groupName?: string;
  groupMemberIds?: string[];
  offer?: any;
  answer?: any;
  callerCandidates?: any[];
  receiverCandidates?: any[];
  createdAt: number;
  updatedAt: number;
}

const activeCallSessions: Map<string, ActiveCallSession> = new Map();
const ENDED_CALL_GRACE_MS = 18000; // Keep ended/rejected state briefly so peer sees hangup immediately
const RINGING_TIMEOUT_MS = 45000;

export async function initiateCallSession(data: {
  callerId: string;
  callerEmail?: string;
  callerName: string;
  callerAvatar?: string;
  receiverId: string;
  receiverEmail?: string;
  receiverName: string;
  receiverAvatar?: string;
  isGroup?: boolean;
  groupId?: string;
  groupName?: string;
  groupMemberIds?: string[];
  offer?: any;
}): Promise<ActiveCallSession> {
  const now = Date.now();
  const callId = `call-${now}-${Math.random().toString(36).slice(2, 6)}`;
  const callerLower = (data.callerId || '').toLowerCase();

  // Clean up any stale prior session initiated by this same caller
  for (const [oldId, oldSess] of activeCallSessions.entries()) {
    if ((oldSess.callerId || '').toLowerCase() === callerLower) {
      activeCallSessions.delete(oldId);
    }
  }

  const session: ActiveCallSession = {
    callId,
    callerId: data.callerId,
    callerEmail: data.callerEmail,
    callerName: data.callerName,
    callerAvatar: data.callerAvatar,
    receiverId: data.receiverId,
    receiverEmail: data.receiverEmail,
    receiverName: data.receiverName,
    receiverAvatar: data.receiverAvatar,
    status: 'ringing',
    isGroup: !!data.isGroup,
    groupId: data.groupId,
    groupName: data.groupName,
    groupMemberIds: data.groupMemberIds,
    offer: data.offer || null,
    callerCandidates: [],
    receiverCandidates: [],
    createdAt: now,
    updatedAt: now,
  };

  activeCallSessions.set(callId, session);

  try {
    await connectToDatabase();
    if (Setting) {
      await Setting.findOneAndUpdate(
        { key: `call_${callId}` },
        { key: `call_${callId}`, value: session },
        { upsert: true, new: true }
      );
    }
  } catch (e) {}

  runAfterResponse(() => markChanged('calls'));
  return session;
}

function isCallSessionExpired(session: ActiveCallSession, now: number): boolean {
  if (session.status === 'ended' || session.status === 'rejected') {
    const endTime = session.endedAt || session.updatedAt || session.createdAt;
    return now - endTime > ENDED_CALL_GRACE_MS;
  }
  if (session.status === 'ringing' && now - session.createdAt > RINGING_TIMEOUT_MS) {
    return true;
  }
  // Accepted calls older than 4 hours are stale
  if (now - session.updatedAt > 4 * 60 * 60 * 1000) {
    return true;
  }
  return false;
}

export async function getCallSessionForUser(
  userId: string,
  userEmail?: string,
  callId?: string
): Promise<ActiveCallSession | null> {
  const now = Date.now();

  // Fast O(1) lookup by specific callId (used during active call polling to catch 'ended'/'rejected' reliably!)
  if (callId) {
    const memSess = activeCallSessions.get(callId);
    if (memSess) {
      if (isCallSessionExpired(memSess, now)) {
        activeCallSessions.delete(callId);
      } else {
        try {
          // Also check MongoDB in case another Vercel instance updated/ended this call
          await connectToDatabase();
          if (Setting) {
            const doc = await Setting.findOne({ key: `call_${callId}` }).lean();
            if (doc && (doc as any).value) {
              const dbSess: ActiveCallSession = (doc as any).value;
              activeCallSessions.set(callId, dbSess);
              return dbSess;
            }
          }
        } catch (e) {}
        return memSess;
      }
    }

    try {
      await connectToDatabase();
      if (Setting) {
        const doc = await Setting.findOne({ key: `call_${callId}` }).lean();
        if (doc && (doc as any).value) {
          const val: ActiveCallSession = (doc as any).value;
          if (isCallSessionExpired(val, now)) {
            Setting.deleteOne({ key: `call_${callId}` }).catch(() => {});
            activeCallSessions.delete(callId);
            return null;
          }
          activeCallSessions.set(callId, val);
          return val;
        }
      }
    } catch (e) {}
    return null;
  }

  // Incoming call listener mode: check active call documents FIRST so idle polling does ZERO user/order scans!
  const ringingSessions: ActiveCallSession[] = [];
  let mongoQueried = false;
  try {
    await connectToDatabase();
    if (Setting) {
      mongoQueried = true;
      const docs = await Setting.find({ key: { $regex: '^call_' } }).lean();
      for (const d of docs) {
        const val: ActiveCallSession = (d as any).value;
        if (!val) continue;
        if (isCallSessionExpired(val, now)) {
          Setting.deleteOne({ _id: (d as any)._id }).catch(() => {});
          activeCallSessions.delete(val.callId);
          continue;
        }
        activeCallSessions.set(val.callId, val);
        if (val.status === 'ringing') {
          ringingSessions.push(val);
        }
      }
    }
  } catch (e) {}

  if (!mongoQueried) {
    for (const [id, session] of activeCallSessions.entries()) {
      if (isCallSessionExpired(session, now)) {
        activeCallSessions.delete(id);
        continue;
      }
      if (session.status === 'ringing') {
        ringingSessions.push(session);
      }
    }
  }

  if (ringingSessions.length === 0) {
    return null;
  }

  // Only when a call is actively ringing do we resolve the user's aliases via a single projection-only lookup
  const idSet = new Set<string>();
  if (userId) idSet.add(userId.toLowerCase());
  if (userEmail) idSet.add(userEmail.toLowerCase());

  const cachedMatch = usersCache.find(u =>
    (userId && (u.id === userId || u.email?.toLowerCase() === userId.toLowerCase())) ||
    (userEmail && (u.email?.toLowerCase() === userEmail.toLowerCase() || u.id === userEmail))
  );
  if (cachedMatch) {
    if (cachedMatch.id) idSet.add(cachedMatch.id.toLowerCase());
    if (cachedMatch.email) idSet.add(cachedMatch.email.toLowerCase());
  } else if (User && (userId || userEmail)) {
    try {
      const orConds: any[] = [];
      if (userId) {
        orConds.push({ uid: userId });
        if (/^[0-9a-fA-F]{24}$/.test(userId)) orConds.push({ _id: userId });
        if (userId.includes('@')) orConds.push({ email: userId.toLowerCase() });
      }
      if (userEmail) {
        orConds.push({ email: userEmail.toLowerCase() });
      }
      if (orConds.length > 0) {
        const uDoc: any = await User.findOne({ $or: orConds }).select('_id uid email').lean();
        if (uDoc) {
          if (uDoc._id) idSet.add(uDoc._id.toString().toLowerCase());
          if (uDoc.uid) idSet.add(String(uDoc.uid).toLowerCase());
          if (uDoc.email) idSet.add(String(uDoc.email).toLowerCase());
        }
      }
    } catch {}
  }

  const matchesId = (id?: string) => (id ? idSet.has(id.toLowerCase()) : false);
  const matchesIncomingSession = (session: ActiveCallSession): boolean => {
    if (session.status !== 'ringing') return false;
    const isCaller = matchesId(session.callerId) || matchesId(session.callerEmail);
    if (isCaller) return false;
    if (matchesId(session.receiverId) || matchesId(session.receiverEmail)) return true;
    if (session.isGroup && Array.isArray(session.groupMemberIds)) {
      return session.groupMemberIds.some(mid => matchesId(mid));
    }
    return false;
  };

  let latestMatch: ActiveCallSession | null = null;
  for (const val of ringingSessions) {
    if (matchesIncomingSession(val)) {
      if (!latestMatch || val.createdAt > latestMatch.createdAt) {
        latestMatch = val;
      }
    }
  }
  return latestMatch;
}

export async function updateCallSignal(callId: string, updates: {
  status?: 'ringing' | 'accepted' | 'rejected' | 'ended';
  offer?: any;
  answer?: any;
  iceCandidate?: any;
  iceCandidates?: any[];
  senderId?: string;
  senderEmail?: string;
  endedBy?: string;
}): Promise<ActiveCallSession | null> {
  let session = activeCallSessions.get(callId);
  try {
    await connectToDatabase();
    if (Setting) {
      const doc = await Setting.findOne({ key: `call_${callId}` }).lean();
      if (doc && (doc as any).value) {
        session = (doc as any).value;
      }
    }
  } catch (e) {}

  if (!session) return null;

  const now = Date.now();
  const setFields: Record<string, any> = { 'value.updatedAt': now };
  const pushFields: Record<string, any> = {};

  if (updates.status) {
    session.status = updates.status;
    setFields['value.status'] = updates.status;
    if (updates.status === 'ended' || updates.status === 'rejected') {
      session.endedAt = now;
      session.endedBy = updates.endedBy || updates.senderId;
      setFields['value.endedAt'] = now;
      if (session.endedBy) setFields['value.endedBy'] = session.endedBy;
    }
  }
  if (updates.offer) {
    session.offer = updates.offer;
    setFields['value.offer'] = updates.offer;
  }
  if (updates.answer) {
    session.answer = updates.answer;
    setFields['value.answer'] = updates.answer;
  }

  const incomingBatch = [
    ...(Array.isArray(updates.iceCandidates) ? updates.iceCandidates : []),
    ...(updates.iceCandidate ? [updates.iceCandidate] : []),
  ];

  if (incomingBatch.length > 0 && (updates.senderId || updates.senderEmail)) {
    const sId = (updates.senderId || '').toLowerCase();
    const sEmail = (updates.senderEmail || '').toLowerCase();
    const cId = (session.callerId || '').toLowerCase();
    const cEmail = (session.callerEmail || '').toLowerCase();

    const isFromCaller = Boolean(
      (sId && (sId === cId || sId === cEmail)) ||
      (sEmail && (sEmail === cId || sEmail === cEmail))
    );

    if (isFromCaller) {
      session.callerCandidates = [...(session.callerCandidates || []), ...incomingBatch];
      pushFields['value.callerCandidates'] = { $each: incomingBatch };
    } else {
      session.receiverCandidates = [...(session.receiverCandidates || []), ...incomingBatch];
      pushFields['value.receiverCandidates'] = { $each: incomingBatch };
    }
  }

  session.updatedAt = now;
  activeCallSessions.set(callId, session);

  try {
    await connectToDatabase();
    if (Setting) {
      const updateOp: any = { $set: setFields };
      if (Object.keys(pushFields).length > 0) {
        updateOp.$push = pushFields;
      }
      // A late 'accepted'/'ringing' must never revive a call that already ended or was rejected
      const filter: any = { key: `call_${callId}` };
      const guarded = updates.status === 'accepted' || updates.status === 'ringing';
      if (guarded) filter['value.status'] = { $nin: ['ended', 'rejected'] };
      let updatedDoc: any = await Setting.findOneAndUpdate(filter, updateOp, { new: true }).lean();
      if (!updatedDoc && guarded) {
        updatedDoc = await Setting.findOne({ key: `call_${callId}` }).lean();
      }
      if (updatedDoc && (updatedDoc as any).value) {
        session = (updatedDoc as any).value;
        activeCallSessions.set(callId, session!);
      }
    }
  } catch (e) {}

  if (updates.status) {
    runAfterResponse(() => markChanged('calls'));
  }

  return session;
}

export async function endCallSession(callId: string, endedBy?: string): Promise<boolean> {
  // Mark as ended (retained briefly via ENDED_CALL_GRACE_MS so peer polling sees status === 'ended')
  await updateCallSignal(callId, { status: 'ended', endedBy });
  return true;
}

// ==================== PASSWORD RESET & OTP SYSTEM ====================

export async function createPasswordResetRequest(email: string): Promise<PasswordResetRequest> {
  const cleanEmail = email.toLowerCase().trim();
  const allUsers = await getAllUsers();
  const user = allUsers.find(u => u.email.toLowerCase() === cleanEmail);
  if (!user) {
    throw new Error('No registered account found with this email address.');
  }

  // Generate a secure 6-digit verification OTP code
  const code = Math.floor(100000 + Math.random() * 900000).toString();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 30 * 60 * 1000); // 30 minutes validity

  const newRequest: PasswordResetRequest = {
    id: `reset-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    email: cleanEmail,
    userName: user.name,
    code,
    createdAt: now.toISOString(),
    expiresAt: expiresAt.toISOString(),
    status: 'pending',
  };

  try {
    await connectToDatabase();
    if (PasswordReset) {
      // Invalidate existing pending requests for this email
      await PasswordReset.updateMany(
        { email: cleanEmail, status: 'pending' },
        { $set: { status: 'cancelled' } }
      );

      const doc = await PasswordReset.create({
        email: cleanEmail,
        userName: user.name,
        code,
        status: 'pending',
        expiresAt,
      });
      if (doc) newRequest.id = doc._id.toString();
    }
  } catch (err) {
    console.warn("MongoDB save reset request failed, using memory:", err);
  }

  fbUpsertDoc(FB_COLLECTIONS.passwordResets, newRequest.id, newRequest).catch(() => {});

  // Invalidate previous pending in memory cache
  resetRequestsCache = resetRequestsCache.map(r => 
    r.email === cleanEmail && r.status === 'pending' ? { ...r, status: 'cancelled' } : r
  );
  resetRequestsCache.unshift(newRequest);

  return newRequest;
}

export async function getActivePasswordResetRequests(): Promise<PasswordResetRequest[]> {
  const now = new Date();

  try {
    await connectToDatabase();
    if (PasswordReset) {
      const docs = await PasswordReset.find({
        status: 'pending',
        expiresAt: { $gt: now },
      }).sort({ createdAt: -1 }).lean();

      if (docs && docs.length > 0) {
        return docs.map((d: any) => ({
          id: d._id.toString(),
          email: d.email,
          userName: d.userName,
          code: d.code,
          createdAt: d.createdAt?.toISOString?.() || new Date().toISOString(),
          expiresAt: d.expiresAt?.toISOString?.() || new Date(Date.now() + 1800000).toISOString(),
          status: d.status,
        }));
      }
    }
  } catch (err) {
    console.warn("MongoDB get reset requests failed, trying Firebase fallback:", err);
  }

  const fbResets = await fbGetActiveResetRequests().catch(() => null);
  if (fbResets) {
    return fbResets.filter(r => r.status === 'pending' && new Date(r.expiresAt) > now);
  }

  return resetRequestsCache.filter(r => r.status === 'pending' && new Date(r.expiresAt) > now);
}

export async function verifyAndResetPassword(
  email: string,
  code: string,
  newPassword: string
): Promise<{ success: boolean; message: string }> {
  const cleanEmail = email.toLowerCase().trim();
  const cleanCode = code.trim();

  if (newPassword.length < 6) {
    throw new Error('New password must be at least 6 characters long.');
  }

  const now = new Date();
  let matchedRequest: PasswordResetRequest | null = null;

  try {
    await connectToDatabase();
    if (PasswordReset) {
      const doc = await PasswordReset.findOne({
        email: cleanEmail,
        code: cleanCode,
        status: 'pending',
        expiresAt: { $gt: now },
      });

      if (doc) {
        matchedRequest = {
          id: doc._id.toString(),
          email: doc.email,
          userName: doc.userName,
          code: doc.code,
          createdAt: doc.createdAt?.toISOString?.() || new Date().toISOString(),
          expiresAt: doc.expiresAt?.toISOString?.() || new Date().toISOString(),
          status: doc.status,
        };
        doc.status = 'used';
        await doc.save();
      }
    }
  } catch (err) {
    console.warn("MongoDB verify reset failed, checking memory:", err);
  }

  if (!matchedRequest) {
    const fbResets = (await fbGetActiveResetRequests().catch(() => null)) || [];
    const fbMatch = fbResets.find(
      r => r.email === cleanEmail && r.code === cleanCode && r.status === 'pending' && new Date(r.expiresAt) > now
    );
    if (fbMatch) {
      fbUpsertDoc(FB_COLLECTIONS.passwordResets, fbMatch.id, { status: 'used' }).catch(() => {});
      matchedRequest = { ...fbMatch, status: 'used' };
    }
  }

  if (!matchedRequest) {
    const memReq = resetRequestsCache.find(
      r => r.email === cleanEmail && r.code === cleanCode && r.status === 'pending' && new Date(r.expiresAt) > now
    );
    if (!memReq) {
      throw new Error('Invalid or expired verification code. Please check with your Admin.');
    }
    memReq.status = 'used';
    matchedRequest = memReq;
  }

  // Update password in Firebase Auth via Admin SDK
  if (adminAuth) {
    try {
      const userRecord = await adminAuth.getUserByEmail(cleanEmail);
      await adminAuth.updateUser(userRecord.uid, { password: newPassword });
    } catch (fbErr: any) {
      console.error("Firebase admin password update failed:", fbErr);
      throw new Error(fbErr.message || 'Failed to update password in Firebase Auth.');
    }
  } else {
    throw new Error('Firebase Admin Auth is not available.');
  }

  return { success: true, message: 'Password has been successfully reset. You can now login.' };
}

export async function cancelPasswordResetRequest(requestId: string): Promise<boolean> {
  try {
    await connectToDatabase();
    if (PasswordReset) {
      const isObjectId = requestId.match(/^[0-9a-fA-F]{24}$/);
      if (isObjectId) {
        await PasswordReset.findByIdAndUpdate(requestId, { $set: { status: 'cancelled' } });
      }
    }
  } catch (err) {
    console.warn("MongoDB cancel reset failed:", err);
  }

  const idx = resetRequestsCache.findIndex(r => r.id === requestId);
  if (idx !== -1) {
    resetRequestsCache[idx].status = 'cancelled';
  }
  return true;
}

// ==========================================
// DAILY DUTY ROTATION MANAGEMENT
// ==========================================
let dailyDutiesCache: DailyDutyAssignment[] = [];

export async function getAllDailyDuties(): Promise<DailyDutyAssignment[]> {
  try {
    const conn = await connectToDatabase();
    if (!conn) throw new DatabaseUnavailableError();
    if (DutyAssignment) {
      const docs = await DutyAssignment.find({}).sort({ date: -1 }).lean();
      const mapped: DailyDutyAssignment[] = (docs as any[]).map(d => ({
        id: d._id?.toString() || `duty_${d.date}`,
        date: d.date,
        assignedUserId: d.assignedUserId,
        assignedUserName: d.assignedUserName,
        assignedUserEmail: d.assignedUserEmail,
        assignedUserAvatar: d.assignedUserAvatar,
        assignedUserPhone: d.assignedUserPhone,
        assignedByUserId: d.assignedByUserId,
        assignedByName: d.assignedByName,
        instructions: d.instructions,
        status: d.status || 'assigned',
        tasks: d.tasks || [],
        acknowledged: Boolean(d.acknowledged),
        createdAt: d.createdAt?.toISOString?.() || new Date().toISOString(),
        updatedAt: d.updatedAt?.toISOString?.() || new Date().toISOString(),
      }));
      dailyDutiesCache = mapped;
      mirrorDutiesSnapshot(mapped).catch(() => {});
      return mapped;
    }
  } catch (err: any) {
    console.warn('MongoDB getAllDailyDuties failed, trying Firebase fallback:', err?.message || err);
    const fbDuties = await fbGetAllDailyDuties().catch(() => null);
    if (fbDuties !== null) {
      dailyDutiesCache = fbDuties;
      return fbDuties;
    }
    if (dailyDutiesCache.length > 0) return dailyDutiesCache;
    return [];
  }
  return dailyDutiesCache;
}

export async function getDailyDutyForDate(dateStr: string): Promise<DailyDutyAssignment | null> {
  const cleanDate = dateStr.trim();
  try {
    const conn = await connectToDatabase();
    if (conn && DutyAssignment) {
      const doc = await DutyAssignment.findOne({ date: cleanDate }).lean();
      if (doc) {
        const d: any = doc;
        return {
          id: d._id?.toString() || `duty_${d.date}`,
          date: d.date,
          assignedUserId: d.assignedUserId,
          assignedUserName: d.assignedUserName,
          assignedUserEmail: d.assignedUserEmail,
          assignedUserAvatar: d.assignedUserAvatar,
          assignedUserPhone: d.assignedUserPhone,
          assignedByUserId: d.assignedByUserId,
          assignedByName: d.assignedByName,
          instructions: d.instructions,
          status: d.status || 'assigned',
          tasks: d.tasks || [],
          acknowledged: Boolean(d.acknowledged),
          createdAt: d.createdAt?.toISOString?.() || new Date().toISOString(),
          updatedAt: d.updatedAt?.toISOString?.() || new Date().toISOString(),
        };
      }
      return null;
    }
  } catch (err) {
    console.warn("MongoDB getDailyDutyForDate error, trying Firebase fallback:", err);
  }
  const fbDuties = await fbGetAllDailyDuties().catch(() => null);
  if (fbDuties) {
    return fbDuties.find(d => d.date === cleanDate) || null;
  }
  return dailyDutiesCache.find(d => d.date === cleanDate) || null;
}

export async function assignDailyDuty(dutyData: {
  date: string;
  assignedUserId: string;
  assignedUserName: string;
  assignedUserEmail: string;
  assignedUserAvatar?: string;
  assignedUserPhone?: string;
  assignedByUserId?: string;
  assignedByName?: string;
  instructions?: string;
  tasks?: string[];
}): Promise<DailyDutyAssignment> {
  const cleanDate = dutyData.date.trim();
  const now = new Date();
  let saved: any = null;

  try {
    await connectToDatabase();
    if (DutyAssignment) {
      saved = await DutyAssignment.findOneAndUpdate(
        { date: cleanDate },
        {
          $set: {
            ...dutyData,
            date: cleanDate,
            status: 'in_progress', // auto-accepted on assignment
            acknowledged: true,
            updatedAt: now,
          },
          $setOnInsert: { createdAt: now }
        },
        { upsert: true, new: true }
      );
    }
  } catch (err) {
    console.warn("MongoDB assignDailyDuty error, falling back to cache:", err);
  }

  const assignment: DailyDutyAssignment = {
    id: saved?._id?.toString() || `duty_${cleanDate}`,
    date: cleanDate,
    assignedUserId: dutyData.assignedUserId,
    assignedUserName: dutyData.assignedUserName,
    assignedUserEmail: dutyData.assignedUserEmail,
    assignedUserAvatar: dutyData.assignedUserAvatar,
    assignedUserPhone: dutyData.assignedUserPhone,
    assignedByUserId: dutyData.assignedByUserId,
    assignedByName: dutyData.assignedByName || 'Admin',
    instructions: dutyData.instructions || 'Collect money, purchase snacks/refreshments, and deliver on time.',
    status: 'in_progress',
    tasks: dutyData.tasks || [
      'Collect Catering Cash / Payments',
      'Purchase Fresh Snacks / Refreshments',
      'Deliver & Distribute to Members'
    ],
    acknowledged: true,
    createdAt: saved?.createdAt?.toISOString?.() || now.toISOString(),
    updatedAt: now.toISOString(),
  };

  if (saved) {
    runAfterResponse(() => fbUpsertDoc(FB_COLLECTIONS.duties, assignment.date, assignment));
  } else {
    const fbOk = await fbUpsertDoc(FB_COLLECTIONS.duties, assignment.date, assignment).catch(() => false);
    if (!fbOk) {
      throw new DatabaseUnavailableError();
    }
  }

  const idx = dailyDutiesCache.findIndex(d => d.date === cleanDate);
  if (idx !== -1) {
    dailyDutiesCache[idx] = assignment;
  } else {
    dailyDutiesCache.unshift(assignment);
  }

  return assignment;
}

/**
 * Creates the duty for a date ONLY if nobody holds it yet (atomic insert on the unique date index).
 * Used when a member accepts a roster suggestion: two people accepting at once can never both win,
 * and an admin's existing assignment is never overwritten. Returns null when the date is already taken.
 */
export async function claimDailyDutyIfOpen(dutyData: {
  date: string;
  assignedUserId: string;
  assignedUserName: string;
  assignedUserEmail: string;
  assignedUserAvatar?: string;
  assignedUserPhone?: string;
  assignedByUserId?: string;
  assignedByName?: string;
}): Promise<DailyDutyAssignment | null> {
  const cleanDate = dutyData.date.trim();
  const conn = await connectToDatabase();
  if (!conn || !DutyAssignment) throw new DatabaseUnavailableError();

  const now = new Date();
  let saved: any = null;
  try {
    saved = await DutyAssignment.create({
      ...dutyData,
      date: cleanDate,
      assignedUserEmail: dutyData.assignedUserEmail.toLowerCase().trim(),
      status: 'in_progress',
      acknowledged: true,
    });
  } catch (err: any) {
    if (err?.code === 11000) return null; // someone else holds this date
    throw err;
  }

  const assignment: DailyDutyAssignment = {
    id: saved._id?.toString() || `duty_${cleanDate}`,
    date: cleanDate,
    assignedUserId: saved.assignedUserId,
    assignedUserName: saved.assignedUserName,
    assignedUserEmail: saved.assignedUserEmail,
    assignedUserAvatar: saved.assignedUserAvatar,
    assignedUserPhone: saved.assignedUserPhone,
    assignedByUserId: saved.assignedByUserId,
    assignedByName: saved.assignedByName,
    instructions: saved.instructions,
    status: 'in_progress',
    tasks: saved.tasks || [],
    acknowledged: true,
    createdAt: saved.createdAt?.toISOString?.() || now.toISOString(),
    updatedAt: saved.updatedAt?.toISOString?.() || now.toISOString(),
  };
  runAfterResponse(() => fbUpsertDoc(FB_COLLECTIONS.duties, assignment.date, assignment));
  const idx = dailyDutiesCache.findIndex(d => d.date === cleanDate);
  if (idx !== -1) dailyDutiesCache[idx] = assignment;
  else dailyDutiesCache.unshift(assignment);
  return assignment;
}

export async function updateDailyDutyStatus(
  dutyIdOrDate: string,
  status?: 'assigned' | 'in_progress' | 'completed',
  acknowledged?: boolean
): Promise<DailyDutyAssignment | null> {
  const now = new Date();
  const updateFields: any = { updatedAt: now };
  if (status) updateFields.status = status;
  if (acknowledged !== undefined) updateFields.acknowledged = acknowledged;

  try {
    await connectToDatabase();
    if (DutyAssignment) {
      const isObjectId = dutyIdOrDate.match(/^[0-9a-fA-F]{24}$/);
      const query = isObjectId ? { _id: dutyIdOrDate } : { date: dutyIdOrDate };
      const updated = await DutyAssignment.findOneAndUpdate(query, { $set: updateFields }, { new: true });
      if (updated) {
        const d: any = updated;
        const res: DailyDutyAssignment = {
          id: d._id?.toString() || `duty_${d.date}`,
          date: d.date,
          assignedUserId: d.assignedUserId,
          assignedUserName: d.assignedUserName,
          assignedUserEmail: d.assignedUserEmail,
          assignedUserAvatar: d.assignedUserAvatar,
          assignedUserPhone: d.assignedUserPhone,
          assignedByUserId: d.assignedByUserId,
          assignedByName: d.assignedByName,
          instructions: d.instructions,
          status: d.status,
          tasks: d.tasks || [],
          acknowledged: Boolean(d.acknowledged),
          createdAt: d.createdAt?.toISOString?.() || now.toISOString(),
          updatedAt: d.updatedAt?.toISOString?.() || now.toISOString(),
        };
        const idx = dailyDutiesCache.findIndex(x => x.id === res.id || x.date === res.date);
        if (idx !== -1) dailyDutiesCache[idx] = res;
        return res;
      }
    }
  } catch (err) {
    console.warn("MongoDB updateDailyDutyStatus error:", err);
  }

  const idx = dailyDutiesCache.findIndex(d => d.id === dutyIdOrDate || d.date === dutyIdOrDate);
  if (idx !== -1) {
    if (status) dailyDutiesCache[idx].status = status;
    if (acknowledged !== undefined) (dailyDutiesCache[idx] as any).acknowledged = acknowledged;
    dailyDutiesCache[idx].updatedAt = now.toISOString();
    return dailyDutiesCache[idx];
  }
  return null;
}

/**
 * Changes who is on duty for an existing roster entry (same date, status and instructions kept).
 * Returns the previous and the updated assignment, or null if the entry does not exist.
 */
export async function reassignDailyDuty(
  dutyIdOrDate: string,
  member: {
    assignedUserId: string;
    assignedUserName: string;
    assignedUserEmail: string;
    assignedUserAvatar?: string;
    assignedUserPhone?: string;
    assignedByUserId?: string;
    assignedByName?: string;
  }
): Promise<{ previous: DailyDutyAssignment; updated: DailyDutyAssignment } | null> {
  const all = await getAllDailyDuties();
  const previous = all.find(d => d.id === dutyIdOrDate || d.date === dutyIdOrDate);
  if (!previous) return null;

  const now = new Date();
  const fields = {
    assignedUserId: member.assignedUserId,
    assignedUserName: member.assignedUserName,
    assignedUserEmail: member.assignedUserEmail,
    assignedUserAvatar: member.assignedUserAvatar || '',
    assignedUserPhone: member.assignedUserPhone || '',
    ...(member.assignedByUserId ? { assignedByUserId: member.assignedByUserId } : {}),
    ...(member.assignedByName ? { assignedByName: member.assignedByName } : {}),
    acknowledged: true,
    updatedAt: now,
  };

  try {
    await connectToDatabase();
    if (DutyAssignment) {
      const doc = await DutyAssignment.findOneAndUpdate({ date: previous.date }, { $set: fields }, { new: true });
      if (!doc) return null;
    }
  } catch (err) {
    console.warn('MongoDB reassignDailyDuty error, updating cache only:', err);
  }

  const updated: DailyDutyAssignment = { ...previous, ...fields, updatedAt: now.toISOString() };
  const idx = dailyDutiesCache.findIndex(d => d.date === previous.date);
  if (idx !== -1) dailyDutiesCache[idx] = updated;
  return { previous, updated };
}

export async function deleteDailyDuty(dutyIdOrDate: string): Promise<boolean> {
  let mongoReachable = false;
  let deletedCount = 0;

  try {
    const db = await connectToDatabase();
    if (db && DutyAssignment) {
      mongoReachable = true;
      const isObjectId = dutyIdOrDate.match(/^[0-9a-fA-F]{24}$/);
      const query = isObjectId ? { _id: dutyIdOrDate } : { date: dutyIdOrDate };
      const res = await DutyAssignment.deleteOne(query);
      deletedCount = Number(res?.deletedCount) || 0;
    }
  } catch (err) {
    mongoReachable = false;
    console.warn("MongoDB deleteDailyDuty error:", err);
  }

  const target = dailyDutiesCache.find(d => d.id === dutyIdOrDate || d.date === dutyIdOrDate);
  const fbKey = target?.date || dutyIdOrDate;

  if (mongoReachable) {
    dailyDutiesCache = dailyDutiesCache.filter(d => d.id !== dutyIdOrDate && d.date !== dutyIdOrDate);
    runAfterResponse(() => fbDeleteDoc(FB_COLLECTIONS.duties, fbKey));
    return deletedCount > 0;
  }

  const fbOk = await fbDeleteDoc(FB_COLLECTIONS.duties, fbKey).catch(() => false);
  if (!fbOk) {
    throw new DatabaseUnavailableError();
  }
  dailyDutiesCache = dailyDutiesCache.filter(d => d.id !== dutyIdOrDate && d.date !== dutyIdOrDate);
  return true;
}

// ==========================================
// USER ACTIVITY & AUDIT LOGS
// ==========================================
const auditLogsCache: UserAuditLog[] = [];

export async function recordAuditLog(log: Omit<UserAuditLog, 'id'>): Promise<UserAuditLog> {
  const now = new Date();
  const rawAvatar = typeof log.userAvatar === 'string' ? log.userAvatar : '';
  const entry: UserAuditLog = {
    id: `log_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    ...log,
    userAvatar: rawAvatar.startsWith('data:') ? '' : rawAvatar,
    timestamp: log.timestamp || now.toISOString(),
  };

  try {
    await connectToDatabase();
    if (AuditLog) {
      const doc = await AuditLog.create({
        userId: entry.userId,
        userName: entry.userName,
        userEmail: entry.userEmail,
        userAvatar: entry.userAvatar,
        userRole: entry.userRole,
        path: entry.path,
        pageTitle: entry.pageTitle,
        action: entry.action,
        details: entry.details,
        device: entry.device,
        timestamp: new Date(entry.timestamp),
      });
      if (doc) {
        entry.id = doc._id.toString();
      }
    }
  } catch (err) {
    // resilient in-memory fallback
  }

  auditLogsCache.unshift(entry);
  if (auditLogsCache.length > 500) {
    auditLogsCache.pop();
  }

  return entry;
}

export async function getAuditLogs(filters?: {
  limit?: number;
  userId?: string;
  userEmail?: string;
  path?: string;
  action?: string;
  startDate?: string;
  endDate?: string;
}): Promise<UserAuditLog[]> {
  const limit = Math.min(filters?.limit || 100, 500);

  try {
    await connectToDatabase();
    if (AuditLog) {
      const q: any = {};
      if (filters?.userEmail) {
        q.userEmail = { $regex: new RegExp(filters.userEmail.trim(), 'i') };
      }
      if (filters?.path && filters.path !== 'all') {
        q.path = filters.path;
      }
      if (filters?.action && filters.action !== 'all') {
        q.action = filters.action;
      }
      if (filters?.startDate || filters?.endDate) {
        q.timestamp = {};
        if (filters.startDate) q.timestamp.$gte = new Date(filters.startDate);
        if (filters.endDate) q.timestamp.$lte = new Date(filters.endDate);
      }

      const docs = await AuditLog.find(q).sort({ timestamp: -1 }).limit(limit).lean();
      return (docs as any[]).map(d => ({
        id: d._id.toString(),
        userId: d.userId,
        userName: d.userName,
        userEmail: d.userEmail,
        userAvatar: d.userAvatar,
        userRole: d.userRole,
        path: d.path,
        pageTitle: d.pageTitle,
        action: d.action,
        details: d.details,
        device: d.device,
        timestamp: d.timestamp?.toISOString?.() || d.createdAt?.toISOString?.() || new Date().toISOString(),
      }));
    }
  } catch (err) {
    console.warn("MongoDB getAuditLogs error, using cache:", err);
  }

  let result = [...auditLogsCache];
  if (filters?.userEmail) {
    const s = filters.userEmail.toLowerCase();
    result = result.filter(l => l.userEmail.toLowerCase().includes(s));
  }
  if (filters?.path && filters.path !== 'all') {
    result = result.filter(l => l.path === filters.path);
  }
  if (filters?.action && filters.action !== 'all') {
    result = result.filter(l => l.action === filters.action);
  }
  return result.slice(0, limit);
}

export async function clearAuditLogs(): Promise<boolean> {
  const conn = await connectToDatabase();
  if (!conn || !AuditLog) {
    throw new DatabaseUnavailableError();
  }
  await AuditLog.deleteMany({});
  auditLogsCache.length = 0;
  return true;
}

/**
 * Full bi-directional cloud synchronization helper:
 * 1) Reconciles any Firebase Firestore fallback changes back into MongoDB if MongoDB recovered.
 * 2) Mirrors current MongoDB collections (orders, users, menu, duties, settings) into Firebase Firestore.
 */
export async function syncAllMongoToFirebase(): Promise<{
  success: boolean;
  ordersSynced: number;
  usersSynced: number;
  menuSynced: number;
  dutiesSynced: number;
  settingsSynced: number;
  reconciledToMongo: number;
  error?: string;
}> {
  resetFirebaseDbCircuitBreaker();
  let ordersSynced = 0;
  let usersSynced = 0;
  let menuSynced = 0;
  let dutiesSynced = 0;
  let settingsSynced = 0;
  let reconciledToMongo = 0;

  try {
    const db = await connectToDatabase();

    // 1. Reconcile any records written during Firebase fallback back into MongoDB
    if (db) {
      const fbOrders = (await fbGetCollection<any>(FB_COLLECTIONS.orders).catch(() => null)) || [];
      for (const fo of fbOrders) {
        if (fo?._pendingMongoSync && fo?.orderNumber && Order) {
          const exists = await Order.findOne({ orderNumber: fo.orderNumber }).lean().catch(() => null);
          if (!exists) {
            await Order.create({
              ...fo,
              _id: undefined,
              orderDate: fo.orderDate ? new Date(fo.orderDate) : new Date(),
              dateString: fo.dateString || bdDateStringOf(new Date(fo.orderDate || Date.now())),
            }).catch(() => {});
            reconciledToMongo++;
          }
          fbUpsertDoc(FB_COLLECTIONS.orders, fo._id || fo.orderNumber, { _pendingMongoSync: false }).catch(() => {});
        }
      }
    }

    // 2. Mirror MongoDB -> Firebase Firestore
    invalidateOrdersCache();
    invalidateUsersCache();
    invalidateMenuCache();

    const [orders, users, menu, duties] = await Promise.all([
      getAllOrders(),
      getAllUsers(),
      getAllMenuItems(),
      getAllDailyDuties(),
    ]);

    ordersSynced = await fbBatchUpsert(
      FB_COLLECTIONS.orders,
      orders.map((o) => ({ id: o._id || o.orderNumber, data: { ...o, _pendingMongoSync: false } }))
    );
    usersSynced = await fbBatchUpsert(
      FB_COLLECTIONS.users,
      users.map((u) => ({ id: u.email.toLowerCase().trim(), data: { ...u, _pendingMongoSync: false } }))
    );
    menuSynced = await fbBatchUpsert(
      FB_COLLECTIONS.menu,
      menu.map((m) => ({ id: m._id || m.name, data: { ...m, _pendingMongoSync: false } }))
    );
    dutiesSynced = await fbBatchUpsert(
      FB_COLLECTIONS.duties,
      duties.map((d) => ({ id: d.date || d.id, data: { ...d, _pendingMongoSync: false } }))
    );

    if (db && Setting) {
      const settingKeys = ['order_control', 'route_permissions', 'telegram_settings', 'live_sync_versions'];
      for (const k of settingKeys) {
        const doc: any = await Setting.findOne({ key: k }).lean().catch(() => null);
        if (doc?.value !== undefined) {
          const ok = await fbSetSetting(k, doc.value);
          if (ok) settingsSynced++;
        }
      }
    }

    return {
      success: ordersSynced > 0 || usersSynced > 0 || settingsSynced > 0,
      ordersSynced,
      usersSynced,
      menuSynced,
      dutiesSynced,
      settingsSynced,
      reconciledToMongo,
    };
  } catch (err: any) {
    return {
      success: false,
      ordersSynced,
      usersSynced,
      menuSynced,
      dutiesSynced,
      settingsSynced,
      reconciledToMongo,
      error: err?.message || 'Failed to sync to Firebase Firestore',
    };
  }
}
