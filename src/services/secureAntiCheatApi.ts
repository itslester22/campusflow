import { auth } from '../lib/firebase/client'

interface ApiEnvelope<T> {
  ok: boolean
  result?: T
  error?: string
}

const stableKey = (parts: Array<string | number | null | undefined>) => parts
  .filter((part) => part !== null && part !== undefined && String(part).length > 0)
  .map((part) => String(part).replace(/[^a-zA-Z0-9:_-]/g, '-'))
  .join(':')
  .slice(0, 500)

export async function callAntiCheatApi<T>(
  action: string,
  payload: Record<string, unknown>,
  idempotencyParts: Array<string | number | null | undefined>
): Promise<T> {
  const user = auth.currentUser
  if (!user) throw new Error('Sign in again to continue.')
  const token = await user.getIdToken()
  const idempotencyKey = stableKey([action, ...idempotencyParts])
  if (idempotencyKey.length < 8) throw new Error('Could not create a secure request identifier.')
  const response = await fetch('/api/anti-cheat', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'X-Idempotency-Key': idempotencyKey,
    },
    body: JSON.stringify({ action, payload }),
  })
  const data = await response.json().catch(() => null) as ApiEnvelope<T> | null
  if (!response.ok || !data?.ok) throw new Error(data?.error || 'Attendance request failed.')
  return data.result as T
}
