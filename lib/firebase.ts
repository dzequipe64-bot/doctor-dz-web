import {
  getApp,
  getApps,
  initializeApp,
  type FirebaseOptions,
} from 'firebase/app';
import {
  browserLocalPersistence,
  createUserWithEmailAndPassword,
  getAuth,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPhoneNumber,
  sendEmailVerification,
  signOut,
  type ConfirmationResult,
  type RecaptchaVerifier,
  type User,
} from 'firebase/auth';

const firebaseConfig: FirebaseOptions = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY ?? '',
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN ?? '',
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ?? '',
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET ?? '',
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID ?? '',
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID ?? '',
  measurementId: process.env.NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID ?? '',
};

export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey &&
    firebaseConfig.authDomain &&
    firebaseConfig.projectId &&
    firebaseConfig.appId,
);

export function getFirebaseApp() {
  if (!isFirebaseConfigured) {
    return null;
  }

  return getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
}

export function getFirebaseAuth() {
  const app = getFirebaseApp();
  const auth = app ? getAuth(app) : null;
  // The session stays until the user presses sign out.
  if (auth) void setPersistence(auth, browserLocalPersistence).catch(() => undefined);
  return auth;
}

export async function registerWithEmail(email: string, password: string) {
  const auth = getFirebaseAuth();
  if (!auth) {
    throw new Error('Firebase configuration is missing. Add the public keys to .env.local first.');
  }

  await setPersistence(auth, browserLocalPersistence);
  const credential = await createUserWithEmailAndPassword(auth, email, password);
  return credential.user;
}

export async function signInWithEmailPassword(email: string, password: string) {
  const auth = getFirebaseAuth();
  if (!auth) {
    throw new Error('Firebase configuration is missing. Add the public keys to .env.local first.');
  }

  await setPersistence(auth, browserLocalPersistence);
  const credential = await signInWithEmailAndPassword(auth, email, password);
  return credential.user;
}

export async function sendPasswordReset(email: string) {
  const auth = getFirebaseAuth();
  if (!auth) {
    throw new Error('Firebase configuration is missing. Add the public keys to .env.local first.');
  }

  await sendPasswordResetEmail(auth, email);
}

export async function sendEmailVerificationLink(user: User) {
  await sendEmailVerification(user);
}

export async function signOutCurrentUser() {
  const auth = getFirebaseAuth();
  if (!auth) {
    throw new Error('Firebase configuration is missing. Add the public keys to .env.local first.');
  }

  await signOut(auth);
}

export async function sendPhoneVerification(phoneNumber: string, recaptchaVerifier: RecaptchaVerifier): Promise<ConfirmationResult> {
  const auth = getFirebaseAuth();
  if (!auth) {
    throw new Error('Firebase configuration is missing. Add the public keys to .env.local first.');
  }

  await setPersistence(auth, browserLocalPersistence);
  return signInWithPhoneNumber(auth, phoneNumber, recaptchaVerifier);
}

export type { User };
