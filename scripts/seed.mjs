/**
 * CampusFlow — development seed script.
 *
 * Creates REAL Firebase Authentication accounts and real Firestore documents
 * in the dedicated project (campusflow-dev) using the public Identity
 * Toolkit + Firestore REST APIs. Every request is executed with the ID token
 * of the acting user, so Firestore Security Rules are fully enforced.
 *
 * Usage: node scripts/seed.mjs
 */
const AUTH_EMU = process.env.FIREBASE_AUTH_EMULATOR_HOST || ''
const FS_EMU = process.env.FIRESTORE_EMULATOR_HOST || ''

const API_KEY = process.env.VITE_FIREBASE_API_KEY || (AUTH_EMU ? 'demo-api-key' : '')
if (!API_KEY) { throw new Error('Set VITE_FIREBASE_API_KEY before running scripts/seed.mjs') }
const PROJECT_ID =
  process.env.FIREBASE_PROJECT_ID ||
  process.env.VITE_FIREBASE_PROJECT_ID ||
  (FS_EMU ? 'campusflow-demo' : '')
if (!PROJECT_ID) { throw new Error('Set FIREBASE_PROJECT_ID or VITE_FIREBASE_PROJECT_ID before running scripts/seed.mjs') }
const FIRESTORE = FS_EMU
  ? `http://${FS_EMU}/v1/projects/${PROJECT_ID}/databases/(default)/documents`
  : `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`
const IDENTITY = AUTH_EMU
  ? `http://${AUTH_EMU}/identitytoolkit.googleapis.com/v1/accounts`
  : 'https://identitytoolkit.googleapis.com/v1/accounts'

const PASSWORD = '123456'

const COLLEGE = {
  id: 'cece',
  name: 'College of Engineering and Computer Education',
  acronym: 'CECE',
  description: 'College of CampusFlow University offering engineering and computing programs.',
}

const ORGS = [
  {
    id: 'psits',
    name: 'Computer Science Society',
    acronym: 'CSS',
    imageURL: '/campusflow-logo.svg',
    admin: 'cs-admin@campus.example',
    adminName: 'CSS Admin',
    moderator: 'cs-moderator@campus.example',
    member: 'cs-member@campus.example',
  },
  {
    id: 'icpep',
    name: 'Computer Engineering Guild',
    acronym: 'CEG',
    imageURL: '/campusflow-logo.svg',
    admin: 'cpe-admin@campus.example',
    adminName: 'CEG Admin',
    moderator: 'cpe-moderator@campus.example',
    member: 'cpe-member@campus.example',
  },
  {
    id: 'jiecep',
    name: 'Electronics Engineering Society',
    acronym: 'EES',
    imageURL: '/campusflow-logo.svg',
    admin: 'ece-admin@campus.example',
    adminName: 'EES Admin',
    moderator: 'ece-moderator@campus.example',
    member: 'ece-member@campus.example',
  },
  {
    id: 'pice',
    name: 'Civil Engineering Society',
    acronym: 'CES',
    imageURL: '/campusflow-logo.svg',
    admin: 'ce-admin@campus.example',
    adminName: 'CES Admin',
    moderator: 'ce-moderator@campus.example',
    member: 'ce-member@campus.example',
  },
]

const MODERATOR_PERMISSIONS = [
  'createPost',
  'editPost',
  'createAnnouncement',
  'createEvent',
  'editEvent',
  'manageRegistrations',
  'manageAttendance',
  'createMeeting',
  'viewReports',
]

const SUPER_ADMIN_PERMISSIONS = [
  'viewOrganization', 'manageOrganization', 'manageMembers', 'manageRoles',
  'managePermissions', 'createPost', 'editPost', 'deletePost', 'moderatePosts',
  'createAnnouncement', 'editAnnouncement', 'deleteAnnouncement', 'createEvent',
  'editEvent', 'deleteEvent', 'manageRegistrations', 'manageAttendance',
  'createMeeting', 'editMeeting', 'deleteMeeting', 'manageMeetingParticipants',
  'manageNotifications', 'viewReports', 'manageOrganizationSettings',
]

// ---------- REST helpers ----------

async function authRequest(action, body) {
  const res = await fetch(`${IDENTITY}:${action}?key=${API_KEY}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const json = await res.json()
  if (!res.ok) {
    const err = new Error(json.error?.message ?? 'auth error')
    err.code = json.error?.message
    throw err
  }
  return json
}

async function ensureAuthUser(email, password) {
  try {
    const r = await authRequest('signUp', { email, password, returnSecureToken: true })
    console.log(`  created auth user  ${email}`)
    return { uid: r.localId, idToken: r.idToken, fresh: true }
  } catch (e) {
    if (e.code === 'EMAIL_EXISTS') {
      const r = await authRequest('signInWithPassword', { email, password, returnSecureToken: true })
      console.log(`  existing auth user ${email}`)
      return { uid: r.localId, idToken: r.idToken, fresh: false }
    }
    throw e
  }
}

function toFields(obj) {
  const fields = {}
  for (const [k, v] of Object.entries(obj)) {
    fields[k] = toValue(v)
  }
  return fields
}

function toValue(v) {
  if (v === null || v === undefined) return { nullValue: null }
  if (typeof v === 'string') return { stringValue: v }
  if (typeof v === 'number') {
    return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v }
  }
  if (typeof v === 'boolean') return { booleanValue: v }
  if (v instanceof Date) return { timestampValue: v.toISOString() }
  if (Array.isArray(v)) {
    return { arrayValue: { values: v.map(toValue) } }
  }
  if (typeof v === 'object') {
    return { mapValue: { fields: toFields(v) } }
  }
  throw new Error(`Unsupported value: ${typeof v}`)
}

async function fsRequest(method, path, idToken, body, query = '') {
  const url = `${FIRESTORE}/${path}${query}`
  const res = await fetch(url, {
    method,
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${idToken}`,
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = new Error(`Firestore ${method} ${path} -> ${res.status}: ${JSON.stringify(json).slice(0, 300)}`)
    err.status = res.status
    throw err
  }
  return json
}

async function createDocument(collection, docId, data, idToken) {
  try {
    return await fsRequest('POST', collection, idToken, { fields: toFields(data) }, `?documentId=${docId}`)
  } catch (e) {
    if (e.status === 409) {
      console.log(`  doc ${collection}/${docId} already exists`)
      return null
    }
    throw e
  }
}

async function getDocument(path, idToken) {
  try {
    return await fsRequest('GET', path, idToken)
  } catch (e) {
    if (e.status === 404) return null
    throw e
  }
}

// ---------- Seed ----------

async function ensureUserDoc(uid, email, displayName, extra, idToken) {
  const existing = await getDocument(`users/${uid}`, idToken)
  if (existing) {
    console.log(`  user doc exists   ${email}`)
    return
  }
  await createDocument(
    'users',
    uid,
    {
      email,
      displayName,
      globalRole: 'USER',
      disabled: false,
      createdAt: new Date().toISOString(),
      ...extra,
    },
    idToken
  )
  console.log(`  created user doc  ${email}`)
}

async function main() {
  console.log('Seeding CampusFlow (project: ' + PROJECT_ID + ')')

  // 1. Super admin
  console.log('[1/6] Super admin account')
  const superAdmin = await ensureAuthUser('superadmin@campus.example', PASSWORD)
  if (!(await getDocument(`users/${superAdmin.uid}`, superAdmin.idToken))) {
    await createDocument(
      'users',
      superAdmin.uid,
      {
        email: 'superadmin@campus.example',
        displayName: 'Global Super Admin',
        globalRole: 'SUPER_ADMIN',
        disabled: false,
        createdAt: new Date().toISOString(),
      },
      superAdmin.idToken
    )
  }
  console.log('  super admin profile ready (globalRole=SUPER_ADMIN)')
  const admin = superAdmin.idToken

  // 2. College
  console.log('[2/6] College hierarchy')
  if (!(await getDocument('colleges/cece', admin))) {
    await createDocument('colleges', 'cece', { ...COLLEGE, active: true, createdAt: new Date().toISOString() }, admin)
    console.log('  created college CECE')
  } else {
    console.log('  college CECE exists')
  }

  // 3. Organizations
  console.log('[3/6] Organizations')
  for (const org of ORGS) {
    if (!(await getDocument(`organizations/${org.id}`, admin))) {
      await createDocument(
        'organizations',
        org.id,
        {
          name: org.name,
          acronym: org.acronym,
          imageURL: org.imageURL,
          collegeId: 'cece',
          description: `${org.acronym} — student organization under CECE.`,
          active: true,
          createdAt: new Date().toISOString(),
        },
        admin
      )
      console.log(`  created organization ${org.acronym}`)
    } else {
      console.log(`  organization ${org.acronym} exists`)
    }
    const superAdminMembershipId = `${superAdmin.uid}__${org.id}`
    if (!(await getDocument(`memberships/${superAdminMembershipId}`, admin))) {
      await createDocument(
        'memberships',
        superAdminMembershipId,
        {
          userId: superAdmin.uid,
          organizationId: org.id,
          organizationName: org.name,
          organizationAcronym: org.acronym,
          role: 'ADMIN',
          officerPosition: 'Global Super Admin',
          roleId: null,
          permissions: SUPER_ADMIN_PERMISSIONS,
          displayName: 'Global Super Admin',
          email: 'superadmin@campus.example',
          photoURL: null,
          status: 'ACTIVE',
          managedByGlobalRole: true,
          createdAt: new Date().toISOString(),
        },
        admin
      )
      console.log(`  ${org.acronym} GLOBAL SUPER ADMIN membership ready`)
    }
  }

  // 4. Role templates (officer roles with granular permissions)
  console.log('[4/6] Role templates')
  const roleTemplates = [
    { name: 'Secretary', permissions: ['createPost', 'editPost', 'createAnnouncement', 'editAnnouncement', 'createMeeting', 'editMeeting', 'viewReports'] },
    { name: 'Treasurer', permissions: ['viewReports', 'createEvent', 'manageRegistrations'] },
  ]
  for (const org of ORGS) {
    for (const t of roleTemplates) {
      const id = `${org.id}_${t.name.toLowerCase()}`
      if (!(await getDocument(`roles/${id}`, admin))) {
        await createDocument(
          'roles',
          id,
          { name: t.name, organizationId: org.id, permissions: t.permissions, createdAt: new Date().toISOString() },
          admin
        )
        console.log(`  created role ${t.name} for ${org.acronym}`)
      }
    }
  }

  // 5. People: admin (president), moderator (VP), member for each organization
  console.log('[5/6] Organization accounts (admin / moderator / member)')
  for (const org of ORGS) {
    // Admin (President)
    const a = await ensureAuthUser(org.admin, PASSWORD)
    await ensureUserDoc(a.uid, org.admin, org.adminName, { collegeId: 'cece' }, admin)
    const aMid = `${a.uid}__${org.id}`
    if (!(await getDocument(`memberships/${aMid}`, admin))) {
      await createDocument(
        'memberships',
        aMid,
        {
          userId: a.uid,
          organizationId: org.id,
          organizationName: org.name,
          organizationAcronym: org.acronym,
          role: 'ADMIN',
          officerPosition: 'President',
          roleId: null,
          permissions: [],
          displayName: org.adminName,
          email: org.admin,
          photoURL: null,
          status: 'ACTIVE',
          createdAt: new Date().toISOString(),
        },
        admin
      )
      console.log(`  ${org.acronym} ADMIN membership -> ${org.admin}`)
    }

    // Moderator (Vice President) with granular permissions
    const m = await ensureAuthUser(org.moderator, PASSWORD)
    await ensureUserDoc(m.uid, org.moderator, `${org.acronym} Vice President`, { collegeId: 'cece' }, admin)
    const mMid = `${m.uid}__${org.id}`
    if (!(await getDocument(`memberships/${mMid}`, admin))) {
      await createDocument(
        'memberships',
        mMid,
        {
          userId: m.uid,
          organizationId: org.id,
          organizationName: org.name,
          organizationAcronym: org.acronym,
          role: 'MODERATOR',
          officerPosition: 'Vice President Internal',
          roleId: null,
          permissions: MODERATOR_PERMISSIONS,
          displayName: `${org.acronym} Vice President`,
          email: org.moderator,
          photoURL: null,
          status: 'ACTIVE',
          createdAt: new Date().toISOString(),
        },
        admin
      )
      console.log(`  ${org.acronym} MODERATOR membership -> ${org.moderator}`)
    }

    // Member
    const u = await ensureAuthUser(org.member, PASSWORD)
    await ensureUserDoc(u.uid, org.member, `${org.acronym} Member`, { collegeId: 'cece', yearLevel: '2nd Year' }, admin)
    const uMid = `${u.uid}__${org.id}`
    if (!(await getDocument(`memberships/${uMid}`, admin))) {
      await createDocument(
        'memberships',
        uMid,
        {
          userId: u.uid,
          organizationId: org.id,
          organizationName: org.name,
          organizationAcronym: org.acronym,
          role: 'MEMBER',
          officerPosition: null,
          roleId: null,
          permissions: [],
          displayName: `${org.acronym} Member`,
          email: org.member,
          photoURL: null,
          status: 'ACTIVE',
          createdAt: new Date().toISOString(),
        },
        admin
      )
      console.log(`  ${org.acronym} MEMBER membership -> ${org.member}`)
    }
  }

  // 6. Seed content (as the acting org admin) — announcements, events, posts
  console.log('[6/6] Seed content')
  const nextMonth = new Date(Date.now() + 30 * 24 * 3600 * 1000)
  const dateStr = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

  // Global announcement by super admin
  if (!(await getDocument('announcements/ann_global_welcome', admin))) {
    await createDocument(
      'announcements',
      'ann_global_welcome',
      {
        title: 'Welcome to the CampusFlow System',
        content: 'The official event management platform for campus organizations is now live. Organizations can post updates, publish announcements, and manage events, attendance, and meetings.',
        category: 'General',
        priority: 'NORMAL',
        scope: 'GLOBAL',
        organizationId: null,
        organizationName: null,
        collegeId: null,
        published: true,
        authorId: superAdmin.uid,
        authorName: 'Global Super Admin',
        createdAt: new Date().toISOString(),
        updatedAt: null,
      },
      admin
    )
    console.log('  global announcement seeded')
  } else {
    console.log('  global announcement exists')
  }

  for (const org of ORGS) {
    const a = await authRequest('signInWithPassword', { email: org.admin, password: PASSWORD, returnSecureToken: true })
    const t = a.idToken
    const uid = a.localId

    if (true) {
      await createDocument(
        'announcements',
        `ann_${org.id}_welcome`,
        {
          title: `Welcome to ${org.acronym} AY 2026-2027`,
          content: `Welcome to the new academic year, ${org.acronym} members! Orientation will be announced soon. Watch this page and the events tab for updates.`,
          category: 'General',
          priority: 'HIGH',
          scope: 'ORG',
          organizationId: org.id,
          organizationName: org.name,
          collegeId: null,
          published: true,
          authorId: uid,
          authorName: org.adminName,
          createdAt: new Date().toISOString(),
          updatedAt: null,
        },
        t
      )
      console.log(`  ${org.acronym}: announcement seeded`)
    } else {
      console.log(`  ${org.acronym}: announcement exists`)
    }

    if (true) {
      await createDocument(
        'events',
        `event_${org.id}_ga`,
        {
          title: `${org.acronym} General Assembly`,
          description: `First general assembly for AY 2026-2027. Attendance will be checked. All ${org.acronym} members are encouraged to attend.`,
          category: 'General Assembly',
          date: dateStr(nextMonth),
          startTime: '13:00',
          endTime: '16:00',
          location: 'Main Campus Auditorium',
          organizer: org.acronym,
          organizationId: org.id,
          collegeId: null,
          capacity: 100,
          imageURL: null,
          registeredCount: 0,
          createdBy: uid,
          createdByName: org.adminName,
          createdAt: new Date().toISOString(),
          updatedAt: null,
        },
        t
      )
      console.log(`  ${org.acronym}: event seeded`)
    } else {
      console.log(`  ${org.acronym}: event exists`)
    }

    // Past event with attendance sessions + fines (demo for the fines dashboard)
    const trySeed = async (fn, label) => {
      try {
        await fn()
        console.log(`  ${org.acronym}: ${label} seeded`)
      } catch (err) {
        if (String(err).includes('409') || String(err).includes('ALREADY_EXISTS') || String(err).includes('already exists')) {
          console.log(`  ${org.acronym}: ${label} exists`)
        } else {
          throw err
        }
      }
    }
    const pastDate = dateStr(new Date(Date.now() - 14 * 864e5))
    const pastId = `event_${org.id}_past`
    const memberAuth = await ensureAuthUser(org.member, PASSWORD)
    if (true) {
      await trySeed(() => createDocument('events', pastId, {
        title: `${org.acronym} Orientation (past)`,
        description: 'Seeded past event with attendance sessions to demo the fines dashboard.',
        category: 'Seminar',
        date: pastDate,
        startTime: '09:00',
        endTime: '12:00',
        location: 'Campus Hall Room 101',
        organizer: org.acronym,
        organizationId: org.id,
        collegeId: null,
        capacity: null,
        imageURL: null,
        registeredCount: 2,
        attendance: {
          enabled: true,
          sessions: ['am_in', 'am_out'],
          guidance: { am_in: '08:30', am_out: '11:30' },
          fines: { am_in: 50, am_out: 50, pm_in: 0, pm_out: 0 },
          currency: 'PHP',
        },
        createdBy: uid,
        createdByName: org.adminName,
        createdAt: new Date().toISOString(),
        updatedAt: null,
      }, t), 'past event')

      await trySeed(() => createDocument('registrations', `reg_${org.id}_past_member`, {
        eventId: pastId,
        eventTitle: `${org.acronym} Orientation (past)`,
        eventDate: pastDate,
        userId: memberAuth.uid,
        displayName: `${org.acronym} Member`,
        email: org.member,
        organizationId: org.id,
        status: 'REGISTERED',
        registeredAt: new Date().toISOString(),
      }, t), 'past registration')

      for (const session of ['am_in', 'am_out']) {
        await trySeed(() => createDocument('attendanceSessions', `${pastId}_${session}`, {
          id: `${pastId}_${session}`,
          eventId: pastId,
          organizationId: org.id,
          session,
          status: 'closed',
          openedBy: uid,
          openedByName: org.adminName,
          openedAt: new Date().toISOString(),
          closedBy: uid,
          closedByName: org.adminName,
          closedAt: new Date().toISOString(),
        }, t), `${session} session`)
      }

      await trySeed(() => createDocument('attendance', `att_${org.id}_past_admin_am_in`, {
        eventId: pastId,
        eventTitle: `${org.acronym} Orientation (past)`,
        userId: uid,
        displayName: org.adminName,
        organizationId: org.id,
        session: 'am_in',
        status: 'PRESENT',
        checkedInAt: new Date().toISOString(),
        checkedOutAt: null,
        recordedBy: uid,
        recordedByName: org.adminName,
        createdAt: new Date().toISOString(),
      }, t), 'admin attendance record')

      await trySeed(() => createDocument('attendance', `att_${org.id}_past_member_am_in`, {
        eventId: pastId,
        eventTitle: `${org.acronym} Orientation (past)`,
        userId: memberAuth.uid,
        displayName: `${org.acronym} Member`,
        organizationId: org.id,
        session: 'am_in',
        status: 'ABSENT',
        checkedInAt: null,
        checkedOutAt: null,
        recordedBy: uid,
        recordedByName: org.adminName,
        createdAt: new Date().toISOString(),
      }, t), 'member absence record')

      await trySeed(() => createDocument('attendance', `att_${org.id}_past_member_am_out`, {
        eventId: pastId,
        eventTitle: `${org.acronym} Orientation (past)`,
        userId: memberAuth.uid,
        displayName: `${org.acronym} Member`,
        organizationId: org.id,
        session: 'am_out',
        status: 'PRESENT',
        checkedInAt: new Date().toISOString(),
        checkedOutAt: null,
        recordedBy: uid,
        recordedByName: org.adminName,
        createdAt: new Date().toISOString(),
      }, t), 'member am_out record')

      console.log(`  ${org.acronym}: past attendance event seeded`)
    }

    if (true) {
      await createDocument(
        'posts',
        `post_${org.id}_welcome`,
        {
          organizationId: org.id,
          collegeId: 'cece',
          authorId: uid,
          authorName: org.adminName,
          authorPhotoURL: null,
          authorPosition: 'President (Admin)',
          title: '',
          content: `Hello ${org.acronym}! This organization feed is now live on the CampusFlow system.`,
          imageURL: null,
          featured: false,
          likeCount: 0,
          likedBy: [],
          commentCount: 0,
          createdAt: new Date().toISOString(),
          updatedAt: null,
        },
        t
      )
      console.log(`  ${org.acronym}: post seeded`)
    } else {
      console.log(`  ${org.acronym}: post exists`)
    }
    await authRequest('signOut', { idToken: t }).catch(() => undefined)
  }

  console.log('\nSeed complete. Development accounts (password: 123456):')
  console.log('  superadmin@campus.example          SUPER_ADMIN')
  for (const org of ORGS) {
    console.log(`  ${org.admin.padEnd(29)} ${org.acronym} ADMIN (President)`)
    console.log(`  ${org.moderator.padEnd(29)} ${org.acronym} MODERATOR (VP Internal)`)
    console.log(`  ${org.member.padEnd(29)} ${org.acronym} MEMBER`)
  }
}

main().catch((e) => {
  console.error('Seed failed:', e)
  process.exit(1)
})
