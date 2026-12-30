import { describe, expect, it } from 'vitest'
import {
  aggregateRisk,
  approvalGatesSatisfied,
  approvalRequirement,
  checkingOfficerParticipation,
  detectsMethodSwitch,
  evidence,
  isUnusualTiming,
  riskLevelForScore,
} from '../src/services/antiCheatEngine'
import { distanceMeters } from '../src/services/locationIntegrity'

describe('anti-cheat risk engine', () => {
  it('does not let one weak signal imply guilt', () => {
    expect(aggregateRisk([evidence('UNUSUAL_TIMING', 'Boundary', 'Near boundary')])).toEqual({
      score: 10,
      level: 'NORMAL',
    })
  })

  it('deduplicates repeated signal types and rewards corroboration', () => {
    const result = aggregateRisk([
      evidence('MANUAL_ATTENDANCE', 'Manual', 'Manual'),
      evidence('MANUAL_ATTENDANCE', 'Manual again', 'Manual again'),
      evidence('METHOD_SWITCH', 'Switch', 'Switch'),
      evidence('UNUSUAL_TIMING', 'Timing', 'Timing'),
    ])
    expect(result.score).toBe(50)
    expect(result.level).toBe('SUSPICIOUS')
  })

  it.each([
    [0, 'NORMAL'], [15, 'WATCH'], [35, 'SUSPICIOUS'], [60, 'HIGH'], [80, 'CRITICAL'],
  ] as const)('classifies score %s as %s', (score, level) => {
    expect(riskLevelForScore(score)).toBe(level)
  })
})

describe('approval hierarchy', () => {
  it('adds an authorized scanner to the checking team after scanning a non-checker', () => {
    expect(checkingOfficerParticipation({
      activeCheckingOfficerIds: ['anchor'], scannerId: 'new-officer', subjectId: 'member',
    })).toEqual({
      activeCheckingOfficerIds: ['anchor', 'new-officer'],
      scannerIsCheckingOfficer: true,
      joinedCheckingTeam: true,
      approvalOnly: false,
    })
  })

  it('keeps a non-checker outside the team when they scan an existing checker', () => {
    expect(checkingOfficerParticipation({
      activeCheckingOfficerIds: ['anchor'], scannerId: 'approving-officer', subjectId: 'anchor',
    })).toEqual({
      activeCheckingOfficerIds: ['anchor'],
      scannerIsCheckingOfficer: false,
      joinedCheckingTeam: false,
      approvalOnly: true,
    })
  })

  it('accepts a normal clean rotating QR internally', () => {
    expect(approvalRequirement({
      method: 'ROTATING_QR', subjectRole: 'MEMBER', activeCheckingOfficerIds: ['scanner'], actorId: 'scanner', subjectId: 'member',
    })).toMatchObject({ approvals: 0, status: 'VERIFIED_CLEAN' })
  })

  it('requires two independent identities for Student ID and manual entry', () => {
    for (const method of ['STUDENT_ID', 'MANUAL'] as const) {
      expect(approvalRequirement({
        method, subjectRole: 'MEMBER', activeCheckingOfficerIds: ['a'], actorId: 'a', subjectId: 'member',
      }).approvals).toBe(2)
    }
  })

  it('requires all remaining checking officers for a checking officer', () => {
    expect(approvalRequirement({
      method: 'STUDENT_ID', subjectRole: 'MODERATOR', activeCheckingOfficerIds: ['a', 'b', 'c'], actorId: 'b', subjectId: 'a',
    })).toMatchObject({ approvals: 2, authority: 'OFFICER' })
  })

  it('breaks a two-officer mutual loop with higher authority', () => {
    expect(approvalRequirement({
      method: 'STUDENT_ID', subjectRole: 'MODERATOR', activeCheckingOfficerIds: ['a', 'b'], actorId: 'a', subjectId: 'b',
    })).toMatchObject({ approvals: 2, authority: 'PRESIDENT_OR_GOVERNOR' })
  })

  it('requires integrity-backed verification for Presidents and Governors', () => {
    expect(approvalRequirement({
      method: 'STUDENT_ID', subjectRole: 'ADMIN', officerPosition: 'President', activeCheckingOfficerIds: ['a', 'b', 'c'], actorId: 'a', subjectId: 'leader',
    })).toMatchObject({ approvals: 3, authority: 'INTEGRITY', requiresIntegrity: true })
    expect(approvalRequirement({
      method: 'STUDENT_ID', subjectRole: 'ADMIN', officerPosition: 'Governor', activeCheckingOfficerIds: ['a', 'b', 'c'], actorId: 'a', subjectId: 'leader',
    })).toMatchObject({ approvals: 4, authority: 'INTEGRITY', requiresIntegrity: true, requiresOrganizationAuthority: true })
  })

  it('requires every other checker for a three-checker subject', () => {
    const requirement = approvalRequirement({
      method: 'STUDENT_ID', subjectRole: 'MODERATOR', activeCheckingOfficerIds: ['a', 'b', 'c'], actorId: 'b', subjectId: 'a',
    })
    expect(approvalGatesSatisfied({
      ...requirement,
      approvers: [{ userId: 'b', displayName: 'B', roleLabel: 'Checker' }],
    })).toBe(false)
    expect(approvalGatesSatisfied({
      ...requirement,
      approvers: [
        { userId: 'b', displayName: 'B', roleLabel: 'Checker' },
        { userId: 'c', displayName: 'C', roleLabel: 'Checker' },
      ],
    })).toBe(true)
  })

  it('breaks a two-checker mutual loop with a distinct higher authority UID', () => {
    const requirement = approvalRequirement({
      method: 'STUDENT_ID', subjectRole: 'MODERATOR', activeCheckingOfficerIds: ['a', 'b'], actorId: 'b', subjectId: 'a',
    })
    expect(approvalGatesSatisfied({
      ...requirement,
      approvers: [
        { userId: 'b', displayName: 'B', roleLabel: 'President and checker', isHigherAuthority: true },
        { userId: 'c', displayName: 'C', roleLabel: 'Officer' },
      ],
    })).toBe(false)
    expect(approvalGatesSatisfied({
      ...requirement,
      approvers: [
        { userId: 'b', displayName: 'B', roleLabel: 'Checker' },
        { userId: 'president', displayName: 'P', roleLabel: 'President', isHigherAuthority: true },
      ],
    })).toBe(true)
  })

  it('does not finalize a President before integrity consensus', () => {
    const requirement = approvalRequirement({
      method: 'STUDENT_ID', subjectRole: 'ADMIN', officerPosition: 'President', activeCheckingOfficerIds: ['a', 'b'], actorId: 'a', subjectId: 'president',
    })
    const approvers = [
      { userId: 'a', displayName: 'A', roleLabel: 'Checker' },
      { userId: 'b', displayName: 'B', roleLabel: 'Checker' },
    ]
    expect(approvalGatesSatisfied({ ...requirement, approvers, integrityConfirmed: false })).toBe(false)
    expect(approvalGatesSatisfied({ ...requirement, approvers, integrityConfirmed: true })).toBe(true)
  })

  it('requires a Governor organization authority independent of required checkers', () => {
    const requirement = approvalRequirement({
      method: 'STUDENT_ID', subjectRole: 'ADMIN', officerPosition: 'Governor', activeCheckingOfficerIds: ['a', 'b'], actorId: 'a', subjectId: 'governor',
    })
    const checkers = [
      { userId: 'a', displayName: 'A', roleLabel: 'Checker', isOrganizationAuthority: true },
      { userId: 'b', displayName: 'B', roleLabel: 'Checker' },
    ]
    expect(approvalGatesSatisfied({ ...requirement, approvers: checkers, integrityConfirmed: true })).toBe(false)
    expect(approvalGatesSatisfied({
      ...requirement,
      approvers: [...checkers, { userId: 'org-admin', displayName: 'O', roleLabel: 'Organization Admin', isOrganizationAuthority: true }],
      integrityConfirmed: true,
    })).toBe(true)
  })
})

describe('supporting detectors', () => {
  it('detects method switches but not repeated use of one method', () => {
    expect(detectsMethodSwitch('ROTATING_QR', 'STUDENT_ID')).toBe(true)
    expect(detectsMethodSwitch('ROTATING_QR', 'ROTATING_QR')).toBe(false)
    expect(detectsMethodSwitch(null, 'MANUAL')).toBe(false)
  })

  it('flags only the three-minute configured boundary window', () => {
    expect(isUnusualTiming({ eventTime: '08:00', session: 'am_in', now: new Date(2026, 8, 14, 8, 2) })).toBe(true)
    expect(isUnusualTiming({ eventTime: '08:00', session: 'am_in', now: new Date(2026, 8, 14, 8, 4) })).toBe(false)
  })

  it('calculates venue distance using geodesic distance', () => {
    const a = { latitude: 10, longitude: 123, accuracy: 10, capturedAt: 0, availability: 'AVAILABLE' as const }
    const b = { latitude: 10.009, longitude: 123, accuracy: 10, capturedAt: 0, availability: 'AVAILABLE' as const }
    expect(distanceMeters(a, b)).toBeGreaterThan(990)
    expect(distanceMeters(a, b)).toBeLessThan(1_020)
  })
})
