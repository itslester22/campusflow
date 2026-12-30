import { FieldValue } from 'firebase-admin/firestore'
import { solveSchedule, validateProblem } from '../shared/scheduling.js'
import type { SchedulingProblem } from '../shared/scheduling.js'
import { assistedProblem } from '../shared/schedulingAssistant.js'
import type { SchedulingEvent } from '../shared/schedulingAssistant.js'
import { adminDb, refreshVercelOidcCredential } from './_lib/firebaseAdmin.js'
import { ApiError, authenticate, bodyObject, handleApiError, jsonResponse, stringField, validateRequestOrigin, vercelOidcToken } from './_lib/http.js'
import type { AuthenticatedActor } from './_lib/http.js'
import type { VercelRequest, VercelResponse } from './_lib/vercelTypes.js'

export const config = { maxDuration: 30 }

async function requirePlanner(actor: AuthenticatedActor, org: string) {
  if (actor.globalRole === 'SUPER_ADMIN') return
  if (org === 'global') throw new ApiError(403, 'Choose an organization you manage.')
  const member = (await adminDb.doc(`memberships/${actor.uid}__${org}`).get()).data()
  if (member?.status !== 'ACTIVE' || (member.role !== 'ADMIN' && !(Array.isArray(member.permissions) && member.permissions.includes('editEvent')))) throw new ApiError(403, 'Event editing permission is required for this organization.')
}

async function loadCatalog(actor: AuthenticatedActor, org: string): Promise<SchedulingEvent[]> {
  const groups = actor.globalRole === 'SUPER_ADMIN' ? [null] : [...new Set([org, 'global'])]
  const snapshots = await Promise.all(groups.map((id) => {
    const col = adminDb.collection('events')
    return (id ? col.where('organizationId', '==', id) : col).limit(501).get()
  }))
  if (snapshots.some((s) => s.size > 500)) throw new ApiError(400, 'The catalog exceeds the planner’s 500-event limit. Ask the system administrator to review it.')
  return snapshots.flatMap((s) => s.docs).map((doc) => {
    const e = doc.data()
    return { id: doc.id, title: String(e.title || 'Untitled event'), organizationId: String(e.organizationId), date: String(e.date), endDate: e.endDate ? String(e.endDate) : null, startTime: String(e.startTime || ''), endTime: String(e.endTime || ''), location: String(e.location || '') }
  }).sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime) || a.title.localeCompare(b.title))
}

function documentId(value: unknown) {
  const id = stringField(value, 'ID', 150)
  if (!/^[\w-]+$/.test(id)) throw new ApiError(400, 'Invalid ID.')
  return id
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    if (req.method !== 'POST') throw new ApiError(405, 'Use POST.')
    validateRequestOrigin(req)
    refreshVercelOidcCredential(vercelOidcToken(req))
    const actor = await authenticate(req)
    const body = bodyObject(req)
    const org = documentId(body.organizationId)
    await requirePlanner(actor, org)
    if (body.action === 'catalog') {
      const from = stringField(body.from, 'Start date', 10)
      const to = stringField(body.to, 'End date', 10)
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) throw new ApiError(400, 'Choose a valid date range.')
      // Equality-only reads avoid depending on a new composite index. Bound
      // reads and refuse a partial catalog rather than silently omitting events.
      const events = (await loadCatalog(actor, org)).filter((e) => e.date <= to && (e.endDate || e.date) >= from)
      return jsonResponse(res, 200, { ok: true, result: events })
    }
    if (body.action === 'list') {
      const docs = await adminDb.collection('schedulingPlans').where('ownerId', '==', actor.uid).limit(100).get()
      const plans = docs.docs.filter((d) => d.data().organizationId === org).map((d) => ({ id: d.id, title: d.data().title, createdAt: d.data().createdAt?.toMillis() ?? 0 })).sort((a, b) => b.createdAt - a.createdAt)
      return jsonResponse(res, 200, { ok: true, result: plans })
    }
    if (body.action === 'get') {
      const doc = await adminDb.doc(`schedulingPlans/${documentId(body.id)}`).get()
      if (!doc.exists || doc.data()?.ownerId !== actor.uid || doc.data()?.organizationId !== org) throw new ApiError(404, 'Plan not found.')
      return jsonResponse(res, 200, { ok: true, result: { id: doc.id, ...doc.data(), createdAt: doc.data()?.createdAt?.toMillis() ?? 0 } })
    }
    if (body.action !== 'solve' && body.action !== 'assist') throw new ApiError(400, 'Unknown scheduler action.')
    let problem: SchedulingProblem
    let selectedIds: string[] = []
    if (body.action === 'assist') {
      if (!Array.isArray(body.selectedIds)) throw new ApiError(400, 'Choose the events you want to arrange.')
      selectedIds = body.selectedIds.map(documentId)
      const catalog = await loadCatalog(actor, org)
      try { problem = assistedProblem(catalog, selectedIds, body.start as number, body.end as number, actor.globalRole === 'SUPER_ADMIN') } catch (e) { throw new ApiError(400, (e as Error).message) }
    } else {
      try { problem = validateProblem(body.problem) } catch (e) { throw new ApiError(400, (e as Error).message) }
    }
    const title = body.action === 'assist' ? `Schedule suggestions · ${new Date().toISOString().slice(0, 10)}` : stringField(body.title, 'Plan title', 120)
    const sources = await adminDb.getAll(...problem.events.map((e) => adminDb.doc(`events/${e.id}`)))
    const sourceEvents: Record<string, unknown>[] = []
    problem.events.forEach((event, i) => {
      const source = sources[i].data()
      if (!source) throw new ApiError(409, 'An event was removed. Reload the catalog.')
      if (actor.globalRole !== 'SUPER_ADMIN' && source.organizationId !== org && source.organizationId !== 'global') throw new ApiError(403, 'An event is outside your organization.')
      if (source.endDate && source.endDate !== source.date) throw new ApiError(400, 'Split multi-day events into daily events before planning.')
      event.title = String(source.title)
      const minutes = (t: string) => Number(t.split(':')[0]) * 60 + Number(t.split(':')[1])
      const sourceSlot = { date: String(source.date), start: minutes(String(source.startTime)), end: minutes(String(source.endTime)), venue: String(source.location), resources: [] as string[] }
      if (source.organizationId === 'global') {
        event.level = 1
        // Organization planners cannot move global reservations.
        if (actor.globalRole !== 'SUPER_ADMIN') event.fixed = sourceSlot
      } else if (actor.globalRole !== 'SUPER_ADMIN') event.level = 3
      sourceEvents.push({ id: event.id, title: event.title, organizationId: source.organizationId, ...sourceSlot, updatedAt: sources[i].updateTime?.toMillis() ?? 0 })
    })
    // Revalidate canonical server-derived reservations too.
    try { problem = validateProblem(problem) } catch (e) { throw new ApiError(400, (e as Error).message) }
    const run = (algorithm: 'chronological' | 'heuristic') => {
      const cpu = process.cpuUsage()
      const result = solveSchedule(problem, algorithm)
      const used = process.cpuUsage(cpu)
      return { ...result, cpuMs: (used.user + used.system) / 1000 }
    }
    const results = [run('chronological'), run('heuristic')]
    const ref = adminDb.collection('schedulingPlans').doc()
    const plan = { ownerId: actor.uid, organizationId: org, title, problem, sourceEvents, results, solverVersion: 1, published: false, ...(body.action === 'assist' ? { selectedIds, mode: 'assisted', searchStart: body.start, searchEnd: body.end } : {}), createdAt: FieldValue.serverTimestamp() }
    await ref.create(plan)
    return jsonResponse(res, 200, { ok: true, result: { ...plan, id: ref.id, createdAt: Date.now() } })
  } catch (error) { handleApiError(res, error) }
}
