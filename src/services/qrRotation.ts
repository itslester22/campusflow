import type { RotatingQrCredential } from '../../shared/rotatingQr'

export interface QrRotationState {
  qr: string | null
  credentialId: string
  intervalMs: number | null
  countdown: number
  progress: number
  refreshing: boolean
  error: string
}

export const EMPTY_QR_ROTATION: QrRotationState = {
  qr: null, credentialId: '', intervalMs: null, countdown: 0, progress: 0, refreshing: true, error: '',
}

type PreparedQr = { credential: RotatingQrCredential; qr: string }

// Prepare the following credential while the visible one counts down. The
// displayed timer belongs to that exact credential, rather than the PC clock.
export function startQrRotation(options: {
  issue: (afterWindow?: number, afterIntervalMs?: number) => Promise<RotatingQrCredential>
  render: (id: string) => Promise<string>
  retire?: (id: string) => Promise<void>
  publish: (state: QrRotationState) => void
  now?: () => number
}) {
  const now = options.now ?? (() => performance.now())
  let stopped = false
  let busy = false
  let active: PreparedQr | null = null
  let prepared: PreparedQr | null = null
  const retiring = new Set<string>()
  let serverAnchor = 0
  let localAnchor = now()
  let retryAt = 0
  let error = ''
  const serverTime = () => serverAnchor + now() - localAnchor

  const tick = () => {
    if (stopped) return
    const time = serverTime()
    if (prepared && prepared.credential.validFromMs <= time) {
      if (prepared.credential.refreshAtMs > time) active = prepared
      prepared = null
    }
    const remaining = active ? Math.max(0, active.credential.refreshAtMs - time) : 0
    const expired = active ? time >= active.credential.expiresAtMs : false
    options.publish({
      qr: active && !expired ? active.qr : null,
      credentialId: active && !expired ? active.credential.id : '',
      intervalMs: active?.credential.intervalMs ?? null,
      countdown: Math.ceil(remaining / 1_000),
      progress: active ? Math.min(100, remaining / active.credential.intervalMs * 100) : 0,
      refreshing: !active || remaining === 0,
      error,
    })
    if (!busy && !prepared && now() >= retryAt) void request()
  }

  const request = async () => {
    busy = true
    try {
      const credential = await options.issue(active?.credential.window, active?.credential.intervalMs)
      if (stopped) return
      serverAnchor = credential.serverNowMs
      localAnchor = now()
      if (options.retire && !retiring.has(credential.id)) {
        retiring.add(credential.id)
        // Allow an in-flight scanner to use the server's full grace period.
        // These short cleanup timers intentionally survive leaving this page.
        setTimeout(() => {
          retiring.delete(credential.id)
          void options.retire?.(credential.id).catch(() => undefined)
        }, Math.max(0, credential.expiresAtMs - serverTime()) + 1_000)
      }
      const qr = await options.render(credential.id)
      if (stopped) return
      if (credential.refreshAtMs <= serverTime()) {
        // Network latency can consume a window. Ask again without showing an
        // out-of-date image or resetting its countdown to the configured value.
        retryAt = now() + 100
      } else {
        prepared = { credential, qr }
        error = ''
      }
    } catch (cause) {
      if (!stopped) {
        error = cause instanceof Error ? cause.message : 'Could not prepare your attendance code.'
        retryAt = now() + 1_000
      }
    } finally {
      busy = false
      if (!stopped) tick()
    }
  }

  options.publish({ ...EMPTY_QR_ROTATION })
  void request()
  const timer = setInterval(tick, 100)
  return () => {
    stopped = true
    clearInterval(timer)
  }
}
