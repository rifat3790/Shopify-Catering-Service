'use client';

import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  auth,
  googleProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signInWithCredential,
  GoogleAuthProvider,
  getRedirectAuth,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  updateProfile,
  type User,
} from '@/lib/firebase';
import { UserRole, SUPER_ADMIN_EMAIL } from '@/lib/types';
import { clearClientCache } from '@/lib/clientCache';
import { useLiveRefresh } from '@/lib/liveSync';

// Attach the signed-in user's Firebase ID token to every same-origin /api request,
// so the server can verify who is calling (roles are checked server-side).
if (typeof window !== 'undefined' && !(window as any).__apiAuthFetchInstalled) {
  (window as any).__apiAuthFetchInstalled = true;
  const originalFetch = window.fetch.bind(window);
  const isApiUrl = (url: string) => {
    try {
      const u = new URL(url, window.location.href);
      return u.origin === window.location.origin && u.pathname.startsWith('/api/') && !u.pathname.startsWith('/api/sync');
    } catch {
      return url.startsWith('/api/') && !url.startsWith('/api/sync');
    }
  };
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    try {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (isApiUrl(url)) {
        if (!auth.currentUser && typeof (auth as any).authStateReady === 'function') {
          await Promise.race([(auth as any).authStateReady(), new Promise((r) => setTimeout(r, 2000))]);
        }
        const current = auth.currentUser;
        if (current) {
          const token = await Promise.race([
            current.getIdToken(),
            new Promise<string>((_, rej) => setTimeout(() => rej(new Error('token_timeout')), 4000)),
          ]);
          const headers = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined));
          if (!headers.has('Authorization')) headers.set('Authorization', `Bearer ${token}`);
          return originalFetch(input, { ...init, headers });
        }
      }
    } catch {
      // fall back to an unauthenticated request
    }
    return originalFetch(input, init);
  };
}

export interface AuthUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  name?: string;
  username?: string;
  photoURL: string | null;
  avatar?: string;
  role: UserRole;
  status?: 'approved' | 'pending' | 'rejected';
  balance: number;
  currentDue: number;
  totalSpent: number;
  department?: string;
  phone?: string;
  themeColor?: string;
  customTheme?: any;
}

interface AuthContextType {
  user: AuthUser | null;
  loading: boolean;
  signInWithGoogle: () => Promise<void>;
  signInWithEmail: (e: string, p: string) => Promise<void>;
  signUpWithEmail: (e: string, p: string, name?: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  updateLocalUserProfile: (data: Partial<AuthUser>) => void;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  loading: true,
  signInWithGoogle: async () => {},
  signInWithEmail: async () => {},
  signUpWithEmail: async () => {},
  logout: async () => {},
  refreshUser: async () => {},
  updateLocalUserProfile: () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(() => {
    if (typeof window !== 'undefined') {
      try {
        const cached = localStorage.getItem('shopify_cached_user');
        if (cached) return JSON.parse(cached);
      } catch (e) {
        // ignore parse error
      }
    }
    return null;
  });
  const [loading, setLoading] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      return !localStorage.getItem('shopify_cached_user');
    }
    return true;
  });

  const inFlightSyncRef = React.useRef<Promise<AuthUser> | null>(null);
  const lastSyncRef = React.useRef<{ uid: string; at: number; user: AuthUser } | null>(null);
  const lastHeartbeatAtRef = React.useRef<number>(0);

  // Sync user with MongoDB backend with resilient timeout + concurrent call deduplication
  const syncWithBackend = async (firebaseUser: User, force = false): Promise<AuthUser> => {
    const now = Date.now();
    if (!force && lastSyncRef.current && lastSyncRef.current.uid === firebaseUser.uid && now - lastSyncRef.current.at < 2500) {
      return lastSyncRef.current.user;
    }
    if (inFlightSyncRef.current) {
      return inFlightSyncRef.current;
    }
    const run = _syncWithBackendInner(firebaseUser).then((res) => {
      lastSyncRef.current = { uid: firebaseUser.uid, at: Date.now(), user: res };
      return res;
    }).finally(() => {
      if (inFlightSyncRef.current === run) inFlightSyncRef.current = null;
    });
    inFlightSyncRef.current = run;
    return run;
  };

  const _syncWithBackendInner = async (firebaseUser: User): Promise<AuthUser> => {
    const isSuper = firebaseUser.email?.toLowerCase().trim() === SUPER_ADMIN_EMAIL.toLowerCase();

    // Check Firebase Auth Token Claims FIRST for guaranteed authoritative role
    let tokenClaimRole: UserRole | undefined;
    try {
      const idToken = await firebaseUser.getIdTokenResult();
      if (idToken?.claims?.role) {
        tokenClaimRole = idToken.claims.role as UserRole;
      }
    } catch (e) {}

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);

      const res = await fetch('/api/users/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        signal: controller.signal,
        body: JSON.stringify({
          uid: firebaseUser.uid,
          name: firebaseUser.displayName,
          email: firebaseUser.email,
          avatar: firebaseUser.photoURL,
        }),
      });
      clearTimeout(timer);

      if (res.ok) {
        const json = await res.json();
        if (json.success && json.data) {
          const dbUser = json.data;
          const defaultUsername = '@' + (firebaseUser.email || 'member').split('@')[0].toLowerCase().replace(/[^a-z0-9_]/g, '');
          const nameVal = dbUser.name || firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'Member';
          const avatarVal = dbUser.avatar || firebaseUser.photoURL || `https://ui-avatars.com/api/?name=${encodeURIComponent(nameVal)}&background=047857&color=fff`;
          const determinedRole: UserRole = isSuper ? 'super_admin' : (dbUser.role || tokenClaimRole || 'user');

          const freshUser: AuthUser = {
            uid: firebaseUser.uid,
            email: firebaseUser.email,
            displayName: nameVal,
            name: nameVal,
            username: dbUser.username || defaultUsername,
            photoURL: avatarVal,
            avatar: avatarVal,
            role: determinedRole,
            status: isSuper ? 'approved' : (dbUser.status || 'pending'),
            balance: Number(dbUser.balance) || 0,
            currentDue: Number(dbUser.currentDue) || 0,
            totalSpent: Number(dbUser.totalSpent) || 0,
            department: dbUser.department || (isSuper ? 'Executive Management' : (determinedRole === 'admin' ? 'Admin Team' : 'Shopify Member')),
            phone: dbUser.phone || '',
            themeColor: dbUser.themeColor || 'emerald',
            customTheme: dbUser.customTheme,
          };
          if (typeof window !== 'undefined') {
            localStorage.setItem('shopify_cached_user', JSON.stringify(freshUser));
          }
          return freshUser;
        }
      } else {
        const errJson = await res.json().catch(() => null);
        if (errJson?.error && (errJson.error.includes('removed') || errJson.error.includes('deleted'))) {
          if (typeof window !== 'undefined') {
            localStorage.removeItem('shopify_cached_user');
            localStorage.removeItem('shopify_demo_user');
          }
          await signOut(auth).catch(() => {});
          setUser(null);
          return null as any;
        }
      }
    } catch (e) {
      console.warn('Backend sync warning (using cached role):', e);
    }

    // Sync failed (network / server). Keep the last profile we got from the database —
    // never overwrite the real name / balance with placeholders like "Member" / 0.
    let cached: any = null;
    if (typeof window !== 'undefined') {
      try {
        const saved = localStorage.getItem('shopify_cached_user');
        if (saved) {
          const parsed = JSON.parse(saved);
          if (parsed && (parsed.uid === firebaseUser.uid || parsed.email?.toLowerCase() === firebaseUser.email?.toLowerCase())) {
            cached = parsed;
          }
        }
      } catch (e) {}
    }

    const effectiveRole: UserRole = isSuper ? 'super_admin' : (tokenClaimRole || user?.role || cached?.role || 'user');
    const emailPrefix = firebaseUser.email?.split('@')[0] || '';
    const isPlaceholder = (n?: string | null) => !n || n.trim().toLowerCase() === 'member';
    const pickName = [user?.name, cached?.name, user?.displayName, cached?.displayName, firebaseUser.displayName]
      .find((n) => !isPlaceholder(n)) || emailPrefix || 'Member';
    const fallbackAvatar = user?.avatar || cached?.avatar || firebaseUser.photoURL || `https://ui-avatars.com/api/?name=${encodeURIComponent(pickName)}&background=047857&color=fff`;
    const fallbackUser: AuthUser = {
      uid: firebaseUser.uid,
      email: firebaseUser.email,
      displayName: pickName,
      name: pickName,
      username: user?.username || cached?.username || ('@' + emailPrefix.toLowerCase().replace(/[^a-z0-9_]/g, '')),
      photoURL: fallbackAvatar,
      avatar: fallbackAvatar,
      role: effectiveRole,
      status: isSuper ? 'approved' : (user?.status || cached?.status || 'pending'),
      balance: user?.balance ?? cached?.balance ?? 0,
      currentDue: user?.currentDue ?? cached?.currentDue ?? 0,
      totalSpent: user?.totalSpent ?? cached?.totalSpent ?? 0,
      department: user?.department || cached?.department || (isSuper ? 'Executive Management' : (effectiveRole === 'admin' ? 'Admin Team' : 'Shopify Member')),
      phone: user?.phone || cached?.phone || '',
      themeColor: user?.themeColor || cached?.themeColor,
      customTheme: user?.customTheme || cached?.customTheme,
    };
    // Do not persist the fallback over a good cached profile
    return fallbackUser;
  };

  const refreshUser = async () => {
    if (auth.currentUser) {
      const synced = await syncWithBackend(auth.currentUser, false);
      setUser(prev => {
        if (!prev) return synced;
        if (
          prev.uid === synced.uid &&
          prev.status === synced.status &&
          prev.balance === synced.balance &&
          prev.totalSpent === synced.totalSpent &&
          prev.currentDue === synced.currentDue &&
          prev.role === synced.role &&
          prev.name === synced.name &&
          prev.username === synced.username &&
          prev.avatar === synced.avatar &&
          prev.phone === synced.phone &&
          prev.department === synced.department
        ) {
          return prev;
        }
        return synced;
      });
    }
  };

  // Live: wallet balance, role or approval changed by an admin (or by my own order) updates without refresh
  useLiveRefresh(['users'], () => refreshUser(), { enabled: Boolean(user?.email) });

  useEffect(() => {
    // Clear any legacy demo data from localStorage
    if (typeof window !== 'undefined') {
      localStorage.removeItem('shopify_demo_user');
    }

    // Finish a Google sign-in that fell back to a full-page redirect (popup was blocked)
    let pendingRedirect = false;
    try {
      pendingRedirect = sessionStorage.getItem('sc_google_redirect') === '1';
    } catch {}
    if (pendingRedirect) {
      try {
        sessionStorage.removeItem('sc_google_redirect');
      } catch {}
      const redirectAuth = getRedirectAuth();
      getRedirectResult(redirectAuth)
        .then(async (result) => {
          const cred = result ? GoogleAuthProvider.credentialFromResult(result) : null;
          if (!cred) return;
          await signInWithCredential(auth, cred); // onAuthStateChanged below syncs the profile
          if (redirectAuth !== auth) await signOut(redirectAuth).catch(() => {});
        })
        .catch((e) => console.error('Google redirect sign-in failed:', e));
    }

    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser: User | null) => {
      if (firebaseUser && firebaseUser.email) {
        const isSuper = firebaseUser.email?.toLowerCase().trim() === SUPER_ADMIN_EMAIL.toLowerCase();

        // Check Firebase token claims for immediate verified role
        let claimRole: UserRole | undefined;
        try {
          const idToken = await firebaseUser.getIdTokenResult();
          if (idToken?.claims?.role) {
            claimRole = idToken.claims.role as UserRole;
          }
        } catch (e) {}

        // Read cached user to prevent avatar / balance / profile flash on refresh
        let cachedData: any = null;
        if (typeof window !== 'undefined') {
          try {
            const saved = localStorage.getItem('shopify_cached_user');
            if (saved) {
              const parsed = JSON.parse(saved);
              if (parsed.email?.toLowerCase() === firebaseUser.email.toLowerCase() || parsed.uid === firebaseUser.uid) {
                cachedData = parsed;
              }
            }
          } catch (e) {}
        }

        // Optimistic fast state: NEVER downgrade to 'user' and NEVER assume approved if uncached!
        setUser(prev => {
          const resolvedRole: UserRole = isSuper ? 'super_admin' : (claimRole || cachedData?.role || prev?.role || 'user');
          const resolvedStatus: 'approved' | 'pending' | 'rejected' = isSuper
            ? 'approved'
            : (cachedData?.status || prev?.status || 'pending');
          if (prev) {
            return {
              ...prev,
              role: resolvedRole,
              status: resolvedStatus,
            };
          }
          const chosenAvatar = cachedData?.avatar || cachedData?.photoURL || firebaseUser.photoURL || `https://ui-avatars.com/api/?name=${encodeURIComponent(firebaseUser.displayName || 'Member')}&background=047857&color=fff`;
          return {
            uid: firebaseUser.uid,
            email: firebaseUser.email,
            displayName: cachedData?.displayName || cachedData?.name || firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'Member',
            name: cachedData?.name || cachedData?.displayName || firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'Member',
            username: cachedData?.username || ('@' + (firebaseUser.email || 'member').split('@')[0].toLowerCase().replace(/[^a-z0-9_]/g, '')),
            photoURL: chosenAvatar,
            avatar: chosenAvatar,
            role: resolvedRole,
            status: resolvedStatus,
            balance: typeof cachedData?.balance === 'number' ? cachedData.balance : 0,
            currentDue: typeof cachedData?.currentDue === 'number' ? cachedData.currentDue : 0,
            totalSpent: typeof cachedData?.totalSpent === 'number' ? cachedData.totalSpent : 0,
            department: cachedData?.department || 'Shopify Team',
            phone: cachedData?.phone || '',
          };
        });
        setLoading(false);

        // Authoritative background sync with database
        const syncedUser = await syncWithBackend(firebaseUser);
        if (syncedUser) {
          setUser(syncedUser);
        }
      } else {
        setUser(null);
        if (typeof window !== 'undefined') {
          localStorage.removeItem('shopify_cached_user');
        }
        setLoading(false);
      }
    });

    return () => unsubscribe();
  }, []);

  // Global presence heartbeat across ALL pages & routes (throttled to avoid focus/visibility bursts)
  useEffect(() => {
    if (!user || (!user.uid && !user.email)) return;

    const sendHeartbeat = (force = false) => {
      if (typeof document !== 'undefined' && document.hidden) return;
      const now = Date.now();
      if (!force && now - lastHeartbeatAtRef.current < 15000) return;
      lastHeartbeatAtRef.current = now;

      const idToUse = user.uid || user.email;
      fetch('/api/users/presence', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: idToUse, email: user.email, isOnline: true }),
      }).catch(() => {});
    };

    sendHeartbeat(true);
    const interval = setInterval(() => sendHeartbeat(false), 45000);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        sendHeartbeat(false);
      }
    };
    const handleFocus = () => sendHeartbeat(false);
    window.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleFocus);

    return () => {
      clearInterval(interval);
      window.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleFocus);
    };
  }, [user?.uid, user?.email]);

  const signInWithGoogle = async () => {
    try {
      setLoading(true);
      let res;
      try {
        res = await signInWithPopup(auth, googleProvider);
      } catch (popupErr: any) {
        // Popup blocked by the browser / an extension: fall back to a full-page Google redirect.
        // The result is picked up by getRedirectResult() when the page loads again.
        if (
          popupErr?.code === 'auth/popup-blocked' ||
          popupErr?.code === 'auth/operation-not-supported-in-this-environment' ||
          popupErr?.code === 'auth/web-storage-unsupported'
        ) {
          try {
            sessionStorage.setItem('sc_google_redirect', '1');
          } catch {}
          await signInWithRedirect(getRedirectAuth(), googleProvider);
          return; // the browser navigates to Google
        }
        throw popupErr;
      }
      if (res.user && res.user.email) {
        const synced = await syncWithBackend(res.user);
        setUser(synced);
      }
    } catch (err: any) {
      console.error('Google Sign In Error:', err);
      throw err;
    } finally {
      setLoading(false);
    }
  };

  const signInWithEmail = async (email: string, pass: string) => {
    try {
      setLoading(true);
      const res = await signInWithEmailAndPassword(auth, email, pass);
      if (res.user && res.user.email) {
        const synced = await syncWithBackend(res.user);
        setUser(synced);
      }
    } catch (err: any) {
      console.error('Email Sign In Error:', err);
      throw err;
    } finally {
      setLoading(false);
    }
  };

  const signUpWithEmail = async (email: string, pass: string, name?: string) => {
    try {
      setLoading(true);
      const res = await createUserWithEmailAndPassword(auth, email, pass);
      if (res.user && res.user.email) {
        if (name && auth.currentUser) {
          try {
            await updateProfile(auth.currentUser, { displayName: name.trim() });
          } catch (e) {
            console.warn('Could not update profile display name:', e);
          }
        }
        const userObj = {
          ...res.user,
          displayName: name?.trim() || res.user.displayName,
        };
        const synced = await syncWithBackend(userObj as User);
        setUser(synced);
      }
    } catch (err: any) {
      console.error('Sign Up Error:', err);
      throw err;
    } finally {
      setLoading(false);
    }
  };

  const updateLocalUserProfile = (data: Partial<AuthUser>) => {
    setUser(prev => {
      if (!prev) return null;
      const updated = { ...prev, ...data };
      if (typeof window !== 'undefined') {
        localStorage.setItem('shopify_cached_user', JSON.stringify(updated));
      }
      return updated;
    });
  };

  const logout = async () => {
    if (typeof window !== 'undefined') {
      localStorage.removeItem('shopify_demo_user');
      localStorage.removeItem('shopify_cached_user');
      clearClientCache();
    }
    await signOut(auth);
    setUser(null);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        signInWithGoogle,
        signInWithEmail,
        signUpWithEmail,
        logout,
        refreshUser,
        updateLocalUserProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
