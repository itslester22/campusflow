import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  increment,
} from 'firebase/firestore'
import { db } from '../lib/firebase/client'
import type { Membership, OrgRole, Permission } from '../types'
import { getUsersByIds } from './users'

const membershipsCol = collection(db, 'memberships')

export function membershipDocId(userId: string, organizationId: string) {
  return `${userId}__${organizationId}`
}

export async function listMembershipsByOrg(organizationId: string): Promise<Membership[]> {
  const q = query(membershipsCol, where('organizationId', '==', organizationId))
  const snap = await getDocs(q)
  const memberships = snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<Membership, 'id'>) }))
    .sort((a, b) => {
      const rank = (r: OrgRole) => (r === 'ADMIN' ? 0 : r === 'MODERATOR' ? 1 : 2)
      const byRole = rank(a.role) - rank(b.role)
      if (byRole !== 0) return byRole
      return (a.displayName ?? '').localeCompare(b.displayName ?? '')
    })
  const profiles = await getUsersByIds(memberships.map((membership) => membership.userId)).catch(() => [])
  const byId = new Map(profiles.map((profile) => [profile.uid, profile]))
  return memberships.map((membership) => {
    const profile = byId.get(membership.userId)
    if (!profile) return membership
    return {
      ...membership,
      displayName: profile.displayName || membership.displayName,
      email: profile.email || membership.email,
      photoURL: profile.photoURL ?? null,
    }
  })
}

export async function listMembershipsByUser(userId: string): Promise<Membership[]> {
  const q = query(membershipsCol, where('userId', '==', userId))
  const snap = await getDocs(q)
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Membership, 'id'>) }))
}

export function observeMembershipsByUser(
  userId: string,
  cb: (memberships: Membership[]) => void,
  onError?: (e: Error) => void
) {
  const q = query(membershipsCol, where('userId', '==', userId))
  return onSnapshot(
    q,
    (snap) => cb(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Membership, 'id'>) }))),
    (err) => onError?.(err)
  )
}

export interface AddMembershipInput {
  userId: string
  displayName: string
  email: string
  photoURL?: string | null
  organizationId: string
  organizationName: string
  organizationAcronym: string
  role: OrgRole
  officerPosition?: string | null
  roleId?: string | null
  permissions: Permission[]
}

export async function addMembership(input: AddMembershipInput) {
  const ref = doc(db, 'memberships', membershipDocId(input.userId, input.organizationId))
  await setDoc(ref, {
    userId: input.userId,
    organizationId: input.organizationId,
    organizationName: input.organizationName,
    organizationAcronym: input.organizationAcronym,
    role: input.role,
    officerPosition: input.officerPosition ?? null,
    roleId: input.roleId ?? null,
    permissions: input.permissions,
    displayName: input.displayName,
    email: input.email,
    photoURL: input.photoURL ?? null,
    status: 'ACTIVE',
    createdAt: serverTimestamp(),
  })
  return ref.id
}

export async function updateMembership(membershipId: string, data: Partial<Membership>) {
  await updateDoc(doc(db, 'memberships', membershipId), data)
}

export async function removeMembership(membershipId: string) {
  await deleteDoc(doc(db, 'memberships', membershipId))
}

export async function countMembersByOrg(organizationId: string): Promise<number> {
  const q = query(membershipsCol, where('organizationId', '==', organizationId))
  const snap = await getDocs(q)
  return snap.size
}

export const memberCountField = increment
