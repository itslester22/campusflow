import {
  collection,
  deleteDoc,
  doc,
  documentId,
  getDoc,
  getDocs,
  limit as fbLimit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore'
import { db } from '../lib/firebase/client'
import type { GlobalRole, UserProfile } from '../types'
import { createAuthUser } from './auth'
import { syncMembershipsForGlobalRole } from './superAdminMemberships'

const usersCol = collection(db, 'users')

export async function getUser(uid: string): Promise<UserProfile | null> {
  const snap = await getDoc(doc(db, 'users', uid))
  return snap.exists() ? { uid: snap.id, ...(snap.data() as Omit<UserProfile, 'uid'>) } : null
}

/** Load a known set of profiles without listing the entire users collection. */
export async function getUsersByIds(userIds: string[]): Promise<UserProfile[]> {
  const uniqueIds = [...new Set(userIds.filter(Boolean))]
  if (uniqueIds.length === 0) return []

  // Firestore limits `in` queries, so keep each request comfortably inside the
  // supported bound and run the independent chunks together.
  const chunks: string[][] = []
  for (let index = 0; index < uniqueIds.length; index += 30) {
    chunks.push(uniqueIds.slice(index, index + 30))
  }
  const snapshots = await Promise.all(
    chunks.map((ids) => getDocs(query(usersCol, where(documentId(), 'in', ids))))
  )
  return snapshots.flatMap((snapshot) => snapshot.docs.map((profileDoc) => ({
    uid: profileDoc.id,
    ...(profileDoc.data() as Omit<UserProfile, 'uid'>),
  })))
}

export async function listUsers(searchTerm?: string): Promise<UserProfile[]> {
  const q = query(usersCol, orderBy('displayName'), fbLimit(500))
  const snap = await getDocs(q)
  let users = snap.docs.map((d) => ({ uid: d.id, ...(d.data() as Omit<UserProfile, 'uid'>) }))
  if (searchTerm) {
    const t = searchTerm.toLowerCase()
    users = users.filter(
      (u) =>
        u.displayName?.toLowerCase().includes(t) ||
        u.email?.toLowerCase().includes(t) ||
        u.studentId?.toLowerCase().includes(t)
    )
  }
  return users
}

export async function searchUsersByEmail(email: string): Promise<UserProfile[]> {
  const q = query(usersCol, where('email', '==', email.toLowerCase()))
  const snap = await getDocs(q)
  return snap.docs.map((d) => ({ uid: d.id, ...(d.data() as Omit<UserProfile, 'uid'>) }))
}

export interface CreateUserInput {
  email: string
  password: string
  displayName: string
  studentId?: string
  course?: string
  yearLevel?: string
  globalRole?: GlobalRole
}

/** Super Admin: create a real Firebase Auth account + Firestore profile. */
export async function createUser(input: CreateUserInput): Promise<string> {
  const uid = await createAuthUser(input.email, input.password)
  const profile: Record<string, unknown> = {
    email: input.email.toLowerCase(),
    displayName: input.displayName,
    globalRole: input.globalRole ?? 'USER',
    disabled: false,
    createdAt: serverTimestamp(),
  }
  if (input.studentId) profile.studentId = input.studentId
  if (input.course) profile.course = input.course
  if (input.yearLevel) profile.yearLevel = input.yearLevel
  await setDoc(doc(db, 'users', uid), profile)
  return uid
}

export async function updateUser(uid: string, data: Partial<UserProfile>) {
  await updateDoc(doc(db, 'users', uid), data)
}

export async function setUserDisabled(uid: string, disabled: boolean) {
  await updateDoc(doc(db, 'users', uid), { disabled })
}

export async function setUserGlobalRole(uid: string, globalRole: GlobalRole) {
  const profile = await getUser(uid)
  if (!profile) throw new Error('User profile not found.')
  if (globalRole !== 'SUPER_ADMIN') {
    await syncMembershipsForGlobalRole(profile, false)
  }
  await updateDoc(doc(db, 'users', uid), { globalRole })
  if (globalRole === 'SUPER_ADMIN') {
    await syncMembershipsForGlobalRole({ ...profile, globalRole }, true)
  }
}

export async function deleteUserDoc(uid: string) {
  await deleteDoc(doc(db, 'users', uid))
}
