import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startQrRotation, type QrRotationState } from '../src/services/qrRotation'
import type { RotatingQrCredential } from '../shared/rotatingQr'

const credential = (window: number, serverNowMs = Date.now()): RotatingQrCredential => ({
  id: `code-${window}`, window, intervalMs: 3_000, validFromMs: window * 3_000,
  refreshAtMs: (window + 1) * 3_000, expiresAtMs: (window + 1) * 3_000 + 5_500, serverNowMs,
})

describe('server-timed QR rotation', () => {
  let stop: (() => void) | undefined
  let state: QrRotationState
  const publish = (value: QrRotationState) => { state = value }
  const render = async (id: string) => `image:${id}`
  const now = () => Date.now()

  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(30_000) })
  afterEach(() => { stop?.(); vi.useRealTimers() })

  it('starts immediately with no five-second fallback and rotates a prepared code at its boundary', async () => {
    const issue = vi.fn(async (after?: number) => credential(after === undefined ? 10 : after + 1))
    stop = startQrRotation({ issue, render, publish, now })
    expect(issue).toHaveBeenCalledWith(undefined, undefined)
    expect(state!.intervalMs).toBeNull()
    await vi.advanceTimersByTimeAsync(0)
    expect(state!).toMatchObject({ qr: 'image:code-10', countdown: 3, intervalMs: 3_000 })
    expect(issue).toHaveBeenLastCalledWith(10, 3_000)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(state!).toMatchObject({ credentialId: 'code-10', countdown: 1 })
    await vi.advanceTimersByTimeAsync(1_000)
    expect(state!).toMatchObject({ credentialId: 'code-11', countdown: 3, refreshing: false })
    expect(issue).toHaveBeenLastCalledWith(11, 3_000)
  })

  it('does not reset the countdown while a delayed replacement is still on its way', async () => {
    let finish!: (value: RotatingQrCredential) => void
    const issue = vi.fn().mockResolvedValueOnce(credential(10))
      .mockImplementation(() => new Promise<RotatingQrCredential>((resolve) => { finish = resolve }))
    stop = startQrRotation({ issue, render, publish, now })
    await vi.advanceTimersByTimeAsync(3_500)
    expect(state!).toMatchObject({ credentialId: 'code-10', countdown: 0, progress: 0, refreshing: true })
    finish(credential(11))
    await vi.advanceTimersByTimeAsync(0)
    expect(state!).toMatchObject({ credentialId: 'code-11', countdown: 3, refreshing: false })
    await vi.advanceTimersByTimeAsync(500)
    expect(state!.countdown).toBe(2)
  })

  it('uses server time rather than the device wall clock', async () => {
    const issue = vi.fn(async (after?: number) => credential(after === undefined ? 10 : after + 1, Date.now() - 9_000))
    vi.setSystemTime(39_000)
    stop = startQrRotation({ issue, render, publish, now })
    await vi.advanceTimersByTimeAsync(0)
    expect(state!.countdown).toBe(3)
    await vi.advanceTimersByTimeAsync(3_000)
    expect(state!.credentialId).toBe('code-11')
  })

  it('hides expired codes and retries failures without resetting to a fictitious interval', async () => {
    const issue = vi.fn().mockResolvedValueOnce(credential(10)).mockRejectedValue(new Error('Network unavailable'))
    stop = startQrRotation({ issue, render, publish, now })
    await vi.advanceTimersByTimeAsync(8_600)
    expect(state!).toMatchObject({ qr: null, credentialId: '', countdown: 0, refreshing: true, error: 'Network unavailable' })
    expect(issue.mock.calls.length).toBeLessThanOrEqual(11)
  })

  it('does not publish results after the page is closed', async () => {
    let finish!: (value: RotatingQrCredential) => void
    const issue = () => new Promise<RotatingQrCredential>((resolve) => { finish = resolve })
    const output = vi.fn(publish)
    stop = startQrRotation({ issue, render, publish: output, now })
    stop()
    finish(credential(10))
    await vi.advanceTimersByTimeAsync(1_000)
    expect(output).toHaveBeenCalledTimes(1)
  })

  it('waits for the server expiry and grace period before retiring a credential', async () => {
    const issue = vi.fn(async (after?: number) => credential(after === undefined ? 10 : after + 1))
    const retire = vi.fn(async () => undefined)
    stop = startQrRotation({ issue, render, retire, publish, now })
    await vi.advanceTimersByTimeAsync(8_500)
    expect(retire).not.toHaveBeenCalledWith('code-10')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(retire).toHaveBeenCalledWith('code-10')
  })

  it('adopts a changed server policy without waiting for an old window number', async () => {
    const next: RotatingQrCredential = {
      id: 'new-policy', window: 3, intervalMs: 10_000, validFromMs: 30_000,
      refreshAtMs: 40_000, expiresAtMs: 45_500, serverNowMs: 30_000,
    }
    const issue = vi.fn().mockResolvedValueOnce(credential(10)).mockResolvedValueOnce(next)
      .mockImplementation(() => new Promise<RotatingQrCredential>(() => undefined))
    stop = startQrRotation({ issue, render, publish, now })
    await vi.advanceTimersByTimeAsync(0)
    expect(state!).toMatchObject({ credentialId: 'new-policy', intervalMs: 10_000, countdown: 10 })
    expect(issue).toHaveBeenLastCalledWith(3, 10_000)
  })
})
