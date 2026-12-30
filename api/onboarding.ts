import { createHash } from 'node:crypto'
import { FieldValue } from 'firebase-admin/firestore'
import {
  OnboardingValidationError,
  validateOnboardingProfile,
} from '../shared/onboarding.js'
import { adminDb, refreshVercelOidcCredential } from './_lib/firebaseAdmin.js'
import {
  ApiError,
  bodyObject,
  handleApiError,
  jsonResponse,
  validateRequestOrigin,
  vercelOidcToken,
  verifyFirebaseIdentity,
} from './_lib/http.js'
import type { VercelRequest, VercelResponse } from './_lib/vercelTypes.js'

export const config = { maxDuration: 30 }

const text = (value: unknown) => typeof value === 'string' ? value.trim() : ''

async function loadCatalog() {
  const [settings, collegesSnapshot, organizationsSnapshot] = await Promise.all([
    adminDb.collection('settings').doc('global').get(),
    adminDb.collection('colleges').get(),
    adminDb.collection('organizations').get(),
  ])
  const registrationOpen = settings.data()?.allowRegistration !== false
  const colleges = collegesSnapshot.docs
    .filter((item) => item.data().active !== false)
    .map((item) => ({ id: item.id, name: text(item.data().name), acronym: text(item.data().acronym) }))
    .filter((item) => item.name && item.acronym)
    .sort((a, b) => a.name.localeCompare(b.name))
  const activeCollegeIds = new Set(colleges.map((item) => item.id))
  const organizations = organizationsSnapshot.docs
    .filter((item) => item.data().active !== false && activeCollegeIds.has(text(item.data().collegeId)))
    .map((item) => ({
      id: item.id,
      name: text(item.data().name),
      acronym: text(item.data().acronym),
      collegeId: text(item.data().collegeId),
    }))
    .filter((item) => item.name && item.acronym && item.collegeId)
    .sort((a, b) => a.name.localeCompare(b.name))
  return { registrationOpen, colleges, organizations }
}

async function completeOnboarding(req: VercelRequest) {
  const token = await verifyFirebaseIdentity(req)
  if (!token.email) throw new ApiError(400, 'Your Firebase account does not have an email address.')

  let input
  try {
    input = validateOnboardingProfile(bodyObject(req))
  } catch (error) {
    if (error instanceof OnboardingValidationError) throw new ApiError(400, error.message)
    throw error
  }

  const catalog = await loadCatalog()
  if (!catalog.registrationOpen) throw new ApiError(403, 'New account registration is currently closed.')
  const college = catalog.colleges.find((item) => item.id === input.collegeId)
  const organization = catalog.organizations.find((item) => item.id === input.organizationId)
  if (!college) throw new ApiError(400, 'The selected department or college is unavailable.')
  if (!organization || organization.collegeId !== college.id) {
    throw new ApiError(400, 'The selected club does not belong to that department.')
  }

  const profileRef = adminDb.collection('users').doc(token.uid)
  const membershipRef = adminDb.collection('memberships').doc(`${token.uid}__${organization.id}`)
  const schoolIdKey = createHash('sha256').update(input.studentIdCanonical).digest('hex')
  const schoolIdRef = adminDb.collection('onboardingStudentIds').doc(schoolIdKey)
  const auditRef = adminDb.collection('auditLogs').doc(`onboarding_${token.uid}`)

  await adminDb.runTransaction(async (transaction) => {
    const [existingProfile, existingSchoolId] = await Promise.all([
      transaction.get(profileRef),
      transaction.get(schoolIdRef),
    ])
    if (existingProfile.exists) throw new ApiError(409, 'This account has already completed onboarding.')
    if (existingSchoolId.exists) throw new ApiError(409, 'That school ID is already connected to an account.')

    const now = FieldValue.serverTimestamp()
    transaction.create(profileRef, {
      email: token.email!.toLowerCase(),
      displayName: input.displayName,
      studentId: input.studentId,
      studentIdCanonical: input.studentIdCanonical,
      course: input.course,
      yearLevel: input.yearLevel,
      contactNumber: input.contactNumber,
      collegeId: college.id,
      globalRole: 'USER',
      disabled: false,
      createdAt: now,
    })
    transaction.create(membershipRef, {
      userId: token.uid,
      organizationId: organization.id,
      organizationName: organization.name,
      organizationAcronym: organization.acronym,
      role: 'MEMBER',
      officerPosition: null,
      roleId: null,
      permissions: [],
      displayName: input.displayName,
      email: token.email!.toLowerCase(),
      photoURL: null,
      status: 'ACTIVE',
      createdAt: now,
    })
    transaction.create(schoolIdRef, {
      userId: token.uid,
      studentId: input.studentId,
      createdAt: now,
    })
    transaction.create(auditRef, {
      actorId: token.uid,
      actorName: input.displayName,
      actorEmail: token.email!.toLowerCase(),
      action: 'CREATE_ACCOUNT',
      targetType: 'USER',
      targetId: token.uid,
      details: `Self-service onboarding · ${college.acronym} · ${organization.acronym}`,
      organizationId: organization.id,
      category: 'DATA_CHANGE',
      route: '/login',
      createdAt: now,
    })
  })

  return {
    uid: token.uid,
    displayName: input.displayName,
    organizationId: organization.id,
    organizationAcronym: organization.acronym,
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    if (req.method !== 'GET' && req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST')
      throw new ApiError(405, 'Method not allowed.')
    }
    if (Number(req.headers['content-length'] ?? 0) > 32_768) throw new ApiError(413, 'Request body is too large.')
    validateRequestOrigin(req)
    refreshVercelOidcCredential(vercelOidcToken(req))

    if (req.method === 'GET') {
      return jsonResponse(res, 200, { ok: true, result: await loadCatalog() })
    }

    const body = bodyObject(req)
    if (Buffer.byteLength(JSON.stringify(body), 'utf8') > 32_768) throw new ApiError(413, 'Request body is too large.')
    return jsonResponse(res, 201, { ok: true, result: await completeOnboarding(req) })
  } catch (error) {
    return handleApiError(res, error)
  }
}
