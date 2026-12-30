export interface RotatingQrCredential {
  id: string
  window: number
  intervalMs: number
  validFromMs: number
  refreshAtMs: number
  expiresAtMs: number
  serverNowMs: number
}
