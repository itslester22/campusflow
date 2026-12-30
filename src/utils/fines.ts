import {
  ATTENDANCE_SESSION_LABELS,
  type AttendanceRecord,
  type AttendanceSessionKey,
  type EventItem,
} from '../types'

export type FineStatus = 'due' | 'waived' | 'paid'

export interface FineLine {
  recordId: string
  eventId: string
  eventTitle: string
  eventDate?: string
  session: AttendanceSessionKey
  sessionLabel: string
  amount: number
  currency: string
  status: FineStatus
  memberName?: string
  reason?: string | null
  waivedByName?: string | null
  paidByName?: string | null
  recordedByName?: string | null
}

export const recordSession = (r: AttendanceRecord): AttendanceSessionKey => r.session ?? 'am_in'

export function fineForSession(event: EventItem | undefined, session: AttendanceSessionKey): number {
  const cfg = event?.attendance
  if (!cfg?.enabled) return 0
  return cfg.fines[session] ?? 0
}

export function currencySymbol(currency?: string): string {
  switch ((currency ?? 'PHP').toUpperCase()) {
    case 'PHP':
      return '₱'
    case 'USD':
      return '$'
    case 'EUR':
      return '€'
    default:
      return (currency ?? 'PHP') + ' '
  }
}

export function money(amount: number, currency?: string): string {
  return `${currencySymbol(currency)}${amount.toLocaleString('en-US')}`
}

/** Fines come only from materialized ABSENT session records — those are
 *  created the moment an officer closes a session. */
export function buildFineLines(
  records: AttendanceRecord[],
  eventById: Map<string, EventItem>
): FineLine[] {
  const lines: FineLine[] = []
  for (const r of records) {
    if (r.status !== 'ABSENT') continue
    const event = eventById.get(r.eventId)
    const session = recordSession(r)
    const amount = fineForSession(event, session)
    const currency = event?.attendance?.currency ?? 'PHP'
    lines.push({
      recordId: r.id,
      eventId: r.eventId,
      eventTitle: r.eventTitle ?? event?.title ?? 'Event',
      eventDate: event?.date,
      session,
      sessionLabel: ATTENDANCE_SESSION_LABELS[session],
      amount,
      currency,
      status: r.paid ? 'paid' : r.waived ? 'waived' : 'due',
      reason: r.waiverReason ?? null,
      waivedByName: r.waivedByName ?? null,
      paidByName: r.paidByName ?? null,
      recordedByName: r.recordedByName ?? null,
    })
  }
  return lines.sort((a, b) => (a.eventDate ?? '').localeCompare(b.eventDate ?? ''))
}

export interface FineTotals {
  due: number
  waived: number
  paid: number
  dueCount: number
}

export function summarizeFines(lines: FineLine[]): FineTotals {
  const t: FineTotals = { due: 0, waived: 0, paid: 0, dueCount: 0 }
  for (const l of lines) {
    if (l.status === 'due') {
      t.due += l.amount
      t.dueCount += 1
    } else if (l.status === 'waived') {
      t.waived += l.amount
    } else {
      t.paid += l.amount
    }
  }
  return t
}

export function finesToCsv(lines: FineLine[]): string {
  const header = 'Member,Event,Date,Session,Fine,Status,Reason'
  const rows = lines.map((l) =>
    [
      l.memberName ?? '',
      l.eventTitle,
      l.eventDate ?? '',
      l.sessionLabel,
      `${l.currency} ${l.amount}`,
      l.status.toUpperCase(),
      (l.reason ?? '').replace(/,/g, ';'),
    ].join(',')
  )
  return [header, ...rows].join('\n')
}

/** Derive which sessions apply from the event schedule:
 *  a morning block gets AM in/out, anything reaching the afternoon gets PM in/out.
 *  7:00–19:00 → all four · 13:00–19:00 → PM pair only · 8:00–11:00 → AM pair only. */
export function inferSessionsFromTimes(
  startTime: string,
  endTime: string
): AttendanceSessionKey[] {
  const [sh, sm] = (startTime ?? '08:00').split(':').map(Number)
  const [eh, em] = (endTime ?? '17:00').split(':').map(Number)
  const startMin = (sh || 0) * 60 + (sm || 0)
  const endMin = (eh || 0) * 60 + (em || 0)
  const sessions: AttendanceSessionKey[] = []
  if (startMin < 12 * 60) sessions.push('am_in', 'am_out')
  if (startMin >= 12 * 60 || endMin > 12 * 60) sessions.push('pm_in', 'pm_out')
  return sessions
}

/** Sensible guidance defaults: time-in at the block start, final time-out at the end. */
export function inferGuidanceFromTimes(
  startTime: string,
  endTime: string
): Partial<Record<AttendanceSessionKey, string>> {
  const sessions = inferSessionsFromTimes(startTime, endTime)
  const g: Partial<Record<AttendanceSessionKey, string>> = {}
  if (sessions.includes('am_in')) g.am_in = startTime
  if (sessions.includes('pm_in') && !sessions.includes('am_in')) g.pm_in = startTime
  if (sessions.includes('pm_out')) g.pm_out = endTime
  else if (sessions.includes('am_out') && !sessions.includes('pm_out') && sessions.includes('pm_in')) g.am_out = endTime
  return g
}
