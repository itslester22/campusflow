import {
  collection,
  deleteDoc,
  doc,
  documentId,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore'
import { db } from '../lib/firebase/client'
import { ALL_PERMISSIONS, type Organization, type UserProfile } from '../types'

const managedMembership = (user: UserProfile, organization: Organization) => ({
  userId: user.uid,
  organizationId: organization.id,
  organizationName: organization.name,
  organizationAcronym: organization.acronym,
  role: 'ADMIN' as const,
  officerPosition: 'Global Super Admin',
  roleId: null,
  permissions: [...ALL_PERMISSIONS],
  displayName: user.displayName,
  email: user.email,
  photoURL: user.photoURL ?? null,
  status: 'ACTIVE' as const,
  managedByGlobalRole: true,
  createdAt: serverTimestamp(),
})

async function writeMissingMemberships(users: UserProfile[], organizations: Organization[]) {
  if (users.length === 0 || organizations.length === 0) return 0
  const targets = users.flatMap((user) => organizations.map((organization) => ({
    user,
    organization,
    id: `${user.uid}__${organization.id}`,
  })))
  const existingIds = new Set<string>()
  for (let index = 0; index < targets.length; index += 30) {
    const ids = targets.slice(index, index + 30).map((target) => target.id)
    const snapshot = await getDocs(query(collection(db, 'memberships'), where(documentId(), 'in', ids)))
    snapshot.docs.forEach((item) => existingIds.add(item.id))
  }
  const writes: Promise<void>[] = []
  for (const target of targets) {
    if (existingIds.has(target.id)) continue
    writes.push(setDoc(
      doc(db, 'memberships', target.id),
      managedMembership(target.user, target.organization)
    ))
  }
  await Promise.all(writes)
  return writes.length
}

/** Ensure every global Super Admin has a real membership in every organization. */
export async function syncAllSuperAdminMemberships() {
  const [userSnapshot, organizationSnapshot] = await Promise.all([
    getDocs(query(collection(db, 'users'), where('globalRole', '==', 'SUPER_ADMIN'))),
    getDocs(collection(db, 'organizations')),
  ])
  const users = userSnapshot.docs.map((item) => ({
    uid: item.id,
    ...(item.data() as Omit<UserProfile, 'uid'>),
  }))
  const organizations = organizationSnapshot.docs.map((item) => ({
    id: item.id,
    ...(item.data() as Omit<Organization, 'id'>),
  }))
  return writeMissingMemberships(users, organizations)
}

/** Apply the invariant immediately when a new organization is created. */
export async function syncSuperAdminsForOrganization(organization: Organization) {
  const userSnapshot = await getDocs(query(collection(db, 'users'), where('globalRole', '==', 'SUPER_ADMIN')))
  const users = userSnapshot.docs.map((item) => ({
    uid: item.id,
    ...(item.data() as Omit<UserProfile, 'uid'>),
  }))
  return writeMissingMemberships(users, [organization])
}

/** Apply or remove only memberships generated from the global role. */
export async function syncMembershipsForGlobalRole(user: UserProfile, isSuperAdmin: boolean) {
  if (isSuperAdmin) {
    const organizationSnapshot = await getDocs(collection(db, 'organizations'))
    const organizations = organizationSnapshot.docs.map((item) => ({
      id: item.id,
      ...(item.data() as Omit<Organization, 'id'>),
    }))
    return writeMissingMemberships([user], organizations)
  }

  const membershipSnapshot = await getDocs(query(
    collection(db, 'memberships'),
    where('userId', '==', user.uid)
  ))
  const generated = membershipSnapshot.docs.filter((item) => item.data().managedByGlobalRole === true)
  await Promise.all(generated.map((item) => deleteDoc(item.ref)))
  return generated.length
}
