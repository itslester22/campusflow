import { FieldValue, type DocumentData } from 'firebase-admin/firestore'
import { adminDb as db } from './firebaseAdmin.js'
import { ApiError, requireSuperAdmin, type AuthenticatedActor } from './http.js'

export interface AntiCheatSettings {
  enabled: boolean
  monitoringOnly: boolean
  approvalsEnabled: boolean
  auditTrailEnabled: boolean
  riskDetectionEnabled: boolean
  deviceMonitoringEnabled: boolean
  locationMonitoringEnabled: boolean
  integrityChecksEnabled: boolean
  relationshipAnalysisEnabled: boolean
  qrRefreshIntervalSeconds: number
  updatedBy?: string
  updatedByName?: string
  updatedAt?: unknown
}

export const DEFAULT_ANTI_CHEAT_SETTINGS: AntiCheatSettings = {
  enabled: true,
  monitoringOnly: false,
  approvalsEnabled: true,
  auditTrailEnabled: true,
  riskDetectionEnabled: true,
  deviceMonitoringEnabled: true,
  locationMonitoringEnabled: true,
  integrityChecksEnabled: true,
  relationshipAnalysisEnabled: true,
  qrRefreshIntervalSeconds: 5,
}

const booleanValue = (data: DocumentData, key: keyof AntiCheatSettings, fallback: boolean) =>
  typeof data[key] === 'boolean' ? data[key] as boolean : fallback

export function normalizeAntiCheatSettings(data: DocumentData | null | undefined): AntiCheatSettings {
  const source = data ?? {}
  const seconds = Number(source.qrRefreshIntervalSeconds)
  return {
    enabled: booleanValue(source, 'enabled', true),
    monitoringOnly: booleanValue(source, 'monitoringOnly', false),
    approvalsEnabled: booleanValue(source, 'approvalsEnabled', true),
    auditTrailEnabled: booleanValue(source, 'auditTrailEnabled', true),
    riskDetectionEnabled: booleanValue(source, 'riskDetectionEnabled', true),
    deviceMonitoringEnabled: booleanValue(source, 'deviceMonitoringEnabled', true),
    locationMonitoringEnabled: booleanValue(source, 'locationMonitoringEnabled', true),
    integrityChecksEnabled: booleanValue(source, 'integrityChecksEnabled', true),
    relationshipAnalysisEnabled: booleanValue(source, 'relationshipAnalysisEnabled', true),
    qrRefreshIntervalSeconds: Number.isInteger(seconds) && seconds >= 3 && seconds <= 60 ? seconds : 5,
    updatedBy: typeof source.updatedBy === 'string' ? source.updatedBy : undefined,
    updatedByName: typeof source.updatedByName === 'string' ? source.updatedByName : undefined,
    updatedAt: source.updatedAt,
  }
}

export async function loadAntiCheatSettings() {
  const snapshot = await db.collection('settings').doc('antiCheat').get()
  return normalizeAntiCheatSettings(snapshot.data())
}

export const protectionEnabled = (
  settings: AntiCheatSettings,
  feature: keyof Pick<AntiCheatSettings,
    'approvalsEnabled' | 'auditTrailEnabled' | 'riskDetectionEnabled' | 'deviceMonitoringEnabled' |
    'locationMonitoringEnabled' | 'integrityChecksEnabled' | 'relationshipAnalysisEnabled'>
) => settings.enabled && settings[feature] && (feature !== 'approvalsEnabled' || !settings.monitoringOnly)

export async function getSystemSettings(actor: AuthenticatedActor) {
  requireSuperAdmin(actor)
  return loadAntiCheatSettings()
}

export async function updateSystemSettings(actor: AuthenticatedActor, payload: Record<string, unknown>) {
  requireSuperAdmin(actor)
  const input = payload.settings && typeof payload.settings === 'object' && !Array.isArray(payload.settings)
    ? payload.settings as DocumentData
    : null
  if (!input) throw new ApiError(400, 'Integrity settings are required.')
  const normalized = normalizeAntiCheatSettings(input)
  const saved = {
    ...normalized,
    updatedBy: actor.uid,
    updatedByName: actor.name,
    updatedAt: FieldValue.serverTimestamp(),
  }
  await db.collection('settings').doc('antiCheat').set(saved, { merge: false })
  return { ...normalized, updatedBy: actor.uid, updatedByName: actor.name }
}

export async function getRuntimeSettings(actor: AuthenticatedActor, payload: Record<string, unknown>) {
  const settings = await loadAntiCheatSettings()
  const organizationId = typeof payload.organizationId === 'string' ? payload.organizationId : ''
  let isAdministrator = actor.globalRole === 'SUPER_ADMIN'
  if (!isAdministrator && organizationId) {
    const membership = await db.collection('memberships').doc(`${actor.uid}__${organizationId}`).get()
    isAdministrator = membership.exists && membership.data()?.status === 'ACTIVE' && membership.data()?.role === 'ADMIN'
  }
  return {
    qrRefreshIntervalSeconds: settings.qrRefreshIntervalSeconds,
    approvalsEnabled: isAdministrator && protectionEnabled(settings, 'approvalsEnabled'),
    locationMonitoringEnabled: protectionEnabled(settings, 'locationMonitoringEnabled'),
  }
}
