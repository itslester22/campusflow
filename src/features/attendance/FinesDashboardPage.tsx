import { useEffect, useMemo, useState } from 'react'
import { Download, Search, CircleDollarSign } from 'lucide-react'
import { useAuth } from '../../providers/AuthProvider'
import { useToast } from '../../providers/ToastProvider'
import { useConfirm } from '../../providers/ConfirmProvider'
import { PageHeader } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { Spinner, EmptyState } from '../../components/ui/Spinner'
import { Badge } from '../../components/ui/Badge'
import { listAttendanceByOrg } from '../../services/attendance'
import {
  unwaiveFine,
  waiveFine,
  markFinePaid,
  unmarkFinePaid,
} from '../../services/attendanceSessions'
import { listEventsForUser } from '../../services/events'
import { hasPermission } from '../../utils/permissions'
import {
  buildFineLines,
  finesToCsv,
  money,
  summarizeFines,
  type FineLine,
} from '../../utils/fines'
import { errorMessage } from '../../utils/format'
import type { EventItem } from '../../types'

export function FinesDashboardPage() {
  const { profile, memberships, isSuperAdmin, activeOrgId } = useAuth()
  const toast = useToast()
  const confirm = useConfirm()
  const [records, setRecords] = useState<Record<string, unknown>[] | null>(null)
  const [events, setEvents] = useState<Map<string, EventItem> | null>(null)
  const [search, setSearch] = useState('')
  const [expanded, setExpanded] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const canManage = isSuperAdmin || (activeOrgId ? hasPermission(memberships, false, activeOrgId, 'manageAttendance') : false)

  useEffect(() => {
    if (!activeOrgId) return
    const run = async () => {
      try {
        setLoading(true)
        const [recs, evts] = await Promise.all([
          listAttendanceByOrg(activeOrgId),
          listEventsForUser({ organizationIds: [activeOrgId], isSuperAdmin }),
        ])
        setRecords(recs as unknown as Record<string, unknown>[])
        setEvents(new Map(evts.map((e: EventItem) => [e.id, e])))
      } catch (err) {
        toast.error(errorMessage(err))
        setRecords([])
      } finally {
        setLoading(false)
      }
    }
    run()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeOrgId, isSuperAdmin])

  const lines: FineLine[] = useMemo(() => {
    if (!records || !events) return []
    const typed = records as never as import('../../types').AttendanceRecord[]
    return buildFineLines(typed, events).map((l) => ({
      ...l,
      memberName:
        (records as unknown as import('../../types').AttendanceRecord[]).find((r) => r.id === l.recordId)
          ?.displayName ?? 'Member',
    }))
  }, [records, events])

  const byMember = useMemo(() => {
    const map = new Map<string, FineLine[]>()
    for (const l of lines) {
      const list = map.get(l.memberName ?? 'Member') ?? []
      list.push(l)
      map.set(l.memberName ?? 'Member', list)
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  }, [lines])

  const orgTotals = useMemo(() => summarizeFines(lines), [lines])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return byMember
    return byMember.filter(([name]) => name.toLowerCase().includes(q))
  }, [byMember, search])

  const reload = async () => {
    if (!activeOrgId) return
    try {
      const recs = await listAttendanceByOrg(activeOrgId)
      setRecords(recs as unknown as Record<string, unknown>[])
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }

  const handleWaive = async (line: FineLine, record: import('../../types').AttendanceRecord) => {
    const ok = await confirm({
      title: 'Waive this fine?',
      message: `${line.memberName} will no longer owe ${money(line.amount, line.currency)} for ${line.eventTitle} (${line.sessionLabel}). They will be notified.`,
      confirmLabel: 'Waive fine',
      tone: 'warning',
      icon: 'alert',
    })
    if (!ok || !profile) return
    try {
      await waiveFine(record, `Waived by ${profile.displayName}`, profile)
      toast.success('Fine waived.')
      await reload()
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }

  const downloadCsv = () => {
    const blob = new Blob([finesToCsv(lines)], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `fines-${activeOrgId ?? 'org'}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  if (!canManage)
    return (
      <EmptyState
        icon={CircleDollarSign}
        title="No access"
        subtitle="You need the manage attendance permission to view the fines dashboard."
      />
    )

  return (
    <div>
      <PageHeader
        title="Fines"
        subtitle="Every missed session per member, with waivers and payments."
        actions={
          <Button variant="secondary" onClick={downloadCsv} disabled={lines.length === 0}>
            <Download size={16} /> Export CSV
          </Button>
        }
      />

      {loading ? (
        <Spinner label="Loading fines…" />
      ) : lines.length === 0 ? (
        <EmptyState
          icon={CircleDollarSign}
          title="No fines yet"
          subtitle="Fines appear here when a session with a fine amount is closed and members were not scanned."
        />
      ) : (
        <>
          <div className="summary-bar">
            <div>
              <div className="summary-big" style={{ color: 'var(--danger)' }}>{money(orgTotals.due)}</div>
              <div className="eyebrow">Outstanding ({orgTotals.dueCount})</div>
            </div>
            <div className="summary-sep" />
            <div>
              <div className="summary-big">{money(orgTotals.paid)}</div>
              <div className="eyebrow">Collected</div>
            </div>
            <div className="summary-sep" />
            <div>
              <div className="summary-big" style={{ color: 'var(--accent-strong)' }}>{money(orgTotals.waived)}</div>
              <div className="eyebrow">Waived</div>
            </div>
          </div>

          <div className="filter-bar">
            <input
              className="input grow"
              placeholder="Search members…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search members"
            />
          </div>

          <div className="list-surface">
            {filtered.map(([memberName, memberLines]) => {
              const t = summarizeFines(memberLines)
              const isOpen = expanded === memberName
              const typedLines = memberLines
              const findRecord = (l: FineLine) =>
                (records as unknown as import('../../types').AttendanceRecord[]).find((r) => r.id === l.recordId)
              return (
                <div key={memberName}>
                  <button
                    className="list-row"
                    style={{ cursor: 'pointer', fontFamily: 'inherit', width: '100%' }}
                    onClick={() => setExpanded(isOpen ? null : memberName)}
                    aria-expanded={isOpen}
                  >
                    <span className="list-row-icon purple" aria-hidden>
                      <CircleDollarSign size={19} />
                    </span>
                    <span style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
                      <span className="list-row-title" style={{ display: 'block' }}>{memberName}</span>
                      <span className="list-row-meta" style={{ display: 'block' }}>
                        {memberLines.filter((l) => l.status === 'due').length} outstanding ·{' '}
                        {memberLines.filter((l) => l.status === 'waived').length} waived ·{' '}
                        {memberLines.filter((l) => l.status === 'paid').length} paid
                      </span>
                    </span>
                    <span style={{ textAlign: 'right' }}>
                      <span className="stat-value" style={{ fontSize: 17, display: 'block', color: t.due > 0 ? 'var(--danger)' : 'var(--text)' }}>
                        {money(t.due)}
                      </span>
                      <span className="eyebrow">due</span>
                    </span>
                  </button>

                  {isOpen && (
                    <div style={{ padding: '0 14px 14px' }}>
                      {typedLines.map((typedLine) => {
                        const l = typedLine
                        const record = findRecord(l)
                        return (
                          <div
                            key={l.recordId}
                            className="list-row"
                            style={{ background: 'var(--bg-subtle)', borderRadius: 10, marginBottom: 8, padding: '11px 14px' }}
                          >
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div className="list-row-title" style={{ fontSize: 13.5 }}>
                                {l.eventTitle} · {l.sessionLabel}
                              </div>
                              <div className="list-row-meta">
                                {l.eventDate ?? ''}
                                {l.reason ? ` · Waived: ${l.reason}` : ''}
                                {l.status === 'paid' && l.paidByName ? ` · Received by ${l.paidByName}` : ''}
                              </div>
                            </div>
                            <div className="row" style={{ gap: 6 }}>
                              <span className="text-strong text-sm">{money(l.amount, l.currency)}</span>
                              {l.status === 'due' ? (
                                <Badge color="red">Due</Badge>
                              ) : l.status === 'waived' ? (
                                <Badge color="green">Waived</Badge>
                              ) : (
                                <Badge color="blue">Paid</Badge>
                              )}
                              {record && profile && (
                                <>
                                  {l.status === 'due' && (
                                    <>
                                      <Button size="sm" variant="ghost" onClick={() => handleWaive(typedLine, record)}>
                                        Waive
                                      </Button>
                                      <Button size="sm" variant="ghost" onClick={() => markFinePaid(record, profile).then(reload).catch((e) => toast.error(errorMessage(e)))}>
                                        Mark paid
                                      </Button>
                                    </>
                                  )}
                                  {l.status === 'waived' && (
                                    <Button size="sm" variant="ghost" onClick={() => unwaiveFine(record).then(reload).catch((e) => toast.error(errorMessage(e)))}>
                                      Unwaive
                                    </Button>
                                  )}
                                  {l.status === 'paid' && (
                                    <Button size="sm" variant="ghost" onClick={() => unmarkFinePaid(record).then(reload).catch((e) => toast.error(errorMessage(e)))}>
                                      Unmark paid
                                    </Button>
                                  )}
                                </>
                              )}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
          {filtered.length === 0 && (
            <p className="text-tertiary text-sm" style={{ padding: '12px 2px' }}>
              <Search size={13} style={{ verticalAlign: -2 }} /> No member matches “{search.trim()}”.
            </p>
          )}
        </>
      )}
    </div>
  )
}
