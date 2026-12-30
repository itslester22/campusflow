import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore'
import { db } from '../lib/firebase/client'
import type { College, Organization } from '../types'
import { syncSuperAdminsForOrganization } from './superAdminMemberships'

const collegesCol = collection(db, 'colleges')
const orgsCol = collection(db, 'organizations')

// ---------- Colleges ----------
export async function listColleges(): Promise<College[]> {
  const snap = await getDocs(query(collegesCol, orderBy('name')))
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<College, 'id'>) }))
}

export async function getCollege(id: string): Promise<College | null> {
  const snap = await getDoc(doc(db, 'colleges', id))
  return snap.exists() ? { id: snap.id, ...(snap.data() as Omit<College, 'id'>) } : null
}

export async function createCollege(data: Pick<College, 'name' | 'acronym'> & Partial<College>) {
  const ref = await addDoc(collegesCol, {
    ...data,
    active: true,
    createdAt: serverTimestamp(),
  })
  return ref.id
}

export async function updateCollege(id: string, data: Partial<College>) {
  await updateDoc(doc(db, 'colleges', id), data)
}

export async function deleteCollege(id: string) {
  await deleteDoc(doc(db, 'colleges', id))
}

// ---------- Organizations ----------
export async function listOrganizations(): Promise<Organization[]> {
  const snap = await getDocs(query(orgsCol, orderBy('name')))
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Organization, 'id'>) }))
}

export async function listOrganizationsByCollege(collegeId: string): Promise<Organization[]> {
  const snap = await getDocs(query(orgsCol, orderBy('name')))
  return snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<Organization, 'id'>) }))
    .filter((o) => o.collegeId === collegeId)
}

export async function getOrganization(id: string): Promise<Organization | null> {
  const snap = await getDoc(doc(db, 'organizations', id))
  return snap.exists() ? { id: snap.id, ...(snap.data() as Omit<Organization, 'id'>) } : null
}

export async function createOrganization(
  data: Pick<Organization, 'name' | 'acronym' | 'collegeId'> & Partial<Organization>
) {
  const ref = await addDoc(orgsCol, {
    ...data,
    active: true,
    createdAt: serverTimestamp(),
  })
  await syncSuperAdminsForOrganization({
    id: ref.id,
    ...data,
    active: true,
  })
  return ref.id
}

export async function updateOrganization(id: string, data: Partial<Organization>) {
  await updateDoc(doc(db, 'organizations', id), data)
}

export async function deleteOrganization(id: string) {
  await deleteDoc(doc(db, 'organizations', id))
}
