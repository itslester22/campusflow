import type { DecodedIdToken } from 'firebase-admin/auth'
import { adminAuth, adminDb } from './firebaseAdmin.js'
import type { VercelRequest, VercelResponse } from './vercelTypes.js'

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

export interface AuthenticatedActor {
  uid: string
  name: string
  email: string | null
  photoURL?: string | null
  globalRole: string
  token: DecodedIdToken
}

export async function verifyFirebaseIdentity(req: VercelRequest): Promise<DecodedIdToken> {
  const authorization = req.headers.authorization
  if (!authorization?.startsWith('Bearer ')) throw new ApiError(401, 'Authentication required.')
  const rawToken = authorization.slice('Bearer '.length).trim()
  if (!rawToken) throw new ApiError(401, 'Authentication required.')

  try {
    return await adminAuth.verifyIdToken(rawToken, true)
  } catch {
    throw new ApiError(401, 'Your session is invalid or expired.')
  }
}

export async function authenticate(req: VercelRequest): Promise<AuthenticatedActor> {
  const token = await verifyFirebaseIdentity(req)
  const user = await adminDb.collection('users').doc(token.uid).get()
  if (!user.exists || user.data()?.disabled === true) throw new ApiError(403, 'This account is not active.')
  return {
    uid: token.uid,
    name: String(user.data()?.displayName || token.name || token.email || 'User'),
    email: token.email ?? null,
    photoURL: typeof user.data()?.photoURL === 'string' ? user.data()!.photoURL : null,
    globalRole: String(user.data()?.globalRole || 'USER'),
    token,
  }
}

export function validateRequestOrigin(req: VercelRequest) {
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : null
  if (!origin) return
  const forwardedHost = typeof req.headers['x-forwarded-host'] === 'string'
    ? req.headers['x-forwarded-host']
    : req.headers.host
  const allowed = new Set((process.env.ALLOWED_APP_ORIGINS ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean))
  try {
    if (forwardedHost && new URL(origin).host === forwardedHost) return
  } catch {
    throw new ApiError(403, 'Request origin is invalid.')
  }
  if (!allowed.has(origin)) throw new ApiError(403, 'Cross-origin requests are not allowed.')
}

export function vercelOidcToken(req: VercelRequest) {
  const header = req.headers['x-vercel-oidc-token']
  if (Array.isArray(header)) return header[0]
  return header || process.env.VERCEL_OIDC_TOKEN
}

export async function requireAttendanceManager(actor: AuthenticatedActor, organizationId: string) {
  if (actor.globalRole === 'SUPER_ADMIN') return null
  if (!organizationId) throw new ApiError(400, 'Organization is required.')
  const membership = await adminDb.collection('memberships').doc(`${actor.uid}__${organizationId}`).get()
  const data = membership.data()
  const permissions = Array.isArray(data?.permissions) ? data.permissions.map(String) : []
  if (!membership.exists || data?.status !== 'ACTIVE' || (data?.role !== 'ADMIN' && !permissions.includes('manageAttendance'))) {
    throw new ApiError(403, 'Attendance management permission is required.')
  }
  return data ?? null
}

export function requireSuperAdmin(actor: AuthenticatedActor) {
  if (actor.globalRole !== 'SUPER_ADMIN') throw new ApiError(403, 'Super Admin access is required.')
}

export function bodyObject(req: VercelRequest): Record<string, unknown> {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    throw new ApiError(400, 'A JSON object is required.')
  }
  return req.body as Record<string, unknown>
}

export function stringField(value: unknown, name: string, max = 1_500) {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > max) {
    throw new ApiError(400, `${name} is invalid.`)
  }
  return value.trim()
}

export function jsonResponse(res: VercelResponse, status: number, body: unknown) {
  res.status(status).setHeader('Cache-Control', 'no-store').json(body)
}

export function handleApiError(res: VercelResponse, error: unknown) {
  if (error instanceof ApiError) return jsonResponse(res, error.status, { ok: false, error: error.message })
  console.error('Secure API failure', error)
  return jsonResponse(res, 500, { ok: false, error: 'The secure service could not complete this request.' })
}
