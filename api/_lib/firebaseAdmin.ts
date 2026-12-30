import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  applicationDefault,
  cert,
  getApps,
  initializeApp,
  type Credential,
  type ServiceAccount,
} from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { getFirestore } from 'firebase-admin/firestore'

const projectId = process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || 'campusflow-dev'
const oidcTokenPath = join(tmpdir(), 'campusflow-vercel-oidc-token.jwt')
const oidcConfigPath = join(tmpdir(), 'campusflow-google-application-credentials.json')

function serviceAccountCredential(): Credential | null {
  const encoded = process.env.FIREBASE_SERVICE_ACCOUNT_JSON
  if (encoded) {
    const json = encoded.trim().startsWith('{')
      ? encoded
      : Buffer.from(encoded, 'base64').toString('utf8')
    const account = JSON.parse(json) as ServiceAccount
    if (account.privateKey) account.privateKey = account.privateKey.replace(/\\n/g, '\n')
    return cert(account)
  }

  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL
  const privateKey = process.env.FIREBASE_PRIVATE_KEY
  if (clientEmail && privateKey) {
    return cert({ projectId, clientEmail, privateKey: privateKey.replace(/\\n/g, '\n') })
  }
  return null
}

function configureOidcApplicationDefault(): boolean {
  const projectNumber = process.env.GCP_PROJECT_NUMBER
  const serviceAccountEmail = process.env.GCP_SERVICE_ACCOUNT_EMAIL
  const poolId = process.env.GCP_WORKLOAD_IDENTITY_POOL_ID
  const providerId = process.env.GCP_WORKLOAD_IDENTITY_POOL_PROVIDER_ID
  if (!projectNumber || !serviceAccountEmail || !poolId || !providerId) return false

  // Firebase Admin only passes certificate credentials or Application Default
  // Credentials through to its Firestore client. A file-sourced external-account
  // config lets both Firebase Auth and Firestore use Vercel's short-lived OIDC
  // identity without storing a service-account private key.
  writeFileSync(oidcConfigPath, JSON.stringify({
    type: 'external_account',
    audience: `//iam.googleapis.com/projects/${projectNumber}/locations/global/workloadIdentityPools/${poolId}/providers/${providerId}`,
    subject_token_type: 'urn:ietf:params:oauth:token-type:jwt',
    token_url: 'https://sts.googleapis.com/v1/token',
    service_account_impersonation_url: `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${serviceAccountEmail}:generateAccessToken`,
    credential_source: {
      file: oidcTokenPath,
      format: { type: 'text' },
    },
  }), { encoding: 'utf8', mode: 0o600 })
  process.env.GOOGLE_APPLICATION_CREDENTIALS = oidcConfigPath
  process.env.GOOGLE_CLOUD_PROJECT ||= projectId
  return true
}

const serviceAccount = serviceAccountCredential()
const usesVercelOidc = serviceAccount ? false : configureOidcApplicationDefault()
const credential = serviceAccount || applicationDefault()
const adminApp = getApps()[0] ?? initializeApp({ credential, projectId })

export function refreshVercelOidcCredential(subjectToken?: string) {
  if (!usesVercelOidc) return
  if (!subjectToken) throw new Error('Vercel OIDC did not provide a subject token.')
  writeFileSync(oidcTokenPath, subjectToken, { encoding: 'utf8', mode: 0o600 })
}

export const adminAuth = getAuth(adminApp)
export const adminDb = getFirestore(adminApp)
