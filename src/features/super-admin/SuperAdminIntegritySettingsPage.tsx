import { useEffect, useState } from 'react'
import {
  ClipboardCheck,
  FileClock,
  Fingerprint,
  GitBranch,
  MapPin,
  QrCode,
  Radar,
  ShieldCheck,
  UsersRound,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { PageHeader } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { Input } from '../../components/ui/Input'
import { Spinner } from '../../components/ui/Spinner'
import { useToast } from '../../providers/ToastProvider'
import {
  DEFAULT_ANTI_CHEAT_SETTINGS,
  getAntiCheatSettings,
  updateAntiCheatSettings,
} from '../../services/systemIntegrity'
import type { AntiCheatSettings } from '../../types'
import { errorMessage } from '../../utils/format'

type ToggleKey = Exclude<keyof AntiCheatSettings,
  'enabled' | 'monitoringOnly' | 'qrRefreshIntervalSeconds' | 'updatedAt' | 'updatedBy' | 'updatedByName'>

const controls: Array<{
  key: ToggleKey
  title: string
  detail: string
  icon: LucideIcon
}> = [
  { key: 'approvalsEnabled', title: 'Attendance approvals', detail: 'Require independent officers to confirm protected attendance submissions.', icon: ClipboardCheck },
  { key: 'auditTrailEnabled', title: 'Integrity audit trail', detail: 'Record immutable attendance decisions, session actions, and overrides.', icon: FileClock },
  { key: 'riskDetectionEnabled', title: 'Risk detection & cases', detail: 'Evaluate suspicious attendance signals and open investigation cases.', icon: Radar },
  { key: 'deviceMonitoringEnabled', title: 'Device monitoring', detail: 'Detect account switching and scanner/member device conflicts.', icon: Fingerprint },
  { key: 'locationMonitoringEnabled', title: 'Location monitoring', detail: 'Compare scanner and follow-up presence with the active venue.', icon: MapPin },
  { key: 'integrityChecksEnabled', title: 'Presence responses', detail: 'Use independent presence responses for protected officer attendance.', icon: UsersRound },
  { key: 'relationshipAnalysisEnabled', title: 'Relationship analysis', detail: 'Correlate repeated scan and approval relationships across events.', icon: GitBranch },
]

export function SuperAdminIntegritySettingsPage() {
  const toast = useToast()
  const [settings, setSettings] = useState<AntiCheatSettings | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    getAntiCheatSettings()
      .then(setSettings)
      .catch((cause) => {
        setError(errorMessage(cause))
        setSettings({ ...DEFAULT_ANTI_CHEAT_SETTINGS })
      })
  }, [])

  const setToggle = (key: ToggleKey, value: boolean) => {
    setSettings((current) => current ? { ...current, [key]: value } : current)
  }

  const save = async () => {
    if (!settings) return
    setBusy(true)
    setError('')
    try {
      const saved = await updateAntiCheatSettings(settings)
      setSettings(saved)
      toast.success('Integrity settings saved and enforced system-wide.')
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setBusy(false)
    }
  }

  if (!settings) return <Spinner label="Loading integrity settings…" />

  const activeCount = controls.filter((control) => settings[control.key]
    && (control.key !== 'approvalsEnabled' || !settings.monitoringOnly)).length
  return (
    <div className="integrity-settings-page">
      <PageHeader
        title="Integrity settings"
        subtitle="Control each attendance protection independently. QR attendance stays available in every mode."
      />
      {error && <div className="alert alert-error">{error}</div>}

      <section className={`integrity-master ${settings.enabled ? 'is-enabled' : 'is-disabled'}`}>
        <div className="integrity-master-mark"><ShieldCheck size={24} /></div>
        <div className="integrity-master-copy">
          <span className="eyebrow">System integrity mode</span>
          <strong>{settings.enabled ? settings.monitoringOnly ? 'Monitoring only' : 'Protection enabled' : 'Protection disabled'}</strong>
          <p>
            {settings.enabled
              ? `${activeCount} of ${controls.length} protection modules are active.`
              : 'Attendance and rotating QR passes continue normally without integrity checks, approvals, cases, or integrity auditing.'}
          </p>
        </div>
        <label className="integrity-toggle integrity-toggle-master">
          <input
            type="checkbox"
            checked={settings.enabled}
            onChange={(event) => setSettings({ ...settings, enabled: event.target.checked })}
          />
          <span aria-hidden />
          <b>{settings.enabled ? 'On' : 'Off'}</b>
        </label>
      </section>

      <section className="integrity-master">
        <div className="integrity-master-mark"><Radar size={24} /></div>
        <div className="integrity-master-copy">
          <strong>Monitoring only</strong>
          <p>Keep selected audits, risk detection, device and location monitoring, and presence responses. Integrity findings never hold or reopen attendance, and no officer approvals are required.</p>
        </div>
        <label className="integrity-toggle integrity-toggle-master">
          <input
            type="checkbox"
            aria-label="Monitoring only"
            checked={settings.monitoringOnly}
            disabled={!settings.enabled}
            onChange={(event) => setSettings({ ...settings, monitoringOnly: event.target.checked })}
          />
          <span aria-hidden />
          <b>{settings.monitoringOnly ? 'On' : 'Off'}</b>
        </label>
      </section>

      <div className="integrity-settings-layout">
        <section className="integrity-settings-panel" aria-labelledby="integrity-modules-title">
          <div className="integrity-settings-heading">
            <div>
              <h2 id="integrity-modules-title">Protection modules</h2>
              <p>Your selections are preserved when protection is off or monitoring only is on.</p>
            </div>
          </div>
          <div className="integrity-module-list">
            {controls.map((control) => {
              const Icon = control.icon
              return (
                <label className="integrity-module-row" key={control.key}>
                  <span className="integrity-module-icon"><Icon size={19} /></span>
                  <span className="integrity-module-copy">
                    <strong>{control.title}</strong>
                    <small>{control.key === 'approvalsEnabled' && settings.monitoringOnly
                      ? 'Paused in monitoring-only mode. Your selection is preserved for enforcement mode.'
                      : control.detail}</small>
                  </span>
                  <span className="integrity-toggle">
                    <input
                      type="checkbox"
                      checked={settings[control.key]}
                      disabled={!settings.enabled || (settings.monitoringOnly && control.key === 'approvalsEnabled')}
                      onChange={(event) => setToggle(control.key, event.target.checked)}
                    />
                    <span aria-hidden />
                  </span>
                </label>
              )
            })}
          </div>
        </section>

        <aside className="integrity-settings-panel qr-policy-panel" aria-labelledby="qr-policy-title">
          <div className="qr-policy-icon"><QrCode size={22} /></div>
          <div>
            <h2 id="qr-policy-title">QR refresh interval</h2>
            <p>Controls how often every live attendance pass rotates. This remains active even when integrity protection is off.</p>
          </div>
          <Input
            label="Refresh every"
            name="qr-refresh-seconds"
            type="number"
            min={3}
            max={60}
            step={1}
            value={settings.qrRefreshIntervalSeconds}
            onChange={(event) => setSettings({
              ...settings,
              qrRefreshIntervalSeconds: Math.min(60, Math.max(3, Number(event.target.value) || 3)),
            })}
            hint="3–60 seconds. The current default is 5 seconds."
          />
          <div className="qr-policy-preview">
            <span>Current policy</span>
            <strong>{settings.qrRefreshIntervalSeconds}s</strong>
          </div>
        </aside>
      </div>

      <div className="integrity-settings-actions">
        <span>Changes apply to new attendance actions immediately.</span>
        <Button variant="primary" onClick={() => void save()} disabled={busy}>
          {busy ? 'Saving…' : 'Save integrity settings'}
        </Button>
      </div>
    </div>
  )
}
