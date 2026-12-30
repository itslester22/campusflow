import { randomUUID } from 'node:crypto'
import { FieldValue, Timestamp, type DocumentData } from 'firebase-admin/firestore'
import { adminDb as db } from './firebaseAdmin.js'
import {
  ApiError,
  requireAttendanceManager,
  requireSuperAdmin,
  type AuthenticatedActor,
} from './http.js'
import { loadAntiCheatSettings, protectionEnabled } from './antiCheatSettings.js'

type JsonObject = Record<string, unknown>

const EVIDENCE_WEIGHTS: Record<string, number> = {
  QR_REPLAY: 38,
  MULTI_ACCOUNT_DEVICE: 40,
  SAME_DEVICE_SCANNER_SUBJECT: 46,
  ID_ATTENDANCE: 16,
  MANUAL_ATTENDANCE: 24,
  OFF_VENUE_SCANNER: 36,
  SUSPICIOUS_VENUE_MOVEMENT: 22,
  INTEGRITY_NOT_SEEN: 28,
  RELATIONSHIP_CONCENTRATION: 26,
  APPROVAL_RING: 30,
  COLLUSION_CLUSTER: 42,
  METHOD_SWITCH: 14,
  UNUSUAL_TIMING: 10,
  EVENT_EVASION: 40,
  LOCATION_EVASION: 24,
  SCANNER_LOCATION_EVASION: 38,
}

const RELATION_WEIGHTS: Record<string, number> = {
  SCANNED: 1,
  APPROVED: 2,
  MANUAL_ENTRY: 6,
  ID_ATTENDANCE: 4,
  SAME_DEVICE: 12,
}

const millis = (value: unknown) => value instanceof Timestamp ? value.toMillis() : 0
const text = (value: unknown, fallback = '') => typeof value === 'string' ? value.trim() : fallback
const stringArray = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').slice(0, 100) : []

const SESSION_KEYS = ['am_in', 'am_out', 'pm_in', 'pm_out'] as const
const ATTENDANCE_METHODS = ['ROTATING_QR', 'STUDENT_ID', 'MANUAL', 'SUPER_ADMIN'] as const

function eventEvasionDistanceMeters() {
  const configured = Number(process.env.EVENT_EVASION_DISTANCE_METERS)
  return Number.isFinite(configured) && configured >= 100 && configured <= 50_000
    ? configured
    : 1_000
}

function enumValue<T extends string>(value: unknown, values: readonly T[], name: string): T {
  if (typeof value !== 'string' || !values.includes(value as T)) throw new ApiError(400, `${name} is invalid.`)
  return value as T
}

function attendanceKey(eventId: string, session: string, userId: string) {
  return `${eventId}__${session}__${userId}`
}

function actorRole(actor: AuthenticatedActor, membership: DocumentData | null) {
  return actor.globalRole === 'SUPER_ADMIN'
    ? 'Super Admin'
    : text(membership?.officerPosition, text(membership?.role, 'Member'))
}

function approvalIdentity(actor: AuthenticatedActor, membership: DocumentData | null, activeCheckingOfficerIds: string[]) {
  const position = text(membership?.officerPosition).toLowerCase()
  const isHigherAuthority = actor.globalRole === 'SUPER_ADMIN' || position.includes('president') || position.includes('governor')
  return {
    userId: actor.uid,
    displayName: actor.name,
    roleLabel: actorRole(actor, membership),
    isCheckingOfficer: activeCheckingOfficerIds.includes(actor.uid),
    isHigherAuthority,
    isOrganizationAuthority: actor.globalRole === 'SUPER_ADMIN' || membership?.role === 'ADMIN' || isHigherAuthority,
    approvedAt: Timestamp.now(),
  }
}

function approvalRequirement(input: {
  method: string
  subjectRole?: string | null
  officerPosition?: string | null
  activeCheckingOfficerIds: string[]
  subjectId: string
}) {
  const position = (input.officerPosition ?? '').toLowerCase()
  const isGovernor = position.includes('governor')
  const isPresident = position.includes('president')
  const isOfficer = input.subjectRole === 'ADMIN' || input.subjectRole === 'MODERATOR'
  const activeCheckingOfficerIds = [...new Set(input.activeCheckingOfficerIds)]
  const subjectIsChecker = activeCheckingOfficerIds.includes(input.subjectId)
  const otherCheckers = activeCheckingOfficerIds.filter((id) => id !== input.subjectId)
  const base = {
    activeCheckingOfficerIds,
    requiredCheckingOfficerIds: [] as string[],
    requiresHigherAuthority: false,
    requiresOrganizationAuthority: false,
    requiresIntegrity: false,
  }
  if (input.method === 'SUPER_ADMIN' || (!isOfficer && input.method === 'ROTATING_QR')) {
    return { ...base, approvals: 0, authority: 'NONE', status: 'VERIFIED_CLEAN' }
  }
  if (isGovernor) return {
    ...base,
    approvals: Math.max(1, otherCheckers.length) + 1,
    authority: 'INTEGRITY',
    status: 'PENDING_OFFICER_APPROVAL',
    requiredCheckingOfficerIds: otherCheckers,
    requiresOrganizationAuthority: true,
    requiresIntegrity: true,
  }
  if (isPresident) return {
    ...base,
    approvals: Math.max(1, otherCheckers.length),
    authority: 'INTEGRITY',
    status: 'PENDING_OFFICER_APPROVAL',
    requiredCheckingOfficerIds: otherCheckers,
    requiresIntegrity: true,
  }
  if (subjectIsChecker) {
    const needsLoopBreaker = activeCheckingOfficerIds.length <= 2
    return {
      ...base,
      approvals: Math.max(1, otherCheckers.length) + (needsLoopBreaker ? 1 : 0),
      authority: needsLoopBreaker ? 'PRESIDENT_OR_GOVERNOR' : 'OFFICER',
      status: 'PENDING_OFFICER_APPROVAL',
      requiredCheckingOfficerIds: otherCheckers,
      requiresHigherAuthority: needsLoopBreaker,
    }
  }
  if (isOfficer) {
    const needsHigherAuthority = activeCheckingOfficerIds.length < 2
    return {
      ...base,
      approvals: activeCheckingOfficerIds.length >= 2 ? activeCheckingOfficerIds.length : 2,
      authority: needsHigherAuthority ? 'PRESIDENT_OR_GOVERNOR' : 'OFFICER',
      status: 'PENDING_OFFICER_APPROVAL',
      requiredCheckingOfficerIds: activeCheckingOfficerIds,
      requiresHigherAuthority: needsHigherAuthority,
    }
  }
  return {
    ...base,
    approvals: 2,
    authority: 'OFFICER',
    status: input.method === 'STUDENT_ID' ? 'PENDING_ID_APPROVAL' : 'PENDING_MANUAL_APPROVAL',
  }
}

function checkingOfficerParticipation(input: {
  activeCheckingOfficerIds: string[]
  scannerId: string
  subjectId: string
}) {
  const currentIds = [...new Set(input.activeCheckingOfficerIds)]
  const scannerWasCheckingOfficer = currentIds.includes(input.scannerId)
  const subjectWasCheckingOfficer = currentIds.includes(input.subjectId)
  const approvalOnly = !scannerWasCheckingOfficer && subjectWasCheckingOfficer
  const joinedCheckingTeam = !scannerWasCheckingOfficer && !subjectWasCheckingOfficer
  return {
    activeCheckingOfficerIds: joinedCheckingTeam ? [...currentIds, input.scannerId] : currentIds,
    scannerIsCheckingOfficer: scannerWasCheckingOfficer || joinedCheckingTeam,
    joinedCheckingTeam,
    approvalOnly,
  }
}

function verificationApprovalGatesSatisfied(data: DocumentData, approvers: JsonObject[], requiredApprovals: number) {
  const unique = new Map(approvers.map((item) => [text(item.userId), item]))
  const requiredCheckers = [...new Set(stringArray(data.requiredCheckingOfficerIds))]
  return unique.size >= requiredApprovals
    && requiredCheckers.every((id) => unique.has(id))
    && (!data.requiresHigherAuthority || [...unique.values()].some((item) => item.isHigherAuthority === true && !requiredCheckers.includes(text(item.userId))))
    && (!data.requiresOrganizationAuthority || [...unique.values()].some((item) => item.isOrganizationAuthority === true && !requiredCheckers.includes(text(item.userId))))
    && (!data.requiresIntegrity || Boolean(data.integrityConfirmedAt))
}

function evidenceItem(type: string, label: string, description: string, metadata?: JsonObject, sourceId?: string) {
  return {
    type,
    label,
    description,
    weight: EVIDENCE_WEIGHTS[type],
    occurredAt: Date.now(),
    sourceId: sourceId ?? null,
    metadata: metadata ?? null,
  }
}

function boundaryTiming(event: DocumentData, session: string) {
  const value = session.endsWith('_in') ? event.startTime : event.endTime
  if (typeof value !== 'string' || !/^\d{2}:\d{2}$/.test(value)) return false
  const [hours, minutes] = value.split(':').map(Number)
  const boundary = new Date()
  boundary.setHours(hours, minutes, 0, 0)
  return Math.abs(Date.now() - boundary.getTime()) <= 180_000
}

async function eligibleApprover(actor: AuthenticatedActor, verification: DocumentData) {
  if (actor.globalRole === 'SUPER_ADMIN') return null
  const membership = await requireAttendanceManager(actor, text(verification.organizationId))
  const checkerIds = stringArray(verification.activeCheckingOfficerIds ?? verification.requiredCheckingOfficerIds)
  if (checkerIds.includes(actor.uid)) return membership
  const position = text(membership?.officerPosition).toLowerCase()
  const authorized = membership?.role === 'ADMIN'
    || membership?.role === 'MODERATOR'
    || stringArray(membership?.permissions).includes('manageAttendance')
    || position.includes('president')
    || position.includes('governor')
  if (!authorized) throw new ApiError(403, 'Only an authorized attendance verifier may approve this record.')
  const ownId = attendanceKey(text(verification.eventId), text(verification.session), actor.uid)
  const [attendance, ownVerification] = await Promise.all([
    db.collection('attendance').doc(ownId).get(),
    db.collection('attendanceVerifications').doc(ownId).get(),
  ])
  if (attendance.data()?.status !== 'PRESENT' && ownVerification.data()?.internalStatus !== 'VERIFIED_CLEAN') {
    throw new ApiError(403, 'Authorized officers must have verified attendance before approving another person.')
  }
  return membership
}

const aggregateEvidenceRisk = (evidence: JsonObject[]) => {
  const byType = new Map<string, number>()
  for (const item of evidence) {
    const type = text(item.type)
    const weight = EVIDENCE_WEIGHTS[type]
    if (weight !== undefined) byType.set(type, Math.max(byType.get(type) ?? 0, weight))
  }
  const values = [...byType.values()]
  return Math.min(100, values.reduce((total, value) => total + value, 0) + (values.length >= 3 ? 12 : values.length >= 2 ? 5 : 0))
}

const riskLevel = (score: number) => score >= 80 ? 'CRITICAL' : score >= 60 ? 'HIGH' : score >= 35 ? 'SUSPICIOUS' : score >= 15 ? 'WATCH' : 'NORMAL'

const distanceMeters = (a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) => {
  const radians = (degrees: number) => degrees * Math.PI / 180
  const earthRadius = 6_371_000
  const deltaLatitude = radians(b.latitude - a.latitude)
  const deltaLongitude = radians(b.longitude - a.longitude)
  const firstLatitude = radians(a.latitude)
  const secondLatitude = radians(b.latitude)
  const h = Math.sin(deltaLatitude / 2) ** 2
    + Math.cos(firstLatitude) * Math.cos(secondLatitude) * Math.sin(deltaLongitude / 2) ** 2
  return 2 * earthRadius * Math.asin(Math.sqrt(h))
}

function locationValue(value: unknown) {
  if (!value || typeof value !== 'object') return null
  const candidate = value as JsonObject
  const latitude = Number(candidate.latitude)
  const longitude = Number(candidate.longitude)
  const accuracy = Number(candidate.accuracy)
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) return null
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) return null
  if (!Number.isFinite(accuracy) || accuracy < 0 || accuracy > 100_000) return null
  return { latitude, longitude, accuracy }
}

function canonicalEvidence(value: unknown, sourcePrefix: string): JsonObject[] {
  if (!Array.isArray(value)) throw new ApiError(400, 'Evidence is required.')
  const result: JsonObject[] = []
  for (const [index, item] of value.slice(0, 20).entries()) {
    if (!item || typeof item !== 'object') continue
    const input = item as JsonObject
    const type = text(input.type)
    const weight = EVIDENCE_WEIGHTS[type]
    if (weight === undefined) throw new ApiError(400, 'Unsupported anti-cheat evidence type.')
    result.push({
      type,
      label: text(input.label, type.replaceAll('_', ' ')).slice(0, 240),
      description: text(input.description, 'Trusted server review signal.').slice(0, 1_000),
      weight,
      occurredAt: Date.now(),
      sourceId: `${sourcePrefix}:${type}:${index}`,
      metadata: input.metadata && typeof input.metadata === 'object' ? input.metadata : null,
    })
  }
  if (result.length === 0) throw new ApiError(400, 'At least one valid evidence item is required.')
  return result
}

async function mergeCase(input: {
  caseId: string
  attendanceId?: string | null
  eventId?: string | null
  eventTitle?: string | null
  organizationId: string
  subjectId: string
  subjectName: string
  subjectKind: string
  relatedUserIds?: string[]
  relatedDeviceIds?: string[]
  relatedAttendanceIds?: string[]
  headline: string
  evidence: JsonObject[]
}) {
  const caseRef = db.collection('antiCheatCases').doc(input.caseId.slice(0, 1_400))
  await db.runTransaction(async (transaction) => {
    const existing = await transaction.get(caseRef)
    const old = existing.data() ?? {}
    const oldEvidence = Array.isArray(old.evidence) ? old.evidence as JsonObject[] : []
    const combinedEvidence = [...oldEvidence, ...input.evidence]
      .filter((item, index, all) => all.findIndex((candidate) =>
        candidate.type === item.type && candidate.sourceId === item.sourceId
      ) === index)
      .slice(-80)
    const score = aggregateEvidenceRisk(combinedEvidence)
    transaction.set(caseRef, {
      attendanceId: input.attendanceId ?? old.attendanceId ?? null,
      eventId: input.eventId ?? old.eventId ?? null,
      eventTitle: input.eventTitle ?? old.eventTitle ?? null,
      organizationId: input.organizationId,
      subjectId: input.subjectId,
      subjectName: input.subjectName || old.subjectName || 'Attendance subject',
      subjectKind: input.subjectKind || old.subjectKind || 'MEMBER',
      relatedUserIds: [...new Set([...stringArray(old.relatedUserIds), ...(input.relatedUserIds ?? [])])],
      relatedDeviceIds: [...new Set([...stringArray(old.relatedDeviceIds), ...(input.relatedDeviceIds ?? [])])],
      relatedAttendanceIds: [...new Set([...stringArray(old.relatedAttendanceIds), ...(input.relatedAttendanceIds ?? [])])],
      riskScore: score,
      riskLevel: riskLevel(score),
      status: 'OPEN',
      headline: input.headline,
      summary: combinedEvidence.map((item) => text(item.label, text(item.type))).slice(-4).join(' · '),
      evidence: combinedEvidence,
      createdAt: old.createdAt ?? FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
      resolvedAt: null,
      resolvedBy: null,
      resolutionNote: null,
    }, { merge: false })
  })
}

type Relationship = {
  id: string
  fromId: string
  fromName: string
  fromKind: string
  toId: string
  toName: string
  toKind: string
  relation: string
  organizationId: string
  count: number
  riskScore: number
  relatedAttendanceIds: string[]
}

async function recordRelationship(actor: AuthenticatedActor, payload: JsonObject, requestId: string) {
  const settings = await loadAntiCheatSettings()
  const organizationId = text(payload.organizationId)
  await requireAttendanceManager(actor, organizationId)
  const toId = text(payload.toId)
  const relation = text(payload.relation)
  if (!toId || !(relation in RELATION_WEIGHTS)) throw new ApiError(400, 'Relationship interaction is invalid.')
  const [targetUser, targetMembership] = await Promise.all([
    db.collection('users').doc(toId).get(),
    db.collection('memberships').doc(`${toId}__${organizationId}`).get(),
  ])
  const targetMembershipData = targetMembership.data()
  const targetIsOfficer = targetMembershipData?.role === 'ADMIN'
    || targetMembershipData?.role === 'MODERATOR'
    || text(targetMembershipData?.officerPosition).length > 0
  const relationshipId = `${actor.uid}__${toId}__${relation}`
  const relationshipRef = db.collection('antiCheatRelationships').doc(relationshipId)
  const receiptRef = db.collection('antiCheatApiReceipts').doc(`relationship_${actor.uid}_${requestId}`.slice(0, 1_400))
  let changed: Relationship | null = null
  await db.runTransaction(async (transaction) => {
    const [existing, receipt] = await Promise.all([transaction.get(relationshipRef), transaction.get(receiptRef)])
    if (receipt.exists) return
    const old = existing.data() ?? {}
    const relatedAttendanceIds = new Set(stringArray(old.relatedAttendanceIds))
    const attendanceId = text(payload.attendanceId)
    if (attendanceId) {
      const attendance = await transaction.get(db.collection('attendance').doc(attendanceId))
      if (!attendance.exists || attendance.data()?.organizationId !== organizationId) throw new ApiError(400, 'Relationship attendance is invalid.')
      const attendanceData = attendance.data()!
      if (attendanceData.userId !== toId) throw new ApiError(400, 'Relationship subject does not match attendance.')
      if (['SCANNED', 'MANUAL_ENTRY', 'ID_ATTENDANCE'].includes(relation) && attendanceData.recordedBy !== actor.uid) {
        throw new ApiError(403, 'Only the attendance recorder can submit this interaction.')
      }
      if (relation === 'MANUAL_ENTRY' && attendanceData.method !== 'MANUAL') throw new ApiError(400, 'Attendance method does not match.')
      if (relation === 'ID_ATTENDANCE' && attendanceData.method !== 'STUDENT_ID') throw new ApiError(400, 'Attendance method does not match.')
      if (relation === 'APPROVED') {
        const verification = await transaction.get(db.collection('attendanceVerifications').doc(attendanceId))
        const approved = Array.isArray(verification.data()?.approvers)
          && verification.data()!.approvers.some((item: unknown) => Boolean(item && typeof item === 'object' && (item as JsonObject).userId === actor.uid))
        if (!approved) throw new ApiError(403, 'Approval interaction could not be verified.')
      }
      relatedAttendanceIds.add(attendanceId)
    }
    changed = {
      id: relationshipId,
      fromId: actor.uid,
      fromName: actor.name,
      fromKind: text(payload.fromKind, 'OFFICER'),
      toId,
      toName: text(targetUser.data()?.displayName, text(payload.toName, 'Attendance subject')),
      toKind: targetIsOfficer ? 'OFFICER' : 'MEMBER',
      relation,
      organizationId,
      count: Number(old.count ?? 0) + 1,
      riskScore: Math.min(100, Number(old.riskScore ?? 0) + RELATION_WEIGHTS[relation]!),
      relatedAttendanceIds: [...relatedAttendanceIds].slice(-100),
    }
    transaction.set(relationshipRef, {
      ...changed,
      firstSeenAt: old.firstSeenAt ?? FieldValue.serverTimestamp(),
      lastSeenAt: FieldValue.serverTimestamp(),
    }, { merge: false })
    transaction.set(receiptRef, { action: 'relationship', actorId: actor.uid, processedAt: FieldValue.serverTimestamp() })
  })
  if (changed && protectionEnabled(settings, 'riskDetectionEnabled')) await correlateRelationships(changed)
  return { recorded: Boolean(changed) }
}

async function correlateRelationships(changed: Relationship) {
  if (changed.fromKind === 'OFFICER' && changed.toKind === 'MEMBER' && (changed.count >= 5 || changed.riskScore >= 24)) {
    await mergeCase({
      caseId: `relationship_${changed.id}`,
      attendanceId: changed.relatedAttendanceIds[changed.relatedAttendanceIds.length - 1] ?? null,
      organizationId: changed.organizationId,
      subjectId: changed.toId,
      subjectName: changed.toName,
      subjectKind: 'MEMBER',
      relatedUserIds: [changed.fromId, changed.toId],
      relatedAttendanceIds: changed.relatedAttendanceIds,
      headline: 'Potential attendance manipulation',
      evidence: canonicalEvidence([{
        type: 'RELATIONSHIP_CONCENTRATION',
        label: 'Repeated attendance relationship',
        description: 'The same officer repeatedly handled attendance actions for this member.',
        metadata: { interactionCount: changed.count, relationshipRisk: changed.riskScore },
      }], changed.id),
    })
  }

  if (changed.relation === 'APPROVED' && changed.fromKind === 'OFFICER' && changed.toKind === 'OFFICER') {
    const reciprocal = await db.collection('antiCheatRelationships').doc(`${changed.toId}__${changed.fromId}__APPROVED`).get()
    const reciprocalData = reciprocal.data()
    const reciprocalCount = Number(reciprocalData?.count ?? 0)
    const combinedCount = changed.count + reciprocalCount
    if (reciprocalCount >= 2 || combinedCount >= 5) {
      const users = [changed.fromId, changed.toId].sort()
      const attendanceIds = [...new Set([...changed.relatedAttendanceIds, ...stringArray(reciprocalData?.relatedAttendanceIds)])]
      await mergeCase({
        caseId: `approval_ring_${users.join('_')}`,
        attendanceId: attendanceIds[attendanceIds.length - 1] ?? null,
        organizationId: changed.organizationId,
        subjectId: users[0]!,
        subjectName: `${changed.fromName} ↔ ${changed.toName}`,
        subjectKind: 'OFFICER',
        relatedUserIds: users,
        relatedAttendanceIds: attendanceIds,
        headline: combinedCount >= 8 ? 'Possible collusion' : 'Recurring mutual approval pattern',
        evidence: canonicalEvidence([{
          type: combinedCount >= 8 ? 'COLLUSION_CLUSTER' : 'APPROVAL_RING',
          label: combinedCount >= 8 ? 'Recurring approval cluster' : 'Recurring mutual approval pattern',
          description: 'Officers repeatedly appear in each other’s attendance approval paths.',
          metadata: { forwardApprovals: changed.count, reciprocalApprovals: reciprocalCount },
        }], changed.id),
      })
    }
  }
  if (changed.count >= 3) await detectCollusionCluster(changed.organizationId)
}

async function detectCollusionCluster(organizationId: string) {
  const snapshot = await db.collection('antiCheatRelationships').where('organizationId', '==', organizationId).get()
  const edges = snapshot.docs
    .map((item) => ({ id: item.id, ...item.data() } as Relationship))
    .filter((edge) => edge.fromKind === 'OFFICER' && edge.toKind === 'MEMBER' && edge.count >= 3)
  const targets = new Map<string, Set<string>>()
  for (const edge of edges) targets.set(edge.fromId, new Set([...(targets.get(edge.fromId) ?? []), edge.toId]))
  const officers = [...targets.keys()].sort()
  for (let left = 0; left < officers.length; left += 1) {
    for (let right = left + 1; right < officers.length; right += 1) {
      const first = officers[left]!
      const second = officers[right]!
      const overlap = [...(targets.get(first) ?? [])].filter((member) => targets.get(second)?.has(member)).sort()
      if (overlap.length < 2) continue
      const clusterEdges = edges.filter((edge) => [first, second].includes(edge.fromId) && overlap.includes(edge.toId))
      const interactionCount = clusterEdges.reduce((total, edge) => total + edge.count, 0)
      await mergeCase({
        caseId: `cluster_${organizationId}_${first}_${second}_${overlap.join('_')}`,
        organizationId,
        subjectId: `cluster_${first}_${second}`,
        subjectName: `2 officers · ${overlap.length} members`,
        subjectKind: 'CLUSTER',
        relatedUserIds: [first, second, ...overlap],
        relatedAttendanceIds: [...new Set(clusterEdges.flatMap((edge) => edge.relatedAttendanceIds))],
        headline: 'Possible collusion cluster',
        evidence: canonicalEvidence([{
          type: 'COLLUSION_CLUSTER',
          label: 'Recurring officer/member attendance cluster',
          description: 'At least two officers repeatedly handled attendance for the same member group.',
          metadata: { officerCount: 2, memberCount: overlap.length, interactionCount },
        }], `${organizationId}:${first}:${second}`),
      })
      return
    }
  }
}

type Approval = { userId?: string; isHigherAuthority?: boolean; isOrganizationAuthority?: boolean }

function approvalGatesSatisfied(verification: JsonObject, integrityConfirmed: boolean) {
  const approvers = Array.isArray(verification.approvers) ? verification.approvers as Approval[] : []
  const uniqueApprovers = new Map(approvers.map((approver) => [String(approver.userId), approver]))
  const requiredCheckers = stringArray(verification.requiredCheckingOfficerIds)
  return uniqueApprovers.size >= Number(verification.requiredApprovals ?? 0)
    && requiredCheckers.every((id) => uniqueApprovers.has(id))
    && (verification.requiresHigherAuthority !== true || [...uniqueApprovers.values()].some((item) => item.isHigherAuthority && !requiredCheckers.includes(String(item.userId))))
    && (verification.requiresOrganizationAuthority !== true || [...uniqueApprovers.values()].some((item) => item.isOrganizationAuthority && !requiredCheckers.includes(String(item.userId))))
    && (verification.requiresIntegrity !== true || integrityConfirmed)
}

export async function submitIntegrityVote(actor: AuthenticatedActor, payload: JsonObject) {
  const settings = await loadAntiCheatSettings()
  if (!protectionEnabled(settings, 'integrityChecksEnabled')) throw new ApiError(409, 'Presence responses are currently disabled.')
  const eventId = text(payload.eventId)
  const organizationId = text(payload.organizationId)
  const session = text(payload.session)
  const targetOfficerId = text(payload.targetOfficerId)
  const voteValue = text(payload.vote)
  if (!eventId || !organizationId || !session || !targetOfficerId || !['SEEN', 'NOT_SEEN', 'UNSURE'].includes(voteValue)) {
    throw new ApiError(400, 'Integrity response is invalid.')
  }
  if (targetOfficerId === actor.uid) throw new ApiError(400, 'You cannot vote on your own presence.')
  const attendanceId = `${eventId}__${session}__${actor.uid}`
  const [attendance, verification, officer] = await Promise.all([
    db.collection('attendance').doc(attendanceId).get(),
    db.collection('attendanceVerifications').doc(attendanceId).get(),
    db.collection('attendanceCheckingOfficers').doc(`${eventId}_${session}__${targetOfficerId}`).get(),
  ])
  const voterIsPresent = protectionEnabled(settings, 'approvalsEnabled')
    ? verification.data()?.internalStatus === 'VERIFIED_CLEAN'
    : attendance.data()?.status === 'PRESENT'
  if (!attendance.exists || attendance.data()?.organizationId !== organizationId || !voterIsPresent) {
    throw new ApiError(403, 'Only internally verified-present members may answer this integrity check.')
  }
  if (!officer.exists || officer.data()?.active !== true) throw new ApiError(400, 'This attendance authority is not active.')
  const voteId = `${eventId}__${session}__${targetOfficerId}__${actor.uid}`
  await db.collection('integrityVotes').doc(voteId).set({
    eventId, organizationId, session, targetOfficerId, vote: voteValue,
    voterId: actor.uid, createdAt: FieldValue.serverTimestamp(),
    eligibilityBasis: protectionEnabled(settings, 'approvalsEnabled') ? 'VERIFIED_ATTENDANCE' : 'RECORDED_ATTENDANCE',
    expiresAt: Timestamp.fromMillis(Date.now() + 15 * 60_000),
  })
  await correlateIntegrity({ eventId, organizationId, session, targetOfficerId })
  return { recorded: true }
}

async function correlateIntegrity(vote: JsonObject) {
  const settings = await loadAntiCheatSettings()
  const cutoff = Date.now() - 15 * 60_000
  const submitted = (await db.collection('integrityVotes').where('targetOfficerId', '==', vote.targetOfficerId).get()).docs
    .map((item) => item.data())
    .filter((item) => item.eventId === vote.eventId && item.session === vote.session && millis(item.createdAt) >= cutoff)
  const voterIds = [...new Set(submitted.map((item) => String(item.voterId)))]
  const approvalsEnabled = protectionEnabled(settings, 'approvalsEnabled')
  const verificationDocs = voterIds.length
    ? await db.getAll(...voterIds.map((uid) => db.collection(approvalsEnabled ? 'attendanceVerifications' : 'attendance').doc(`${vote.eventId}__${vote.session}__${uid}`)))
    : []
  const eligible = new Set(verificationDocs
    .filter((item) => item.data()?.organizationId === vote.organizationId && (approvalsEnabled
      ? item.data()?.internalStatus === 'VERIFIED_CLEAN'
      : item.data()?.status === 'PRESENT'))
    .map((item) => String(approvalsEnabled ? item.data()?.subjectId : item.data()?.userId)))
  const votes = submitted.filter((item) => eligible.has(String(item.voterId)))
  const seen = new Set(votes.filter((item) => item.vote === 'SEEN').map((item) => item.voterId)).size
  const notSeen = new Set(votes.filter((item) => item.vote === 'NOT_SEEN').map((item) => item.voterId)).size
  const decisive = seen + notSeen
  const officer = await db.collection('attendanceCheckingOfficers').doc(`${vote.eventId}_${vote.session}__${vote.targetOfficerId}`).get()
  if (protectionEnabled(settings, 'riskDetectionEnabled') && notSeen >= 3 && decisive > 0 && notSeen / decisive >= 0.65 && officer.exists) {
    await mergeCase({
      caseId: `integrity_${vote.eventId}_${vote.session}_${vote.targetOfficerId}`,
      eventId: String(vote.eventId),
      eventTitle: text(officer.data()?.eventTitle) || null,
      organizationId: String(vote.organizationId),
      subjectId: String(vote.targetOfficerId),
      subjectName: text(officer.data()?.displayName, 'Attendance officer'),
      subjectKind: 'OFFICER',
      relatedUserIds: [String(vote.targetOfficerId)],
      headline: 'Attendance checker presence conflict',
      evidence: canonicalEvidence([{
        type: 'INTEGRITY_NOT_SEEN',
        label: 'Recent integrity responses conflict with active scanning',
        description: 'An active attendance checker received a strong recent Not Seen majority.',
        metadata: { seen, notSeen, totalDecisive: decisive, activeWhileVoting: true },
      }], `${vote.eventId}:${vote.session}:${vote.targetOfficerId}`),
    })
  }
  if (seen < 2 || !approvalsEnabled) return
  const pending = await db.collection('attendanceVerifications').where('subjectId', '==', vote.targetOfficerId).get()
  for (const verificationDoc of pending.docs) {
    const verification = verificationDoc.data()
    if (verification.eventId !== vote.eventId || verification.session !== vote.session || verification.requiresIntegrity !== true || !String(verification.internalStatus).startsWith('PENDING_')) continue
    let completed = false
    await db.runTransaction(async (transaction) => {
      const fresh = await transaction.get(verificationDoc.ref)
      if (!fresh.exists || !String(fresh.data()?.internalStatus).startsWith('PENDING_')) return
      const data = fresh.data()!
      const sessionState = await transaction.get(db.collection('attendanceSessions').doc(`${data.eventId}_${data.session}`))
      completed = approvalGatesSatisfied(data, true)
      transaction.update(fresh.ref, {
        internalStatus: completed ? 'VERIFIED_CLEAN' : data.internalStatus,
        integrityConfirmedAt: FieldValue.serverTimestamp(),
        resolvedAt: completed ? FieldValue.serverTimestamp() : null,
        resolvedBy: completed ? 'integrity-consensus' : null,
        updatedAt: FieldValue.serverTimestamp(),
      })
      if (completed) {
        const sessionClosed = sessionState.data()?.status === 'closed'
        const isTimeOut = String(data.session).endsWith('_out')
        transaction.update(db.collection('attendance').doc(String(data.attendanceId)), {
          status: sessionClosed ? 'PRESENT' : 'PENDING',
          publicStatus: sessionClosed ? 'ATTENDANCE_RECORDED' : 'PROCESSING',
          recordedAt: sessionClosed ? FieldValue.serverTimestamp() : null,
          checkedInAt: sessionClosed && !isTimeOut ? FieldValue.serverTimestamp() : null,
          checkedOutAt: sessionClosed && isTimeOut ? FieldValue.serverTimestamp() : null,
        })
      }
    })
    if (completed && protectionEnabled(settings, 'auditTrailEnabled')) await db.collection('attendanceAudit').doc(`integrity_verified_${verificationDoc.id}`).set({
      attendanceId: verification.attendanceId,
      eventId: vote.eventId,
      organizationId: vote.organizationId,
      subjectId: vote.targetOfficerId,
      subjectName: verification.subjectName ?? 'Attendance authority',
      action: 'INTEGRITY_CONSENSUS_VERIFIED',
      actorId: 'vercel-anti-cheat-engine', actorName: 'Verified Member Integrity Consensus', actorRole: 'System',
      previousState: verification.internalStatus, newState: 'VERIFIED_CLEAN', override: false,
      createdAt: FieldValue.serverTimestamp(),
    }, { merge: false })
  }
}

export async function recordDeviceAuthentication(actor: AuthenticatedActor, payload: JsonObject) {
  const settings = await loadAntiCheatSettings()
  if (!protectionEnabled(settings, 'deviceMonitoringEnabled')) return { recorded: false, disabled: true }
  const installationId = text(payload.installationId)
  const authSessionId = text(payload.authSessionId)
  const action = text(payload.action, 'SIGNED_IN')
  if (!installationId || !authSessionId || !['SIGNED_IN', 'SIGNED_OUT'].includes(action)) {
    throw new ApiError(400, 'Device session is invalid.')
  }
  const eventId = `${installationId}__${authSessionId}__${action}`.slice(0, 1_400)
  const eventRef = db.collection('deviceAccountEvents').doc(eventId)
  const installationRef = db.collection('deviceInstallations').doc(installationId)
  const sessionRef = db.collection('deviceSessions').doc(authSessionId)
  await db.runTransaction(async (transaction) => {
    const [eventDoc, installation] = await Promise.all([
      transaction.get(eventRef),
      transaction.get(installationRef),
    ])
    if (eventDoc.exists) return
    const known = new Set(stringArray(installation.data()?.knownUserIds))
    known.add(actor.uid)
    transaction.set(installationRef, {
      installationId,
      fingerprintHash: text(payload.fingerprintHash) || null,
      knownUserIds: [...known],
      lastUserId: actor.uid,
      lastUserName: actor.name,
      lastSeenAt: FieldValue.serverTimestamp(),
      createdAt: installation.data()?.createdAt ?? FieldValue.serverTimestamp(),
    }, { merge: true })
    const sessionUpdate: JsonObject = {
      sessionId: authSessionId,
      installationId,
      userId: actor.uid,
      userName: actor.name,
      globalRole: actor.globalRole,
      userAgent: text(payload.userAgent).slice(0, 500) || null,
      lastSeenAt: FieldValue.serverTimestamp(),
      active: action === 'SIGNED_IN',
    }
    if (action === 'SIGNED_IN') sessionUpdate.startedAt = FieldValue.serverTimestamp()
    if (action === 'SIGNED_OUT') sessionUpdate.endedAt = FieldValue.serverTimestamp()
    transaction.set(sessionRef, sessionUpdate, { merge: true })
    transaction.set(eventRef, {
      installationId, authSessionId, userId: actor.uid, userName: actor.name,
      action, createdAt: FieldValue.serverTimestamp(),
    })
  })
  if (action === 'SIGNED_IN' && protectionEnabled(settings, 'riskDetectionEnabled')) await correlateDeviceSwitch(installationId, eventId)
  return { recorded: true }
}

export async function issueRotatingCredential(actor: AuthenticatedActor, payload: JsonObject) {
  const settings = await loadAntiCheatSettings()
  const deviceMonitoring = protectionEnabled(settings, 'deviceMonitoringEnabled')
  const intervalMs = settings.qrRefreshIntervalSeconds * 1_000
  const installationId = text(payload.installationId)
  const authSessionId = text(payload.authSessionId)
  if (!installationId || !authSessionId) throw new ApiError(400, 'Device context is required.')
  const afterWindow = payload.afterWindow
  const afterIntervalMs = payload.afterIntervalMs === undefined ? intervalMs : Number(payload.afterIntervalMs)
  if (afterWindow !== undefined && (!Number.isSafeInteger(afterWindow) || Number(afterWindow) < 0)) {
    throw new ApiError(400, 'Credential window is invalid.')
  }

  const installationRef = db.collection('deviceInstallations').doc(installationId)
  let installation = await installationRef.get()
  if (deviceMonitoring && (!installation.exists
    || (settings.monitoringOnly && !stringArray(installation.data()?.knownUserIds).includes(actor.uid)))) {
    await recordDeviceAuthentication(actor, { installationId, authSessionId, action: 'SIGNED_IN' })
    installation = await installationRef.get()
  } else if (deviceMonitoring && !stringArray(installation.data()?.knownUserIds).includes(actor.uid)) {
    throw new ApiError(403, 'This installation is not registered to the signed-in account.')
  }

  const memberships = await db.collection('memberships').where('userId', '==', actor.uid).get()
  const organizationIds = [...new Set(['global', ...memberships.docs
    .filter((item) => item.data().status === 'ACTIVE')
    .map((item) => text(item.data().organizationId))
    .filter(Boolean)])]
  const stateRef = db.collection('attendanceCredentialStates').doc(actor.uid)
  let result: { id: string; window: number } | null = null

  await db.runTransaction(async (transaction) => {
    const state = await transaction.get(stateRef)
    const currentWindow = Math.floor(Date.now() / intervalMs)
    // A pass may prepare just the next window. Its credential remains unusable
    // until validFrom, and a delayed prefetch returns the current window instead.
    const targetWindow = afterWindow === undefined || afterIntervalMs !== intervalMs ? currentWindow
      : Math.max(currentWindow, Math.min(Number(afterWindow) + 1, currentWindow + 1))
    const data = state.data()
    if (state.exists && Number(data?.nextWindow) === targetWindow
      && Number(data?.nextIntervalMs) === intervalMs && text(data?.nextCredentialId)) {
      result = { id: text(data?.nextCredentialId), window: targetWindow }
      if (targetWindow === currentWindow) transaction.set(stateRef, {
        userId: actor.uid, credentialId: result.id, window: targetWindow, intervalMs,
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true })
      return
    }
    if (state.exists && Number(data?.window) === targetWindow && Number(data?.intervalMs ?? 5_000) === intervalMs && text(data?.credentialId)) {
      result = {
        id: text(data?.credentialId),
        window: targetWindow,
      }
      return
    }
    const credentialId = randomUUID()
    const credentialRef = db.collection('attendanceCredentials').doc(credentialId)
    result = { id: credentialId, window: targetWindow }
    transaction.create(credentialRef, {
      userId: actor.uid,
      displayName: actor.name,
      organizationIds,
      installationId,
      authSessionId,
      knownAccountCount: deviceMonitoring ? stringArray(installation.data()?.knownUserIds).length || 1 : 1,
      window: targetWindow,
      validFrom: Timestamp.fromMillis(targetWindow * intervalMs),
      expiresAt: Timestamp.fromMillis((targetWindow + 1) * intervalMs + 5_500),
      consumedBy: [],
      createdAt: FieldValue.serverTimestamp(),
    })
    transaction.set(stateRef, {
      userId: actor.uid,
      ...(targetWindow > currentWindow && Number(data?.nextWindow) === currentWindow
        && Number(data?.nextIntervalMs) === intervalMs && text(data?.nextCredentialId)
        ? { credentialId: text(data?.nextCredentialId), window: currentWindow, intervalMs }
        : {}),
      ...(targetWindow > currentWindow
        ? { nextCredentialId: credentialId, nextWindow: targetWindow, nextIntervalMs: intervalMs }
        : { credentialId, window: targetWindow, intervalMs }),
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true })
  })
  if (!result) throw new Error('Credential issuance did not complete.')
  const credential = result as { id: string; window: number }
  return {
    ...credential,
    intervalMs,
    validFromMs: credential.window * intervalMs,
    refreshAtMs: (credential.window + 1) * intervalMs,
    expiresAtMs: (credential.window + 1) * intervalMs + 5_500,
    serverNowMs: Date.now(),
  }
}

export async function resolveRotatingCredential(actor: AuthenticatedActor, payload: JsonObject) {
  const credentialId = text(payload.credentialId)
  const organizationId = text(payload.organizationId)
  if (!credentialId || !organizationId) throw new ApiError(400, 'Credential and organization are required.')
  await requireAttendanceManager(actor, organizationId)
  const credential = await db.collection('attendanceCredentials').doc(credentialId).get()
  if (!credential.exists || !stringArray(credential.data()?.organizationIds).includes(organizationId)) {
    throw new ApiError(404, 'This attendance code is not valid.')
  }
  if (millis(credential.data()?.validFrom) > Date.now() + 1_000 || millis(credential.data()?.expiresAt) < Date.now()) {
    throw new ApiError(409, 'This attendance code has expired. Ask the member to show the current code.')
  }
  const userId = text(credential.data()?.userId)
  const [user, membership] = await Promise.all([
    db.collection('users').doc(userId).get(),
    organizationId === 'global'
      ? Promise.resolve(null)
      : db.collection('memberships').doc(`${userId}__${organizationId}`).get(),
  ])
  if (!user.exists || user.data()?.disabled === true) throw new ApiError(404, 'This attendance member is not available.')
  if (organizationId !== 'global' && (!membership?.exists || membership.data()?.status !== 'ACTIVE')) {
    throw new ApiError(404, 'This attendance member is not active in the organization.')
  }
  return {
    id: credential.id,
    userId,
    displayName: text(user.data()?.displayName, text(credential.data()?.displayName, 'Member')),
  }
}

async function correlateDeviceSwitch(installationId: string, sourceEventId: string) {
  const settings = await loadAntiCheatSettings()
  const cutoff = Date.now() - 30 * 60_000
  const history = (await db.collection('deviceAccountEvents').where('installationId', '==', installationId).get()).docs
    .map((item) => item.data())
    .filter((item) => item.action === 'SIGNED_IN' && millis(item.createdAt) >= cutoff)
    .sort((a, b) => millis(a.createdAt) - millis(b.createdAt))
    .slice(-8)
  let sequence: [DocumentData, DocumentData, DocumentData] | null = null
  for (let index = 0; index <= history.length - 3; index += 1) {
    const candidate = history.slice(index, index + 3) as [DocumentData, DocumentData, DocumentData]
    if (candidate[0].userId === candidate[2].userId && candidate[0].userId !== candidate[1].userId) sequence = candidate
  }
  if (!sequence) return
  const [first, middle] = sequence
  const links = (await db.collection('deviceAttendanceEvents').where('memberInstallationId', '==', installationId).get()).docs
    .map((item) => item.data())
    .filter((item) => item.subjectId === middle.userId && millis(item.createdAt) >= millis(middle.createdAt))
  const attendanceIds = [...new Set(links.map((item) => String(item.attendanceId)))]
  const memberships = await db.collection('memberships').where('userId', '==', first.userId).get()
  const firstWasOfficer = memberships.docs.some((item) => {
    const membership = item.data()
    return membership.role === 'ADMIN' || membership.role === 'MODERATOR'
      || text(membership.officerPosition).length > 0
      || stringArray(membership.permissions).includes('manageAttendance')
  })
  const strong = firstWasOfficer && attendanceIds.length > 0
  const enforcementEnabled = protectionEnabled(settings, 'approvalsEnabled')
  for (const attendanceId of attendanceIds) await reopenVerification(attendanceId, strong ? 'PENDING_SUPERADMIN_REVIEW' : 'PENDING_HIGH_RISK_REVIEW')
  const attendance = attendanceIds[0] ? (await db.collection('attendance').doc(attendanceIds[0]).get()).data() : undefined
  const caseId = `device_switch_${installationId}_${String(middle.userId)}`
  await mergeCase({
    caseId,
    attendanceId: attendanceIds[0] ?? null,
    eventId: text(attendance?.eventId) || null,
    eventTitle: text(attendance?.eventTitle) || null,
    organizationId: text(attendance?.organizationId, 'global'),
    subjectId: String(middle.userId),
    subjectName: text(middle.userName, 'Account holder'),
    subjectKind: 'DEVICE',
    relatedUserIds: [String(first.userId), String(middle.userId)],
    relatedDeviceIds: [installationId],
    relatedAttendanceIds: attendanceIds,
    headline: strong ? 'Possible officer-to-member proxy attendance' : 'Suspicious account switching on one installation',
    evidence: canonicalEvidence([{
      type: 'MULTI_ACCOUNT_DEVICE',
      label: strong ? 'Officer → member → attendance → officer sequence' : 'Account-switch sequence',
      description: strong
        ? 'One installation changed from an officer-associated account to a member account, submitted attendance, and returned to the first account.'
        : 'One installation returned to the first account shortly after a second account signed in.',
      metadata: { sequenceLength: 3, windowMinutes: 30, firstWasOfficer, attendanceCount: attendanceIds.length },
    }], sourceEventId),
  })
  if (protectionEnabled(settings, 'auditTrailEnabled')) for (const attendanceId of attendanceIds) await db.collection('attendanceAudit').doc(`device_switch_${sourceEventId}_${attendanceId}`.slice(0, 1_400)).set({
    attendanceId,
    eventId: attendance?.eventId ?? 'system',
    organizationId: attendance?.organizationId ?? 'global',
    subjectId: String(middle.userId),
    subjectName: text(middle.userName, 'Account holder'),
    action: enforcementEnabled ? 'DEVICE_ACCOUNT_SWITCH_REVIEW_OPENED' : 'DEVICE_ACCOUNT_SWITCH_DETECTED',
    actorId: 'vercel-anti-cheat-engine', actorName: 'Attendance Integrity Engine', actorRole: 'System',
    previousState: null, newState: enforcementEnabled
      ? strong ? 'PENDING_SUPERADMIN_REVIEW' : 'PENDING_HIGH_RISK_REVIEW'
      : attendance?.status ?? null,
    override: false, deviceId: installationId, antiCheatCaseId: caseId,
    createdAt: FieldValue.serverTimestamp(),
  }, { merge: false })
}

async function reopenVerification(attendanceId: string, internalStatus: string) {
  const settings = await loadAntiCheatSettings()
  if (!protectionEnabled(settings, 'approvalsEnabled')) return
  const verificationRef = db.collection('attendanceVerifications').doc(attendanceId)
  const attendanceRef = db.collection('attendance').doc(attendanceId)
  await db.runTransaction(async (transaction) => {
    const [verification, attendance] = await Promise.all([transaction.get(verificationRef), transaction.get(attendanceRef)])
    if (!verification.exists) return
    transaction.update(verificationRef, {
      internalStatus,
      requiredApprovals: Math.max(2, Number(verification.data()?.requiredApprovals ?? 0)),
      resolvedAt: null, resolvedBy: null, updatedAt: FieldValue.serverTimestamp(),
    })
    if (attendance.exists) transaction.update(attendanceRef, {
      status: 'PENDING', publicStatus: 'PROCESSING', recordedAt: null, checkedInAt: null, checkedOutAt: null,
    })
  })
}

async function recordAttendanceDeviceLink(actor: AuthenticatedActor, payload: JsonObject) {
  const settings = await loadAntiCheatSettings()
  const attendanceId = text(payload.attendanceId)
  const credentialId = text(payload.credentialId)
  const scannerInstallationId = text(payload.scannerInstallationId)
  if (!attendanceId || !credentialId || !scannerInstallationId) throw new ApiError(400, 'Attendance device link is invalid.')
  const [attendanceDoc, credentialDoc, scannerInstallation] = await Promise.all([
    db.collection('attendance').doc(attendanceId).get(),
    db.collection('attendanceCredentials').doc(credentialId).get(),
    db.collection('deviceInstallations').doc(scannerInstallationId).get(),
  ])
  if (!attendanceDoc.exists || !credentialDoc.exists) throw new ApiError(404, 'Attendance credential link was not found.')
  const attendance = attendanceDoc.data()!
  const credential = credentialDoc.data()!
  await requireAttendanceManager(actor, text(attendance.organizationId))
  const credentialExpiry = millis(credential.expiresAt)
  const credentialOrganizations = stringArray(credential.organizationIds)
  if (
    attendance.method !== 'ROTATING_QR'
    || attendance.recordedBy !== actor.uid
    || credential.userId !== attendance.userId
    || !credentialOrganizations.includes(String(attendance.organizationId))
    || !stringArray(credential.consumedBy).includes(attendanceId)
    || !credentialExpiry
    || Date.now() > credentialExpiry + 30_000
  ) {
    throw new ApiError(403, 'Attendance device link could not be verified.')
  }
  if (scannerInstallation.exists && !stringArray(scannerInstallation.data()?.knownUserIds).includes(actor.uid)) {
    throw new ApiError(403, 'Scanner installation does not belong to this session.')
  }
  const memberInstallationId = text(credential.installationId)
  const linkId = `${attendanceId}__${credentialId}`.slice(0, 1_400)
  const link = {
    attendanceId,
    eventId: attendance.eventId,
    organizationId: attendance.organizationId,
    session: attendance.session,
    subjectId: attendance.userId,
    scannerId: actor.uid,
    memberInstallationId,
    scannerInstallationId,
    credentialId,
    createdAt: FieldValue.serverTimestamp(),
  }
  await db.collection('deviceAttendanceEvents').doc(linkId).set(link, { merge: false })
  if (memberInstallationId === scannerInstallationId) {
    await reopenVerification(attendanceId, 'PENDING_HIGH_RISK_REVIEW')
    await mergeCase({
      caseId: `attendance_${attendanceId}`,
      attendanceId,
      eventId: text(attendance.eventId) || null,
      eventTitle: text(attendance.eventTitle) || null,
      organizationId: text(attendance.organizationId),
      subjectId: text(attendance.userId),
      subjectName: text(attendance.displayName, 'Member'),
      subjectKind: 'MEMBER',
      relatedUserIds: [text(attendance.userId), actor.uid],
      relatedDeviceIds: [memberInstallationId],
      relatedAttendanceIds: [attendanceId],
      headline: 'Possible proxy attendance',
      evidence: canonicalEvidence([{
        type: 'SAME_DEVICE_SCANNER_SUBJECT',
        label: 'Scanner and member used the same installation',
        description: 'The installation presenting the member credential was also used to scan that attendance.',
      }], linkId),
    })
    if (protectionEnabled(settings, 'auditTrailEnabled')) await db.collection('attendanceAudit').doc(`same_device_${linkId}`.slice(0, 1_400)).set({
      attendanceId, eventId: attendance.eventId, organizationId: attendance.organizationId,
      subjectId: attendance.userId, subjectName: attendance.displayName ?? 'Attendance subject',
      action: 'SAME_DEVICE_ATTENDANCE_REVIEW_OPENED',
      actorId: 'vercel-anti-cheat-engine', actorName: 'Attendance Integrity Engine', actorRole: 'System',
      previousState: null, newState: 'PENDING_HIGH_RISK_REVIEW', override: false,
      deviceId: memberInstallationId, antiCheatCaseId: `attendance_${attendanceId}`,
      createdAt: FieldValue.serverTimestamp(),
    }, { merge: false })
  }
  return { recorded: true }
}

export async function recordLocationCheckpoint(actor: AuthenticatedActor, payload: JsonObject) {
  const settings = await loadAntiCheatSettings()
  if (!protectionEnabled(settings, 'locationMonitoringEnabled')) return { recorded: false, disabled: true }
  const attendanceId = text(payload.attendanceId)
  const checkpointMinutes = Number(payload.checkpointMinutes)
  const locationStatus = text(payload.locationStatus, 'UNAVAILABLE')
  if (!attendanceId || ![10, 20, 30].includes(checkpointMinutes)) throw new ApiError(400, 'Location checkpoint is invalid.')
  if (!['AVAILABLE', 'NOT_GRANTED', 'BROWSER_RESTRICTED', 'UNAVAILABLE', 'POOR_ACCURACY'].includes(locationStatus)) {
    throw new ApiError(400, 'Location status is invalid.')
  }
  const attendanceDoc = await db.collection('attendance').doc(attendanceId).get()
  if (!attendanceDoc.exists || attendanceDoc.data()?.userId !== actor.uid) throw new ApiError(403, 'This is not your attendance record.')
  const attendance = attendanceDoc.data()!
  const session = text(attendance.session, 'am_in')
  if (!session.endsWith('_in')) throw new ApiError(400, 'Location follow-ups apply only to Time In.')
  const submittedAt = millis(attendance.submittedAt)
  const dueAt = submittedAt + checkpointMinutes * 60_000
  if (!submittedAt || Date.now() < dueAt - 90_000 || Date.now() > dueAt + 10 * 60_000) {
    throw new ApiError(400, 'This location checkpoint is outside its allowed time window.')
  }
  const [sessionDoc, verificationDoc, organizationDoc, previousChecks] = await Promise.all([
    db.collection('attendanceSessions').doc(`${attendance.eventId}_${session}`).get(),
    db.collection('attendanceVerifications').doc(attendanceId).get(),
    db.collection('organizations').doc(text(attendance.organizationId)).get(),
    db.collection('attendanceLocationChecks').where('attendanceId', '==', attendanceId).get(),
  ])
  if (!sessionDoc.exists || sessionDoc.data()?.status !== 'open') throw new ApiError(400, 'The attendance session is no longer open.')
  const location = locationValue(payload.location)
  const venue = locationValue(sessionDoc.data()?.venueLocation)
  const verifiedDistance = location && venue ? distanceMeters(location, venue) : null
  const evasionThresholdMeters = eventEvasionDistanceMeters()
  const verification = verificationDoc.data()
  const organization = organizationDoc.data()
  const returnDetected = Boolean(
    location
    && venue
    && verifiedDistance !== null
    && verifiedDistance <= Math.max(120, location.accuracy + venue.accuracy)
    && previousChecks.docs.some((item) => {
      const prior = item.data()
      return Number(prior.distanceMeters ?? 0) >= 1_000 && Number(prior.location?.accuracy ?? 999) <= 150
    })
  )
  const checkId = `${attendanceId}__${checkpointMinutes}`
  const checkRef = db.collection('attendanceLocationChecks').doc(checkId)
  await checkRef.set({
    attendanceId,
    eventId: attendance.eventId,
    organizationId: attendance.organizationId,
    organizationName: text(organization?.acronym, text(organization?.name, text(attendance.organizationId))),
    userId: actor.uid,
    userName: actor.name,
    userRole: text(verification?.subjectOfficerPosition, text(verification?.subjectRole, 'MEMBER')),
    checkedInAt: attendance.checkedInAt ?? attendance.submittedAt ?? null,
    checkpointMinutes,
    location,
    locationStatus,
    distanceMeters: verifiedDistance,
    evasionThresholdMeters,
    venueLocation: venue,
    loginSessionAvailable: true,
    locationEnabled: locationStatus === 'AVAILABLE' || locationStatus === 'POOR_ACCURACY',
    returnDetected,
    attendanceMethod: attendance.method ?? null,
    scannerId: attendance.recordedBy ?? null,
    scannerName: attendance.recordedByName ?? null,
    createdAt: FieldValue.serverTimestamp(),
  }, { merge: false })
  if (protectionEnabled(settings, 'riskDetectionEnabled')) await correlateLocation({
    id: checkId,
    attendanceId,
    attendance,
    actor,
    checkpointMinutes,
    location,
    locationStatus,
    verifiedDistance,
    evasionThresholdMeters,
  }, protectionEnabled(settings, 'auditTrailEnabled'))
  return { recorded: true }
}

async function correlateLocation(input: {
  id: string
  attendanceId: string
  attendance: DocumentData
  actor: AuthenticatedActor
  checkpointMinutes: number
  location: ReturnType<typeof locationValue>
  locationStatus: string
  verifiedDistance: number | null
  evasionThresholdMeters: number
}, auditEnabled: boolean) {
  const previous = await db.collection('attendanceLocationChecks').where('attendanceId', '==', input.attendanceId).get()
  const hadPriorLocation = previous.docs.some((item) => item.id !== input.id && item.data().locationStatus === 'AVAILABLE')
  const signals: JsonObject[] = []
  if (input.location && input.verifiedDistance !== null && input.verifiedDistance >= input.evasionThresholdMeters && input.location.accuracy <= 150) signals.push({
    type: 'EVENT_EVASION', label: 'Member moved far from the active venue',
    description: 'A reliable follow-up location exceeded the configured Event Evasion distance from the attendance venue.',
    metadata: {
      checkpointMinutes: input.checkpointMinutes,
      distanceMeters: Math.round(input.verifiedDistance),
      thresholdMeters: input.evasionThresholdMeters,
    },
  })
  if (hadPriorLocation && ['NOT_GRANTED', 'UNAVAILABLE', 'BROWSER_RESTRICTED'].includes(input.locationStatus)) signals.push({
    type: 'LOCATION_EVASION', label: 'Location became unavailable',
    description: 'Location was previously available after attendance and became unavailable during a scheduled follow-up.',
    metadata: { checkpointMinutes: input.checkpointMinutes, locationStatus: input.locationStatus },
  })
  if (!signals.length) return
  await mergeCase({
    caseId: `attendance_${input.attendanceId}`,
    attendanceId: input.attendanceId,
    eventId: text(input.attendance.eventId) || null,
    eventTitle: text(input.attendance.eventTitle) || null,
    organizationId: text(input.attendance.organizationId),
    subjectId: input.actor.uid,
    subjectName: input.actor.name,
    subjectKind: 'MEMBER',
    relatedUserIds: [input.actor.uid, text(input.attendance.recordedBy)].filter(Boolean),
    relatedAttendanceIds: [input.attendanceId],
    headline: signals.some((item) => item.type === 'EVENT_EVASION') ? 'Potential event evasion' : 'Possible location evasion',
    evidence: canonicalEvidence(signals, input.id),
  })
  if (auditEnabled) await db.collection('attendanceAudit').doc(`location_${input.id}`).set({
    attendanceId: input.attendanceId,
    eventId: input.attendance.eventId,
    organizationId: input.attendance.organizationId,
    subjectId: input.actor.uid,
    subjectName: input.actor.name,
    action: 'LOCATION_EVASION_REVIEW_OPENED',
    actorId: 'vercel-anti-cheat-engine', actorName: 'Attendance Integrity Engine', actorRole: 'System',
    previousState: null, newState: 'UNDER_REVIEW', override: false,
    antiCheatCaseId: `attendance_${input.attendanceId}`,
    createdAt: FieldValue.serverTimestamp(),
  }, { merge: false })
}

export async function submitAttendance(actor: AuthenticatedActor, payload: JsonObject, requestId: string) {
  const settings = await loadAntiCheatSettings()
  const approvalsEnabled = protectionEnabled(settings, 'approvalsEnabled')
  const auditEnabled = protectionEnabled(settings, 'auditTrailEnabled')
  const riskDetectionEnabled = protectionEnabled(settings, 'riskDetectionEnabled')
  const deviceMonitoringEnabled = protectionEnabled(settings, 'deviceMonitoringEnabled')
  const locationMonitoringEnabled = protectionEnabled(settings, 'locationMonitoringEnabled')
  const relationshipAnalysisEnabled = protectionEnabled(settings, 'relationshipAnalysisEnabled')
  const integrityChecksEnabled = protectionEnabled(settings, 'integrityChecksEnabled')
  const eventId = text(payload.eventId)
  const subjectId = text(payload.subjectId)
  const session = enumValue(payload.session, SESSION_KEYS, 'Attendance session')
  const method = enumValue(payload.method, ATTENDANCE_METHODS, 'Attendance method')
  if (!eventId || !subjectId) throw new ApiError(400, 'Event and attendance subject are required.')
  if (method === 'SUPER_ADMIN' && actor.globalRole !== 'SUPER_ADMIN') throw new ApiError(403, 'Super Admin access is required.')
  const [eventDoc, subjectUser] = await Promise.all([
    db.collection('events').doc(eventId).get(),
    db.collection('users').doc(subjectId).get(),
  ])
  if (!eventDoc.exists) throw new ApiError(404, 'Event not found.')
  if (!subjectUser.exists) throw new ApiError(404, 'Attendance subject not found.')
  const event = eventDoc.data()!
  const organizationId = text(event.organizationId)
  const actorMembership = await requireAttendanceManager(actor, organizationId)
  const [subjectMembershipDoc, sessionDoc, actorMemberships, credentialDoc, scannerInstallation] = await Promise.all([
    db.collection('memberships').doc(`${subjectId}__${organizationId}`).get(),
    db.collection('attendanceSessions').doc(`${eventId}_${session}`).get(),
    db.collection('memberships').where('userId', '==', actor.uid).get(),
    method === 'ROTATING_QR' && text(payload.credentialId)
      ? db.collection('attendanceCredentials').doc(text(payload.credentialId)).get()
      : Promise.resolve(null),
    text(payload.scannerInstallationId)
      ? db.collection('deviceInstallations').doc(text(payload.scannerInstallationId)).get()
      : Promise.resolve(null),
  ])
  if (!sessionDoc.exists || sessionDoc.data()?.status !== 'open') throw new ApiError(409, 'This attendance session is not open.')
  const sessionData = sessionDoc.data()!
  const subjectMembership = subjectMembershipDoc.data() ?? null
  if (organizationId !== 'global' && (!subjectMembershipDoc.exists || subjectMembership?.status !== 'ACTIVE')) {
    throw new ApiError(403, 'The attendance subject is not an active member of this organization.')
  }
  const manualReason = text(payload.manualReason)
  if (method === 'MANUAL' && !manualReason) throw new ApiError(400, 'A reason is required for manual attendance.')
  const scannerInstallationId = text(payload.scannerInstallationId)
  if (!scannerInstallationId) throw new ApiError(400, 'Scanner installation is required.')
  if (deviceMonitoringEnabled && (!scannerInstallation?.exists
    || (settings.monitoringOnly && !stringArray(scannerInstallation.data()?.knownUserIds).includes(actor.uid)))) {
    await recordDeviceAuthentication(actor, {
      installationId: scannerInstallationId,
      authSessionId: text(payload.authSessionId),
      action: 'SIGNED_IN',
    })
  } else if (deviceMonitoringEnabled && !stringArray(scannerInstallation?.data()?.knownUserIds).includes(actor.uid)) {
    throw new ApiError(403, 'The scanner installation is not registered to this account.')
  }
  const credential = credentialDoc?.data()
  const credentialId = credentialDoc?.id ?? null
  if (method === 'ROTATING_QR') {
    if (!credentialDoc?.exists || credential?.userId !== subjectId || !stringArray(credential?.organizationIds).includes(organizationId)) {
      throw new ApiError(400, 'The rotating attendance code does not match this member or organization.')
    }
    if (millis(credential.validFrom) > Date.now() + 1_000 || millis(credential.expiresAt) < Date.now()) {
      throw new ApiError(409, 'This attendance code has expired.')
    }
  }

  const scannerLocation = locationValue(payload.scannerLocation)
  const venue = locationValue(sessionData.venueLocation)
  const evidence: JsonObject[] = []
  if (riskDetectionEnabled && method === 'STUDENT_ID') evidence.push(evidenceItem('ID_ATTENDANCE', 'Student ID attendance', 'Physical ID attendance requires independent presence verification.'))
  if (riskDetectionEnabled && method === 'MANUAL') evidence.push(evidenceItem('MANUAL_ATTENDANCE', 'Manual attendance', 'An officer used the lowest-trust attendance method.', { reason: manualReason }))
  if (riskDetectionEnabled && deviceMonitoringEnabled && credential?.installationId === scannerInstallationId) evidence.push(evidenceItem(
    'SAME_DEVICE_SCANNER_SUBJECT',
    'Scanner and member used the same installation',
    'The scanner installation also issued the member credential.',
    undefined,
    scannerInstallationId,
  ))
  if (riskDetectionEnabled && deviceMonitoringEnabled && credential?.installationId) {
    const subjectInstallation = await db.collection('deviceInstallations').doc(text(credential.installationId)).get()
    const accountCount = stringArray(subjectInstallation.data()?.knownUserIds).length
    if (accountCount > 1) evidence.push(evidenceItem(
      'MULTI_ACCOUNT_DEVICE',
      'Multiple accounts on one installation',
      'Recent server-side account history shows more than one identity on the member device.',
      { accountCount },
      text(credential.installationId),
    ))
  }
  if (riskDetectionEnabled && locationMonitoringEnabled && venue && scannerLocation) {
    const distance = distanceMeters(scannerLocation, venue)
    const tolerance = Math.max(120, scannerLocation.accuracy + venue.accuracy)
    if (distance > tolerance) evidence.push(evidenceItem(
      'OFF_VENUE_SCANNER',
      'Scanner outside venue range',
      'The attendance action was recorded beyond the accuracy-adjusted venue radius.',
      { distanceMeters: Math.round(distance), toleranceMeters: Math.round(tolerance) },
    ))
  } else if (riskDetectionEnabled && locationMonitoringEnabled && venue && sessionData.lastAttendanceAt) {
    evidence.push(evidenceItem('SCANNER_LOCATION_EVASION', 'Scanner location became unavailable', 'The attendance officer continued recording attendance after scanner location became unavailable.'))
  }
  const id = attendanceKey(eventId, session, subjectId)
  const consumedBy = stringArray(credential?.consumedBy)
  if (riskDetectionEnabled && consumedBy.some((attendanceId) => attendanceId !== id)) evidence.push(evidenceItem(
    'QR_REPLAY',
    'Rotating credential replayed',
    'The same short-lived credential was presented for another attendance action.',
    { priorUseCount: consumedBy.length },
  ))
  const attendanceHistory = riskDetectionEnabled
    ? await db.collection('attendance').where('eventId', '==', eventId).where('userId', '==', subjectId).get()
    : null
  const previousMethod = (attendanceHistory?.docs ?? [])
    .map((item) => item.data())
    .filter((item) => item.session !== session && typeof item.method === 'string')
    .sort((a, b) => millis(b.submittedAt) - millis(a.submittedAt))[0]?.method
  if (previousMethod && previousMethod !== method) evidence.push(evidenceItem(
    'METHOD_SWITCH',
    'Attendance method changed',
    'The member used different attendance methods within this event.',
    { previousMethod, currentMethod: method },
  ))
  if (riskDetectionEnabled && boundaryTiming(event, session)) evidence.push(evidenceItem('UNUSUAL_TIMING', 'Boundary timing', 'The attendance action occurred very close to the configured session boundary.'))

  const riskScore = aggregateEvidenceRisk(evidence)
  const level = riskLevel(riskScore)
  const attendanceRef = db.collection('attendance').doc(id)
  const verificationRef = db.collection('attendanceVerifications').doc(id)
  const checkingOfficerRef = db.collection('attendanceCheckingOfficers').doc(`${sessionDoc.id}__${actor.uid}`)
  let duplicate = false
  let internalStatus = 'VERIFIED_CLEAN'
  let requiredApprovals = 0
  let automaticallyVerified = false
  let scannerRole: 'ATTENDANCE_CHECKER' | 'APPROVER_ONLY' = 'ATTENDANCE_CHECKER'
  let joinedCheckingTeam = false
  await db.runTransaction(async (transaction) => {
    const [existing, existingOfficer, freshSession] = await Promise.all([
      transaction.get(attendanceRef),
      transaction.get(checkingOfficerRef),
      transaction.get(sessionDoc.ref),
    ])
    if (freshSession.data()?.status !== 'open') throw new ApiError(409, 'This attendance session is not open.')
    if (existing.exists && ['PRESENT', 'PENDING'].includes(text(existing.data()?.status))) {
      duplicate = true
      if (auditEnabled) transaction.create(db.collection('attendanceAudit').doc(), {
        attendanceId: id, eventId, organizationId, subjectId,
        subjectName: text(subjectUser.data()?.displayName, 'Attendance subject'),
        action: 'RAPID_DUPLICATE_IGNORED', actorId: actor.uid, actorName: actor.name,
        actorRole: actorRole(actor, actorMembership), previousState: existing.data()?.status,
        newState: existing.data()?.status, method, deviceId: scannerInstallationId,
        createdAt: FieldValue.serverTimestamp(),
      })
      return
    }
    const participation = checkingOfficerParticipation({
      activeCheckingOfficerIds: stringArray(freshSession.data()?.checkingOfficerIds),
      scannerId: actor.uid,
      subjectId,
    })
    const requirement = approvalsEnabled ? approvalRequirement({
      method,
      subjectRole: text(subjectMembership?.role) || null,
      officerPosition: text(subjectMembership?.officerPosition) || null,
      activeCheckingOfficerIds: participation.activeCheckingOfficerIds,
      subjectId,
    }) : {
      approvals: 0,
      authority: 'NONE',
      status: 'VERIFIED_CLEAN',
      activeCheckingOfficerIds: participation.activeCheckingOfficerIds,
      requiredCheckingOfficerIds: [] as string[],
      requiresHigherAuthority: false,
      requiresOrganizationAuthority: false,
      requiresIntegrity: false,
    }
    if (!integrityChecksEnabled) requirement.requiresIntegrity = false
    internalStatus = requirement.status
    requiredApprovals = requirement.approvals
    if (approvalsEnabled && actor.globalRole !== 'SUPER_ADMIN' && (level === 'HIGH' || level === 'CRITICAL')) {
      internalStatus = 'PENDING_HIGH_RISK_REVIEW'
      requiredApprovals = Math.max(requiredApprovals, 2)
    } else if (approvalsEnabled && actor.globalRole !== 'SUPER_ADMIN' && level === 'SUSPICIOUS' && internalStatus === 'VERIFIED_CLEAN') {
      internalStatus = 'PENDING_INDEPENDENT_VERIFICATION'
      requiredApprovals = 2
    }
    automaticallyVerified = requiredApprovals === 0 && internalStatus === 'VERIFIED_CLEAN'
    scannerRole = participation.approvalOnly ? 'APPROVER_ONLY' : 'ATTENDANCE_CHECKER'
    joinedCheckingTeam = participation.joinedCheckingTeam
    const initialApprovers = requiredApprovals > 0 && actor.uid !== subjectId
      ? [{ ...approvalIdentity(actor, actorMembership, participation.activeCheckingOfficerIds), location: scannerLocation }]
      : []
    transaction.set(attendanceRef, {
      attendanceKey: id, eventId, eventTitle: text(event.title), userId: subjectId,
      displayName: text(subjectUser.data()?.displayName, text(payload.subjectName, 'Attendance subject')),
      organizationId, session, status: approvalsEnabled ? 'PENDING' : 'PRESENT', method, publicStatus: 'PROCESSING',
      submittedAt: FieldValue.serverTimestamp(), recordedAt: null, checkedInAt: null, checkedOutAt: null,
      recordedBy: actor.uid, recordedByName: actor.name, manualReason: method === 'MANUAL' ? manualReason : null,
      createdAt: existing.data()?.createdAt ?? FieldValue.serverTimestamp(),
    }, { merge: true })
    if (approvalsEnabled) transaction.set(verificationRef, {
      attendanceId: id, attendanceKey: id, eventId, eventTitle: text(event.title), organizationId, session,
      subjectId, subjectName: text(subjectUser.data()?.displayName, 'Attendance subject'),
      subjectRole: text(subjectMembership?.role, 'MEMBER'), subjectOfficerPosition: text(subjectMembership?.officerPosition) || null,
      method, internalStatus, requiredApprovals, requiredAuthority: requirement.authority,
      activeCheckingOfficerIds: requirement.activeCheckingOfficerIds,
      requiredCheckingOfficerIds: requirement.requiredCheckingOfficerIds,
      requiresHigherAuthority: requirement.requiresHigherAuthority,
      requiresOrganizationAuthority: requirement.requiresOrganizationAuthority,
      requiresIntegrity: requirement.requiresIntegrity, integrityConfirmedAt: null,
      approvers: initialApprovers, createdBy: actor.uid, createdByName: actor.name,
      manualReason: method === 'MANUAL' ? manualReason : null, scannerLocation, credentialId,
      createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
      resolvedAt: automaticallyVerified ? FieldValue.serverTimestamp() : null,
      resolvedBy: automaticallyVerified ? actor.uid : null,
    }, { merge: true })
    if (auditEnabled) transaction.create(db.collection('attendanceAudit').doc(), {
      attendanceId: id, eventId, organizationId, subjectId,
      subjectName: text(subjectUser.data()?.displayName, 'Attendance subject'),
      action: method === 'MANUAL' ? 'MANUAL_ATTENDANCE_SUBMITTED' : `${method}_ATTENDANCE_SUBMITTED`,
      actorId: actor.uid, actorName: actor.name, actorRole: actorRole(actor, actorMembership),
      previousState: existing.data()?.publicStatus ?? null, newState: automaticallyVerified ? 'VERIFIED_CLEAN' : internalStatus,
      method, reason: method === 'MANUAL' ? manualReason : null, override: actor.globalRole === 'SUPER_ADMIN',
      deviceId: scannerInstallationId, location: scannerLocation, antiCheatCaseId: null,
      createdAt: FieldValue.serverTimestamp(),
    })
    if (credentialDoc?.exists) transaction.update(credentialDoc.ref, {
      consumedBy: FieldValue.arrayUnion(id),
      lastConsumedAt: FieldValue.serverTimestamp(),
      lastOrganizationId: organizationId,
    })
    const sessionUpdate: JsonObject = { lastAttendanceAt: FieldValue.serverTimestamp() }
    if (participation.scannerIsCheckingOfficer) {
      sessionUpdate.checkingOfficerIds = FieldValue.arrayUnion(actor.uid)
    }
    transaction.set(sessionDoc.ref, sessionUpdate, { merge: true })
    if (participation.scannerIsCheckingOfficer) {
      const roleLabels = actorMemberships.docs.map((item) => {
        const membership = item.data()
        return [text(membership.organizationAcronym, text(membership.organizationName)), text(membership.officerPosition, text(membership.role))]
          .filter(Boolean).join(' · ')
      }).filter(Boolean)
      transaction.set(checkingOfficerRef, {
        sessionId: sessionDoc.id, eventId, organizationId, userId: actor.uid, displayName: actor.name,
        organizationRole: actorMembership?.role ?? null, officerPosition: actorMembership?.officerPosition ?? null,
        roleLabels: [...new Set(roleLabels)], profilePhotoURL: actor.photoURL ?? null, active: true,
        firstScanAt: existingOfficer.data()?.firstScanAt ?? FieldValue.serverTimestamp(),
        lastScanAt: FieldValue.serverTimestamp(),
      }, { merge: true })
    }
    if (participation.joinedCheckingTeam) {
      if (auditEnabled) transaction.create(db.collection('attendanceAudit').doc(), {
        attendanceId: sessionDoc.id, eventId, organizationId, subjectId: actor.uid, subjectName: actor.name,
        action: 'ATTENDANCE_CHECKER_JOINED', actorId: actor.uid, actorName: actor.name,
        actorRole: actorRole(actor, actorMembership), previousState: null, newState: 'active',
        method, reason: 'First successful attendance scan for this session.',
        createdAt: FieldValue.serverTimestamp(),
      })
    }
  })

  if (credentialId && deviceMonitoringEnabled && riskDetectionEnabled) await recordAttendanceDeviceLink(actor, { attendanceId: id, credentialId, scannerInstallationId })
  if (duplicate) return { result: 'already', attendanceId: id }
  if (riskDetectionEnabled && level !== 'NORMAL' && level !== 'WATCH') await mergeCase({
    caseId: `attendance_${id}`, attendanceId: id, eventId, eventTitle: text(event.title), organizationId,
    subjectId, subjectName: text(subjectUser.data()?.displayName, 'Attendance subject'),
    subjectKind: ['ADMIN', 'MODERATOR'].includes(text(subjectMembership?.role)) ? 'OFFICER' : 'MEMBER',
    relatedUserIds: [subjectId, actor.uid], relatedDeviceIds: [scannerInstallationId, text(credential?.installationId)].filter(Boolean),
    relatedAttendanceIds: [id], headline: evidence.some((item) => item.type === 'SAME_DEVICE_SCANNER_SUBJECT')
      ? 'Possible proxy attendance'
      : evidence.some((item) => item.type === 'OFF_VENUE_SCANNER') ? 'Off-venue attendance activity' : 'Potential attendance manipulation',
    evidence: canonicalEvidence(evidence, requestId),
  })
  if (relationshipAnalysisEnabled) await recordRelationship(actor, {
    toId: subjectId,
    relation: method === 'MANUAL' ? 'MANUAL_ENTRY' : method === 'STUDENT_ID' ? 'ID_ATTENDANCE' : 'SCANNED',
    organizationId,
    attendanceId: id,
  }, `${requestId}:relationship`)
  return {
    result: automaticallyVerified ? 'recorded' : 'submitted', attendanceId: id,
    internalStatus, requiredApprovals, riskLevel: level, scannerRole, joinedCheckingTeam,
  }
}

export async function approveVerification(actor: AuthenticatedActor, payload: JsonObject, requestId: string) {
  const settings = await loadAntiCheatSettings()
  if (!protectionEnabled(settings, 'approvalsEnabled')) throw new ApiError(409, 'Attendance approvals are currently disabled.')
  const auditEnabled = protectionEnabled(settings, 'auditTrailEnabled')
  const riskDetectionEnabled = protectionEnabled(settings, 'riskDetectionEnabled')
  const locationMonitoringEnabled = protectionEnabled(settings, 'locationMonitoringEnabled')
  const verificationId = text(payload.verificationId)
  if (!verificationId) throw new ApiError(400, 'Verification is required.')
  const verificationRef = db.collection('attendanceVerifications').doc(verificationId)
  const initial = await verificationRef.get()
  if (!initial.exists) throw new ApiError(404, 'This verification request no longer exists.')
  const verification = initial.data()!
  if (verification.subjectId === actor.uid) throw new ApiError(403, 'You cannot approve your own attendance.')
  const membership = await eligibleApprover(actor, verification)
  const location = locationValue(payload.location)
  const sessionRef = db.collection('attendanceSessions').doc(`${verification.eventId}_${verification.session}`)
  const session = await sessionRef.get()
  const venue = locationValue(session.data()?.venueLocation)
  const evidence: JsonObject[] = []
  if (riskDetectionEnabled && locationMonitoringEnabled && actor.globalRole !== 'SUPER_ADMIN' && venue && location) {
    const distance = distanceMeters(location, venue)
    const tolerance = Math.max(120, location.accuracy + venue.accuracy)
    if (distance > tolerance) evidence.push(evidenceItem('OFF_VENUE_SCANNER', 'Attendance approval submitted outside the venue', 'An attendance checker approved a record beyond the accuracy-adjusted venue radius.', { distanceMeters: Math.round(distance), toleranceMeters: Math.round(tolerance) }))
  } else if (riskDetectionEnabled && locationMonitoringEnabled && actor.globalRole !== 'SUPER_ADMIN' && venue && session.data()?.lastAttendanceAt) {
    evidence.push(evidenceItem('SCANNER_LOCATION_EVASION', 'Approver location became unavailable', 'An attendance checker continued approving records while scanner location was unavailable.'))
  }
  let completed = false
  let previousState = text(verification.internalStatus)
  let nextState = previousState
  await db.runTransaction(async (transaction) => {
    const [current, sessionState] = await Promise.all([transaction.get(verificationRef), transaction.get(sessionRef)])
    if (!current.exists) throw new ApiError(404, 'This verification request no longer exists.')
    const data = current.data()!
    previousState = text(data.internalStatus)
    const approvers = Array.isArray(data.approvers) ? data.approvers as JsonObject[] : []
    if (approvers.some((item) => text(item.userId) === actor.uid)) {
      completed = data.internalStatus === 'VERIFIED_CLEAN'
      nextState = text(data.internalStatus)
      return
    }
    const activeCheckerIds = stringArray(data.activeCheckingOfficerIds ?? data.requiredCheckingOfficerIds)
    const nextApprovers = [...approvers, { ...approvalIdentity(actor, membership, activeCheckerIds), location }]
    const requiredApprovals = evidence.length > 0 ? Math.max(Number(data.requiredApprovals) || 0, nextApprovers.length + 1) : Number(data.requiredApprovals) || 0
    completed = actor.globalRole === 'SUPER_ADMIN' || (evidence.length === 0 && verificationApprovalGatesSatisfied(data, nextApprovers, requiredApprovals))
    nextState = completed ? 'VERIFIED_CLEAN' : evidence.length > 0 ? 'PENDING_HIGH_RISK_REVIEW' : text(data.internalStatus)
    transaction.update(verificationRef, {
      approvers: nextApprovers, requiredApprovals, internalStatus: nextState,
      updatedAt: FieldValue.serverTimestamp(), resolvedAt: completed ? FieldValue.serverTimestamp() : null,
      resolvedBy: completed ? actor.uid : null,
    })
    if (completed) {
      const closed = sessionState.data()?.status === 'closed'
      transaction.update(db.collection('attendance').doc(text(data.attendanceId)), {
        status: closed ? 'PRESENT' : 'PENDING', publicStatus: closed ? 'ATTENDANCE_RECORDED' : 'PROCESSING',
        recordedAt: closed ? FieldValue.serverTimestamp() : null,
        checkedInAt: closed && text(data.session).endsWith('_in') ? FieldValue.serverTimestamp() : null,
        checkedOutAt: closed && text(data.session).endsWith('_out') ? FieldValue.serverTimestamp() : null,
      })
    }
    if (auditEnabled) transaction.create(db.collection('attendanceAudit').doc(), {
      attendanceId: data.attendanceId, eventId: data.eventId, organizationId: data.organizationId,
      subjectId: data.subjectId, subjectName: data.subjectName,
      action: completed ? 'ATTENDANCE_VERIFIED' : 'ATTENDANCE_APPROVED', actorId: actor.uid,
      actorName: actor.name, actorRole: actorRole(actor, membership), previousState, newState: nextState,
      method: data.method, override: actor.globalRole === 'SUPER_ADMIN', location,
      createdAt: FieldValue.serverTimestamp(),
    })
  })
  if (riskDetectionEnabled && evidence.length > 0) await mergeCase({
    caseId: `approval_scanner_${verification.attendanceId}_${actor.uid}`,
    attendanceId: text(verification.attendanceId), eventId: text(verification.eventId),
    eventTitle: text(verification.eventTitle), organizationId: text(verification.organizationId),
    subjectId: actor.uid, subjectName: actor.name, subjectKind: 'OFFICER',
    relatedUserIds: [actor.uid, text(verification.subjectId)], relatedAttendanceIds: [text(verification.attendanceId)],
    headline: evidence.some((item) => item.type === 'OFF_VENUE_SCANNER') ? 'Off-venue attendance activity' : 'Potential attendance manipulation',
    evidence: canonicalEvidence(evidence, requestId),
  })
  if (protectionEnabled(settings, 'relationshipAnalysisEnabled')) await recordRelationship(actor, {
    toId: text(verification.subjectId), relation: 'APPROVED', organizationId: text(verification.organizationId),
    attendanceId: text(verification.attendanceId),
  }, `${requestId}:relationship`)
  return { completed, internalStatus: nextState }
}

async function rejectVerification(actor: AuthenticatedActor, verificationRef: FirebaseFirestore.DocumentReference, reason: string) {
  const settings = await loadAntiCheatSettings()
  if (!reason) throw new ApiError(400, 'A rejection reason is required.')
  const verificationDoc = await verificationRef.get()
  if (!verificationDoc.exists) throw new ApiError(404, 'This verification request no longer exists.')
  const verification = verificationDoc.data()!
  const membership = await eligibleApprover(actor, verification)
  const batch = db.batch()
  batch.update(verificationRef, { internalStatus: 'REJECTED', updatedAt: FieldValue.serverTimestamp(), resolvedAt: FieldValue.serverTimestamp(), resolvedBy: actor.uid })
  batch.update(db.collection('attendance').doc(text(verification.attendanceId)), { status: 'ABSENT', publicStatus: 'ADDITIONAL_VERIFICATION_REQUIRED', checkedInAt: null, checkedOutAt: null })
  if (protectionEnabled(settings, 'auditTrailEnabled')) batch.create(db.collection('attendanceAudit').doc(), {
    attendanceId: verification.attendanceId, eventId: verification.eventId, organizationId: verification.organizationId,
    subjectId: verification.subjectId, subjectName: verification.subjectName, action: 'ATTENDANCE_REJECTED',
    actorId: actor.uid, actorName: actor.name, actorRole: actorRole(actor, membership),
    previousState: verification.internalStatus, newState: 'REJECTED', method: verification.method,
    reason, override: actor.globalRole === 'SUPER_ADMIN', createdAt: FieldValue.serverTimestamp(),
  })
  await batch.commit()
}

export async function rejectVerificationRequest(actor: AuthenticatedActor, payload: JsonObject) {
  const settings = await loadAntiCheatSettings()
  if (!protectionEnabled(settings, 'approvalsEnabled')) throw new ApiError(409, 'Attendance approvals are currently disabled.')
  const verificationId = text(payload.verificationId)
  if (!verificationId) throw new ApiError(400, 'Verification is required.')
  await rejectVerification(actor, db.collection('attendanceVerifications').doc(verificationId), text(payload.reason))
  return { completed: true }
}

export async function reviewVerification(actor: AuthenticatedActor, payload: JsonObject, requestId: string) {
  const settings = await loadAntiCheatSettings()
  if (!protectionEnabled(settings, 'approvalsEnabled')) throw new ApiError(409, 'Attendance approvals are currently disabled.')
  const verificationId = text(payload.verificationId)
  const vote = enumValue(payload.vote, ['PRESENT', 'NOT_SEEN', 'UNSURE'] as const, 'Review vote')
  const reason = text(payload.reason)
  if (!verificationId) throw new ApiError(400, 'Verification is required.')
  const verificationRef = db.collection('attendanceVerifications').doc(verificationId)
  const verificationDoc = await verificationRef.get()
  if (!verificationDoc.exists) throw new ApiError(404, 'This verification request no longer exists.')
  const verification = verificationDoc.data()!
  if (verification.subjectId === actor.uid) throw new ApiError(403, 'You cannot review your own attendance.')
  const membership = await eligibleApprover(actor, verification)
  if (vote !== 'PRESENT' && verification.createdBy === actor.uid) throw new ApiError(403, 'The officer who created this attendance cannot independently review their own action.')
  const location = locationValue(payload.location)
  const reviewId = `${verification.attendanceId}__${actor.uid}`
  const batch = db.batch()
  batch.set(db.collection('attendanceReviews').doc(reviewId), {
    attendanceId: verification.attendanceId, eventId: verification.eventId, organizationId: verification.organizationId,
    session: verification.session, subjectId: verification.subjectId, subjectName: verification.subjectName,
    reviewerId: actor.uid, reviewerName: actor.name, reviewerRole: actorRole(actor, membership),
    vote, reason: reason || null, location, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true })
  if (protectionEnabled(settings, 'auditTrailEnabled')) batch.create(db.collection('attendanceAudit').doc(), {
    attendanceId: verification.attendanceId, eventId: verification.eventId, organizationId: verification.organizationId,
    subjectId: verification.subjectId, subjectName: verification.subjectName, action: `PRIVATE_OFFICER_REVIEW_${vote}`,
    actorId: actor.uid, actorName: actor.name, actorRole: actorRole(actor, membership),
    previousState: verification.internalStatus, newState: verification.internalStatus, method: verification.method,
    reason: reason || null, location, createdAt: FieldValue.serverTimestamp(),
  })
  await batch.commit()
  if (vote === 'PRESENT') return approveVerification(actor, { verificationId, location }, `${requestId}:approval`)
  if (vote === 'NOT_SEEN') {
    const reviews = await db.collection('attendanceReviews').where('attendanceId', '==', verification.attendanceId).get()
    const independent = new Set(reviews.docs.filter((item) => item.data().vote === 'NOT_SEEN' && item.data().reviewerId !== verification.createdBy).map((item) => text(item.data().reviewerId)))
    if (independent.size >= 2) {
      await rejectVerification(actor, verificationRef, reason || 'Two independent authorized officers reported the member not seen.')
      return { completed: true }
    }
  }
  return { completed: false }
}

export async function resolveCase(actor: AuthenticatedActor, payload: JsonObject) {
  const settings = await loadAntiCheatSettings()
  requireSuperAdmin(actor)
  const caseId = text(payload.caseId)
  const status = enumValue(payload.status, ['OPEN', 'UNDER_REVIEW', 'CLEARED', 'CONFIRMED'] as const, 'Case status')
  if (!caseId) throw new ApiError(400, 'Case is required.')
  const caseRef = db.collection('antiCheatCases').doc(caseId)
  const caseDoc = await caseRef.get()
  if (!caseDoc.exists) throw new ApiError(404, 'Case not found.')
  const item = caseDoc.data()!
  const note = text(payload.note)
  const batch = db.batch()
  batch.update(caseRef, {
    status, resolutionNote: note || null,
    resolvedAt: ['OPEN', 'UNDER_REVIEW'].includes(status) ? null : FieldValue.serverTimestamp(),
    resolvedBy: ['OPEN', 'UNDER_REVIEW'].includes(status) ? null : actor.uid,
    updatedAt: FieldValue.serverTimestamp(),
  })
  if (protectionEnabled(settings, 'auditTrailEnabled')) batch.create(db.collection('attendanceAudit').doc(), {
    attendanceId: item.attendanceId ?? caseId, eventId: item.eventId ?? 'system', organizationId: item.organizationId ?? 'global',
    subjectId: item.subjectId, subjectName: item.subjectName, action: `ANTI_CHEAT_CASE_${status}`,
    actorId: actor.uid, actorName: actor.name, actorRole: 'Super Admin', previousState: item.status,
    newState: status, reason: note || null, override: true, antiCheatCaseId: caseId,
    createdAt: FieldValue.serverTimestamp(),
  })
  await batch.commit()
  return { status }
}

export async function superAdminAttendance(actor: AuthenticatedActor, payload: JsonObject) {
  const settings = await loadAntiCheatSettings()
  requireSuperAdmin(actor)
  const action = enumValue(payload.overrideAction, ['APPROVE', 'REJECT', 'REVOKE', 'FORCE_PRESENT', 'FORCE_TIME_IN', 'FORCE_TIME_OUT'] as const, 'Override action')
  const reason = text(payload.reason)
  if (!reason) throw new ApiError(400, 'An override reason is required for the immutable audit trail.')
  let attendanceId = text(payload.attendanceId)
  let caseData: DocumentData | null = null
  const caseId = text(payload.caseId)
  if (caseId) {
    if (settings.enabled && settings.monitoringOnly) {
      throw new ApiError(409, 'Monitoring-only cases cannot change attendance. Update the case status instead.')
    }
    const caseDoc = await db.collection('antiCheatCases').doc(caseId).get()
    if (!caseDoc.exists) throw new ApiError(404, 'Case not found.')
    caseData = caseDoc.data()!
    attendanceId = text(caseData.attendanceId)
  }
  if (!attendanceId) {
    const eventId = text(payload.eventId)
    const subjectId = text(payload.subjectId)
    const session = enumValue(payload.session, SESSION_KEYS, 'Attendance session')
    if (!eventId || !subjectId) throw new ApiError(400, 'Attendance target is required.')
    attendanceId = attendanceKey(eventId, session, subjectId)
  }
  const attendanceRef = db.collection('attendance').doc(attendanceId)
  const existing = await attendanceRef.get()
  const eventId = text(existing.data()?.eventId, text(payload.eventId, text(caseData?.eventId)))
  const subjectId = text(existing.data()?.userId, text(payload.subjectId, text(caseData?.subjectId)))
  const session = enumValue(existing.data()?.session ?? payload.session ?? 'am_in', SESSION_KEYS, 'Attendance session')
  const eventDoc = eventId ? await db.collection('events').doc(eventId).get() : null
  const subjectUser = subjectId ? await db.collection('users').doc(subjectId).get() : null
  const organizationId = text(existing.data()?.organizationId, text(eventDoc?.data()?.organizationId, text(caseData?.organizationId)))
  if (!eventId || !subjectId || !organizationId) throw new ApiError(404, 'The linked attendance target no longer exists.')
  const eventTitle = text(existing.data()?.eventTitle, text(eventDoc?.data()?.title, 'Event'))
  const subjectName = text(existing.data()?.displayName, text(subjectUser?.data()?.displayName, text(payload.subjectName, text(caseData?.subjectName, 'Attendance subject'))))
  const isApprove = ['APPROVE', 'FORCE_PRESENT', 'FORCE_TIME_IN', 'FORCE_TIME_OUT'].includes(action)
  const isTimeOut = action === 'FORCE_TIME_OUT' || (action === 'APPROVE' && session.endsWith('_out')) || (action === 'FORCE_PRESENT' && session.endsWith('_out'))
  const batch = db.batch()
  batch.set(attendanceRef, {
    attendanceKey: attendanceId, eventId, eventTitle, userId: subjectId, displayName: subjectName, organizationId, session,
    status: isApprove ? 'PRESENT' : 'ABSENT', publicStatus: isApprove ? 'ATTENDANCE_RECORDED' : 'ADDITIONAL_VERIFICATION_REQUIRED',
    method: action.startsWith('FORCE_') || !existing.exists ? 'SUPER_ADMIN' : existing.data()?.method ?? 'SUPER_ADMIN',
    submittedAt: existing.data()?.submittedAt ?? FieldValue.serverTimestamp(), recordedAt: isApprove ? FieldValue.serverTimestamp() : null,
    checkedInAt: isApprove && !isTimeOut ? FieldValue.serverTimestamp() : null,
    checkedOutAt: isApprove && isTimeOut ? FieldValue.serverTimestamp() : null,
    recordedBy: actor.uid, recordedByName: actor.name, createdAt: existing.data()?.createdAt ?? FieldValue.serverTimestamp(),
  }, { merge: true })
  const verificationUpdate: JsonObject = {
    attendanceId, attendanceKey: attendanceId, eventId, eventTitle, organizationId, session,
    subjectId, subjectName, subjectRole: 'MEMBER', method: action.startsWith('FORCE_') || !existing.exists ? 'SUPER_ADMIN' : existing.data()?.method ?? 'SUPER_ADMIN',
    internalStatus: isApprove ? 'VERIFIED_CLEAN' : action === 'REVOKE' ? 'REVOKED' : 'REJECTED',
    requiredApprovals: 0, requiredAuthority: 'SUPER_ADMIN', activeCheckingOfficerIds: [], requiredCheckingOfficerIds: [],
    requiresHigherAuthority: false, requiresOrganizationAuthority: false, requiresIntegrity: false,
    approvers: [], createdBy: actor.uid, createdByName: actor.name,
    updatedAt: FieldValue.serverTimestamp(), resolvedAt: FieldValue.serverTimestamp(), resolvedBy: actor.uid,
  }
  if (!existing.exists) verificationUpdate.createdAt = FieldValue.serverTimestamp()
  if (protectionEnabled(settings, 'approvalsEnabled')) batch.set(db.collection('attendanceVerifications').doc(attendanceId), verificationUpdate, { merge: true })
  if (protectionEnabled(settings, 'auditTrailEnabled')) batch.create(db.collection('attendanceAudit').doc(), {
    attendanceId, eventId, organizationId, subjectId, subjectName, action: `SUPER_ADMIN_${action}`,
    actorId: actor.uid, actorName: actor.name, actorRole: 'Super Admin', previousState: existing.data()?.status ?? null,
    newState: isApprove ? 'VERIFIED_CLEAN' : action, method: 'SUPER_ADMIN', reason, override: true,
    antiCheatCaseId: caseId || null, createdAt: FieldValue.serverTimestamp(),
  })
  await batch.commit()
  return { attendanceId, internalStatus: isApprove ? 'VERIFIED_CLEAN' : action === 'REVOKE' ? 'REVOKED' : 'REJECTED' }
}

export async function setAttendanceSessionState(actor: AuthenticatedActor, payload: JsonObject, requestId: string) {
  const settings = await loadAntiCheatSettings()
  const auditEnabled = protectionEnabled(settings, 'auditTrailEnabled')
  const approvalsEnabled = protectionEnabled(settings, 'approvalsEnabled')
  const eventId = text(payload.eventId)
  const session = enumValue(payload.session, SESSION_KEYS, 'Attendance session')
  const status = enumValue(payload.status, ['open', 'closed'] as const, 'Session status')
  if (!eventId) throw new ApiError(400, 'Event is required.')
  const eventDoc = await db.collection('events').doc(eventId).get()
  if (!eventDoc.exists) throw new ApiError(404, 'Event not found.')
  const event = eventDoc.data()!
  const organizationId = text(event.organizationId)
  const membership = await requireAttendanceManager(actor, organizationId)
  const sessionId = `${eventId}_${session}`
  const sessionRef = db.collection('attendanceSessions').doc(sessionId)
  const venueLocation = locationValue(payload.venueLocation)
  if (status === 'open') {
    const venueName = text(payload.venueName)
    const venueNotes = text(payload.venueNotes)
    if (!venueName) throw new ApiError(400, 'Attendance venue is required before opening a session.')
    if (venueName.length > 160) throw new ApiError(400, 'Attendance venue must be 160 characters or fewer.')
    if (venueNotes.length > 500) throw new ApiError(400, 'Venue notes must be 500 characters or fewer.')
    const officerRef = db.collection('attendanceCheckingOfficers').doc(`${sessionId}__${actor.uid}`)
    const batch = db.batch()
    batch.set(sessionRef, {
      id: sessionId, eventId, organizationId, session, status,
      openedBy: actor.uid, openedByName: actor.name, openedAt: FieldValue.serverTimestamp(),
      venueAnchorId: actor.uid, venueAnchorName: actor.name, venueName,
      venueNotes: venueNotes || null, venueLocation,
      venueUpdatedAt: FieldValue.serverTimestamp(), checkingOfficerIds: [actor.uid],
    }, { merge: true })
    batch.set(officerRef, {
      sessionId, eventId, organizationId, userId: actor.uid, displayName: actor.name,
      organizationRole: membership?.role ?? null, officerPosition: membership?.officerPosition ?? null,
      roleLabels: [[text(membership?.organizationAcronym, text(membership?.organizationName)), text(membership?.officerPosition, text(membership?.role))].filter(Boolean).join(' · ')].filter(Boolean),
      profilePhotoURL: actor.photoURL ?? null, active: true, isVenueAnchor: true, firstScanAt: null,
      joinedAt: FieldValue.serverTimestamp(), lastScanAt: null,
    }, { merge: true })
    if (auditEnabled) batch.set(db.collection('attendanceAudit').doc(`session_open_${requestId}`.slice(0, 1_400)), {
      attendanceId: sessionId, eventId, organizationId, subjectId: actor.uid, subjectName: actor.name,
      action: 'ATTENDANCE_SESSION_OPENED', actorId: actor.uid, actorName: actor.name,
      actorRole: 'Venue Anchor Officer', newState: 'open', location: venueLocation,
      reason: venueNotes ? `${venueName} · ${venueNotes}` : venueName,
      createdAt: FieldValue.serverTimestamp(),
    }, { merge: false })
    await batch.commit()
    return { status }
  }

  const current = await sessionRef.get()
  if (!current.exists) throw new ApiError(404, 'Attendance session not found.')
  const [officers, attendanceRecords, verificationRecords] = await Promise.all([
    db.collection('attendanceCheckingOfficers').where('sessionId', '==', sessionId).get(),
    db.collection('attendance').where('eventId', '==', eventId).where('organizationId', '==', organizationId).get(),
    approvalsEnabled
      ? db.collection('attendanceVerifications').where('organizationId', '==', organizationId).get()
      : Promise.resolve({ docs: [] } as Pick<FirebaseFirestore.QuerySnapshot, 'docs'>),
  ])
  const verifiedIds = new Set(verificationRecords.docs
    .map((item) => item.data())
    .filter((item) => item.eventId === eventId && item.session === session && item.internalStatus === 'VERIFIED_CLEAN')
    .map((item) => text(item.attendanceId)))
  const closeBatch = db.batch()
  closeBatch.set(sessionRef, {
    status, closedBy: actor.uid, closedByName: actor.name, closedAt: FieldValue.serverTimestamp(),
  }, { merge: true })
  if (auditEnabled) closeBatch.set(db.collection('attendanceAudit').doc(`session_close_${requestId}`.slice(0, 1_400)), {
    attendanceId: sessionId, eventId, organizationId, subjectId: actor.uid, subjectName: actor.name,
    action: 'ATTENDANCE_SESSION_CLOSED', actorId: actor.uid, actorName: actor.name,
    actorRole: actorRole(actor, membership), previousState: current.data()?.status ?? null,
    newState: 'closed', createdAt: FieldValue.serverTimestamp(),
  }, { merge: false })
  await closeBatch.commit()
  const publicRecords = attendanceRecords.docs
    .filter((item) => {
      const record = item.data()
      return (record.session ?? 'am_in') === session
        && record.publicStatus === 'PROCESSING'
        && (record.status === 'PRESENT' || verifiedIds.has(item.id) || !approvalsEnabled)
    })
  // Commit bounded batches so large organization events cannot exceed Firestore's
  // per-batch mutation limit.
  const targets = [
    ...officers.docs.map((item) => ({ kind: 'officer' as const, ref: item.ref })),
    ...publicRecords.map((item) => ({ kind: 'attendance' as const, ref: item.ref })),
  ]
  for (let offset = 0; offset < targets.length; offset += 400) {
    const batch = db.batch()
    for (const target of targets.slice(offset, offset + 400)) {
      if (target.kind === 'officer') batch.update(target.ref, { active: false, endedAt: FieldValue.serverTimestamp() })
      else batch.update(target.ref, {
        status: 'PRESENT', publicStatus: 'ATTENDANCE_RECORDED', recordedAt: FieldValue.serverTimestamp(),
        checkedInAt: session.endsWith('_in') ? FieldValue.serverTimestamp() : null,
        checkedOutAt: session.endsWith('_out') ? FieldValue.serverTimestamp() : null,
      })
    }
    await batch.commit()
  }
  return { status }
}

export async function updateVenueLocation(actor: AuthenticatedActor, payload: JsonObject, requestId: string) {
  const settings = await loadAntiCheatSettings()
  const eventId = text(payload.eventId)
  const session = enumValue(payload.session, SESSION_KEYS, 'Attendance session')
  const location = locationValue(payload.location)
  if (!eventId || !location) throw new ApiError(400, 'A valid venue location is required.')
  const sessionRef = db.collection('attendanceSessions').doc(`${eventId}_${session}`)
  const current = await sessionRef.get()
  if (!current.exists) throw new ApiError(404, 'Attendance session not found.')
  const data = current.data()!
  await requireAttendanceManager(actor, text(data.organizationId))
  if (data.venueAnchorId !== actor.uid || data.status !== 'open') throw new ApiError(403, 'Only the active Venue Anchor Officer can move the attendance venue.')
  const previous = locationValue(data.venueLocation)
  const moved = previous ? distanceMeters(previous, location) : 0
  const tolerance = previous ? Math.max(250, previous.accuracy + location.accuracy) : 0
  const batch = db.batch()
  batch.update(sessionRef, { previousVenueLocation: previous, venueLocation: location, venueUpdatedAt: FieldValue.serverTimestamp() })
  if (protectionEnabled(settings, 'auditTrailEnabled')) batch.set(db.collection('attendanceAudit').doc(`venue_${requestId}`.slice(0, 1_400)), {
    attendanceId: sessionRef.id, eventId, organizationId: data.organizationId,
    subjectId: actor.uid, subjectName: actor.name, action: 'VENUE_ANCHOR_MOVED',
    actorId: actor.uid, actorName: actor.name, actorRole: 'Venue Anchor Officer',
    previousState: previous ? 'LOCATION_AVAILABLE' : 'NO_PRIOR_LOCATION', newState: 'LOCATION_UPDATED',
    reason: previous ? `${Math.round(moved)} meter venue movement` : 'Initial venue location acquired',
    location, createdAt: FieldValue.serverTimestamp(),
  }, { merge: false })
  await batch.commit()
  if (protectionEnabled(settings, 'riskDetectionEnabled') && protectionEnabled(settings, 'locationMonitoringEnabled') && previous && moved > tolerance) await mergeCase({
    caseId: `officer_${eventId}_${actor.uid}`, eventId, eventTitle: 'Attendance venue',
    organizationId: text(data.organizationId), subjectId: actor.uid, subjectName: actor.name,
    subjectKind: 'OFFICER', relatedUserIds: [actor.uid],
    headline: 'Potential attendance manipulation',
    evidence: canonicalEvidence([{
      type: 'SUSPICIOUS_VENUE_MOVEMENT', label: 'Attendance venue moved significantly',
      description: 'The Venue Anchor moved beyond the combined GPS-accuracy tolerance while attendance was active.',
      metadata: { distanceMeters: Math.round(moved), toleranceMeters: Math.round(tolerance) },
    }], requestId),
  })
  return { movedMeters: Math.round(moved) }
}
