import {
  collection,
  getDocs,
  orderBy,
  query,
  where,
} from 'firebase/firestore'
import { db } from '../lib/firebase/client'
import type { AttendanceRecord } from '../types'

const attendanceCol = collection(db, 'attendance')

export async function listAttendanceForEvent(
  eventId: string,
  organizationId?: string
): Promise<AttendanceRecord[]> {
  // Rules require an organizationId equality constraint for org-scoped reads.
  const q = organizationId
    ? query(attendanceCol, where('organizationId', '==', organizationId))
    : query(attendanceCol, where('eventId', '==', eventId))
  const snap = await getDocs(q)
  return snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<AttendanceRecord, 'id'>) }))
    .filter((r) => r.eventId === eventId)
    .sort((a, b) => a.displayName.localeCompare(b.displayName))
}

export async function listAttendanceByOrg(organizationId: string): Promise<AttendanceRecord[]> {
  const q = query(
    attendanceCol,
    where('organizationId', '==', organizationId),
    orderBy('checkedInAt', 'desc')
  )
  const snap = await getDocs(q)
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AttendanceRecord, 'id'>) }))
}

export async function listMyAttendance(userId: string): Promise<AttendanceRecord[]> {
  const q = query(attendanceCol, where('userId', '==', userId))
  const snap = await getDocs(q)
  return snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<AttendanceRecord, 'id'>) }))
    .sort((a, b) => (b.checkedInAt?.seconds ?? 0) - (a.checkedInAt?.seconds ?? 0))
}

export async function getAttendanceFor(eventId: string, userId: string): Promise<AttendanceRecord | null> {
  const q = query(attendanceCol, where('eventId', '==', eventId), where('userId', '==', userId))
  const snap = await getDocs(q)
  if (snap.empty) return null
  const d = snap.docs[0]!
  return { id: d.id, ...(d.data() as Omit<AttendanceRecord, 'id'>) }
}
