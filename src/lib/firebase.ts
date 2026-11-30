import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onIdTokenChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();
googleAuthProvider.setCustomParameters({ prompt: 'select_account' });

// Keep Firebase ID token strictly in JS memory (never localStorage or sessionStorage)
let inMemoryIdToken: string | null = null;

export function setMemoryIdToken(token: string | null): void {
  inMemoryIdToken = token;
}

export function getMemoryIdToken(): string | null {
  return inMemoryIdToken;
}

export function getAuthHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra || {}) };
  if (inMemoryIdToken) {
    headers.Authorization = `Bearer ${inMemoryIdToken}`;
  }
  return headers;
}

export async function signInWithGoogle() {
  const credential = await signInWithPopup(auth, googleAuthProvider);
  const idToken = await credential.user.getIdToken();
  inMemoryIdToken = idToken;
  return {
    user: credential.user,
    idToken,
  };
}

export async function signOutFirebase() {
  inMemoryIdToken = null;
  await signOut(auth);
}

export function subscribeFirebaseIdToken(
  onUserToken: (user: User | null, idToken: string | null) => void
): () => void {
  return onIdTokenChanged(auth, async (user) => {
    if (!user) {
      inMemoryIdToken = null;
      onUserToken(null, null);
      return;
    }
    try {
      const token = await user.getIdToken();
      inMemoryIdToken = token;
      onUserToken(user, token);
    } catch {
      inMemoryIdToken = null;
      onUserToken(null, null);
    }
  });
}
