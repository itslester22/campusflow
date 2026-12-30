import { Timestamp } from 'firebase/firestore'

/** Firestore Timestamp or ISO date string. */
export type DateLike = { toDate: () => Date } | string | Date | null | undefined

function asDate(ts: DateLike): Date | null {
  if (!ts) return null
  if (ts instanceof Date) return ts;
  if (typeof ts === 'string') {
    const d = new Date(ts)
    return Number.isNaN(d.getTime()) ? null : d
  }
  try {
    return ts.toDate()
  } catch {
    return null
  }
}

export function formatDateTime(ts?: DateLike): string {
  const d = asDate(ts)
  if (!d) return '—'
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

export function formatDate(ts?: DateLike): string {
  const d = asDate(ts)
  if (!d) return '—'
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

export function formatDateString(dateStr?: string | null): string {
  if (!dateStr) return '—'
  const [y, m, d] = dateStr.split('-').map(Number)
  if (!y || !m || !d) return dateStr
  return new Date(y, m - 1, d).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

export function formatTime12h(time?: string | null): string {
  if (!time) return ''
  const [h, m] = time.split(':').map(Number)
  if (Number.isNaN(h)) return time
  const period = h >= 12 ? 'PM' : 'AM'
  const hour = h % 12 === 0 ? 12 : h % 12
  return `${hour}:${String(m ?? 0).padStart(2, '0')} ${period}`
}

export function toDate(ts?: DateLike): Date | null {
  return asDate(ts)
}

export function nowTimestamp(): Timestamp {
  return Timestamp.now()
}

export function todayISO(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function timeAgo(ts?: DateLike): string {
  const d = asDate(ts)
  if (!d) return ''
  const diff = Date.now() - d.getTime()
  const mins = Math.floor(diff / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  if (days < 7) return `${days}d ago`
  return formatDate(d)
}

export function initials(name?: string | null): string {
  if (!name) return '?'
  return name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('')
}

export function errorMessage(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err) {
    const code = String((err as { code: unknown }).code)
    if (code === 'permission-denied') return 'You do not have permission to perform this action.'
    if (code === 'unavailable') return 'Network error — please check your connection and try again.'
    if (code === 'failed-precondition') return 'This operation requires an index — please try again shortly.'
  }
  if (err instanceof Error) {
    if (err.message.includes('auth/invalid-credential')) return 'Invalid email or password.'
    if (err.message.includes('auth/user-disabled')) return 'This account has been disabled.'
    if (err.message.includes('auth/email-already-in-use')) return 'An account with this email already exists.'
    if (err.message.includes('auth/weak-password')) return 'Password should be at least 6 characters.'
    if (err.message.includes('auth/invalid-email')) return 'Please enter a valid email address.'
    if (err.message.includes('auth/too-many-requests')) return 'Too many attempts. Please try again later.'
    return err.message.replace('Firebase: ', '')
  }
  return 'Something went wrong. Please try again.'
}
