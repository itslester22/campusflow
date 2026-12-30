import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest'
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing'
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore'

const hasEmulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST)
const suite = hasEmulator ? describe : describe.skip

suite('Firestore anti-cheat boundaries', () => {
  let env: RulesTestEnvironment

  it('denies direct client reads and writes of server-owned scheduling plans', async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), 'schedulingPlans/server-plan'), { ownerId: 'super', title: 'Private proposal' })
    })
    for (const uid of ['member', 'officer', 'super']) {
      const ref = doc(env.authenticatedContext(uid).firestore(), 'schedulingPlans/server-plan')
      await assertFails(getDoc(ref))
      await assertFails(setDoc(ref, { ownerId: uid, title: 'Forged result' }))
    }
  })

  beforeAll(async () => {
    env = await initializeTestEnvironment({
      projectId: 'campusflow-anti-cheat-rules-test',
      firestore: { rules: readFileSync('firestore.rules', 'utf8') },
    })
  })

  afterAll(async () => env.cleanup())

  beforeEach(async () => {
    await env.clearFirestore()
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      await Promise.all([
        setDoc(doc(db, 'users/member'), { globalRole: 'USER', disabled: false }),
        setDoc(doc(db, 'users/officer'), { globalRole: 'USER', disabled: false }),
        setDoc(doc(db, 'users/outsider'), { globalRole: 'USER', disabled: false }),
        setDoc(doc(db, 'users/super'), { globalRole: 'SUPER_ADMIN', disabled: false }),
        setDoc(doc(db, 'settings/antiCheat'), { enabled: true, approvalsEnabled: true, qrRefreshIntervalSeconds: 5 }),
        setDoc(doc(db, 'settings/global'), { systemName: 'CampusFlow' }),
        setDoc(doc(db, 'memberships/member__org'), { userId: 'member', organizationId: 'org', role: 'MEMBER', permissions: [], status: 'ACTIVE' }),
        setDoc(doc(db, 'memberships/officer__org'), { userId: 'officer', organizationId: 'org', role: 'MODERATOR', permissions: ['manageAttendance'], status: 'ACTIVE' }),
        setDoc(doc(db, 'attendance/event__am_in__member'), {
          eventId: 'event', organizationId: 'org', userId: 'member', status: 'PENDING', publicStatus: 'PROCESSING',
        }),
        setDoc(doc(db, 'attendanceVerifications/event__am_in__member'), {
          attendanceId: 'event__am_in__member', organizationId: 'org', subjectId: 'member', createdBy: 'officer', internalStatus: 'VERIFIED_CLEAN',
        }),
        setDoc(doc(db, 'attendanceCheckingOfficers/event_am_in__officer'), {
          eventId: 'event', sessionId: 'event_am_in', organizationId: 'org', userId: 'officer', active: true,
        }),
        setDoc(doc(db, 'antiCheatCases/case'), {
          organizationId: 'org', subjectId: 'member', riskScore: 80, evidence: [{ type: 'QR_REPLAY' }],
        }),
        setDoc(doc(db, 'attendanceLocationChecks/check'), {
          attendanceId: 'event__am_in__member', eventId: 'event', organizationId: 'org',
          userId: 'member', checkpointMinutes: 10,
        }),
        setDoc(doc(db, 'attendanceCredentials/credential'), {
          userId: 'member', displayName: 'Member', organizationIds: ['org'],
          installationId: 'install-member', authSessionId: 'session-member',
          window: Math.floor(Date.now() / 5_000),
          validFrom: Timestamp.fromMillis(Date.now() - 500),
          expiresAt: Timestamp.fromMillis(Date.now() + 9_000),
          consumedBy: [], createdAt: serverTimestamp(),
        }),
        setDoc(doc(db, 'personalCalendarItems/member-plan'), {
          ownerId: 'member', kind: 'REMINDER', title: 'Private study reminder',
          date: '2026-09-20', allDay: false, startTime: '19:00', endTime: '',
          location: '', notes: 'Only the member should see this.',
          createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
        }),
      ])
    })
  })

  it('keeps public attendance visible while hiding internal verification and risk', async () => {
    const memberDb = env.authenticatedContext('member').firestore()
    const officerDb = env.authenticatedContext('officer').firestore()
    const superDb = env.authenticatedContext('super').firestore()
    await assertSucceeds(getDoc(doc(memberDb, 'attendance/event__am_in__member')))
    await assertFails(getDoc(doc(memberDb, 'attendanceVerifications/event__am_in__member')))
    await assertSucceeds(getDoc(doc(officerDb, 'attendanceVerifications/event__am_in__member')))
    await assertFails(getDoc(doc(officerDb, 'antiCheatCases/case')))
    await assertSucceeds(getDoc(doc(superDb, 'antiCheatCases/case')))
  })

  it('keeps integrity controls private to Super Admin while preserving normal settings access', async () => {
    const memberDb = env.authenticatedContext('member').firestore()
    const officerDb = env.authenticatedContext('officer').firestore()
    const superDb = env.authenticatedContext('super').firestore()
    await assertFails(getDoc(doc(memberDb, 'settings/antiCheat')))
    await assertFails(getDoc(doc(officerDb, 'settings/antiCheat')))
    await assertSucceeds(getDoc(doc(superDb, 'settings/antiCheat')))
    await assertSucceeds(getDoc(doc(memberDb, 'settings/global')))
    await assertFails(updateDoc(doc(officerDb, 'settings/antiCheat'), { approvalsEnabled: false }))
    await assertSucceeds(updateDoc(doc(superDb, 'settings/antiCheat'), { approvalsEnabled: false }))
  })

  it('rejects inactive memberships and disabled Super Admin accounts', async () => {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      await Promise.all([
        setDoc(doc(db, 'users/inactive-officer'), { globalRole: 'USER', disabled: false }),
        setDoc(doc(db, 'memberships/inactive-officer__org'), {
          userId: 'inactive-officer', organizationId: 'org', role: 'ADMIN',
          permissions: ['manageAttendance'], status: 'INACTIVE',
        }),
        setDoc(doc(db, 'users/disabled-super'), { globalRole: 'SUPER_ADMIN', disabled: true }),
      ])
    })
    const inactiveDb = env.authenticatedContext('inactive-officer').firestore()
    const disabledSuperDb = env.authenticatedContext('disabled-super').firestore()
    await assertFails(getDoc(doc(inactiveDb, 'attendance/event__am_in__member')))
    await assertFails(setDoc(doc(inactiveDb, 'attendance/inactive-absence'), {
      eventId: 'event', organizationId: 'org', userId: 'member', session: 'am_in',
      status: 'ABSENT', checkedInAt: null, checkedOutAt: null, recordedBy: 'inactive-officer',
    }))
    await assertFails(getDoc(doc(disabledSuperDb, 'antiCheatCases/case')))
  })

  it('reserves onboarding creation and school identity changes for trusted services', async () => {
    const newcomerDb = env.authenticatedContext('newcomer').firestore()
    const memberDb = env.authenticatedContext('member').firestore()
    const superDb = env.authenticatedContext('super').firestore()

    await assertFails(setDoc(doc(newcomerDb, 'users/newcomer'), {
      email: 'newcomer@example.test', displayName: 'Newcomer', studentId: '2026-001',
      collegeId: 'cece', globalRole: 'USER', disabled: false, createdAt: serverTimestamp(),
    }))
    await assertFails(updateDoc(doc(memberDb, 'users/member'), { studentId: 'FORGED-001' }))
    await assertFails(updateDoc(doc(memberDb, 'users/member'), { collegeId: 'another-college' }))
    await assertSucceeds(updateDoc(doc(memberDb, 'users/member'), { course: 'BS Information Technology' }))
    await assertSucceeds(setDoc(doc(superDb, 'users/admin-created'), {
      email: 'admin-created@example.test', displayName: 'Admin Created',
      globalRole: 'USER', disabled: false, createdAt: serverTimestamp(),
    }))
  })

  it('reserves hidden anti-cheat writes for the authenticated server API', async () => {
    const officerDb = env.authenticatedContext('officer').firestore()
    const memberDb = env.authenticatedContext('member').firestore()
    const superDb = env.authenticatedContext('super').firestore()
    const signal = {
      caseId: 'attendance_event__am_in__member', attendanceId: 'event__am_in__member',
      eventId: 'event', organizationId: 'org', subjectId: 'member', subjectName: 'Member',
      subjectKind: 'MEMBER', relatedUserIds: ['member', 'officer'], relatedDeviceIds: [],
      relatedAttendanceIds: ['event__am_in__member'], riskScore: 38, riskLevel: 'SUSPICIOUS',
      headline: 'Potential attendance manipulation', evidence: [{ type: 'QR_REPLAY', weight: 38 }],
      createdBy: 'officer', createdAt: serverTimestamp(),
    }
    await assertFails(setDoc(doc(officerDb, 'antiCheatSignals/signal'), signal))
    await assertFails(getDoc(doc(officerDb, 'antiCheatSignals/signal')))
    await assertFails(getDoc(doc(memberDb, 'antiCheatSignals/signal')))
    await assertSucceeds(getDoc(doc(superDb, 'antiCheatSignals/signal')))
    await assertFails(updateDoc(doc(officerDb, 'antiCheatSignals/signal'), { riskScore: 0 }))
    await assertFails(setDoc(doc(memberDb, 'antiCheatSignals/forged'), {
      ...signal, createdBy: 'member',
    }))

    const relationshipSignal = {
      fromId: 'officer', fromName: 'Officer', fromKind: 'OFFICER',
      toId: 'member', toName: 'Member', toKind: 'MEMBER', relation: 'SCANNED',
      organizationId: 'org', riskIncrement: 1, attendanceId: 'event__am_in__member',
      createdBy: 'officer', createdAt: serverTimestamp(),
    }
    await assertFails(setDoc(doc(officerDb, 'antiCheatRelationshipSignals/signal'), relationshipSignal))
    await assertFails(getDoc(doc(officerDb, 'antiCheatRelationshipSignals/signal')))
    await assertSucceeds(getDoc(doc(superDb, 'antiCheatRelationshipSignals/signal')))
    await assertFails(setDoc(doc(memberDb, 'antiCheatRelationshipSignals/forged'), {
      ...relationshipSignal, fromId: 'member', createdBy: 'member',
    }))
    await assertFails(getDoc(doc(officerDb, 'antiCheatRelationships/officer__member__SCANNED')))
  })

  it('reserves credential issuance, peer lookup, and consumption for the server', async () => {
    const memberDb = env.authenticatedContext('member').firestore()
    const outsiderDb = env.authenticatedContext('outsider').firestore()
    const officerDb = env.authenticatedContext('officer').firestore()
    const credential = {
      userId: 'member',
      displayName: 'Member',
      organizationIds: ['org'],
      installationId: 'install-member',
      authSessionId: 'session-member',
      window: Math.floor(Date.now() / 5_000),
      validFrom: Timestamp.fromMillis(Date.now() - 500),
      expiresAt: Timestamp.fromMillis(Date.now() + 9_000),
      consumedBy: [],
      createdAt: serverTimestamp(),
    }
    await assertSucceeds(getDoc(doc(memberDb, 'attendanceCredentials/credential')))
    await assertFails(getDoc(doc(officerDb, 'attendanceCredentials/credential')))
    await assertFails(setDoc(doc(memberDb, 'attendanceCredentials/member-created'), credential))
    await assertFails(setDoc(doc(outsiderDb, 'attendanceCredentials/forged'), credential))
    await assertFails(updateDoc(doc(officerDb, 'attendanceCredentials/credential'), {
      consumedBy: ['event__am_in__member'],
      lastConsumedAt: serverTimestamp(),
      lastOrganizationId: 'org',
    }))
    await assertFails(updateDoc(doc(outsiderDb, 'attendanceCredentials/credential'), {
      consumedBy: ['forged'],
      lastConsumedAt: serverTimestamp(),
      lastOrganizationId: 'org',
    }))
  })

  it('reserves immutable attendance audit creation for the server', async () => {
    const officerDb = env.authenticatedContext('officer').firestore()
    const memberDb = env.authenticatedContext('member').firestore()
    await assertFails(setDoc(doc(officerDb, 'attendanceAudit/log'), {
      attendanceId: 'event__am_in__member', eventId: 'event', organizationId: 'org',
      subjectId: 'member', subjectName: 'Member', actorId: 'officer', actorName: 'Officer',
      action: 'ATTENDANCE_APPROVED', createdAt: serverTimestamp(),
    }))
    await assertFails(updateDoc(doc(officerDb, 'attendanceAudit/log'), { action: 'ALTERED' }))
    await assertFails(setDoc(doc(memberDb, 'attendanceAudit/forged'), {
      attendanceId: 'event__am_in__member', eventId: 'event', organizationId: 'org',
      subjectId: 'member', subjectName: 'Member', actorId: 'member', actorName: 'Member',
      action: 'FORGED', createdAt: serverTimestamp(),
    }))
  })

  it('prevents members from forging attendance and makes records undeletable', async () => {
    const memberDb = env.authenticatedContext('member').firestore()
    const officerDb = env.authenticatedContext('officer').firestore()
    const superDb = env.authenticatedContext('super').firestore()
    const forged = {
      eventId: 'event', organizationId: 'org', userId: 'member', displayName: 'Member',
      session: 'am_in', status: 'PRESENT', publicStatus: 'ATTENDANCE_RECORDED',
    }
    await assertFails(setDoc(doc(memberDb, 'attendance/forged'), forged))
    await assertFails(setDoc(doc(officerDb, 'attendance/officer-created'), forged))
    const absent = {
      eventId: 'event', organizationId: 'org', userId: 'member', displayName: 'Member',
      session: 'am_in', status: 'ABSENT', checkedInAt: null, checkedOutAt: null,
      recordedBy: 'officer', recordedByName: 'Officer',
    }
    await assertSucceeds(setDoc(doc(officerDb, 'attendance/officer-absence'), absent))
    await assertFails(deleteDoc(doc(officerDb, 'attendance/officer-absence')))
    await assertFails(deleteDoc(doc(superDb, 'attendance/officer-absence')))
    await assertFails(updateDoc(doc(officerDb, 'attendance/event__am_in__member'), {
      status: 'PRESENT', publicStatus: 'ATTENDANCE_RECORDED',
    }))
    await assertSucceeds(updateDoc(doc(officerDb, 'attendance/event__am_in__member'), {
      waived: true, waiverReason: 'Approved excuse', waivedBy: 'officer',
      waivedByName: 'Officer', waivedAt: serverTimestamp(),
    }))
  })

  it('reserves verification, review, session, and case mutations for the server', async () => {
    const officerDb = env.authenticatedContext('officer').firestore()
    const superDb = env.authenticatedContext('super').firestore()
    await assertFails(updateDoc(doc(officerDb, 'attendanceVerifications/event__am_in__member'), {
      internalStatus: 'VERIFIED_CLEAN',
    }))
    await assertFails(setDoc(doc(officerDb, 'attendanceReviews/review'), {
      organizationId: 'org', attendanceId: 'event__am_in__member', subjectId: 'member', reviewerId: 'officer',
    }))
    await assertFails(setDoc(doc(officerDb, 'attendanceSessions/event_am_in'), {
      eventId: 'event', organizationId: 'org', session: 'am_in', status: 'open',
    }))
    await assertFails(updateDoc(doc(superDb, 'antiCheatCases/case'), { status: 'CLEARED' }))
  })

  it('keeps location follow-ups private to the member and Super Admin', async () => {
    const memberDb = env.authenticatedContext('member').firestore()
    const officerDb = env.authenticatedContext('officer').firestore()
    const superDb = env.authenticatedContext('super').firestore()
    await assertFails(setDoc(doc(memberDb, 'attendanceLocationChecks/direct-client-write'), {
      attendanceId: 'event__am_in__member', eventId: 'event', organizationId: 'org',
      userId: 'member', checkpointMinutes: 10, createdAt: serverTimestamp(),
    }))
    await assertFails(getDoc(doc(officerDb, 'attendanceLocationChecks/check')))
    await assertSucceeds(getDoc(doc(superDb, 'attendanceLocationChecks/check')))
    await assertFails(setDoc(doc(memberDb, 'attendanceLocationChecks/forged'), {
      attendanceId: 'someone-elses-record', eventId: 'event', organizationId: 'org',
      userId: 'member', checkpointMinutes: 10, createdAt: serverTimestamp(),
    }))
    await assertFails(updateDoc(doc(memberDb, 'attendanceLocationChecks/check'), {
      distanceMeters: 0,
    }))
  })

  it('requires Integrity votes to pass through the authenticated server API', async () => {
    const memberDb = env.authenticatedContext('member').firestore()
    const outsiderDb = env.authenticatedContext('outsider').firestore()
    const vote = {
      eventId: 'event', organizationId: 'org', session: 'am_in', targetOfficerId: 'officer',
      voterId: 'member', vote: 'SEEN', createdAt: serverTimestamp(),
      expiresAt: Timestamp.fromMillis(Date.now() + 14 * 60_000),
    }
    await assertFails(setDoc(doc(memberDb, 'integrityVotes/event__am_in__officer__member'), vote))
    await assertFails(setDoc(doc(outsiderDb, 'integrityVotes/event__am_in__officer__outsider'), {
      ...vote, voterId: 'outsider',
    }))
  })

  it('keeps personal calendar entries private and owner-controlled for every role', async () => {
    const memberDb = env.authenticatedContext('member').firestore()
    const outsiderDb = env.authenticatedContext('outsider').firestore()
    const superDb = env.authenticatedContext('super').firestore()

    await assertSucceeds(getDoc(doc(memberDb, 'personalCalendarItems/member-plan')))
    await assertFails(getDoc(doc(outsiderDb, 'personalCalendarItems/member-plan')))
    await assertFails(getDoc(doc(superDb, 'personalCalendarItems/member-plan')))
    await assertSucceeds(getDocs(query(
      collection(memberDb, 'personalCalendarItems'),
      where('ownerId', '==', 'member')
    )))
    await assertFails(getDocs(collection(memberDb, 'personalCalendarItems')))
    await assertFails(getDocs(query(
      collection(outsiderDb, 'personalCalendarItems'),
      where('ownerId', '==', 'member')
    )))

    const ownItem = {
      ownerId: 'member', kind: 'EVENT', title: 'Private appointment',
      date: '2026-09-21', allDay: false, startTime: '09:00', endTime: '10:00',
      location: 'Campus clinic', notes: '',
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }
    await assertSucceeds(setDoc(doc(memberDb, 'personalCalendarItems/member-new'), ownItem))
    await assertFails(setDoc(doc(outsiderDb, 'personalCalendarItems/forged-owner'), ownItem))
    await assertFails(setDoc(doc(memberDb, 'personalCalendarItems/someone-elses'), {
      ...ownItem, ownerId: 'outsider',
    }))
    await assertSucceeds(updateDoc(doc(memberDb, 'personalCalendarItems/member-plan'), {
      title: 'Updated private reminder', updatedAt: serverTimestamp(),
    }))
    await assertFails(updateDoc(doc(outsiderDb, 'personalCalendarItems/member-plan'), {
      title: 'Not private anymore', updatedAt: serverTimestamp(),
    }))
    await assertFails(updateDoc(doc(memberDb, 'personalCalendarItems/member-plan'), {
      ownerId: 'outsider', updatedAt: serverTimestamp(),
    }))
    await assertSucceeds(deleteDoc(doc(memberDb, 'personalCalendarItems/member-plan')))
  })
})
