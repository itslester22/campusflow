import {
  doc,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore'
import { db } from '../lib/firebase/client'
import type { UserProfile } from '../types'
import { callAntiCheatApi } from './secureAntiCheatApi'

const INSTALLATION_KEY = 'campusflow.installation.v1'
const AUTH_SESSION_KEY = 'campusflow.auth-session.v1'

const safeStorage = (kind: 'local' | 'session') => {
  if (typeof window === 'undefined') return null
  try {
    return kind === 'local' ? window.localStorage : window.sessionStorage
  } catch {
    return null
  }
}

const getOrCreateId = (key: string, kind: 'local' | 'session') => {
  const storage = safeStorage(kind)
  const existing = storage?.getItem(key)
  if (existing) return existing
  const created = crypto.randomUUID()
  storage?.setItem(key, created)
  return created
}

export const getInstallationId = () => getOrCreateId(INSTALLATION_KEY, 'local')
export const getAuthSessionId = () => getOrCreateId(AUTH_SESSION_KEY, 'session')

async function fingerprintHash() {
  if (typeof window === 'undefined' || !crypto.subtle) return null
  const raw = [
    navigator.platform,
    navigator.language,
    Intl.DateTimeFormat().resolvedOptions().timeZone,
    `${window.screen.width}x${window.screen.height}`,
    String(window.screen.colorDepth),
  ].join('|')
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw))
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

export interface DeviceContext {
  installationId: string
  authSessionId: string
}

export function currentDeviceContext(): DeviceContext {
  return {
    installationId: getInstallationId(),
    authSessionId: getAuthSessionId(),
  }
}

/**
 * Records account use against an installation identifier. The identifier is random and
 * privacy-conscious; no IP address or IP-derived location is collected.
 */
export async function recordDeviceAuthentication(_profile: UserProfile) {
  const context = currentDeviceContext()
  const hash = await fingerprintHash().catch(() => null)
  await callAntiCheatApi('device-authentication', {
    installationId: context.installationId,
    authSessionId: context.authSessionId,
    action: 'SIGNED_IN',
    fingerprintHash: hash,
    userAgent: typeof navigator === 'undefined' ? null : navigator.userAgent.slice(0, 500),
  }, [context.installationId, context.authSessionId, 'SIGNED_IN'])

  return context
}

export async function touchDeviceSession() {
  const { authSessionId } = currentDeviceContext()
  await updateDoc(doc(db, 'deviceSessions', authSessionId), {
    lastSeenAt: serverTimestamp(),
  }).catch(() => undefined)
}

export async function recordDeviceSignOut(profile: UserProfile) {
  const context = currentDeviceContext()
  await callAntiCheatApi('device-authentication', {
    installationId: context.installationId,
    authSessionId: context.authSessionId,
    action: 'SIGNED_OUT',
  }, [context.installationId, context.authSessionId, profile.uid, 'SIGNED_OUT']).catch(() => undefined)
  safeStorage('session')?.removeItem(AUTH_SESSION_KEY)
}
