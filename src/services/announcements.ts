import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
  type Query,
} from 'firebase/firestore'
import { db } from '../lib/firebase/client'
import type { Announcement, UserProfile } from '../types'

const announcementsCol = collection(db, 'announcements')

export async function listAnnouncements(opts?: {
  organizationId?: string
  scope?: 'GLOBAL' | 'COLLEGE' | 'ORG'
  limitCount?: number
}): Promise<Announcement[]> {
  const constraints = []
  if (opts?.scope) constraints.push(where('scope', '==', opts.scope))
  if (opts?.organizationId)
    constraints.push(where('organizationId', '==', opts.organizationId))
  constraints.push(orderBy('createdAt', 'desc'))
  if (opts?.limitCount) constraints.push(limit(opts.limitCount))
  const snap = await getDocs(query(announcementsCol, ...constraints))
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Announcement, 'id'>) }))
}

/**
 * Announcements visible to a user: global + college + each of their orgs.
 * Uses scope-specific queries so Firestore rules can verify each one.
 */
export async function listAnnouncementsForUser(opts: {
  organizationIds: string[]
  collegeId?: string | null
  isSuperAdmin: boolean
}): Promise<Announcement[]> {
  if (opts.isSuperAdmin) {
    return listAnnouncements()
  }
  // Each query pairs the scope field with its identifier so security rules
  // can verify visibility from the query constraints alone.
  const queries: Query[] = [query(announcementsCol, where('scope', '==', 'GLOBAL'))]
  for (const orgId of opts.organizationIds) {
    queries.push(
      query(announcementsCol, where('scope', '==', 'ORG'), where('organizationId', '==', orgId))
    )
  }
  if (opts.collegeId) {
    queries.push(
      query(announcementsCol, where('scope', '==', 'COLLEGE'), where('collegeId', '==', opts.collegeId))
    )
  }
  const results = await Promise.all(
    queries.map(async (q) => {
      try {
        const snap = await getDocs(q)
        return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Announcement, 'id'>) }))
      } catch {
        return [] as Announcement[]
      }
    })
  )
  const merged = new Map<string, Announcement>()
  for (const list of results) for (const a of list) merged.set(a.id, a)
  return [...merged.values()].sort(
    (a, b) => (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0)
  )
}

export async function createAnnouncement(
  input: Omit<Announcement, 'id' | 'createdAt' | 'updatedAt' | 'authorId' | 'authorName'>,
  author: UserProfile
): Promise<string> {
  const ref = await addDoc(announcementsCol, {
    ...input,
    authorId: author.uid,
    authorName: author.displayName,
    createdAt: serverTimestamp(),
    updatedAt: null,
  })
  return ref.id
}

export async function updateAnnouncement(id: string, data: Partial<Announcement>) {
  await updateDoc(doc(db, 'announcements', id), { ...data, updatedAt: serverTimestamp() })
}

export async function deleteAnnouncement(id: string) {
  await deleteDoc(doc(db, 'announcements', id))
}
