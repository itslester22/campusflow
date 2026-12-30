import { deleteApp } from 'firebase/app'
import {
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  updatePassword,
  EmailAuthProvider,
  reauthenticateWithCredential,
  onAuthStateChanged,
} from 'firebase/auth'
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore'
import { initializeApp } from 'firebase/app'
import { auth, db, app as primaryApp } from '../lib/firebase/client'
import type { UserProfile } from '../types'

/**
 * Creates a brand new Firebase Auth account WITHOUT disturbing the current
 * session, using a secondary app instance (used by Super Admin user creation).
 */
export async function createAuthUser(
  email: string,
  password: string
): Promise<string> {
  const secondary = initializeApp(primaryApp.options, 'campusflow-secondary-' + Date.now())
  const secondaryAuth = await import('firebase/auth').then((m) => m.getAuth(secondary))
  try {
    const cred = await createUserWithEmailAndPassword(secondaryAuth, email, password)
    const uid = cred.user.uid
    await signOut(secondaryAuth)
    return uid
  } finally {
    await deleteApp(secondary).catch(() => undefined)
  }
}

export async function login(email: string, password: string) {
  const cred = await signInWithEmailAndPassword(auth, email, password)
  // Touch lastLoginAt (best-effort; rules allow self-update but keep role fields).
  try {
    const ref = doc(db, 'users', cred.user.uid)
    const snap = await getDoc(ref)
    if (snap.exists()) {
      await setDoc(
        ref,
        { lastLoginAt: serverTimestamp() },
        { merge: true }
      )
    }
  } catch {
    // non-fatal
  }
  return cred
}

export function logout() {
  return signOut(auth)
}

export async function sendReset(email: string) {
  return sendPasswordResetEmail(auth, email)
}

export async function changeOwnPassword(currentPassword: string, newPassword: string) {
  const user = auth.currentUser
  if (!user || !user.email) throw new Error('Not signed in.')
  const cred = EmailAuthProvider.credential(user.email, currentPassword)
  await reauthenticateWithCredential(user, cred)
  await updatePassword(user, newPassword)
}

export async function fetchUserProfile(uid: string): Promise<UserProfile | null> {
  const snap = await getDoc(doc(db, 'users', uid))
  if (!snap.exists()) return null
  return { uid: snap.id, ...(snap.data() as Omit<UserProfile, 'uid'>) }
}

export function observeAuth(cb: (uid: string | null) => void) {
  return onAuthStateChanged(auth, (user) => cb(user ? user.uid : null))
}

export async function ensureUserDoc(uid: string, email: string, displayName: string) {
  const ref = doc(db, 'users', uid)
  const snap = await getDoc(ref)
  if (!snap.exists()) {
    const profile = {
      email,
      displayName,
      globalRole: 'USER' as const,
      disabled: false,
      createdAt: serverTimestamp(),
    }
    await setDoc(ref, profile)
  }
}
