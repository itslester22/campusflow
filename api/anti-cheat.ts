import type { VercelRequest, VercelResponse } from './_lib/vercelTypes.js'
import {
  approveVerification,
  issueRotatingCredential,
  recordDeviceAuthentication,
  recordLocationCheckpoint,
  rejectVerificationRequest,
  resolveRotatingCredential,
  resolveCase,
  reviewVerification,
  setAttendanceSessionState,
  submitAttendance,
  submitIntegrityVote,
  superAdminAttendance,
  updateVenueLocation,
} from './_lib/antiCheatWorkflows.js'
import {
  ApiError,
  authenticate,
  bodyObject,
  handleApiError,
  jsonResponse,
  validateRequestOrigin,
  vercelOidcToken,
} from './_lib/http.js'
import { refreshVercelOidcCredential } from './_lib/firebaseAdmin.js'
import { getRuntimeSettings, getSystemSettings, updateSystemSettings } from './_lib/antiCheatSettings.js'

export const config = { maxDuration: 30 }

function requestId(req: VercelRequest) {
  const value = typeof req.headers['x-idempotency-key'] === 'string'
    ? req.headers['x-idempotency-key']
    : ''
  if (!/^[a-zA-Z0-9:_-]{8,500}$/.test(value)) throw new ApiError(400, 'A valid idempotency key is required.')
  return value
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST')
      throw new ApiError(405, 'Method not allowed.')
    }
    if (Number(req.headers['content-length'] ?? 0) > 65_536) throw new ApiError(413, 'Request body is too large.')
    validateRequestOrigin(req)
    refreshVercelOidcCredential(vercelOidcToken(req))
    const actor = await authenticate(req)
    const body = bodyObject(req)
    if (Buffer.byteLength(JSON.stringify(body), 'utf8') > 65_536) throw new ApiError(413, 'Request body is too large.')
    const action = typeof body.action === 'string' ? body.action : ''
    const payload = body.payload && typeof body.payload === 'object' && !Array.isArray(body.payload)
      ? body.payload as Record<string, unknown>
      : {}
    const id = requestId(req)

    let result: unknown
    switch (action) {
      case 'get-system-settings':
        result = await getSystemSettings(actor)
        break
      case 'update-system-settings':
        result = await updateSystemSettings(actor, payload)
        break
      case 'get-runtime-settings':
        result = await getRuntimeSettings(actor, payload)
        break
      case 'issue-credential':
        result = await issueRotatingCredential(actor, payload)
        break
      case 'resolve-credential':
        result = await resolveRotatingCredential(actor, payload)
        break
      case 'integrity-vote':
        result = await submitIntegrityVote(actor, payload)
        break
      case 'device-authentication':
        result = await recordDeviceAuthentication(actor, payload)
        break
      case 'location-checkpoint':
        result = await recordLocationCheckpoint(actor, payload)
        break
      case 'submit-attendance':
        result = await submitAttendance(actor, payload, id)
        break
      case 'approve-verification':
        result = await approveVerification(actor, payload, id)
        break
      case 'review-verification':
        result = await reviewVerification(actor, payload, id)
        break
      case 'reject-verification':
        result = await rejectVerificationRequest(actor, payload)
        break
      case 'resolve-case':
        result = await resolveCase(actor, payload)
        break
      case 'super-admin-attendance':
        result = await superAdminAttendance(actor, payload)
        break
      case 'set-session-state':
        result = await setAttendanceSessionState(actor, payload, id)
        break
      case 'update-venue-location':
        result = await updateVenueLocation(actor, payload, id)
        break
      default:
        throw new ApiError(400, 'Unsupported anti-cheat action.')
    }
    return jsonResponse(res, 200, { ok: true, result })
  } catch (error) {
    return handleApiError(res, error)
  }
}
