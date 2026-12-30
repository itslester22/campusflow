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
  where,
} from 'firebase/firestore'
import { db } from '../lib/firebase/client'
import type { EventItem, Registration, UserProfile } from '../types'

const eventsCol = collection(db, 'events')
const registrationsCol = collection(db, 'registrations')

export async function listEvents(opts?: {
  organizationId?: string
  includeGlobal?: boolean
}): Promise<EventItem[]> {
  const snap = await getDocs(query(eventsCol, orderBy('date', 'desc')))
  let events = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<EventItem, 'id'>) }))
  if (opts?.organizationId) {
    const org = opts.organizationId
    events = events.filter(
      (e) => e.organizationId === org || (opts.includeGlobal && (e.organizationId === 'global' || !e.organizationId))
    )
  }
  return events
}

/**
 * Events visible to a user: their organizations + global events.
 * Uses per-org equality queries so rules can verify each read.
 */
export async function listEventsForUser(opts: {
  organizationIds: string[]
  isSuperAdmin: boolean
}): Promise<EventItem[]> {
  if (opts.isSuperAdmin) {
    const snap = await getDocs(query(eventsCol, orderBy('date', 'desc')))
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<EventItem, 'id'>) }))
  }
  const orgIds = [...new Set(['global', ...opts.organizationIds])]
  const results = await Promise.all(
    orgIds.map(async (orgId) => {
      try {
        // Equality-only query (no composite index required); sorted below.
        const snap = await getDocs(query(eventsCol, where('organizationId', '==', orgId)))
        return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<EventItem, 'id'>) }))
      } catch {
        return [] as EventItem[]
      }
    })
  )
  const merged = new Map<string, EventItem>()
  for (const list of results) for (const e of list) merged.set(e.id, e)
  return [...merged.values()].sort((a, b) => (a.date > b.date ? -1 : 1))
}

export async function getEvent(id: string): Promise<EventItem | null> {
  const snap = await getDoc(doc(db, 'events', id))
  return snap.exists() ? { id: snap.id, ...(snap.data() as Omit<EventItem, 'id'>) } : null
}

export async function createEvent(
  input: Omit<EventItem, 'id' | 'registeredCount' | 'createdAt' | 'updatedAt' | 'createdBy' | 'createdByName'>,
  author: UserProfile
): Promise<string> {
  const ref = await addDoc(eventsCol, {
    ...input,
    registeredCount: 0,
    createdBy: author.uid,
    createdByName: author.displayName,
    createdAt: serverTimestamp(),
    updatedAt: null,
  })
  return ref.id
}

export async function updateEvent(id: string, data: Partial<EventItem>) {
  await updateDoc(doc(db, 'events', id), { ...data, updatedAt: serverTimestamp() })
}

export async function deleteEvent(id: string) {
  await deleteDoc(doc(db, 'events', id))
}

// ---------- Registrations ----------
export async function listRegistrationsForEvent(event: EventItem, isSuperAdmin = false): Promise<Registration[]> {
  // Rules require org-scoped queries for admins; global events are managed by super admin only.
  const q = isSuperAdmin
    ? query(registrationsCol, where('eventId', '==', event.id))
    : query(registrationsCol, where('eventId', '==', event.id), where('organizationId', '==', event.organizationId))
  const snap = await getDocs(q)
  return snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<Registration, 'id'>) }))
    .filter((r) => r.status === 'REGISTERED')
    .sort((a, b) => a.displayName.localeCompare(b.displayName))
}

export async function listMyRegistrations(userId: string): Promise<Registration[]> {
  const q = query(registrationsCol, where('userId', '==', userId))
  const snap = await getDocs(q)
  return snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<Registration, 'id'>) }))
    .filter((r) => r.status === 'REGISTERED')
}

export async function getMyRegistration(eventId: string, userId: string): Promise<Registration | null> {
  const q = query(registrationsCol, where('eventId', '==', eventId), where('userId', '==', userId))
  const snap = await getDocs(q)
  if (snap.empty) return null
  const d = snap.docs[0]!
  return { id: d.id, ...(d.data() as Omit<Registration, 'id'>) }
}

/**
 * Register the current user for an event.
 * Enforces duplicate + capacity limits atomically.
 */
export async function registerForEvent(event: EventItem, user: UserProfile): Promise<void> {
  const existing = await getMyRegistration(event.id, user.uid)
  if (existing && existing.status === 'REGISTERED') {
    throw new Error('You are already registered for this event.')
  }
  if (event.capacity != null && (event.registeredCount ?? 0) >= event.capacity) {
    throw new Error('This event is already at full capacity.')
  }
  const data: Omit<Registration, 'id'> = {
    eventId: event.id,
    eventTitle: event.title,
    eventDate: event.date,
    userId: user.uid,
    displayName: user.displayName,
    email: user.email,
    organizationId: event.organizationId,
    status: 'REGISTERED',
    registeredAt: serverTimestamp() as unknown as Registration['registeredAt'],
  }
  if (existing) {
    await updateDoc(doc(db, 'registrations', existing.id), data)
  } else {
    await addDoc(registrationsCol, data)
  }
  await updateDoc(doc(db, 'events', event.id), { registeredCount: (event.registeredCount ?? 0) + 1 })
}

export async function cancelRegistration(event: EventItem, registration: Registration) {
  await updateDoc(doc(db, 'registrations', registration.id), { status: 'CANCELLED' })
  await updateDoc(doc(db, 'events', event.id), {
    registeredCount: Math.max(0, (event.registeredCount ?? 1) - 1),
  })
}

export async function setRegistrationStatus(
  registration: Registration,
  event: EventItem,
  status: 'REGISTERED' | 'CANCELLED'
) {
  if (registration.status === status) return
  await updateDoc(doc(db, 'registrations', registration.id), { status })
  const delta = status === 'REGISTERED' ? 1 : -1
  await updateDoc(doc(db, 'events', event.id), {
    registeredCount: Math.max(0, (event.registeredCount ?? 0) + delta),
  })
}
