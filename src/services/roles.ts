import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore'
import { db } from '../lib/firebase/client'
import type { Permission, Role } from '../types'

const rolesCol = collection(db, 'roles')

export async function listRoles(organizationId?: string): Promise<Role[]> {
  let snap
  if (organizationId) {
    snap = await getDocs(query(rolesCol, where('organizationId', '==', organizationId)))
  } else {
    snap = await getDocs(query(rolesCol, orderBy('name')))
  }
  return snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<Role, 'id'>) }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

export async function createRole(data: {
  name: string
  organizationId: string
  permissions: Permission[]
}): Promise<string> {
  const ref = await addDoc(rolesCol, { ...data, createdAt: serverTimestamp() })
  return ref.id
}

export async function updateRole(id: string, data: Partial<Role>) {
  await updateDoc(doc(db, 'roles', id), data)
}

export async function deleteRole(id: string) {
  await deleteDoc(doc(db, 'roles', id))
}
