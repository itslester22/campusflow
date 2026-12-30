import { deleteApp, initializeApp } from 'firebase/app'
import {
  createUserWithEmailAndPassword,
  deleteUser,
  getAuth,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
} from 'firebase/auth'
import type { OnboardingCatalog, OnboardingProfileInput } from '../../shared/onboarding'
import { app as primaryApp, auth } from '../lib/firebase/client'

interface ApiEnvelope<T> {
  ok: boolean
  result?: T
  error?: string
}

export interface CreateMemberAccountInput extends OnboardingProfileInput {
  email: string
  password: string
}

export interface CreatedMemberAccount {
  uid: string
  displayName: string
  organizationId: string
  organizationAcronym: string
}

async function responseData<T>(response: Response, fallback: string): Promise<T> {
  const data = await response.json().catch(() => null) as ApiEnvelope<T> | null
  if (!response.ok || !data?.ok || !data.result) throw new Error(data?.error || fallback)
  return data.result
}

export async function getOnboardingCatalog(): Promise<OnboardingCatalog> {
  const response = await fetch('/api/onboarding', { headers: { Accept: 'application/json' } })
  return responseData<OnboardingCatalog>(response, 'Could not load departments and clubs.')
}

export async function createMemberAccount(input: CreateMemberAccountInput): Promise<CreatedMemberAccount> {
  const secondaryApp = initializeApp(primaryApp.options, `campusflow-onboarding-${crypto.randomUUID()}`)
  const secondaryAuth = getAuth(secondaryApp)
  let accountCreated = false
  let onboardingCompleted = false

  try {
    const credential = await createUserWithEmailAndPassword(
      secondaryAuth,
      input.email.trim().toLowerCase(),
      input.password
    )
    accountCreated = true
    await updateProfile(credential.user, { displayName: input.displayName.trim() })
    const token = await credential.user.getIdToken(true)
    const response = await fetch('/api/onboarding', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        displayName: input.displayName,
        studentId: input.studentId,
        course: input.course,
        yearLevel: input.yearLevel,
        contactNumber: input.contactNumber,
        collegeId: input.collegeId,
        organizationId: input.organizationId,
        website: input.website ?? '',
      }),
    })
    const created = await responseData<CreatedMemberAccount>(response, 'Could not finish account setup.')
    onboardingCompleted = true
    await signInWithEmailAndPassword(auth, input.email.trim().toLowerCase(), input.password)
    return created
  } catch (error) {
    if (accountCreated && !onboardingCompleted && secondaryAuth.currentUser) {
      await deleteUser(secondaryAuth.currentUser).catch(() => undefined)
    }
    throw error
  } finally {
    await signOut(secondaryAuth).catch(() => undefined)
    await deleteApp(secondaryApp).catch(() => undefined)
  }
}
