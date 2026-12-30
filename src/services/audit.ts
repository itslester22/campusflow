import {
  Timestamp,
  addDoc,
  collection,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
  type QueryConstraint,
} from 'firebase/firestore'
import { db } from '../lib/firebase/client'
import type { AuditLog, AuditLogCategory, TimestampLike, UserProfile } from '../types'

const logsCol = collection(db, 'auditLogs')
let activitySessionId = crypto.randomUUID()
const trackingStarts = new Map<string, Timestamp>()

interface ActivityInput {
  actor: UserProfile
  action: string
  targetType: string
  targetId?: string
  details?: string
  organizationId?: string | null
  category?: AuditLogCategory
  route?: string
  sessionId?: string
}

const activityDocument = (input: ActivityInput) => ({
  actorId: input.actor.uid,
  actorName: input.actor.displayName,
  actorEmail: input.actor.email,
  action: input.action,
  targetType: input.targetType,
  targetId: input.targetId ?? null,
  details: input.details ?? null,
  organizationId: input.organizationId ?? null,
  category: input.category ?? 'DATA_CHANGE',
  route: input.route ?? (typeof window === 'undefined' ? null : `${window.location.pathname}${window.location.search}`),
  sessionId: input.sessionId ?? activitySessionId,
  createdAt: serverTimestamp(),
})

export async function ensureActivityTrackingStarted(actor: UserProfile): Promise<Timestamp> {
  if (actor.activityTrackingStartedAt) {
    const existing = Timestamp.fromMillis(actor.activityTrackingStartedAt.toDate().getTime())
    trackingStarts.set(actor.uid, existing)
    return existing
  }
  const cached = trackingStarts.get(actor.uid)
  if (cached) return cached
  const startedAt = Timestamp.now()
  trackingStarts.set(actor.uid, startedAt)
  try {
    await setDoc(doc(db, 'users', actor.uid), { activityTrackingStartedAt: startedAt }, { merge: true })
  } catch (error) {
    trackingStarts.delete(actor.uid)
    throw error
  }
  return startedAt
}

export async function logActivity(input: ActivityInput) {
  try {
    await addDoc(logsCol, activityDocument(input))
  } catch {
    // Audit logging must never break the main flow.
  }
}

let activityQueue: ActivityInput[] = []
let flushTimer: ReturnType<typeof setTimeout> | null = null
let sessionActorId: string | null = null

export function queueActivity(input: ActivityInput) {
  activityQueue.push(input)
  if (activityQueue.length >= 20) {
    void flushActivityQueue()
  } else if (!flushTimer) {
    flushTimer = setTimeout(() => void flushActivityQueue(), 2_500)
  }
}

export function startActivitySession(actor: UserProfile) {
  if (sessionActorId === actor.uid) return
  activitySessionId = crypto.randomUUID()
  sessionActorId = actor.uid
  queueActivity({
    actor,
    action: 'Signed in session started',
    targetType: 'session',
    category: 'SESSION',
    details: 'Activity logging enabled for this session.',
  })
}

export function endActivitySession() {
  sessionActorId = null
  activitySessionId = crypto.randomUUID()
}

export async function flushActivityQueue() {
  if (flushTimer) clearTimeout(flushTimer)
  flushTimer = null
  if (activityQueue.length === 0) return
  const pending = activityQueue.splice(0, 400)
  const batch = writeBatch(db)
  pending.forEach((item) => batch.set(doc(logsCol), activityDocument(item)))
  try {
    await batch.commit()
  } catch {
    activityQueue = [...pending, ...activityQueue]
  }
  if (activityQueue.length > 0 && !flushTimer) {
    flushTimer = setTimeout(() => void flushActivityQueue(), 2_500)
  }
}

export async function listAuditLogs(limitCount?: number): Promise<AuditLog[]> {
  const constraints: QueryConstraint[] = [orderBy('createdAt', 'desc')]
  if (limitCount) constraints.push(limit(limitCount))
  const snap = await getDocs(query(logsCol, ...constraints))
  return snap.docs.map((logDoc) => ({ id: logDoc.id, ...(logDoc.data() as Omit<AuditLog, 'id'>) }))
}

export async function listAuditLogsForActor(
  actorId: string,
  from?: TimestampLike,
  through?: TimestampLike
): Promise<AuditLog[]> {
  const constraints: QueryConstraint[] = [where('actorId', '==', actorId)]
  if (from) constraints.push(where('createdAt', '>=', from))
  if (through) constraints.push(where('createdAt', '<=', through))
  constraints.push(orderBy('createdAt', 'desc'))
  const snap = await getDocs(query(logsCol, ...constraints))
  return snap.docs.map((logDoc) => ({ id: logDoc.id, ...(logDoc.data() as Omit<AuditLog, 'id'>) }))
}
