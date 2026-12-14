import { initializeApp, getApps, getApp } from "firebase/app";
import { 
  getAuth, 
  GoogleAuthProvider, 
  signInWithPopup, 
  signInWithRedirect,
  getRedirectResult,
  signInWithCredential,
  signInWithEmailAndPassword, 
  createUserWithEmailAndPassword, 
  signOut, 
  onAuthStateChanged,
  updateProfile,
  type Auth,
  type User
} from "firebase/auth";

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY || "AIzaSyAm8gF6pHjbnB-xxHM1KzbiDEBj--RQV4s",
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN || "shopify-catering-service.firebaseapp.com",
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || "shopify-catering-service",
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET || "shopify-catering-service.firebasestorage.app",
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID || "37589587275",
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID || "1:37589587275:web:df6b3f5c4613cd035c04ce",
  measurementId: process.env.NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID || "G-0DPMFKZCW3"
};

// Initialize Firebase client safely
const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

/**
 * A second auth instance used only for the full-page redirect fallback (when the browser blocks the
 * Google popup). Its authDomain is this site itself (proxied to Firebase by next.config.js rewrites), so
 * the redirect result survives browsers that partition third-party storage. On localhost the default
 * Firebase domain is used.
 */
let redirectAuthInstance: Auth | null = null;
export function getRedirectAuth(): Auth {
  if (typeof window === 'undefined') return auth;
  if (!redirectAuthInstance) {
    const host = window.location.host;
    const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
    const redirectApp =
      getApps().find((a) => a.name === 'google-redirect') ||
      initializeApp({ ...firebaseConfig, authDomain: local ? firebaseConfig.authDomain : host }, 'google-redirect');
    redirectAuthInstance = getAuth(redirectApp);
  }
  return redirectAuthInstance;
}

export {
  app,
  auth,
  googleProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signInWithCredential,
  GoogleAuthProvider,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  updateProfile,
  type User
};

