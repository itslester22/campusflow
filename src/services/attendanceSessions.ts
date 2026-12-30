import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore'
import { db } from '../lib/firebase/client'
import { notifyUsers } from './notifications'
import { listAttendanceForEvent } from './attendance'
import { callAntiCheatApi } from './secureAntiCheatApi'
import {
  ATTENDANCE_SESSION_LABELS,
  type AttendanceRecord,
  type AttendanceLocation,
  type AttendanceSessionDoc,
  type AttendanceSessionKey,
  type AttendanceSessionStatus,
  type EventItem,
  type Membership,
  type Registration,
  type UserProfile,
} from '../types'

const attendanceCol = collection(db, 'attendance')
const sessionsCol = collection(db, 'attendanceSessions')

export const attendanceSessionId = (eventId: string, session: AttendanceSessionKey) =>
  `${eventId}_${session}`

export interface AttendanceSessionSetup {
  venueName: string
  venueNotes?: string | null
  venueLocation?: AttendanceLocation | null
}

export async function getSessionDoc(
  eventId: string,
  session: AttendanceSessionKey
): Promise<AttendanceSessionDoc | null> {
  const snap = await getDoc(doc(db, 'attendanceSessions', attendanceSessionId(eventId, session)))
  return snap.exists() ? { id: snap.id, ...(snap.data() as Omit<AttendanceSessionDoc, 'id'>) } : null
}

export async function listSessionsForEvent(
  eventId: string,
  organizationId?: string
): Promise<AttendanceSessionDoc[]> {
  // Rules require an organizationId equality constraint for org-scoped reads.
  const q = organizationId
    ? query(sessionsCol, where('organizationId', '==', organizationId))
    : query(sessionsCol, where('eventId', '==', eventId))
  const snap = await getDocs(q)
  return snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<AttendanceSessionDoc, 'id'>) }))
    .filter((d) => d.eventId === eventId)
}

/** Flip a session open/closed through the authenticated server trust boundary. */
export async function setSessionState(
  event: EventItem,
  session: AttendanceSessionKey,
  status: AttendanceSessionStatus,
  actor: UserProfile,
  setup?: AttendanceSessionSetup,
  _actorMemberships: Membership[] = []
): Promise<void> {
  await callAntiCheatApi('set-session-state', {
    eventId: event.id,
    session,
    status,
    venueName: setup?.venueName ?? null,
    venueNotes: setup?.venueNotes ?? null,
    venueLocation: setup?.venueLocation ?? null,
  }, [event.id, session, status, actor.uid])
}

export async function updateVenueAnchorLocation(
  eventId: string,
  session: AttendanceSessionKey,
  actor: UserProfile,
  location: AttendanceLocation
) {
  await callAntiCheatApi('update-venue-location', {
    eventId,
    session,
    location,
  }, [eventId, session, actor.uid, location.capturedAt])
}

/** Materialize ABSENT records for every registered member who was not scanned
 *  in this session, and notify those who get fined. Runs only when the officer
 *  chooses to — closing a session never fines anyone by itself. */
export async function markAbsencesForSession(
  event: EventItem,
  session: AttendanceSessionKey,
  orgMembers: { userId: string; displayName: string }[],
  actor: UserProfile
): Promise<{ created: number; fined: number }> {
  const records = await listAttendanceForEvent(event.id, event.organizationId)
  const haveRecord = new Set(records.filter((r) => (r.session ?? 'am_in') === session).map((r) => r.userId))
  const missing = orgMembers.filter((m) => !haveRecord.has(m.userId))
  if (missing.length === 0) return { created: 0, fined: 0 }

  const config = event.attendance
  const mandatory = config?.mandatory ?? true
  const fineAmount = mandatory && config?.enabled ? (config.fines[session] ?? 0) : 0
  const currency = config?.currency ?? 'PHP'

  const batch = writeBatch(db)
  for (const m of missing) {
    batch.set(doc(attendanceCol), {
      eventId: event.id,
      eventTitle: event.title,
      userId: m.userId,
      displayName: m.displayName,
      organizationId: event.organizationId,
      session,
      status: 'ABSENT',
      checkedInAt: null,
      checkedOutAt: null,
      recordedBy: actor.uid,
      recordedByName: actor.displayName,
      createdAt: serverTimestamp(),
    })
  }
  await batch.commit()

  if (fineAmount > 0) {
    await notifyUsers(missing.map((m) => m.userId).filter((u) => u !== actor.uid), {
      type: 'ATTENDANCE',
      title: `Absence recorded: ${event.title}`,
      message: `You were marked absent for ${ATTENDANCE_SESSION_LABELS[session]} (fine ${fineAmount} ${currency}). Contact your organization officer if this is a mistake.`,
      link: '/attendance',
      organizationId: event.organizationId,
    }).catch(() => undefined)
  }
  return { created: missing.length, fined: fineAmount > 0 ? missing.length : 0 }
}

/** Bulk-waive every missing registrant in one action: excuse everyone, no fines. */
export async function waiveAllAbsencesForSession(
  event: EventItem,
  session: AttendanceSessionKey,
  orgMembers: { userId: string; displayName: string }[],
  actor: UserProfile
): Promise<{ waived: number }> {
  const records = await listAttendanceForEvent(event.id, event.organizationId)
  const accountedFor = new Set(records.filter((record) => (record.session ?? 'am_in') === session).map((record) => record.userId))
  const missing = orgMembers.filter((member) => !accountedFor.has(member.userId))
  if (missing.length === 0) return { waived: 0 }

  const batch = writeBatch(db)
  for (const m of missing) {
    batch.set(doc(attendanceCol), {
      eventId: event.id,
      eventTitle: event.title,
      userId: m.userId,
      displayName: m.displayName,
      organizationId: event.organizationId,
      session,
      status: 'ABSENT',
      waived: true,
      waiverReason: `Session waived by ${actor.displayName} — event is over`,
      waivedBy: actor.uid,
      waivedByName: actor.displayName,
      waivedAt: serverTimestamp(),
      checkedInAt: null,
      checkedOutAt: null,
      recordedBy: actor.uid,
      recordedByName: actor.displayName,
      createdAt: serverTimestamp(),
    })
  }
  await batch.commit()

  await notifyUsers(missing.map((m) => m.userId).filter((u) => u !== actor.uid), {
    type: 'ATTENDANCE',
    title: `Attendance waived: ${event.title}`,
    message: `Your absence for ${ATTENDANCE_SESSION_LABELS[session]} has been waived — no fine is due.`,
    link: '/attendance',
    organizationId: event.organizationId,
  }).catch(() => undefined)

  return { waived: missing.length }
}

/** Waive the absence/fine attached to an ABSENT session record and notify the member. */
export async function waiveFine(
  record: AttendanceRecord,
  reason: string,
  actor: UserProfile
): Promise<void> {
  await updateDoc(doc(db, 'attendance', record.id), {
    waived: true,
    waiverReason: reason.trim() || null,
    waivedBy: actor.uid,
    waivedByName: actor.displayName,
    waivedAt: serverTimestamp(),
  })
  await notifyUsers([record.userId].filter((u) => u !== actor.uid), {
    type: 'ATTENDANCE',
    title: `Absence waived: ${record.eventTitle ?? 'Event'}`,
    message: `Your absence for ${ATTENDANCE_SESSION_LABELS[record.session ?? 'am_in']} was waived${reason.trim() ? ` — ${reason.trim()}` : ''}. No fine is due.`,
    link: '/attendance',
    organizationId: record.organizationId,
  }).catch(() => undefined)
}

export async function unwaiveFine(record: AttendanceRecord): Promise<void> {
  await updateDoc(doc(db, 'attendance', record.id), {
    waived: false,
    waiverReason: null,
    waivedBy: null,
    waivedByName: null,
    waivedAt: null,
  })
}

export async function markFinePaid(record: AttendanceRecord, actor: UserProfile): Promise<void> {
  await updateDoc(doc(db, 'attendance', record.id), {
    paid: true,
    paidBy: actor.uid,
    paidByName: actor.displayName,
    paidAt: serverTimestamp(),
  })
}

export async function unmarkFinePaid(record: AttendanceRecord): Promise<void> {
  await updateDoc(doc(db, 'attendance', record.id), {
    paid: false,
    paidBy: null,
    paidByName: null,
    paidAt: null,
  })
}

/** Registration list that degrades gracefully for officers without manageRegistrations. */
export async function listRegistrationsForEventSafe(
  event: EventItem,
  isSuperAdmin: boolean
): Promise<Registration[]> {
  const { listRegistrationsForEvent } = await import('./events')
  return listRegistrationsForEvent(event, isSuperAdmin)
}
