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
import type { Meeting, MeetingParticipant, ParticipantStatus, UserProfile } from '../types'
import { getUsersByIds } from './users'

const meetingsCol = collection(db, 'meetings')

export async function listMeetings(organizationId?: string): Promise<Meeting[]> {
  let snap
  if (organizationId) {
    snap = await getDocs(query(meetingsCol, where('organizationId', '==', organizationId)))
  } else {
    snap = await getDocs(query(meetingsCol, orderBy('date', 'desc')))
  }
  const meetings = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Meeting, 'id'>) }))
  return meetings.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
}

/**
 * Meetings visible to a user: one scoped query per organization.
 */
export async function listMeetingsForUser(opts: {
  organizationIds: string[]
  isSuperAdmin: boolean
}): Promise<Meeting[]> {
  if (opts.isSuperAdmin) {
    return listMeetings()
  }
  const results = await Promise.all(
    opts.organizationIds.map(async (orgId) => {
      try {
        const snap = await getDocs(
          query(meetingsCol, where('organizationId', '==', orgId))
        )
        return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Meeting, 'id'>) }))
      } catch {
        return [] as Meeting[]
      }
    })
  )
  const merged = new Map<string, Meeting>()
  for (const list of results) for (const m of list) merged.set(m.id, m)
  return [...merged.values()].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
}

export async function getMeeting(id: string): Promise<Meeting | null> {
  const snap = await getDocSafe(id)
  return snap
}

async function getDocSafe(id: string): Promise<Meeting | null> {
  const { getDoc } = await import('firebase/firestore')
  const snap = await getDoc(doc(db, 'meetings', id))
  return snap.exists() ? { id: snap.id, ...(snap.data() as Omit<Meeting, 'id'>) } : null
}

export async function createMeeting(
  input: Omit<Meeting, 'id' | 'participantCount' | 'createdAt' | 'updatedAt' | 'organizerId' | 'organizerName'>,
  author: UserProfile
): Promise<string> {
  const ref = await addDoc(meetingsCol, {
    ...input,
    participantCount: 0,
    organizerId: author.uid,
    organizerName: author.displayName,
    createdAt: serverTimestamp(),
    updatedAt: null,
  })
  return ref.id
}

export async function updateMeeting(id: string, data: Partial<Meeting>) {
  await updateDoc(doc(db, 'meetings', id), { ...data, updatedAt: serverTimestamp() })
}

export async function deleteMeeting(id: string) {
  const parts = await listParticipants(id)
  await Promise.all(parts.map((p) => deleteDoc(doc(db, 'meetings', id, 'participants', p.id))))
  await deleteDoc(doc(db, 'meetings', id))
}

// ---------- Participants ----------
export async function listParticipants(meetingId: string): Promise<MeetingParticipant[]> {
  const snap = await getDocs(collection(db, 'meetings', meetingId, 'participants'))
  const participants = snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<MeetingParticipant, 'id'>) }))
    .sort((a, b) => a.displayName.localeCompare(b.displayName))
  const profiles = await getUsersByIds(participants.map((participant) => participant.userId)).catch(() => [])
  const byId = new Map(profiles.map((profile) => [profile.uid, profile]))
  return participants.map((participant) => {
    const profile = byId.get(participant.userId)
    if (!profile) return participant
    return {
      ...participant,
      displayName: profile.displayName || participant.displayName,
      email: profile.email || participant.email,
      photoURL: profile.photoURL ?? null,
    }
  })
}

export async function addParticipant(
  meeting: Meeting,
  user: { uid: string; displayName: string; email?: string; photoURL?: string | null },
  status: ParticipantStatus = 'INVITED'
): Promise<void> {
  const ref = doc(db, 'meetings', meeting.id, 'participants', user.uid)
  const { setDoc } = await import('firebase/firestore')
  const snap = await getDocSafe(meeting.id)
  if (!snap) throw new Error('Meeting not found')
  await setDoc(ref, {
    userId: user.uid,
    displayName: user.displayName,
    email: user.email ?? null,
    photoURL: user.photoURL ?? null,
    status,
    attended: false,
    checkInAt: null,
  })
  await recountParticipants(meeting.id)
}

export async function removeParticipant(meeting: Meeting, participantId: string): Promise<void> {
  await deleteDoc(doc(db, 'meetings', meeting.id, 'participants', participantId))
  await recountParticipants(meeting.id)
}

export async function updateParticipant(
  meeting: Meeting,
  participant: MeetingParticipant,
  data: Partial<MeetingParticipant>
): Promise<void> {
  await updateDoc(doc(db, 'meetings', meeting.id, 'participants', participant.id), data)
}

async function recountParticipants(meetingId: string) {
  const parts = await listParticipants(meetingId)
  await updateDoc(doc(db, 'meetings', meetingId), { participantCount: parts.length })
}

export async function setMeetingStatus(id: string, status: Meeting['status']) {
  await updateDoc(doc(db, 'meetings', id), { status })
}
