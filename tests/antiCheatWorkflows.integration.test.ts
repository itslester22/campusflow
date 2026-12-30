import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { AuthenticatedActor } from '../api/_lib/http'

const hasEmulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST)
const suite = hasEmulator ? describe : describe.skip

suite('Vercel anti-cheat credential workflow', () => {
  let db: FirebaseFirestore.Firestore
  let issueRotatingCredential: typeof import('../api/_lib/antiCheatWorkflows').issueRotatingCredential
  let resolveRotatingCredential: typeof import('../api/_lib/antiCheatWorkflows').resolveRotatingCredential
  let submitAttendance: typeof import('../api/_lib/antiCheatWorkflows').submitAttendance
  let approveVerification: typeof import('../api/_lib/antiCheatWorkflows').approveVerification
  let recordDeviceAuthentication: typeof import('../api/_lib/antiCheatWorkflows').recordDeviceAuthentication
  let recordLocationCheckpoint: typeof import('../api/_lib/antiCheatWorkflows').recordLocationCheckpoint
  let reviewVerification: typeof import('../api/_lib/antiCheatWorkflows').reviewVerification
  let setAttendanceSessionState: typeof import('../api/_lib/antiCheatWorkflows').setAttendanceSessionState
  let submitIntegrityVote: typeof import('../api/_lib/antiCheatWorkflows').submitIntegrityVote
  let superAdminAttendance: typeof import('../api/_lib/antiCheatWorkflows').superAdminAttendance

  const member = {
    uid: 'member-server-test',
    name: 'Server Test Member',
    email: 'member@example.test',
    globalRole: 'USER',
    token: {},
  } as AuthenticatedActor
  const officer = {
    uid: 'officer-server-test',
    name: 'Server Test Officer',
    email: 'officer@example.test',
    globalRole: 'USER',
    photoURL: 'https://res.cloudinary.com/demo/image/upload/officer-test.jpg',
    token: {},
  } as AuthenticatedActor
  const secondOfficer = {
    uid: 'officer-two-server-test',
    name: 'Second Server Test Officer',
    email: 'officer-two@example.test',
    globalRole: 'USER',
    token: {},
  } as AuthenticatedActor
  const superAdmin = {
    uid: 'super-admin-server-test',
    name: 'Server Test Super Admin',
    email: 'super-admin@example.test',
    globalRole: 'SUPER_ADMIN',
    token: {},
  } as AuthenticatedActor

  beforeAll(async () => {
    process.env.FIREBASE_PROJECT_ID = 'campusflow-anti-cheat-server-test'
    process.env.EVENT_EVASION_DISTANCE_METERS = '750'
    const admin = await import('../api/_lib/firebaseAdmin')
    const workflows = await import('../api/_lib/antiCheatWorkflows')
    db = admin.adminDb
    issueRotatingCredential = workflows.issueRotatingCredential
    resolveRotatingCredential = workflows.resolveRotatingCredential
    submitAttendance = workflows.submitAttendance
    approveVerification = workflows.approveVerification
    recordDeviceAuthentication = workflows.recordDeviceAuthentication
    recordLocationCheckpoint = workflows.recordLocationCheckpoint
    reviewVerification = workflows.reviewVerification
    setAttendanceSessionState = workflows.setAttendanceSessionState
    submitIntegrityVote = workflows.submitIntegrityVote
    superAdminAttendance = workflows.superAdminAttendance
    await Promise.all([
      db.collection('users').doc('member-server-test').set({ displayName: 'Server Test Member', disabled: false }),
      db.collection('users').doc('officer-server-test').set({ displayName: 'Server Test Officer', disabled: false }),
      db.collection('users').doc('officer-two-server-test').set({ displayName: 'Second Server Test Officer', disabled: false }),
      db.collection('users').doc('super-admin-server-test').set({ displayName: 'Server Test Super Admin', globalRole: 'SUPER_ADMIN', disabled: false }),
      db.collection('events').doc('event-server-test').set({
        title: 'Server Workflow Test Event', organizationId: 'org', startTime: '00:00', endTime: '23:59',
      }),
      db.collection('organizations').doc('org').set({ name: 'CampusFlow Test Organization', acronym: 'NTO' }),
      db.collection('memberships').doc('member-server-test__org').set({
        userId: 'member-server-test', organizationId: 'org', role: 'MEMBER', permissions: [], status: 'ACTIVE',
      }),
      db.collection('memberships').doc('officer-server-test__org').set({
        userId: 'officer-server-test', organizationId: 'org', role: 'MODERATOR', permissions: ['manageAttendance'], status: 'ACTIVE',
      }),
      db.collection('memberships').doc('officer-two-server-test__org').set({
        userId: 'officer-two-server-test', organizationId: 'org', role: 'ADMIN', permissions: ['manageAttendance'],
        officerPosition: 'President', status: 'ACTIVE',
      }),
      db.collection('memberships').doc('officer-two-server-test__org-other').set({
        userId: 'officer-two-server-test', organizationId: 'org-other', role: 'MODERATOR', permissions: ['manageAttendance'],
        officerPosition: 'Vice President', status: 'ACTIVE',
      }),
    ])
  })

  afterAll(async () => {
    if (!db) return
    for (const collectionName of [
      'attendanceCredentialStates', 'attendanceCredentials', 'deviceAccountEvents',
      'deviceInstallations', 'deviceSessions', 'deviceAttendanceEvents', 'attendanceCheckingOfficers',
      'attendanceSessions', 'attendanceVerifications', 'attendanceLocationChecks', 'attendanceAudit',
      'attendanceReviews', 'integrityVotes', 'antiCheatCases', 'antiCheatRelationships', 'events', 'memberships', 'users',
      'organizations',
      'settings',
    ]) {
      await db.recursiveDelete(db.collection(collectionName))
    }
  })

  it('issues one server-owned credential per member and time window', async () => {
    const payload = { installationId: 'install-server-test', authSessionId: 'session-server-test' }
    const first = await issueRotatingCredential(member, payload)
    const second = await issueRotatingCredential(member, payload)
    expect(second).toMatchObject({ id: first.id, window: first.window, intervalMs: 5_000 })
    expect(first.refreshAtMs - first.validFromMs).toBe(5_000)
    expect(first.expiresAtMs - first.refreshAtMs).toBe(5_500)

    const stored = await db.collection('attendanceCredentials').doc(first.id).get()
    expect(stored.data()).toMatchObject({
      userId: 'member-server-test',
      displayName: 'Server Test Member',
      organizationIds: ['global', 'org'],
      installationId: 'install-server-test',
      consumedBy: [],
    })
  })

  it('returns only scanner-safe identity data to an authorized officer', async () => {
    const state = await db.collection('attendanceCredentialStates').doc('member-server-test').get()
    const credentialId = String(state.data()?.credentialId)
    await expect(resolveRotatingCredential(officer, { credentialId, organizationId: 'org' })).resolves.toEqual({
      id: credentialId,
      userId: 'member-server-test',
      displayName: 'Server Test Member',
    })
    await expect(resolveRotatingCredential(member, { credentialId, organizationId: 'org' }))
      .rejects.toThrow('Attendance management permission is required.')
  })

  it('rejects an expired rotating credential at the server boundary', async () => {
    const state = await db.collection('attendanceCredentialStates').doc('member-server-test').get()
    const credentialId = String(state.data()?.credentialId)
    const credentialRef = db.collection('attendanceCredentials').doc(credentialId)
    await credentialRef.update({ expiresAt: new Date(Date.now() - 60_000) })
    await expect(resolveRotatingCredential(officer, { credentialId, organizationId: 'org' }))
      .rejects.toThrow('expired')
    await credentialRef.update({
      validFrom: new Date(Date.now() - 1_000), expiresAt: new Date(Date.now() + 30_000),
    })
  })

  it('does not issue organization credentials or accept attendance for inactive memberships', async () => {
    const inactive = {
      uid: 'inactive-member-test', name: 'Inactive Member', email: null, globalRole: 'USER', token: {},
    } as AuthenticatedActor
    await Promise.all([
      db.collection('users').doc(inactive.uid).set({ displayName: inactive.name, disabled: false }),
      db.collection('memberships').doc(`${inactive.uid}__org`).set({
        userId: inactive.uid, organizationId: 'org', role: 'MEMBER', permissions: [], status: 'INACTIVE',
      }),
      db.collection('attendanceSessions').doc('event-server-test_am_out').set({
        eventId: 'event-server-test', organizationId: 'org', session: 'am_out', status: 'open',
        checkingOfficerIds: [officer.uid],
      }),
    ])
    const credential = await issueRotatingCredential(inactive, {
      installationId: 'inactive-install', authSessionId: 'inactive-session',
    })
    const stored = await db.collection('attendanceCredentials').doc(credential.id).get()
    expect(stored.data()?.organizationIds).toEqual(['global'])
    await expect(resolveRotatingCredential(officer, { credentialId: credential.id, organizationId: 'org' }))
      .rejects.toThrow('not valid')
    await expect(submitAttendance(officer, {
      eventId: 'event-server-test', subjectId: inactive.uid, session: 'am_out', method: 'STUDENT_ID',
      scannerInstallationId: 'scanner-install-server-test',
    }, 'inactive-member-submit')).rejects.toThrow('not an active member')
  })

  it('requires a named venue and enforces checker enrollment at the server boundary', async () => {
    await db.collection('events').doc('checker-policy-event').set({
      title: 'Checker Policy Event', organizationId: 'org', startTime: '00:00', endTime: '23:59',
    })
    await expect(setAttendanceSessionState(officer, {
      eventId: 'checker-policy-event', session: 'am_in', status: 'open',
    }, 'open-without-venue')).rejects.toThrow('venue is required')

    await setAttendanceSessionState(officer, {
      eventId: 'checker-policy-event', session: 'am_in', status: 'open',
      venueName: 'Gymnasium main entrance', venueNotes: 'Desk beside the stage',
    }, 'open-checker-policy')
    const opened = await db.collection('attendanceSessions').doc('checker-policy-event_am_in').get()
    expect(opened.data()).toMatchObject({
      venueName: 'Gymnasium main entrance', venueNotes: 'Desk beside the stage',
      venueAnchorId: officer.uid, checkingOfficerIds: [officer.uid],
    })

    const approvalOnly = await submitAttendance(secondOfficer, {
      eventId: 'checker-policy-event', subjectId: officer.uid, session: 'am_in', method: 'STUDENT_ID',
      scannerInstallationId: 'second-officer-checker-policy-install',
      authSessionId: 'second-officer-checker-policy-session',
    }, 'approval-only-checker-scan')
    expect(approvalOnly).toMatchObject({
      result: 'submitted', scannerRole: 'APPROVER_ONLY', joinedCheckingTeam: false,
    })
    const approvalVerification = await db.collection('attendanceVerifications')
      .doc('checker-policy-event__am_in__officer-server-test').get()
    expect(approvalVerification.data()?.approvers).toEqual(expect.arrayContaining([
      expect.objectContaining({ userId: secondOfficer.uid, isCheckingOfficer: false }),
    ]))
    expect((await db.collection('attendanceCheckingOfficers')
      .doc('checker-policy-event_am_in__officer-two-server-test').get()).exists).toBe(false)

    const checkerSubmission = await submitAttendance(officer, {
      eventId: 'checker-policy-event', subjectId: secondOfficer.uid, session: 'am_in', method: 'STUDENT_ID',
      scannerInstallationId: 'scanner-install-server-test',
      authSessionId: 'officer-checker-policy-session',
    }, 'checker-scans-normal-officer')
    expect(checkerSubmission).toMatchObject({
      result: 'submitted', scannerRole: 'ATTENDANCE_CHECKER', joinedCheckingTeam: false,
    })
    const session = await db.collection('attendanceSessions').doc('checker-policy-event_am_in').get()
    expect(session.data()?.checkingOfficerIds).toEqual([officer.uid])
  })

  it('records a clean rotating QR privately, then publishes it when the session closes', async () => {
    await setAttendanceSessionState(officer, {
      eventId: 'event-server-test', session: 'am_in', status: 'open', venueName: 'Campus Test Hall',
    }, 'open-clean-qr')
    const state = await db.collection('attendanceCredentialStates').doc('member-server-test').get()
    const credentialId = String(state.data()?.credentialId)
    const result = await submitAttendance(officer, {
      eventId: 'event-server-test', subjectId: 'member-server-test', session: 'am_in',
      method: 'ROTATING_QR', credentialId, scannerInstallationId: 'scanner-install-server-test',
      authSessionId: 'scanner-auth-server-test',
    }, 'clean-qr-submit')
    expect(result).toMatchObject({ result: 'recorded', internalStatus: 'VERIFIED_CLEAN', requiredApprovals: 0 })
    const attendanceId = 'event-server-test__am_in__member-server-test'
    const checkingOfficer = await db.collection('attendanceCheckingOfficers')
      .doc('event-server-test_am_in__officer-server-test')
      .get()
    expect(checkingOfficer.data()?.profilePhotoURL).toBe(officer.photoURL)
    await expect(submitAttendance(officer, {
      eventId: 'event-server-test', subjectId: 'member-server-test', session: 'am_in',
      method: 'ROTATING_QR', credentialId, scannerInstallationId: 'scanner-install-server-test',
      authSessionId: 'scanner-auth-server-test',
    }, 'clean-qr-submit-retry')).resolves.toMatchObject({ result: 'already', attendanceId })

    const privateRecord = await db.collection('attendance').doc(attendanceId).get()
    expect(privateRecord.data()).toMatchObject({ status: 'PENDING', publicStatus: 'PROCESSING' })

    await setAttendanceSessionState(officer, {
      eventId: 'event-server-test', session: 'am_in', status: 'closed',
    }, 'close-clean-qr')
    const published = await db.collection('attendance').doc(attendanceId).get()
    expect(published.data()).toMatchObject({ status: 'PRESENT', publicStatus: 'ATTENDANCE_RECORDED' })
  })

  it.each([
    ['STUDENT_ID', 'am_out', undefined, 'PENDING_ID_APPROVAL'],
    ['MANUAL', 'pm_in', 'Member had no usable ID or phone.', 'PENDING_MANUAL_APPROVAL'],
  ] as const)('requires independent server approvals for %s attendance', async (method, session, manualReason, pendingState) => {
    await setAttendanceSessionState(officer, {
      eventId: 'event-server-test', session, status: 'open', venueName: 'Campus Test Hall',
    }, `open-${method}`)
    await db.collection('attendance').doc(`event-server-test__${session}__officer-two-server-test`).set({
      eventId: 'event-server-test', organizationId: 'org', session,
      userId: 'officer-two-server-test', status: 'PRESENT', publicStatus: 'ATTENDANCE_RECORDED',
    })
    const submitted = await submitAttendance(officer, {
      eventId: 'event-server-test', subjectId: 'member-server-test', session, method,
      manualReason, scannerInstallationId: 'scanner-install-server-test',
    }, `submit-${method}`)
    expect(submitted).toMatchObject({ result: 'submitted', internalStatus: pendingState, requiredApprovals: 2 })

    const attendanceId = `event-server-test__${session}__member-server-test`
    const approved = await approveVerification(secondOfficer, { verificationId: attendanceId }, `approve-${method}`)
    expect(approved).toEqual({ completed: true, internalStatus: 'VERIFIED_CLEAN' })

    // The same UID has two organization roles, but can still occupy only one
    // approval identity and cannot count twice on a retried request.
    await approveVerification(secondOfficer, { verificationId: attendanceId }, `approve-${method}-retry`)
    const verification = await db.collection('attendanceVerifications').doc(attendanceId).get()
    expect(verification.data()?.approvers.map((item: { userId: string }) => item.userId)).toEqual([
      'officer-server-test', 'officer-two-server-test',
    ])
  })

  it('creates event- and location-evasion evidence without revoking attendance', async () => {
    const attendanceId = 'event-server-test__pm_in__location-member-server-test'
    await db.collection('users').doc('location-member-server-test').set({ displayName: 'Location Test Member', disabled: false })
    await db.collection('attendanceSessions').doc('event-server-test_pm_in').set({
      eventId: 'event-server-test', organizationId: 'org', session: 'pm_in', status: 'open',
      venueLocation: { latitude: 14.5995, longitude: 120.9842, accuracy: 15 },
    }, { merge: true })
    await db.collection('attendance').doc(attendanceId).set({
      eventId: 'event-server-test', eventTitle: 'Server Workflow Test Event', organizationId: 'org',
      session: 'pm_in', userId: 'location-member-server-test', displayName: 'Location Test Member',
      status: 'PRESENT', publicStatus: 'ATTENDANCE_RECORDED', method: 'ROTATING_QR',
      recordedBy: 'officer-server-test', recordedByName: 'Server Test Officer',
      submittedAt: new Date(Date.now() - 10 * 60_000),
    })
    const locationMember = {
      uid: 'location-member-server-test', name: 'Location Test Member', email: null, globalRole: 'USER', token: {},
    } as AuthenticatedActor

    await recordLocationCheckpoint(locationMember, {
      attendanceId, checkpointMinutes: 10, locationStatus: 'AVAILABLE',
      location: { latitude: 14.5995, longitude: 120.9842, accuracy: 15 },
    })
    const firstCheck = await db.collection('attendanceLocationChecks').doc(`${attendanceId}__10`).get()
    expect(firstCheck.data()).toMatchObject({
      organizationName: 'NTO', userRole: 'MEMBER', loginSessionAvailable: true,
      locationEnabled: true, returnDetected: false, evasionThresholdMeters: 750,
    })
    await db.collection('attendance').doc(attendanceId).update({ submittedAt: new Date(Date.now() - 20 * 60_000) })
    await recordLocationCheckpoint(locationMember, {
      attendanceId, checkpointMinutes: 20, locationStatus: 'UNAVAILABLE', location: null,
    })
    await db.collection('attendance').doc(attendanceId).update({ submittedAt: new Date(Date.now() - 30 * 60_000) })
    await recordLocationCheckpoint(locationMember, {
      attendanceId, checkpointMinutes: 30, locationStatus: 'AVAILABLE',
      location: { latitude: 14.61, longitude: 121.01, accuracy: 25 },
    })

    const antiCheatCase = await db.collection('antiCheatCases').doc(`attendance_${attendanceId}`).get()
    expect(antiCheatCase.data()?.evidence.map((item: { type: string }) => item.type)).toEqual(expect.arrayContaining([
      'LOCATION_EVASION', 'EVENT_EVASION',
    ]))
    const attendance = await db.collection('attendance').doc(attendanceId).get()
    expect(attendance.data()).toMatchObject({ status: 'PRESENT', publicStatus: 'ATTENDANCE_RECORDED' })
  })

  it('lets Super Admin force attendance and permanently audits the override', async () => {
    const result = await superAdminAttendance(superAdmin, {
      overrideAction: 'FORCE_TIME_OUT', reason: 'Verified directly during regression QA.',
      eventId: 'event-server-test', subjectId: 'member-server-test', session: 'pm_out',
    })
    expect(result).toMatchObject({
      attendanceId: 'event-server-test__pm_out__member-server-test', internalStatus: 'VERIFIED_CLEAN',
    })
    const attendance = await db.collection('attendance').doc(result.attendanceId).get()
    expect(attendance.data()).toMatchObject({
      status: 'PRESENT', publicStatus: 'ATTENDANCE_RECORDED', method: 'SUPER_ADMIN',
    })
    expect(attendance.data()?.checkedOutAt).toBeTruthy()
    const audit = await db.collection('attendanceAudit')
      .where('attendanceId', '==', result.attendanceId)
      .where('action', '==', 'SUPER_ADMIN_FORCE_TIME_OUT')
      .get()
    expect(audit.size).toBe(1)
    expect(audit.docs[0]?.data()).toMatchObject({ override: true, reason: 'Verified directly during regression QA.' })
  })

  it('reopens attendance after an officer-member-officer account switch on one installation', async () => {
    const attendanceId = 'event-server-test__am_in__member-server-test'
    await recordDeviceAuthentication(officer, {
      installationId: 'shared-switch-install', authSessionId: 'switch-officer-before', action: 'SIGNED_IN',
    })
    await recordDeviceAuthentication(member, {
      installationId: 'shared-switch-install', authSessionId: 'switch-member', action: 'SIGNED_IN',
    })
    await db.collection('deviceAttendanceEvents').doc('shared-switch-attendance-link').set({
      attendanceId, eventId: 'event-server-test', organizationId: 'org', session: 'am_in',
      subjectId: member.uid, scannerId: officer.uid, memberInstallationId: 'shared-switch-install',
      scannerInstallationId: 'scanner-install-server-test', createdAt: new Date(),
    })
    await recordDeviceAuthentication(officer, {
      installationId: 'shared-switch-install', authSessionId: 'switch-officer-after', action: 'SIGNED_IN',
    })

    const verification = await db.collection('attendanceVerifications').doc(attendanceId).get()
    expect(verification.data()?.internalStatus).toBe('PENDING_SUPERADMIN_REVIEW')
    const antiCheatCase = await db.collection('antiCheatCases')
      .doc('device_switch_shared-switch-install_member-server-test')
      .get()
    expect(antiCheatCase.data()).toMatchObject({
      subjectKind: 'DEVICE', headline: 'Possible officer-to-member proxy attendance',
    })
    expect(antiCheatCase.data()?.evidence[0]).toMatchObject({ type: 'MULTI_ACCOUNT_DEVICE', weight: 40 })
  })

  it('uses verified-member Integrity consensus for officer presence and flags a Not Seen majority', async () => {
    const voters = ['integrity-voter-one', 'integrity-voter-two', 'integrity-voter-three'].map((uid, index) => ({
      uid, name: `Integrity Voter ${index + 1}`, email: null, globalRole: 'USER', token: {},
    }))
    await Promise.all(voters.flatMap((voter) => [
      db.collection('users').doc(voter.uid).set({ displayName: voter.name, disabled: false }),
      db.collection('attendance').doc(`event-server-test__pm_out__${voter.uid}`).set({
        eventId: 'event-server-test', organizationId: 'org', session: 'pm_out', userId: voter.uid,
        status: 'PRESENT', publicStatus: 'ATTENDANCE_RECORDED',
      }),
      db.collection('attendanceVerifications').doc(`event-server-test__pm_out__${voter.uid}`).set({
        attendanceId: `event-server-test__pm_out__${voter.uid}`, eventId: 'event-server-test',
        organizationId: 'org', session: 'pm_out', subjectId: voter.uid, internalStatus: 'VERIFIED_CLEAN',
      }),
    ]))
    await db.collection('attendanceSessions').doc('event-server-test_pm_out').set({
      eventId: 'event-server-test', organizationId: 'org', session: 'pm_out', status: 'open',
    })
    await db.collection('attendanceCheckingOfficers').doc('event-server-test_pm_out__officer-two-server-test').set({
      eventId: 'event-server-test', organizationId: 'org', session: 'pm_out',
      userId: secondOfficer.uid, displayName: secondOfficer.name, active: true,
    })
    const officerAttendanceId = 'event-server-test__pm_out__officer-two-server-test'
    await db.collection('attendance').doc(officerAttendanceId).set({
      eventId: 'event-server-test', organizationId: 'org', session: 'pm_out', userId: secondOfficer.uid,
      status: 'PENDING', publicStatus: 'PROCESSING',
    })
    await db.collection('attendanceVerifications').doc(officerAttendanceId).set({
      attendanceId: officerAttendanceId, eventId: 'event-server-test', organizationId: 'org', session: 'pm_out',
      subjectId: secondOfficer.uid, subjectName: secondOfficer.name, internalStatus: 'PENDING_OFFICER_APPROVAL',
      requiredApprovals: 1, requiredCheckingOfficerIds: [], approvers: [{ userId: officer.uid }],
      requiresHigherAuthority: false, requiresOrganizationAuthority: false, requiresIntegrity: true,
    })

    for (const voter of voters.slice(0, 2)) {
      await submitIntegrityVote(voter as never, {
        eventId: 'event-server-test', organizationId: 'org', session: 'pm_out',
        targetOfficerId: secondOfficer.uid, vote: 'SEEN',
      })
    }
    const verifiedOfficer = await db.collection('attendanceVerifications').doc(officerAttendanceId).get()
    expect(verifiedOfficer.data()).toMatchObject({ internalStatus: 'VERIFIED_CLEAN' })
    expect(verifiedOfficer.data()?.integrityConfirmedAt).toBeTruthy()

    await db.collection('attendanceCheckingOfficers').doc('event-server-test_pm_out__officer-server-test').set({
      eventId: 'event-server-test', organizationId: 'org', session: 'pm_out',
      userId: officer.uid, displayName: officer.name, active: true,
    })
    for (const voter of voters) {
      await submitIntegrityVote(voter as never, {
        eventId: 'event-server-test', organizationId: 'org', session: 'pm_out',
        targetOfficerId: officer.uid, vote: 'NOT_SEEN',
      })
    }
    const conflict = await db.collection('antiCheatCases')
      .doc('integrity_event-server-test_pm_out_officer-server-test')
      .get()
    expect(conflict.data()?.evidence[0]).toMatchObject({ type: 'INTEGRITY_NOT_SEEN', weight: 28 })
  })

  it('requires two independent private officer reviews before rejecting suspicious attendance', async () => {
    const attendanceId = 'private-review-member-attendance'
    await Promise.all([
      db.collection('users').doc('private-review-member').set({ displayName: 'Private Review Member', disabled: false }),
      db.collection('attendance').doc(attendanceId).set({
        eventId: 'event-server-test', organizationId: 'org', session: 'am_out',
        userId: 'private-review-member', status: 'PENDING', publicStatus: 'PROCESSING',
      }),
      db.collection('attendanceVerifications').doc(attendanceId).set({
        attendanceId, eventId: 'event-server-test', eventTitle: 'Server Workflow Test Event',
        organizationId: 'org', session: 'am_out', subjectId: 'private-review-member',
        subjectName: 'Private Review Member', method: 'STUDENT_ID', internalStatus: 'PENDING_HIGH_RISK_REVIEW',
        requiredApprovals: 2, requiredCheckingOfficerIds: [], activeCheckingOfficerIds: [],
        requiresHigherAuthority: false, requiresOrganizationAuthority: false, requiresIntegrity: false,
        approvers: [], createdBy: 'separate-creating-officer',
      }),
      ...[officer, secondOfficer].map((reviewer) => db.collection('attendance')
        .doc(`event-server-test__am_out__${reviewer.uid}`)
        .set({
          eventId: 'event-server-test', organizationId: 'org', session: 'am_out', userId: reviewer.uid,
          status: 'PRESENT', publicStatus: 'ATTENDANCE_RECORDED',
        })),
    ])

    await expect(reviewVerification(officer, {
      verificationId: attendanceId, vote: 'NOT_SEEN', reason: 'Member was not visible at the venue.',
    }, 'private-review-one')).resolves.toEqual({ completed: false })
    await expect(reviewVerification(secondOfficer, {
      verificationId: attendanceId, vote: 'NOT_SEEN', reason: 'Independent venue check found no member.',
    }, 'private-review-two')).resolves.toEqual({ completed: true })
    const rejected = await db.collection('attendance').doc(attendanceId).get()
    expect(rejected.data()).toMatchObject({ status: 'ABSENT', publicStatus: 'ADDITIONAL_VERIFICATION_REQUIRED' })
  })

  it('detects a recurring reciprocal approval ring between officers', async () => {
    const seedApproval = async (approver: AuthenticatedActor, subject: AuthenticatedActor, index: number) => {
      const attendanceId = `ring-${approver.uid}-${subject.uid}-${index}`
      await Promise.all([
        db.collection('attendance').doc(attendanceId).set({
          eventId: 'event-server-test', organizationId: 'org', session: 'am_out', userId: subject.uid,
          displayName: subject.name, status: 'PENDING', publicStatus: 'PROCESSING', recordedBy: 'ring-creator',
        }),
        db.collection('attendanceVerifications').doc(attendanceId).set({
          attendanceId, eventId: 'event-server-test', eventTitle: 'Server Workflow Test Event',
          organizationId: 'org', session: 'am_out', subjectId: subject.uid, subjectName: subject.name,
          method: 'STUDENT_ID', internalStatus: 'PENDING_OFFICER_APPROVAL', requiredApprovals: 1,
          requiredCheckingOfficerIds: [], activeCheckingOfficerIds: [], requiresHigherAuthority: false,
          requiresOrganizationAuthority: false, requiresIntegrity: false, approvers: [], createdBy: 'ring-creator',
        }),
      ])
      await approveVerification(approver, { verificationId: attendanceId }, `ring-${approver.uid}-${subject.uid}-${index}`)
    }
    await seedApproval(officer, secondOfficer, 1)
    await seedApproval(secondOfficer, officer, 1)
    await seedApproval(officer, secondOfficer, 2)
    await seedApproval(secondOfficer, officer, 2)

    const ringUsers = [officer.uid, secondOfficer.uid].sort()
    const ring = await db.collection('antiCheatCases').doc(`approval_ring_${ringUsers.join('_')}`).get()
    expect(ring.data()).toMatchObject({ subjectKind: 'OFFICER' })
    expect(ring.data()?.evidence.some((item: { type: string }) => item.type === 'APPROVAL_RING')).toBe(true)
  })

  it('opens hidden cases for off-venue scanning and scanner GPS disappearance', async () => {
    await Promise.all([
      db.collection('events').doc('scanner-risk-event').set({
        title: 'Scanner Risk Event', organizationId: 'org', startTime: '00:00', endTime: '23:59',
      }),
      ...['off-venue-member', 'gps-loss-member'].flatMap((uid) => [
        db.collection('users').doc(uid).set({ displayName: uid === 'off-venue-member' ? 'Off Venue Member' : 'GPS Loss Member', disabled: false }),
        db.collection('memberships').doc(`${uid}__org`).set({ userId: uid, organizationId: 'org', role: 'MEMBER', permissions: [], status: 'ACTIVE' }),
      ]),
      db.collection('attendanceSessions').doc('scanner-risk-event_am_out').set({
        eventId: 'scanner-risk-event', organizationId: 'org', session: 'am_out', status: 'open',
        checkingOfficerIds: [officer.uid], venueLocation: { latitude: 14.5995, longitude: 120.9842, accuracy: 15 },
      }),
      db.collection('attendanceSessions').doc('scanner-risk-event_pm_out').set({
        eventId: 'scanner-risk-event', organizationId: 'org', session: 'pm_out', status: 'open',
        checkingOfficerIds: [officer.uid], venueLocation: { latitude: 14.5995, longitude: 120.9842, accuracy: 15 },
        lastAttendanceAt: new Date(),
      }),
    ])
    await submitAttendance(officer, {
      eventId: 'scanner-risk-event', subjectId: 'off-venue-member', session: 'am_out', method: 'STUDENT_ID',
      scannerInstallationId: 'scanner-install-server-test',
      scannerLocation: { latitude: 14.62, longitude: 121.02, accuracy: 20 },
    }, 'off-venue-scanner-submit')
    await submitAttendance(officer, {
      eventId: 'scanner-risk-event', subjectId: 'gps-loss-member', session: 'pm_out', method: 'STUDENT_ID',
      scannerInstallationId: 'scanner-install-server-test', scannerLocation: null,
    }, 'gps-loss-scanner-submit')

    const offVenue = await db.collection('antiCheatCases')
      .doc('attendance_scanner-risk-event__am_out__off-venue-member')
      .get()
    expect(offVenue.data()?.evidence.some((item: { type: string }) => item.type === 'OFF_VENUE_SCANNER')).toBe(true)
    const gpsLoss = await db.collection('antiCheatCases')
      .doc('attendance_scanner-risk-event__pm_out__gps-loss-member')
      .get()
    expect(gpsLoss.data()?.evidence.some((item: { type: string }) => item.type === 'SCANNER_LOCATION_EVASION')).toBe(true)
  })

  it('detects a recurring two-officer/two-member collusion cluster', async () => {
    const members = [
      { uid: 'cluster-member-one', name: 'Cluster Member One' },
      { uid: 'cluster-member-two', name: 'Cluster Member Two' },
    ]
    await Promise.all([
      ...members.flatMap((item) => [
        db.collection('users').doc(item.uid).set({ displayName: item.name, disabled: false }),
        db.collection('memberships').doc(`${item.uid}__org`).set({ userId: item.uid, organizationId: 'org', role: 'MEMBER', permissions: [], status: 'ACTIVE' }),
      ]),
      ...[officer, secondOfficer].map((approver) => db.collection('attendance')
        .doc(`event-server-test__am_out__${approver.uid}`)
        .set({
          eventId: 'event-server-test', organizationId: 'org', session: 'am_out', userId: approver.uid,
          status: 'PRESENT', publicStatus: 'ATTENDANCE_RECORDED',
        })),
    ])

    for (const approver of [officer, secondOfficer]) {
      for (const subject of members) {
        for (let index = 1; index <= 3; index += 1) {
          const attendanceId = `cluster-${approver.uid}-${subject.uid}-${index}`
          await Promise.all([
            db.collection('attendance').doc(attendanceId).set({
              eventId: 'event-server-test', organizationId: 'org', session: 'am_out', userId: subject.uid,
              displayName: subject.name, status: 'PENDING', publicStatus: 'PROCESSING', recordedBy: 'cluster-creator',
            }),
            db.collection('attendanceVerifications').doc(attendanceId).set({
              attendanceId, eventId: 'event-server-test', eventTitle: 'Server Workflow Test Event',
              organizationId: 'org', session: 'am_out', subjectId: subject.uid, subjectName: subject.name,
              method: 'STUDENT_ID', internalStatus: 'PENDING_OFFICER_APPROVAL', requiredApprovals: 1,
              requiredCheckingOfficerIds: [], activeCheckingOfficerIds: [], requiresHigherAuthority: false,
              requiresOrganizationAuthority: false, requiresIntegrity: false, approvers: [], createdBy: 'cluster-creator',
            }),
          ])
          await approveVerification(approver, { verificationId: attendanceId }, `cluster-${approver.uid}-${subject.uid}-${index}`)
        }
      }
    }

    const cluster = await db.collection('antiCheatCases')
      .doc('cluster_org_officer-server-test_officer-two-server-test_cluster-member-one_cluster-member-two')
      .get()
    expect(cluster.data()).toMatchObject({ subjectKind: 'CLUSTER', headline: 'Possible collusion cluster' })
    expect(cluster.data()?.evidence.some((item: { type: string }) => item.type === 'COLLUSION_CLUSTER')).toBe(true)
  })

  it('keeps QR attendance working when every integrity module is disabled', async () => {
    await db.collection('settings').doc('antiCheat').set({
      enabled: false,
      approvalsEnabled: false,
      auditTrailEnabled: false,
      riskDetectionEnabled: false,
      deviceMonitoringEnabled: false,
      locationMonitoringEnabled: false,
      integrityChecksEnabled: false,
      relationshipAnalysisEnabled: false,
      qrRefreshIntervalSeconds: 9,
    })
    await db.collection('events').doc('protection-disabled-event').set({
      title: 'Protection Disabled Event', organizationId: 'org', startTime: '00:00', endTime: '23:59',
    })
    await setAttendanceSessionState(officer, {
      eventId: 'protection-disabled-event', session: 'am_in', status: 'open', venueName: 'Campus Test Hall',
    }, 'open-protection-disabled')

    const credential = await issueRotatingCredential(member, {
      installationId: 'untracked-member-install', authSessionId: 'untracked-member-session',
    })
    const storedCredential = await db.collection('attendanceCredentials').doc(credential.id).get()
    expect(storedCredential.data()?.window).toBe(Math.floor(Date.now() / 9_000))
    expect(storedCredential.data()?.knownAccountCount).toBe(1)
    expect((await db.collection('deviceInstallations').doc('untracked-member-install').get()).exists).toBe(false)

    const submitted = await submitAttendance(officer, {
      eventId: 'protection-disabled-event', subjectId: member.uid, session: 'am_in', method: 'ROTATING_QR',
      credentialId: credential.id, scannerInstallationId: 'untracked-scanner-install',
    }, 'submit-protection-disabled')
    expect(submitted).toMatchObject({ result: 'recorded', internalStatus: 'VERIFIED_CLEAN', requiredApprovals: 0 })
    const attendanceId = 'protection-disabled-event__am_in__member-server-test'
    expect((await db.collection('attendance').doc(attendanceId).get()).data()).toMatchObject({
      status: 'PRESENT', publicStatus: 'PROCESSING',
    })
    expect((await db.collection('attendanceVerifications').doc(attendanceId).get()).exists).toBe(false)
    expect((await db.collection('attendanceAudit').where('eventId', '==', 'protection-disabled-event').get()).empty).toBe(true)

    await setAttendanceSessionState(officer, {
      eventId: 'protection-disabled-event', session: 'am_in', status: 'closed',
    }, 'close-protection-disabled')
    expect((await db.collection('attendance').doc(attendanceId).get()).data()).toMatchObject({
      status: 'PRESENT', publicStatus: 'ATTENDANCE_RECORDED',
    })
    await db.collection('settings').doc('antiCheat').delete()
  })

  it('uses the saved three-second policy and prepares only the next credential window', async () => {
    const settingsRef = db.collection('settings').doc('antiCheat')
    await settingsRef.set({ qrRefreshIntervalSeconds: 3 })
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Math.floor(Date.now() / 3_000) * 3_000 + 100)
    try {
      const payload = { installationId: 'install-server-test', authSessionId: 'session-server-test' }
      const current = await issueRotatingCredential(member, payload)
      expect(current.intervalMs).toBe(3_000)
      expect(current.refreshAtMs - current.validFromMs).toBe(3_000)
      const next = await issueRotatingCredential(member, { ...payload, afterWindow: current.window })
      expect(next.window).toBeGreaterThan(current.window)
      expect(next.window).toBeLessThanOrEqual(Math.floor(next.serverNowMs / 3_000) + 1)
      const stored = (await db.collection('attendanceCredentials').doc(next.id).get()).data()!
      expect(stored.validFrom.toMillis()).toBe(next.validFromMs)
      expect(stored.expiresAt.toMillis()).toBe(next.expiresAtMs)
      if (next.validFromMs > Date.now() + 1_000) {
        await expect(resolveRotatingCredential(officer, { credentialId: next.id, organizationId: 'org' }))
          .rejects.toThrow('expired')
      }
      await expect(issueRotatingCredential(member, { ...payload, afterWindow: -1 })).rejects.toThrow('window is invalid')
      // Preparing a second future window must preserve the displayed token,
      // including when another browser opens a pass in the current window.
      clock.mockReturnValue(next.validFromMs + 100)
      const following = await issueRotatingCredential(member, { ...payload, afterWindow: next.window })
      expect(following.window).toBe(next.window + 1)
      const reopened = await issueRotatingCredential(member, payload)
      expect(reopened.id).toBe(next.id)
      await settingsRef.set({ qrRefreshIntervalSeconds: 60 })
      const changed = await issueRotatingCredential(member, { ...payload, afterWindow: following.window, afterIntervalMs: 3_000 })
      expect(changed.intervalMs).toBe(60_000)
      expect(changed.window).toBe(Math.floor(changed.serverNowMs / 60_000))
    } finally {
      clock.mockRestore()
      await settingsRef.delete()
    }
  })

  it('keeps high-risk monitoring evidence, audits and relationships without approval holds or reopening attendance', async () => {
    const settingsRef = db.collection('settings').doc('antiCheat')
    await settingsRef.set({ monitoringOnly: true, qrRefreshIntervalSeconds: 3 })
    try {
      const eventId = 'monitoring-only-event'
      const attendanceId = `${eventId}__am_in__${member.uid}`
      const installationId = 'monitoring-only-shared-install'
      await db.collection('events').doc(eventId).set({ title: 'Monitoring Event', organizationId: 'org' })
      await setAttendanceSessionState(officer, {
        eventId, session: 'am_in', status: 'open', venueName: 'Campus Test Hall',
        venueLocation: { latitude: 14.5995, longitude: 120.9842, accuracy: 15 },
      }, 'monitoring-open')
      await recordDeviceAuthentication(officer, { installationId, authSessionId: 'monitoring-officer-before', action: 'SIGNED_IN' })
      await db.collection('attendanceCredentialStates').doc(member.uid).delete()
      const code = await issueRotatingCredential(member, { installationId, authSessionId: 'monitoring-member' })
      await db.collection('attendanceCredentials').doc(code.id).update({ validFrom: new Date(Date.now() - 1_000), expiresAt: new Date(Date.now() + 30_000) })
      const result = await submitAttendance(officer, {
        eventId, session: 'am_in', subjectId: member.uid, method: 'ROTATING_QR', credentialId: code.id,
        scannerInstallationId: installationId, authSessionId: 'monitoring-officer-after',
        scannerLocation: { latitude: 14.62, longitude: 121.02, accuracy: 20 },
      }, 'monitoring-risk-submit')
      expect(result).toMatchObject({ result: 'recorded', internalStatus: 'VERIFIED_CLEAN', requiredApprovals: 0 })
      expect(['HIGH', 'CRITICAL']).toContain(result.riskLevel)
      expect((await db.collection('attendance').doc(attendanceId).get()).data()?.status).toBe('PRESENT')
      expect((await db.collection('attendanceVerifications').doc(attendanceId).get()).exists).toBe(false)
      expect((await db.collection('attendanceAudit').where('eventId', '==', eventId).get()).empty).toBe(false)
      expect((await db.collection('antiCheatRelationships').where('organizationId', '==', 'org').get()).empty).toBe(false)
      const caseId = `attendance_${attendanceId}`
      expect((await db.collection('antiCheatCases').doc(caseId).get()).exists).toBe(true)
      await expect(approveVerification(officer, { verificationId: attendanceId }, 'monitoring-block-approve')).rejects.toThrow('approvals are currently disabled')
      await expect(reviewVerification(officer, { verificationId: attendanceId, vote: 'NOT_SEEN' }, 'monitoring-block-review')).rejects.toThrow('approvals are currently disabled')
      await expect(superAdminAttendance(superAdmin, { caseId, overrideAction: 'REVOKE', reason: 'Monitoring test' })).rejects.toThrow('Monitoring-only cases cannot change attendance')

      // Even a historical verified record must not be reopened by new device findings.
      await db.collection('attendanceVerifications').doc(attendanceId).set({
        attendanceId, subjectId: member.uid, eventId, organizationId: 'org', session: 'am_in', internalStatus: 'VERIFIED_CLEAN',
      })
      await recordDeviceAuthentication(officer, { installationId, authSessionId: 'monitoring-officer-again', action: 'SIGNED_IN' })
      expect((await db.collection('attendance').doc(attendanceId).get()).data()?.status).toBe('PRESENT')
      expect((await db.collection('attendanceVerifications').doc(attendanceId).get()).data()?.internalStatus).toBe('VERIFIED_CLEAN')
      expect((await db.collection('antiCheatCases').doc(`device_switch_${installationId}_${member.uid}`).get()).exists).toBe(true)
      const switchAudit = await db.collection('attendanceAudit').where('attendanceId', '==', attendanceId)
        .where('action', '==', 'DEVICE_ACCOUNT_SWITCH_DETECTED').get()
      expect(switchAudit.docs[0]?.data().newState).toBe('PRESENT')
      await setAttendanceSessionState(officer, { eventId, session: 'am_in', status: 'closed' }, 'monitoring-close')
      expect((await db.collection('attendance').doc(attendanceId).get()).data()).toMatchObject({ status: 'PRESENT', publicStatus: 'ATTENDANCE_RECORDED' })
    } finally {
      await settingsRef.delete()
    }
  })

  it('accepts monitoring-only presence responses from present members without verification documents', async () => {
    const settingsRef = db.collection('settings').doc('antiCheat')
    await settingsRef.set({ monitoringOnly: true })
    try {
      const eventId = 'monitoring-presence-event'
      const officerAttendanceId = `${eventId}__am_in__${officer.uid}`
      const voters = ['monitor-voter-1', 'monitor-voter-2', 'monitor-voter-3']
      await db.collection('attendanceCheckingOfficers').doc(`${eventId}_am_in__${officer.uid}`).set({
        eventId, organizationId: 'org', session: 'am_in', userId: officer.uid, displayName: officer.name, active: true,
      })
      await db.collection('attendance').doc(officerAttendanceId).set({
        eventId, organizationId: 'org', session: 'am_in', userId: officer.uid, status: 'PRESENT', publicStatus: 'ATTENDANCE_RECORDED',
      })
      await Promise.all(voters.map((uid) => db.collection('attendance').doc(`${eventId}__am_in__${uid}`).set({
        eventId, organizationId: 'org', session: 'am_in', userId: uid, status: 'PRESENT', publicStatus: 'ATTENDANCE_RECORDED',
      })))
      await db.collection('attendanceVerifications').doc(officerAttendanceId).set({
        attendanceId: officerAttendanceId, eventId, organizationId: 'org', session: 'am_in', subjectId: officer.uid,
        internalStatus: 'PENDING_OFFICER_APPROVAL', requiresIntegrity: true, requiredApprovals: 0,
        requiredCheckingOfficerIds: [], approvers: [], requiresHigherAuthority: false, requiresOrganizationAuthority: false,
      })
      for (const uid of voters.slice(0, 2)) {
        await submitIntegrityVote({ uid, name: uid, globalRole: 'USER', token: {} } as AuthenticatedActor, {
          eventId, organizationId: 'org', session: 'am_in', targetOfficerId: officer.uid, vote: 'SEEN',
        })
      }
      expect((await db.collection('attendanceVerifications').doc(officerAttendanceId).get()).data()?.internalStatus).toBe('PENDING_OFFICER_APPROVAL')
      for (const uid of voters) {
        await submitIntegrityVote({ uid, name: uid, globalRole: 'USER', token: {} } as AuthenticatedActor, {
          eventId, organizationId: 'org', session: 'am_in', targetOfficerId: officer.uid, vote: 'NOT_SEEN',
        })
      }
      expect((await db.collection('integrityVotes').where('eventId', '==', eventId).get()).size).toBe(3)
      expect((await db.collection('integrityVotes').where('eventId', '==', eventId).get()).docs[0]?.data().eligibilityBasis).toBe('RECORDED_ATTENDANCE')
      expect((await db.collection('antiCheatCases').doc(`integrity_${eventId}_am_in_${officer.uid}`).get()).exists).toBe(true)
      expect((await db.collection('attendance').doc(officerAttendanceId).get()).data()?.status).toBe('PRESENT')
      await expect(submitIntegrityVote(member, { eventId, organizationId: 'org', session: 'am_in', targetOfficerId: officer.uid, vote: 'SEEN' }))
        .rejects.toThrow('verified-present')
    } finally {
      await settingsRef.delete()
    }
  })
})
