import type { AntiCheatSettings, AttendanceRuntimeSettings } from '../types'
import { callAntiCheatApi } from './secureAntiCheatApi'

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

export async function getAntiCheatSettings() {
  return callAntiCheatApi<AntiCheatSettings>('get-system-settings', {}, ['system-settings'])
}

export async function updateAntiCheatSettings(settings: AntiCheatSettings) {
  return callAntiCheatApi<AntiCheatSettings>('update-system-settings', { settings }, [
    'system-settings',
    Date.now(),
  ])
}

export async function getAttendanceRuntimeSettings(organizationId?: string | null) {
  return callAntiCheatApi<AttendanceRuntimeSettings>('get-runtime-settings', {
    organizationId: organizationId ?? null,
  }, ['runtime-settings', organizationId ?? 'none', Date.now()])
}
