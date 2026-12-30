import { useEffect, useMemo, useState } from 'react'
import {
  BadgeCheck,
  CircleDollarSign,
  ClipboardCheck,
  Clock3,
} from 'lucide-react'
import { useAuth } from '../../providers/AuthProvider'
import { PageHeader } from '../../components/ui/Card'
import { Spinner, EmptyState } from '../../components/ui/Spinner'
import { Badge } from '../../components/ui/Badge'
import { Tabs } from '../../components/ui/Tabs'
import { listMyAttendance } from '../../services/attendance'
import type { AttendanceRecord, EventItem } from '../../types'
import { listEventsForUser } from '../../services/events'
import { buildFineLines, money, summarizeFines } from '../../utils/fines'
import { errorMessage, formatDateTime } from '../../utils/format'
import { useAttendanceLocationFollowups } from '../../hooks/useAttendanceLocationFollowups'

function statusBadge(r: AttendanceRecord) {
  if (r.publicStatus === 'PROCESSING' || r.publicStatus === 'ATTENDANCE_SUBMITTED' || r.status === 'PENDING') {
    return <Badge color="yellow">Processing</Badge>
  }
  if (r.publicStatus === 'ADDITIONAL_VERIFICATION_REQUIRED') {
    return <Badge color="blue">Processing</Badge>
  }
  return r.status === 'PRESENT' ? (
    <Badge color="green">Attendance recorded</Badge>
  ) : r.status === 'LATE' ? (
    <Badge color="yellow">Late</Badge>
  ) : (
    <Badge color="red">Absent</Badge>
  )
}

export function AttendancePage() {
  const { profile } = useAuth()
  const [tab, setTab] = useState('records')
  const [myRecords, setMyRecords] = useState<AttendanceRecord[] | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!profile) return
    listMyAttendance(profile.uid)
      .then(setMyRecords)
      .catch((err) => {
        setError(errorMessage(err))
        setMyRecords([])
      })
  }, [profile])

  useAttendanceLocationFollowups(profile, myRecords)

  const myStats = useMemo(() => {
    const list = myRecords ?? []
    const finalized = list.filter((record) =>
      record.status !== 'PENDING' &&
      record.publicStatus !== 'PROCESSING' &&
      record.publicStatus !== 'ATTENDANCE_SUBMITTED'
    )
    const present = finalized.filter((r) => r.status === 'PRESENT').length
    const absent = finalized.filter((r) => r.status === 'ABSENT').length
    const total = finalized.length
    const rate = total > 0 ? Math.round((present / total) * 100) : 0
    return { present, absent, total, rate }
  }, [myRecords])

  return (
    <div>
      <PageHeader title="Attendance" subtitle="Your attendance record, fines, and personal QR code." />

      {error && <div className="alert alert-error">{error}</div>}

      <Tabs
        tabs={[
          { id: 'records', label: 'My attendance' },
          { id: 'fines', label: 'My fines' },
        ]}
        active={tab}
        onChange={setTab}
      />

      {tab === 'fines' ? (
        <MyFines myRecords={myRecords} />
      ) : (
        <>
          <div className="summary-bar">
            <div>
              <div className="summary-big" style={{ color: 'var(--accent-strong)' }}>{myStats.rate}%</div>
              <div className="eyebrow">Attendance rate</div>
            </div>
            <div className="summary-sep" />
            <div>
              <div className="summary-big">{myStats.present}</div>
              <div className="eyebrow">Present</div>
            </div>
            <div className="summary-sep" />
            <div>
              <div className="summary-big">{myStats.absent}</div>
              <div className="eyebrow">Absent</div>
            </div>
          </div>

          <div className="section-head" style={{ margin: '4px 2px 8px' }}>
            <span className="section-head-title">Your record</span>
          </div>
          {myRecords === null ? (
            <Spinner label="Loading your attendance…" />
          ) : myRecords.length === 0 ? (
            <EmptyState
              icon={ClipboardCheck}
              title="No attendance records yet"
              subtitle="Have your QR code scanned at events to build your history."
            />
          ) : (
            <div className="list-surface">
              {myRecords.map((r) => (
                <div key={r.id} className="list-row">
                  <span
                    className={`list-row-icon ${r.publicStatus === 'PROCESSING' || r.status === 'PENDING' ? 'blue' : r.status === 'PRESENT' ? 'green' : 'red'}`}
                    aria-hidden
                  >
                    {r.publicStatus !== 'PROCESSING' && r.status === 'PRESENT' ? <BadgeCheck size={19} /> : <Clock3 size={19} />}
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="list-row-title">
                      {r.eventTitle ?? r.eventId}
                      {r.session && (
                        <span className="text-tertiary" style={{ fontWeight: 500 }}>
                          {' · '}
                          {r.session === 'am_in' || r.session === 'am_out' ? 'Morning' : 'Afternoon'}{' '}
                          {r.session.endsWith('_in') ? 'time-in' : 'time-out'}
                        </span>
                      )}
                    </div>
                    <div className="list-row-meta">
                      {r.publicStatus === 'PROCESSING' || r.status === 'PENDING'
                        ? `Submitted ${r.submittedAt ? formatDateTime(r.submittedAt) : 'recently'}`
                        : ((r.session?.endsWith('_out') ? r.checkedOutAt : r.checkedInAt) ?? r.recordedAt)
                          ? `Recorded ${formatDateTime(((r.session?.endsWith('_out') ? r.checkedOutAt : r.checkedInAt) ?? r.recordedAt)!)}`
                          : 'No attendance recorded'}
                    </div>
                  </div>
                  {statusBadge(r)}
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  )
}

// ---------- Member: My fines ----------

function MyFines({ myRecords }: { myRecords: AttendanceRecord[] | null }) {
  const { memberships, isSuperAdmin } = useAuth()
  const [events, setEvents] = useState<Map<string, EventItem> | null>(null)

  useEffect(() => {
    listEventsForUser({
      organizationIds: memberships.map((m) => m.organizationId),
      isSuperAdmin,
    })
      .then((list: EventItem[]) => setEvents(new Map(list.map((e) => [e.id, e]))))
      .catch(() => setEvents(new Map()))
  }, [memberships, isSuperAdmin])

  if (myRecords === null || events === null) return <Spinner label="Loading fines…" />

  const lines = buildFineLines(myRecords, events)
  const totals = summarizeFines(lines)

  if (lines.length === 0) {
    return (
      <EmptyState
        icon={CircleDollarSign}
        title="No fines on your record"
        subtitle="If you miss a scanned session of an event you registered for, the fine will show up here."
      />
    )
  }

  return (
    <>
      <div className="summary-bar">
        <div>
          <div className="summary-big" style={{ color: 'var(--danger)' }}>{money(totals.due)}</div>
          <div className="eyebrow">Outstanding ({totals.dueCount})</div>
        </div>
        <div className="summary-sep" />
        <div>
          <div className="summary-big">{money(totals.paid)}</div>
          <div className="eyebrow">Paid</div>
        </div>
        <div className="summary-sep" />
        <div>
          <div className="summary-big" style={{ color: 'var(--accent-strong)' }}>{money(totals.waived)}</div>
          <div className="eyebrow">Waived</div>
        </div>
      </div>

      <div className="list-surface">
        {lines.map((l) => (
          <div key={l.recordId} className="list-row">
            <span
              className={`list-row-icon ${l.status === 'due' ? 'red' : l.status === 'paid' ? 'blue' : 'green'}`}
              aria-hidden
            >
              <CircleDollarSign size={19} />
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="list-row-title">{l.eventTitle}</div>
              <div className="list-row-meta">
                {l.sessionLabel}
                {l.eventDate ? ` · ${l.eventDate}` : ''}
                {l.status === 'waived' && l.waivedByName ? ` · Waived by ${l.waivedByName}` : ''}
                {l.status === 'paid' && l.paidByName ? ` · Received by ${l.paidByName}` : ''}
                {l.status === 'due' ? ' · Settle with your organization treasurer' : ''}
              </div>
              {l.reason && <div className="list-row-meta">Reason: {l.reason}</div>}
            </div>
            <div style={{ textAlign: 'right' }}>
              <div className="stat-value" style={{ fontSize: 17 }}>{money(l.amount, l.currency)}</div>
              {l.status === 'due' ? (
                <Badge color="red">Due</Badge>
              ) : l.status === 'waived' ? (
                <Badge color="green">Waived</Badge>
              ) : (
                <Badge color="blue">Paid</Badge>
              )}
            </div>
          </div>
        ))}
      </div>
    </>
  )
}

