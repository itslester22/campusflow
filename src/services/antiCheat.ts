import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  where,
} from 'firebase/firestore'
import { db } from '../lib/firebase/client'
import type {
  AntiCheatCase,
  AntiCheatCaseStatus,
  AntiCheatEvidence,
  AntiCheatRelationshipEdge,
  AttendanceAuditEvent,
  AttendanceLocation,
  AttendanceLocationCheck,
  AttendanceMethod,
  AttendanceRecord,
  AttendanceSessionDoc,
  AttendanceSessionKey,
  AttendanceVerification,
  EventItem,
  IntegrityVote,
  Membership,
  UserProfile,
} from '../types'
import { riskLevelForScore } from './antiCheatEngine'
import { currentDeviceContext } from './deviceIntegrity'
import { locationAvailability } from './locationIntegrity'
import { callAntiCheatApi } from './secureAntiCheatApi'
import { getUsersByIds } from './users'
import type { RotatingQrCredential } from '../../shared/rotatingQr'

export const DEFAULT_ROTATING_QR_INTERVAL_MS = 5_000
export const ROTATING_QR_GRACE_MS = 5_500
export const EVENT_EVASION_DISTANCE_METERS = 1_000

export const rotatingQrPayload = (credentialId: string) => `cf-ac:v1:${credentialId}`

export function parseRotatingQrPayload(raw: string) {
  const value = raw.trim()
  if (!value.startsWith('cf-ac:v1:')) return null
  const credentialId = value.slice('cf-ac:v1:'.length)
  return /^[a-f0-9-]{24,}$/i.test(credentialId) ? credentialId : null
}

export async function issueRotatingCredential(afterWindow?: number, afterIntervalMs?: number): Promise<RotatingQrCredential> {
  const device = currentDeviceContext()
  return callAntiCheatApi('issue-credential', {
    installationId: device.installationId,
    authSessionId: device.authSessionId,
    ...(afterWindow === undefined ? {} : { afterWindow }),
    ...(afterIntervalMs === undefined ? {} : { afterIntervalMs }),
  }, [device.installationId, afterWindow ?? 'current', Date.now()])
}

export async function resolveRotatingCredential(id: string, organizationId: string) {
  return callAntiCheatApi<{ id: string; userId: string; displayName: string }>(
    'resolve-credential',
    { credentialId: id, organizationId },
    [id, organizationId],
  )
}

export async function retireRotatingCredential(id: string) {
  await deleteDoc(doc(db, 'attendanceCredentials', id)).catch(() => undefined)
}

export interface SubmitSecureAttendanceInput {
  event: EventItem
  session: AttendanceSessionKey
  subject: { userId: string; displayName: string; email?: string; photoURL?: string | null }
  actor: UserProfile
  actorMembership?: Membership
  actorMemberships?: Membership[]
  method: AttendanceMethod
  credentialId?: string | null
  manualReason?: string | null
  scannerLocation?: AttendanceLocation | null
}

export async function submitSecureAttendance(input: SubmitSecureAttendanceInput) {
  const device = currentDeviceContext()
  return callAntiCheatApi<{
    result: 'already' | 'recorded' | 'submitted'
    attendanceId: string
    internalStatus?: AttendanceVerification['internalStatus']
    requiredApprovals?: number
    riskLevel?: string
    scannerRole?: 'ATTENDANCE_CHECKER' | 'APPROVER_ONLY'
    joinedCheckingTeam?: boolean
  }>('submit-attendance', {
    eventId: input.event.id,
    session: input.session,
    subjectId: input.subject.userId,
    subjectName: input.subject.displayName,
    method: input.method,
    credentialId: input.credentialId ?? null,
    manualReason: input.manualReason ?? null,
    scannerLocation: input.scannerLocation ?? null,
    scannerInstallationId: device.installationId,
    authSessionId: device.authSessionId,
  }, [input.event.id, input.session, input.subject.userId, input.method, input.credentialId])
}

export async function listPendingVerifications(organizationId: string, eventId?: string) {
  const snap = await getDocs(query(collection(db, 'attendanceVerifications'), where('organizationId', '==', organizationId)))
  return snap.docs
    .map((item) => ({ id: item.id, ...(item.data() as Omit<AttendanceVerification, 'id'>) }))
    .filter((item) => (!eventId || item.eventId === eventId) && item.internalStatus.startsWith('PENDING_'))
    .sort((a, b) => (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0))
}

export async function approveAttendanceVerification(
  verification: AttendanceVerification,
  actor: UserProfile,
  _membership: Membership | undefined,
  location: AttendanceLocation | null
) {
  const result = await callAntiCheatApi<{ completed: boolean }>('approve-verification', { verificationId: verification.id, location }, [verification.id, actor.uid])
  return result.completed
}

export async function rejectAttendanceVerification(verification: AttendanceVerification, actor: UserProfile, reason: string) {
  await callAntiCheatApi('reject-verification', { verificationId: verification.id, reason }, [verification.id, actor.uid, reason])
}

export async function submitOfficerAttendanceReview(
  verification: AttendanceVerification,
  actor: UserProfile,
  _membership: Membership | undefined,
  vote: 'PRESENT' | 'NOT_SEEN' | 'UNSURE',
  reason = '',
  location: AttendanceLocation | null = null
) {
  const result = await callAntiCheatApi<{ completed: boolean }>('review-verification', {
    verificationId: verification.id,
    vote,
    reason,
    location,
  }, [verification.id, actor.uid, vote])
  return result.completed
}

export interface ActiveCheckingOfficer {
  id: string
  eventId: string
  sessionId?: string
  organizationId: string
  userId: string
  displayName?: string
  officerPosition?: string | null
  organizationRole?: string | null
  roleLabels?: string[]
  profilePhotoURL?: string | null
  active?: boolean
  isVenueAnchor?: boolean
}

export async function listCheckingOfficers(
  eventId: string,
  organizationId: string,
  sessionId?: string
): Promise<ActiveCheckingOfficer[]> {
  const snap = await getDocs(query(collection(db, 'attendanceCheckingOfficers'), where('organizationId', '==', organizationId)))
  const officers = snap.docs
    .map((item) => ({ id: item.id, ...item.data() } as ActiveCheckingOfficer))
    .filter((item) => item.eventId === eventId && item.active && (!sessionId || item.sessionId === sessionId))
  const profiles = await getUsersByIds(officers.map((officer) => officer.userId)).catch(() => [])
  const byId = new Map(profiles.map((profile) => [profile.uid, profile]))
  return officers.map((officer) => {
    const profile = byId.get(officer.userId)
    if (!profile) return officer
    return {
      ...officer,
      displayName: profile.displayName || officer.displayName,
      profilePhotoURL: profile.photoURL ?? null,
    }
  })
}

export async function submitIntegrityVote(input: {
  eventId: string
  organizationId: string
  session: AttendanceSessionKey
  targetOfficerId: string
  voter: UserProfile
  vote: IntegrityVote['vote']
}) {
  if (input.targetOfficerId === input.voter.uid) throw new Error('You cannot vote on your own presence.')
  const id = `${input.eventId}__${input.session}__${input.targetOfficerId}__${input.voter.uid}`
  await callAntiCheatApi('integrity-vote', {
    eventId: input.eventId,
    organizationId: input.organizationId,
    session: input.session,
    targetOfficerId: input.targetOfficerId,
    vote: input.vote,
  }, [id])
}

export async function recordLocationCheckpoint(input: {
  record: AttendanceRecord
  profile: UserProfile
  checkpointMinutes: 10 | 20 | 30
  sessionDoc: AttendanceSessionDoc | null
  location: AttendanceLocation | null
  locationStatus?: import('../types').LocationAvailability
}) {
  const id = `${input.record.id}__${input.checkpointMinutes}`
  await callAntiCheatApi('location-checkpoint', {
    attendanceId: input.record.id,
    checkpointMinutes: input.checkpointMinutes,
    location: input.location,
    locationStatus: locationAvailability(input.location, input.locationStatus),
  }, [id])
}

export async function listAntiCheatCases(): Promise<AntiCheatCase[]> {
  const snap = await getDocs(query(collection(db, 'antiCheatCases'), orderBy('updatedAt', 'desc'), limit(300)))
  return snap.docs.map((item) => {
    const legacy = item.data() as Record<string, unknown>
    const data = legacy as Partial<Omit<AntiCheatCase, 'id'>>
    const legacyLevel = String(data.riskLevel ?? legacy.level ?? '').toUpperCase() as AntiCheatCase['riskLevel']
    const levelFloor = { NORMAL: 0, WATCH: 15, SUSPICIOUS: 35, HIGH: 60, CRITICAL: 80 }[legacyLevel] ?? 0
    const riskScore = Number(data.riskScore ?? legacy.score ?? legacy.suspicionScore ?? levelFloor)
    const legacySubject = legacy.subject && typeof legacy.subject === 'object' ? legacy.subject as Record<string, unknown> : {}
    const evidenceItems = Array.isArray(data.evidence)
      ? data.evidence
      : Array.isArray(legacy.signals)
        ? legacy.signals.filter((signal): signal is AntiCheatEvidence => Boolean(signal && typeof signal === 'object'))
        : []
    return {
      id: item.id,
      attendanceId: data.attendanceId ?? null,
      eventId: data.eventId ?? null,
      eventTitle: data.eventTitle ?? null,
      organizationId: data.organizationId ?? null,
      subjectId: String(data.subjectId ?? legacy.userId ?? legacy.memberId ?? legacy.officerId ?? legacySubject.id ?? 'unknown'),
      subjectName: String(data.subjectName ?? legacy.userName ?? legacy.memberName ?? legacy.officerName ?? legacySubject.displayName ?? legacySubject.name ?? 'Unknown subject'),
      subjectKind: data.subjectKind ?? 'MEMBER',
      relatedUserIds: Array.isArray(data.relatedUserIds) ? data.relatedUserIds : [],
      relatedDeviceIds: Array.isArray(data.relatedDeviceIds) ? data.relatedDeviceIds : [],
      relatedAttendanceIds: Array.isArray(data.relatedAttendanceIds) ? data.relatedAttendanceIds : [],
      riskScore,
      riskLevel: data.riskLevel ?? (legacyLevel in { NORMAL: 1, WATCH: 1, SUSPICIOUS: 1, HIGH: 1, CRITICAL: 1 } ? legacyLevel : riskLevelForScore(riskScore)),
      status: data.status ?? 'OPEN',
      headline: data.headline ?? String(legacy.title ?? legacy.category ?? 'Potential attendance manipulation'),
      summary: data.summary ?? String(legacy.description ?? 'Historical anti-cheat evidence requires review.'),
      evidence: evidenceItems,
      createdAt: data.createdAt,
      updatedAt: data.updatedAt,
      resolvedAt: data.resolvedAt ?? null,
      resolvedBy: data.resolvedBy ?? null,
      resolutionNote: data.resolutionNote ?? null,
    }
  })
}

export async function listAttendanceAuditEvents(): Promise<AttendanceAuditEvent[]> {
  const snap = await getDocs(query(collection(db, 'attendanceAudit'), orderBy('createdAt', 'desc'), limit(500)))
  return snap.docs.map((item) => ({ id: item.id, ...(item.data() as Omit<AttendanceAuditEvent, 'id'>) }))
}

export async function listAntiCheatRelationships(): Promise<AntiCheatRelationshipEdge[]> {
  const snap = await getDocs(query(collection(db, 'antiCheatRelationships'), orderBy('riskScore', 'desc'), limit(300)))
  return snap.docs.map((item) => ({ id: item.id, ...(item.data() as Omit<AntiCheatRelationshipEdge, 'id'>) }))
}

export async function listAttendanceLocationChecks(): Promise<AttendanceLocationCheck[]> {
  const snap = await getDocs(query(collection(db, 'attendanceLocationChecks'), orderBy('createdAt', 'desc'), limit(500)))
  return snap.docs.map((item) => ({ id: item.id, ...(item.data() as Omit<AttendanceLocationCheck, 'id'>) }))
}

export async function listAllAttendanceVerifications(): Promise<AttendanceVerification[]> {
  const snap = await getDocs(query(collection(db, 'attendanceVerifications'), orderBy('updatedAt', 'desc'), limit(500)))
  return snap.docs.map((item) => ({ id: item.id, ...(item.data() as Omit<AttendanceVerification, 'id'>) }))
}

export async function listIntegrityVotes(): Promise<IntegrityVote[]> {
  const snap = await getDocs(query(collection(db, 'integrityVotes'), orderBy('createdAt', 'desc'), limit(500)))
  return snap.docs.map((item) => ({ id: item.id, ...(item.data() as Omit<IntegrityVote, 'id'>) }))
}

export interface AntiCheatCaseContext {
  users: Array<Pick<UserProfile, 'uid' | 'displayName' | 'email' | 'globalRole' | 'photoURL'>>
  attendance: AttendanceRecord[]
  devices: Array<{
    id: string
    lastUserName?: string | null
    knownUserIds: string[]
    lastSeenAt?: UserProfile['lastLoginAt']
  }>
}

export async function getAntiCheatCaseContext(item: AntiCheatCase): Promise<AntiCheatCaseContext> {
  const attendanceIds = [...new Set([item.attendanceId, ...item.relatedAttendanceIds].filter((id): id is string => Boolean(id)))]
  const [userDocs, attendanceDocs, deviceDocs] = await Promise.all([
    Promise.all(item.relatedUserIds.map((id) => getDoc(doc(db, 'users', id)))),
    Promise.all(attendanceIds.map((id) => getDoc(doc(db, 'attendance', id)))),
    Promise.all(item.relatedDeviceIds.map((id) => getDoc(doc(db, 'deviceInstallations', id)))),
  ])
  return {
    users: userDocs.filter((item) => item.exists()).map((item) => ({
      uid: item.id,
      displayName: String(item.data().displayName ?? 'User'),
      email: String(item.data().email ?? ''),
      globalRole: item.data().globalRole,
      photoURL: item.data().photoURL ?? null,
    })),
    attendance: attendanceDocs.filter((item) => item.exists()).map((item) => ({
      id: item.id,
      ...(item.data() as Omit<AttendanceRecord, 'id'>),
    })),
    devices: deviceDocs.filter((item) => item.exists()).map((item) => ({
      id: item.id,
      lastUserName: typeof item.data().lastUserName === 'string' ? item.data().lastUserName : null,
      knownUserIds: Array.isArray(item.data().knownUserIds) ? item.data().knownUserIds.map(String) : [],
      lastSeenAt: item.data().lastSeenAt,
    })),
  }
}

export async function resolveAntiCheatCase(item: AntiCheatCase, actor: UserProfile, status: AntiCheatCaseStatus, note: string) {
  await callAntiCheatApi('resolve-case', { caseId: item.id, status, note }, [item.id, status, actor.uid])
}

export async function superAdminAttendanceAction(input: {
  item: AntiCheatCase
  actor: UserProfile
  action: 'APPROVE' | 'REJECT' | 'REVOKE' | 'FORCE_PRESENT' | 'FORCE_TIME_IN' | 'FORCE_TIME_OUT'
  reason: string
}) {
  await callAntiCheatApi('super-admin-attendance', {
    caseId: input.item.id,
    overrideAction: input.action,
    reason: input.reason,
  }, [input.item.id, input.action, input.actor.uid])
}

export async function superAdminForceAttendance(input: {
  event: EventItem
  session: AttendanceSessionKey
  subject: { userId: string; displayName: string }
  actor: UserProfile
  action: 'FORCE_PRESENT' | 'FORCE_TIME_IN' | 'FORCE_TIME_OUT'
  reason: string
}) {
  await callAntiCheatApi('super-admin-attendance', {
    eventId: input.event.id,
    session: input.session,
    subjectId: input.subject.userId,
    subjectName: input.subject.displayName,
    overrideAction: input.action,
    reason: input.reason,
  }, [input.event.id, input.session, input.subject.userId, input.action, input.actor.uid])
}
