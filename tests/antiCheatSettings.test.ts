import { describe, expect, it } from 'vitest'
import {
  DEFAULT_ANTI_CHEAT_SETTINGS,
  normalizeAntiCheatSettings,
  protectionEnabled,
} from '../api/_lib/antiCheatSettings'

describe('anti-cheat system settings', () => {
  it('uses secure defaults when no settings document exists', () => {
    expect(normalizeAntiCheatSettings(undefined)).toMatchObject(DEFAULT_ANTI_CHEAT_SETTINGS)
  })

  it('preserves independent module choices while the master switch is off', () => {
    const settings = normalizeAntiCheatSettings({
      enabled: false,
      approvalsEnabled: false,
      auditTrailEnabled: true,
      riskDetectionEnabled: true,
      qrRefreshIntervalSeconds: 12,
    })
    expect(settings.approvalsEnabled).toBe(false)
    expect(settings.auditTrailEnabled).toBe(true)
    expect(settings.qrRefreshIntervalSeconds).toBe(12)
    expect(protectionEnabled(settings, 'auditTrailEnabled')).toBe(false)
  })

  it('bounds the QR interval to the supported 3–60 second range', () => {
    expect(normalizeAntiCheatSettings({ qrRefreshIntervalSeconds: 3 }).qrRefreshIntervalSeconds).toBe(3)
    expect(normalizeAntiCheatSettings({ qrRefreshIntervalSeconds: 60 }).qrRefreshIntervalSeconds).toBe(60)
    expect(normalizeAntiCheatSettings({ qrRefreshIntervalSeconds: 2 }).qrRefreshIntervalSeconds).toBe(5)
    expect(normalizeAntiCheatSettings({ qrRefreshIntervalSeconds: 61 }).qrRefreshIntervalSeconds).toBe(5)
  })

  it('keeps selected monitors on without enforcing approvals in monitoring-only mode', () => {
    const settings = normalizeAntiCheatSettings({ monitoringOnly: true, approvalsEnabled: true })
    expect(settings.approvalsEnabled).toBe(true)
    expect(protectionEnabled(settings, 'approvalsEnabled')).toBe(false)
    for (const module of ['auditTrailEnabled', 'riskDetectionEnabled', 'deviceMonitoringEnabled',
      'locationMonitoringEnabled', 'integrityChecksEnabled', 'relationshipAnalysisEnabled'] as const) {
      expect(protectionEnabled(settings, module)).toBe(true)
    }
    expect(protectionEnabled({ ...settings, monitoringOnly: false }, 'approvalsEnabled')).toBe(true)
    expect(protectionEnabled({ ...settings, enabled: false }, 'auditTrailEnabled')).toBe(false)
  })
})
