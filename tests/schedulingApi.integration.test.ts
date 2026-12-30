import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { VercelResponse } from '../api/_lib/vercelTypes'
import type { SavedSchedulePlan } from '../src/services/scheduling'

const suite = process.env.FIRESTORE_EMULATOR_HOST ? describe : describe.skip
suite('scheduling API with dedicated Firestore emulator', () => {
  let db: FirebaseFirestore.Firestore
  let handler: typeof import('../api/scheduling').default
  let identity: ReturnType<typeof vi.spyOn>
  let id: string
  const slot = { date: '2026-10-09', start: 480, end: 540, venue: 'Hall', resources: [] }
  const problem = { academicStart: 420, academicEnd: 1080, events: [{ id: 'club-event', title: 'Tampered title', level: 1, domain: [slot, { ...slot, start: 540, end: 600 }] }, { id: 'global-event', title: 'Global', level: 3, domain: [{ ...slot, start: 600, end: 660 }] }] }
  beforeAll(async () => {
    process.env.FIREBASE_PROJECT_ID = 'campusflow-scheduling-emulator-test'
    const admin = await import('../api/_lib/firebaseAdmin')
    db = admin.adminDb
    expect(db.projectId).toBe('campusflow-scheduling-emulator-test')
    identity = vi.spyOn(admin.adminAuth, 'verifyIdToken').mockImplementation(async (token) => ({ uid: token, email: `${token}@example.test` }) as never)
    handler = (await import('../api/scheduling')).default
    for (const uid of ['planner', 'other-planner', 'member', 'disabled']) await db.doc(`users/${uid}`).set({ displayName: uid, disabled: uid === 'disabled', globalRole: 'USER' })
    for (const uid of ['planner', 'other-planner']) await db.doc(`memberships/${uid}__org`).set({ role: 'MODERATOR', status: 'ACTIVE', permissions: ['editEvent'] })
    for (const [id, org] of [['club-event', 'org'], ['global-event', 'global'], ['private-event', 'other-org']]) await db.doc(`events/${id}`).set({ title: id, organizationId: org, date: slot.date, startTime: '08:00', endTime: '09:00', location: 'Hall' })
  })
  afterAll(async () => {
    identity?.mockRestore()
    // Safety: this test can never delete a live project's collections.
    if (db && process.env.FIRESTORE_EMULATOR_HOST && db.projectId === 'campusflow-scheduling-emulator-test') for (const col of ['users', 'events', 'memberships', 'schedulingPlans']) await db.recursiveDelete(db.collection(col))
  })
  async function request(uid: string | null, payload: Record<string, unknown>) {
    let status = 0
    let body: { ok: boolean; result?: SavedSchedulePlan; error?: string } = { ok: false }
    const response: VercelResponse = { status: (s) => { status = s; return response }, setHeader: () => response, json: (b) => { body = b as typeof body } }
    await handler({ method: 'POST', headers: { ...(uid ? { authorization: `Bearer ${uid}` } : {}) }, body: { organizationId: 'org', ...payload } }, response)
    return { status, body }
  }
  it('saves real proposals, canonicalizes identity and locks global reservations', async () => {
    const r = await request('planner', { action: 'solve', title: 'Test plan', problem })
    expect(r.status).toBe(200)
    const p = r.body.result!
    id = p.id
    expect(p.problem.events[0]).toMatchObject({ level: 3, title: 'club-event' })
    expect(p.problem.events[1]).toMatchObject({ level: 1, fixed: slot })
    expect(p.results.every((r) => r.status === 'solved')).toBe(true)
    expect(p.results[1].assignments['club-event'].start).toBe(540)
    expect((await db.doc(`schedulingPlans/${id}`).get()).data()?.ownerId).toBe('planner')
    expect((await db.doc('events/club-event').get()).data()?.startTime).toBe('08:00')
  })
  it('retrieves an owner’s persisted proposal, but not another planner’s', async () => {
    expect((await request('planner', { action: 'get', id })).body.result?.title).toBe('Test plan')
    expect((await request('other-planner', { action: 'get', id })).status).toBe(404)
  })
  it('rejects unauthenticated, disabled, member-only and cross-organization requests', async () => {
    expect((await request(null, { action: 'list' })).status).toBe(401)
    expect((await request('disabled', { action: 'list' })).status).toBe(403)
    expect((await request('member', { action: 'list' })).status).toBe(403)
    expect((await request('planner', { action: 'list', organizationId: 'other-org' })).status).toBe(403)
    const bad = { ...problem, events: [{ ...problem.events[0], id: 'private-event' }] }
    expect((await request('planner', { action: 'solve', title: 'Attempt', problem: bad })).status).toBe(403)
  })
  it('rejects malformed inputs without creating a plan', async () => {
    const before = (await db.collection('schedulingPlans').get()).size
    expect((await request('planner', { action: 'solve', title: 'Invalid', problem: { ...problem, academicEnd: 0 } })).status).toBe(400)
    expect((await db.collection('schedulingPlans').get()).size).toBe(before)
  })

  it('builds alternatives on the server and includes unselected global reservations', async () => {
    const r = await request('planner', { action: 'assist', selectedIds: ['club-event'], start: 420, end: 1080 })
    expect(r.status).toBe(200)
    expect(r.body.result?.selectedIds).toEqual(['club-event'])
    expect(r.body.result?.problem.events.find((e) => e.id === 'global-event')?.fixed).toEqual(slot)
    expect(r.body.result?.results[1].assignments['club-event'].start).not.toBe(480)
    expect((await db.doc('events/club-event').get()).data()?.startTime).toBe('08:00')
  })

  it('cannot use the assistant to move global or cross-organization events', async () => {
    expect((await request('planner', { action: 'assist', selectedIds: ['global-event'], start: 420, end: 1080 })).status).toBe(400)
    expect((await request('planner', { action: 'assist', selectedIds: ['private-event'], start: 420, end: 1080 })).status).toBe(400)
  })
})
