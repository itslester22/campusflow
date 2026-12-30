import type {
  AttendanceApprover,
  AntiCheatEvidence,
  AntiCheatRiskLevel,
  AntiCheatSignalType,
  AttendanceMethod,
  AttendanceSessionKey,
} from '../types'

export interface AttendanceApprovalRequirement {
  approvals: number
  authority: 'NONE' | 'OFFICER' | 'PRESIDENT_OR_GOVERNOR' | 'INTEGRITY' | 'SUPER_ADMIN'
  status: 'VERIFIED_CLEAN' | 'PENDING_ID_APPROVAL' | 'PENDING_MANUAL_APPROVAL' | 'PENDING_OFFICER_APPROVAL'
  activeCheckingOfficerIds: string[]
  requiredCheckingOfficerIds: string[]
  requiresHigherAuthority: boolean
  requiresOrganizationAuthority: boolean
  requiresIntegrity: boolean
}

export const SIGNAL_WEIGHTS: Record<AntiCheatSignalType, number> = {
  EXPIRED_QR: 16,
  QR_REPLAY: 38,
  RAPID_DUPLICATE: 10,
  ID_ATTENDANCE: 8,
  MANUAL_ATTENDANCE: 14,
  MULTI_ACCOUNT_DEVICE: 40,
  SAME_DEVICE_SCANNER_SUBJECT: 46,
  OFF_VENUE_SCANNER: 36,
  SUSPICIOUS_VENUE_MOVEMENT: 22,
  INTEGRITY_NOT_SEEN: 28,
  RELATIONSHIP_CONCENTRATION: 24,
  APPROVAL_RING: 31,
  COLLUSION_CLUSTER: 42,
  METHOD_SWITCH: 14,
  UNUSUAL_TIMING: 10,
  EVENT_EVASION: 40,
  LOCATION_EVASION: 24,
  SCANNER_LOCATION_EVASION: 38,
}

export const riskLevelForScore = (score: number): AntiCheatRiskLevel => {
  if (score >= 80) return 'CRITICAL'
  if (score >= 60) return 'HIGH'
  if (score >= 35) return 'SUSPICIOUS'
  if (score >= 15) return 'WATCH'
  return 'NORMAL'
}

export const aggregateRisk = (evidence: AntiCheatEvidence[]) => {
  const byType = new Map<AntiCheatSignalType, number>()
  evidence.forEach((item) => {
    byType.set(item.type, Math.max(byType.get(item.type) ?? 0, item.weight))
  })
  const distinctTypes = [...byType.values()]
  const raw = distinctTypes.reduce((total, weight) => total + weight, 0)
  const corroboration = distinctTypes.length >= 3 ? 12 : distinctTypes.length >= 2 ? 5 : 0
  const score = Math.min(100, raw + corroboration)
  return { score, level: riskLevelForScore(score) }
}

export function evidence(
  type: AntiCheatSignalType,
  label: string,
  description: string,
  metadata?: AntiCheatEvidence['metadata'],
  sourceId?: string | null
): AntiCheatEvidence {
  return {
    type,
    label,
    description,
    weight: SIGNAL_WEIGHTS[type],
    occurredAt: Date.now(),
    metadata,
    sourceId,
  }
}

export function attendanceKey(eventId: string, session: AttendanceSessionKey, userId: string) {
  return `${eventId}__${session}__${userId}`
}

/**
 * A successful scan normally enrolls its authorized scanner in the active
 * checking team. The exception prevents someone outside that team from
 * acquiring checker status merely by scanning a checker whose own attendance
 * needs independent approval.
 */
export function checkingOfficerParticipation(input: {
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

export function approvalRequirement(input: {
  method: AttendanceMethod
  subjectRole?: string | null
  officerPosition?: string | null
  activeCheckingOfficerIds: string[]
  actorId: string
  subjectId: string
}): AttendanceApprovalRequirement {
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

  if (input.method === 'SUPER_ADMIN') {
    return { ...base, approvals: 0, authority: 'NONE', status: 'VERIFIED_CLEAN' }
  }

  if (!isOfficer && input.method === 'ROTATING_QR') {
    return { ...base, approvals: 0, authority: 'NONE', status: 'VERIFIED_CLEAN' }
  }

  if (isGovernor) {
    return {
      ...base,
      approvals: Math.max(1, otherCheckers.length) + 1,
      authority: 'INTEGRITY',
      status: 'PENDING_OFFICER_APPROVAL',
      requiredCheckingOfficerIds: otherCheckers,
      requiresOrganizationAuthority: true,
      requiresIntegrity: true,
    }
  }

  if (isPresident) {
    return {
      ...base,
      approvals: Math.max(1, otherCheckers.length),
      authority: 'INTEGRITY',
      status: 'PENDING_OFFICER_APPROVAL',
      requiredCheckingOfficerIds: otherCheckers,
      requiresIntegrity: true,
    }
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
    status: input.method === 'STUDENT_ID'
      ? 'PENDING_ID_APPROVAL'
      : 'PENDING_MANUAL_APPROVAL',
  }
}

export function approvalGatesSatisfied(input: {
  requiredApprovals?: number
  approvals?: number
  requiredCheckingOfficerIds?: string[]
  requiresHigherAuthority?: boolean
  requiresOrganizationAuthority?: boolean
  requiresIntegrity?: boolean
  integrityConfirmed?: boolean
  approvers: AttendanceApprover[]
}) {
  const uniqueApprovers = new Map(input.approvers.map((approver) => [approver.userId, approver]))
  const requiredCheckers = [...new Set(input.requiredCheckingOfficerIds ?? [])]
  const checkerGate = requiredCheckers.every((id) => uniqueApprovers.has(id))
  const higherAuthorityGate = !input.requiresHigherAuthority || [...uniqueApprovers.values()].some(
    (approver) => approver.isHigherAuthority && !requiredCheckers.includes(approver.userId)
  )
  const organizationAuthorityGate = !input.requiresOrganizationAuthority || [...uniqueApprovers.values()].some(
    (approver) => approver.isOrganizationAuthority && !requiredCheckers.includes(approver.userId)
  )
  const integrityGate = !input.requiresIntegrity || input.integrityConfirmed === true
  const requiredApprovals = input.requiredApprovals ?? input.approvals ?? 0
  return uniqueApprovers.size >= requiredApprovals
    && checkerGate
    && higherAuthorityGate
    && organizationAuthorityGate
    && integrityGate
}

export function detectsMethodSwitch(previous: AttendanceMethod | null, next: AttendanceMethod) {
  return Boolean(previous && previous !== next)
}

export function isUnusualTiming(input: {
  eventTime?: string | null
  eventEndTime?: string | null
  session: AttendanceSessionKey
  now?: Date
}) {
  const now = input.now ?? new Date()
  const time = input.session.endsWith('_in') ? input.eventTime : input.eventEndTime
  if (!time || !/^\d{2}:\d{2}$/.test(time)) return false
  const [hours, minutes] = time.split(':').map(Number)
  const boundary = new Date(now)
  boundary.setHours(hours, minutes, 0, 0)
  const deltaMinutes = Math.abs(now.getTime() - boundary.getTime()) / 60_000
  return deltaMinutes <= 3
}
