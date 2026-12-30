import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Activity,
  BadgeAlert,
  CheckCircle2,
  Clock3,
  Fingerprint,
  GitBranch,
  MapPin,
  Network,
  Search,
  ShieldAlert,
  ShieldCheck,
  UserRoundCheck,
  UsersRound,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { PageHeader } from '../../components/ui/Card'
import { Tabs } from '../../components/ui/Tabs'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { EmptyState, Spinner } from '../../components/ui/Spinner'
import { useAuth } from '../../providers/AuthProvider'
import { useToast } from '../../providers/ToastProvider'
import {
  approveAttendanceVerification,
  listAllAttendanceVerifications,
  listAntiCheatCases,
  listAntiCheatRelationships,
  listAttendanceAuditEvents,
  listAttendanceLocationChecks,
  listIntegrityVotes,
  getAntiCheatCaseContext,
  rejectAttendanceVerification,
  resolveAntiCheatCase,
  superAdminAttendanceAction,
} from '../../services/antiCheat'
import type { AntiCheatCaseContext } from '../../services/antiCheat'
import { Avatar } from '../../components/ui/Avatar'
import { getAntiCheatSettings } from '../../services/systemIntegrity'
import { errorMessage, formatDateTime } from '../../utils/format'
import { useUserDirectory, type UserDirectory } from '../../hooks/useUserDirectory'
import { currentIdentity } from '../../utils/userIdentity'
import type {
  AntiCheatCase,
  AntiCheatSettings,
  AntiCheatCaseStatus,
  AntiCheatRelationshipEdge,
  AttendanceAuditEvent,
  AttendanceLocationCheck,
  AttendanceVerification,
  IntegrityVote,
} from '../../types'

type Section = 'overview' | 'identity' | 'collusion' | 'evasion' | 'patterns' | 'integrity' | 'cases' | 'audit'
export type AntiCheatArea = 'overview' | 'signals' | 'presence' | 'reviews' | 'audit'
type CaseAction =
  | { kind: 'status'; value: AntiCheatCaseStatus; label: string }
  | { kind: 'attendance'; value: 'APPROVE' | 'REJECT' | 'REVOKE' | 'FORCE_PRESENT' | 'FORCE_TIME_IN' | 'FORCE_TIME_OUT'; label: string }

const RISK_ORDER = { CRITICAL: 5, HIGH: 4, SUSPICIOUS: 3, WATCH: 2, NORMAL: 1 }

const AREA_CONFIG: Record<AntiCheatArea, {
  title: string
  subtitle: string
  sections: Array<{ id: Section; label: string }>
}> = {
  overview: {
    title: 'Integrity command center',
    subtitle: 'Prioritize attendance investigations without exposing detector logic outside Super Admin.',
    sections: [{ id: 'overview', label: 'Overview' }],
  },
  signals: {
    title: 'Identity & networks',
    subtitle: 'Review account/device conflicts and repeated behavioral relationships.',
    sections: [
      { id: 'identity', label: 'Device & identity' },
      { id: 'collusion', label: 'Collusion networks' },
    ],
  },
  presence: {
    title: 'Presence & patterns',
    subtitle: 'Investigate location follow-ups, venue movement, scanner presence, and attendance behavior.',
    sections: [
      { id: 'evasion', label: 'Presence & evasion' },
      { id: 'patterns', label: 'Attendance patterns' },
    ],
  },
  reviews: {
    title: 'Reviews & cases',
    subtitle: 'Resolve approval queues and investigate evidence-ranked cases in one review workspace.',
    sections: [
      { id: 'integrity', label: 'Approvals & responses' },
      { id: 'cases', label: 'Investigation cases' },
    ],
  },
  audit: {
    title: 'Integrity audit trail',
    subtitle: 'Read the immutable history of attendance decisions, overrides, and case actions.',
    sections: [{ id: 'audit', label: 'Audit log' }],
  },
}

const riskBadge = (level: AntiCheatCase['riskLevel']) => {
  if (level === 'CRITICAL' || level === 'HIGH') return <Badge color="red">{level}</Badge>
  if (level === 'SUSPICIOUS') return <Badge color="yellow">Suspicious</Badge>
  if (level === 'WATCH') return <Badge color="blue">Watch</Badge>
  return <Badge color="green">Normal</Badge>
}

const timestamp = (value: { toDate: () => Date } | null | undefined) => value ? formatDateTime(value as never) : '—'

export function SuperAdminAntiCheatPage({ area = 'overview' }: { area?: AntiCheatArea }) {
  const { profile } = useAuth()
  const toast = useToast()
  const areaConfig = AREA_CONFIG[area]
  const [section, setSection] = useState<Section>(areaConfig.sections[0]!.id)
  const [cases, setCases] = useState<AntiCheatCase[] | null>(null)
  const [audits, setAudits] = useState<AttendanceAuditEvent[]>([])
  const [relationships, setRelationships] = useState<AntiCheatRelationshipEdge[]>([])
  const [locationChecks, setLocationChecks] = useState<AttendanceLocationCheck[]>([])
  const [verifications, setVerifications] = useState<AttendanceVerification[]>([])
  const [votes, setVotes] = useState<IntegrityVote[]>([])
  const [settings, setSettings] = useState<AntiCheatSettings | null>(null)
  const [selectedCase, setSelectedCase] = useState<AntiCheatCase | null>(null)
  const [search, setSearch] = useState('')
  const [action, setAction] = useState<CaseAction | null>(null)
  const [actionNote, setActionNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [verificationAction, setVerificationAction] = useState<{
    item: AttendanceVerification
    kind: 'approve' | 'reject'
  } | null>(null)
  const [verificationNote, setVerificationNote] = useState('')
  const [verificationBusy, setVerificationBusy] = useState(false)
  const userDirectory = useUserDirectory([
    ...(cases ?? []).flatMap((item) => [item.subjectKind === 'MEMBER' || item.subjectKind === 'OFFICER' ? item.subjectId : null, ...item.relatedUserIds]),
    ...relationships.flatMap((edge) => [edge.fromKind === 'DEVICE' ? null : edge.fromId, edge.toKind === 'DEVICE' ? null : edge.toId]),
    ...locationChecks.flatMap((check) => [check.userId, check.scannerId]),
    ...verifications.flatMap((verification) => [verification.subjectId, verification.createdBy, ...verification.approvers.map((approver) => approver.userId)]),
    ...votes.flatMap((vote) => [vote.targetOfficerId, vote.voterId]),
  ])

  const load = async () => {
    try {
      const [caseRows, auditRows, edgeRows, locationRows, verificationRows, voteRows, currentSettings] = await Promise.all([
        listAntiCheatCases(),
        listAttendanceAuditEvents(),
        listAntiCheatRelationships(),
        listAttendanceLocationChecks(),
        listAllAttendanceVerifications(),
        listIntegrityVotes(),
        getAntiCheatSettings(),
      ])
      setCases(caseRows)
      setAudits(auditRows)
      setRelationships(edgeRows)
      setLocationChecks(locationRows)
      setVerifications(verificationRows)
      setVotes(voteRows)
      setSettings(currentSettings)
      if (selectedCase) setSelectedCase(caseRows.find((item) => item.id === selectedCase.id) ?? null)
    } catch (error) {
      toast.error(errorMessage(error))
      setCases([])
    }
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    setSection(areaConfig.sections[0]!.id)
  }, [areaConfig])

  const filteredCases = useMemo(() => {
    const needle = search.trim().toLowerCase()
    return [...(cases ?? [])]
      .filter((item) => !needle || [item.subjectName, item.headline, item.summary, item.eventTitle].some((value) => value?.toLowerCase().includes(needle)))
      .sort((a, b) => RISK_ORDER[b.riskLevel] - RISK_ORDER[a.riskLevel] || (b.updatedAt?.seconds ?? 0) - (a.updatedAt?.seconds ?? 0))
  }, [cases, search])

  const openCases = (cases ?? []).filter((item) => item.status === 'OPEN' || item.status === 'UNDER_REVIEW')
  const stats = {
    people: new Set(openCases.filter((item) => item.subjectKind !== 'DEVICE').map((item) => item.subjectId)).size,
    officers: new Set(openCases.filter((item) => item.subjectKind === 'OFFICER').map((item) => item.subjectId)).size,
    high: openCases.filter((item) => item.riskLevel === 'HIGH').length,
    critical: openCases.filter((item) => item.riskLevel === 'CRITICAL').length,
    reviews: verifications.filter((item) => item.internalStatus.startsWith('PENDING_')).length,
  }

  const runAction = async () => {
    if (!selectedCase || !profile || !action) return
    setBusy(true)
    try {
      if (action.kind === 'status') {
        await resolveAntiCheatCase(selectedCase, profile, action.value, actionNote)
      } else {
        await superAdminAttendanceAction({ item: selectedCase, actor: profile, action: action.value, reason: actionNote })
      }
      toast.success(`${action.label} recorded in the immutable attendance audit.`)
      setAction(null)
      setActionNote('')
      await load()
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const runVerificationAction = async () => {
    if (!verificationAction || !profile) return
    setVerificationBusy(true)
    try {
      if (verificationAction.kind === 'approve') {
        const completed = await approveAttendanceVerification(verificationAction.item, profile, undefined, null)
        toast.success(completed ? 'Attendance approved and recorded.' : 'Super Admin approval recorded.')
      } else {
        await rejectAttendanceVerification(verificationAction.item, profile, verificationNote.trim())
        toast.success('Attendance verification rejected.')
      }
      setVerificationAction(null)
      setVerificationNote('')
      await load()
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setVerificationBusy(false)
    }
  }

  if (cases === null) return <Spinner label="Loading anti-cheat evidence…" />

  const monitoringOnly = Boolean(settings?.enabled && settings.monitoringOnly)
  const approvalsEnabled = Boolean(settings?.enabled && settings.approvalsEnabled && !monitoringOnly)

  return (
    <div className="anti-cheat-page">
      <PageHeader
        title={areaConfig.title}
        subtitle={areaConfig.subtitle}
        actions={<Button variant="secondary" onClick={() => void load()}><Activity size={15} /> Refresh evidence</Button>}
      />

      <div className="anti-cheat-classification" role="note">
        <ShieldCheck size={17} />
        <span>Restricted to Super Admin. Risk classifications and detector logic never appear in member or officer-facing attendance screens.</span>
      </div>
      {monitoringOnly && <div className="alert" role="note">Monitoring only: evidence and case decisions are retained without approval holds or changes to attendance.</div>}

      {areaConfig.sections.length > 1 && (
        <Tabs
          tabs={areaConfig.sections}
          active={section}
          onChange={(value) => setSection(value as Section)}
        />
      )}

      {section === 'overview' && (
        <Overview
          stats={stats}
          cases={filteredCases.slice(0, 8)}
          audits={audits.slice(0, 8)}
          relationships={relationships.length}
          locationChecks={locationChecks.length}
          userDirectory={userDirectory}
          onOpen={setSelectedCase}
        />
      )}
      {section === 'identity' && (
        <CaseCategory
          title="Device & identity"
          description="Account switching and scanner/member installation conflicts. Device identity is random and privacy-conscious; IP location is never used."
          icon={Fingerprint}
          cases={filteredCases.filter((item) => item.evidence.some((signal) => ['MULTI_ACCOUNT_DEVICE', 'SAME_DEVICE_SCANNER_SUBJECT'].includes(signal.type)))}
          userDirectory={userDirectory}
          onOpen={setSelectedCase}
        />
      )}
      {section === 'collusion' && (
        <CollusionView relationships={relationships} cases={filteredCases} userDirectory={userDirectory} onOpen={setSelectedCase} />
      )}
      {section === 'evasion' && (
        <EvasionView checks={locationChecks} cases={filteredCases} userDirectory={userDirectory} onOpen={setSelectedCase} />
      )}
      {section === 'patterns' && (
        <CaseCategory
          title="Attendance patterns"
          description="Method transitions, repeated scanner relationships, unusual timing, and ID/manual attendance patterns."
          icon={GitBranch}
          cases={filteredCases.filter((item) => item.evidence.some((signal) => ['METHOD_SWITCH', 'UNUSUAL_TIMING', 'RELATIONSHIP_CONCENTRATION', 'ID_ATTENDANCE', 'MANUAL_ATTENDANCE'].includes(signal.type)))}
          userDirectory={userDirectory}
          onOpen={setSelectedCase}
        />
      )}
      {section === 'integrity' && (
        <IntegrityView
          verifications={verifications}
          votes={votes}
          userDirectory={userDirectory}
          busy={verificationBusy || !approvalsEnabled}
          onAction={(item, kind) => {
            setVerificationAction({ item, kind })
            setVerificationNote('')
          }}
        />
      )}
      {section === 'cases' && (
        <section>
          <div className="anti-cheat-search">
            <Search size={16} aria-hidden />
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search subject, event, or finding" aria-label="Search anti-cheat cases" />
          </div>
          <CaseList cases={filteredCases} userDirectory={userDirectory} onOpen={setSelectedCase} />
        </section>
      )}
      {section === 'audit' && <AuditTimeline events={audits} />}

      <CaseDetail
        item={selectedCase}
        events={audits.filter((event) => event.attendanceId === selectedCase?.attendanceId)}
        relationships={relationships.filter((edge) => selectedCase?.relatedUserIds.includes(edge.fromId) || selectedCase?.relatedUserIds.includes(edge.toId))}
        userDirectory={userDirectory}
        attendanceOverridesEnabled={Boolean(settings) && !monitoringOnly}
        onClose={() => setSelectedCase(null)}
        onAction={(next) => { setAction(next); setActionNote('') }}
      />

      <Modal
        open={Boolean(action)}
        onClose={() => setAction(null)}
        title={action?.label ?? 'Case action'}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setAction(null)} disabled={busy}>Cancel</Button>
            <Button variant={action?.kind === 'attendance' && ['REJECT', 'REVOKE'].includes(action.value) ? 'danger' : 'primary'} onClick={() => void runAction()} disabled={busy || (action?.kind === 'attendance' && !actionNote.trim())}>
              {busy ? 'Recording…' : action?.label}
            </Button>
          </>
        }
      >
        <label className="field">
          <span className="label">Investigation note</span>
          <textarea className="textarea" rows={4} value={actionNote} onChange={(event) => setActionNote(event.target.value)} placeholder="Record the evidence considered and reason for this action" />
        </label>
        <p className="text-xs text-tertiary">This action is permanent in the attendance audit trail.</p>
      </Modal>

      <Modal
        open={Boolean(verificationAction)}
        onClose={() => setVerificationAction(null)}
        title={verificationAction?.kind === 'reject' ? 'Reject attendance verification' : 'Approve attendance verification'}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setVerificationAction(null)} disabled={verificationBusy}>Cancel</Button>
            <Button
              variant={verificationAction?.kind === 'reject' ? 'danger' : 'primary'}
              onClick={() => void runVerificationAction()}
              disabled={verificationBusy || (verificationAction?.kind === 'reject' && !verificationNote.trim())}
            >
              {verificationBusy ? 'Recording…' : verificationAction?.kind === 'reject' ? 'Reject attendance' : 'Approve attendance'}
            </Button>
          </>
        }
      >
        <p>
          {verificationAction?.kind === 'reject'
            ? `Reject the pending attendance for ${verificationAction.item.subjectName}?`
            : `Use Super Admin authority to approve the pending attendance for ${verificationAction?.item.subjectName ?? 'this member'}?`}
        </p>
        {verificationAction?.kind === 'reject' && (
          <label className="field mt-16">
            <span className="label">Reason</span>
            <textarea
              className="textarea"
              rows={4}
              value={verificationNote}
              onChange={(event) => setVerificationNote(event.target.value)}
              placeholder="Explain why this verification is being rejected"
            />
          </label>
        )}
        <p className="text-xs text-tertiary mt-16">The decision is written to the immutable attendance audit trail.</p>
      </Modal>
    </div>
  )
}

function Overview({ stats, cases, audits, relationships, locationChecks, userDirectory, onOpen }: {
  stats: { people: number; officers: number; high: number; critical: number; reviews: number }
  cases: AntiCheatCase[]
  audits: AttendanceAuditEvent[]
  relationships: number
  locationChecks: number
  userDirectory: UserDirectory
  onOpen: (item: AntiCheatCase) => void
}) {
  return (
    <div className="anti-cheat-overview">
      <div className="integrity-summary" aria-label="Anti-cheat overview">
        {([
          ['Flagged people', stats.people, UsersRound],
          ['Flagged officers', stats.officers, UserRoundCheck],
          ['High risk', stats.high, BadgeAlert],
          ['Critical', stats.critical, ShieldAlert],
          ['Pending reviews', stats.reviews, Clock3],
        ] as [string, number, LucideIcon][]).map(([label, value, Icon]) => (
          <div className="integrity-summary-item" key={String(label)}>
            <Icon size={17} aria-hidden />
            <strong>{String(value)}</strong>
            <span>{String(label)}</span>
          </div>
        ))}
      </div>
      <nav className="integrity-area-grid" aria-label="Attendance integrity investigation areas">
        {([
          ['/system/integrity/signals', 'Identity & networks', `${relationships} relationship records`, Fingerprint],
          ['/system/integrity/presence', 'Presence & patterns', `${locationChecks} location checkpoints`, MapPin],
          ['/system/integrity/reviews', 'Reviews & cases', `${stats.reviews} approvals waiting`, UserRoundCheck],
          ['/system/integrity/audit', 'Integrity audit', `${audits.length} recent actions`, Activity],
        ] as [string, string, string, LucideIcon][]).map(([to, label, detail, Icon]) => (
          <Link className="integrity-area-link" to={to} key={to}>
            <Icon size={19} aria-hidden />
            <span><strong>{label}</strong><small>{detail}</small></span>
            <span aria-hidden>→</span>
          </Link>
        ))}
      </nav>
      <div className="anti-cheat-overview-grid">
        <section>
          <div className="section-head"><span className="section-head-title">Priority cases</span><span className="eyebrow">Evidence-ranked</span></div>
          <CaseList cases={cases} userDirectory={userDirectory} onOpen={onOpen} compact />
        </section>
        <section>
          <div className="section-head"><span className="section-head-title">Recent integrity activity</span></div>
          <AuditTimeline events={audits} compact />
        </section>
      </div>
    </div>
  )
}

function CaseCategory({ title, description, icon: Icon, cases, userDirectory, onOpen }: {
  title: string
  description: string
  icon: typeof Fingerprint
  cases: AntiCheatCase[]
  userDirectory: UserDirectory
  onOpen: (item: AntiCheatCase) => void
}) {
  return (
    <section>
      <div className="anti-cheat-section-intro"><Icon size={22} /><div><h2>{title}</h2><p>{description}</p></div></div>
      <CaseList cases={cases} userDirectory={userDirectory} onOpen={onOpen} />
    </section>
  )
}

function CaseList({ cases, userDirectory, onOpen, compact = false }: { cases: AntiCheatCase[]; userDirectory: UserDirectory; onOpen: (item: AntiCheatCase) => void; compact?: boolean }) {
  if (cases.length === 0) return <EmptyState icon={ShieldCheck} title="No matching cases" subtitle="No current evidence meets this detector group." />
  return (
    <div className={`case-list ${compact ? 'compact' : ''}`}>
      {cases.map((item) => {
        const subject = currentIdentity(userDirectory[item.subjectId], { displayName: item.subjectName })
        return (
        <button type="button" className="case-row" key={item.id} onClick={() => onOpen(item)}>
          <span className={`risk-marker risk-${item.riskLevel.toLowerCase()}`} aria-hidden />
          <span className="case-row-main">
            <span className="case-row-person">
              {(item.subjectKind === 'MEMBER' || item.subjectKind === 'OFFICER') && <Avatar name={subject.displayName} src={subject.photoURL} size={30} />}
              <span><strong>{subject.displayName}</strong><small>{item.headline}{item.eventTitle ? ` · ${item.eventTitle}` : ''}</small></span>
            </span>
          </span>
          <span className="case-row-meta"><small>{(item.status ?? 'OPEN').replace('_', ' ')}</small>{riskBadge(item.riskLevel ?? 'NORMAL')}</span>
        </button>
        )
      })}
    </div>
  )
}

function AuditTimeline({ events, compact = false }: { events: AttendanceAuditEvent[]; compact?: boolean }) {
  if (events.length === 0) return <EmptyState icon={Activity} title="No attendance audit activity" />
  return (
    <ol className={`evidence-rail ${compact ? 'compact' : ''}`}>
      {events.map((event) => (
        <li key={event.id}>
          <span className="evidence-dot" aria-hidden />
          <time>{timestamp(event.createdAt)}</time>
          <strong>{event.action.replace(/_/g, ' ')}</strong>
          <span>{event.subjectName} · {event.actorName}</span>
          {event.reason && <small>{event.reason}</small>}
        </li>
      ))}
    </ol>
  )
}

function CollusionView({ relationships, cases, userDirectory, onOpen }: { relationships: AntiCheatRelationshipEdge[]; cases: AntiCheatCase[]; userDirectory: UserDirectory; onOpen: (item: AntiCheatCase) => void }) {
  const risky = relationships.filter((edge) => edge.count >= 2 || edge.riskScore >= 10).slice(0, 24)
  return (
    <section>
      <div className="anti-cheat-section-intro"><Network size={22} /><div><h2>Collusion graph</h2><p>Repeated attendance and approval relationships. Edges are behavioral evidence, never labels of friendship or guilt.</p></div></div>
      {risky.length === 0 ? <EmptyState icon={Network} title="No repeated relationship patterns" /> : (
        <div className="relationship-map" role="list" aria-label="Collusion relationship graph">
          {risky.map((edge) => {
            const from = currentIdentity(userDirectory[edge.fromId], { displayName: edge.fromName })
            const to = currentIdentity(userDirectory[edge.toId], { displayName: edge.toName })
            return (
            <div className="relationship-edge" role="listitem" key={edge.id}>
              <span className="relationship-node"><span className="relationship-person">{edge.fromKind === 'DEVICE' ? <Fingerprint size={24} /> : <Avatar name={from.displayName} src={from.photoURL} size={28} />}<b>{from.displayName}</b></span><small>{edge.fromKind}</small></span>
              <span className="relationship-line"><b>{edge.count}×</b><small>{edge.relation.replace('_', ' ')}</small></span>
              <span className="relationship-node"><span className="relationship-person">{edge.toKind === 'DEVICE' ? <Fingerprint size={24} /> : <Avatar name={to.displayName} src={to.photoURL} size={28} />}<b>{to.displayName}</b></span><small>{edge.toKind}</small></span>
              <Badge color={edge.riskScore >= 35 ? 'red' : edge.riskScore >= 15 ? 'yellow' : 'blue'}>{edge.riskScore}</Badge>
            </div>
            )
          })}
        </div>
      )}
      <div className="section-head" style={{ marginTop: 24 }}><span className="section-head-title">Related cases</span></div>
      <CaseList cases={cases.filter((item) => item.evidence.some((signal) => ['APPROVAL_RING', 'COLLUSION_CLUSTER', 'RELATIONSHIP_CONCENTRATION', 'SAME_DEVICE_SCANNER_SUBJECT'].includes(signal.type)))} userDirectory={userDirectory} onOpen={onOpen} />
    </section>
  )
}

function EvasionView({ checks, cases, userDirectory, onOpen }: { checks: AttendanceLocationCheck[]; cases: AntiCheatCase[]; userDirectory: UserDirectory; onOpen: (item: AntiCheatCase) => void }) {
  const grouped = new Map<string, AttendanceLocationCheck[]>()
  checks.forEach((check) => grouped.set(check.attendanceId, [...(grouped.get(check.attendanceId) ?? []), check]))
  return (
    <section>
      <div className="anti-cheat-section-intro"><MapPin size={22} /><div><h2>Event evasion</h2><p>Follow-up location checks at 10, 20, and 30 minutes. Accuracy, venue movement, and return evidence remain visible to the investigator.</p></div></div>
      {grouped.size === 0 ? <EmptyState icon={MapPin} title="No location follow-ups recorded" /> : (
        <div className="responsive-table-wrap">
          <table className="data-table evasion-table">
            <thead><tr><th>Subject</th><th>Role / org</th><th>Time in</th><th>10 min</th><th>20 min</th><th>30 min</th><th>Maximum</th><th>Accuracy</th><th>Location</th><th>Return</th><th>Method</th><th>Scanner</th><th>Risk / case</th></tr></thead>
            <tbody>
              {[...grouped.values()].map((rows) => {
                const sorted = rows.sort((a, b) => a.checkpointMinutes - b.checkpointMinutes)
                const value = (minute: 10 | 20 | 30) => sorted.find((row) => row.checkpointMinutes === minute)?.distanceMeters
                const maximum = Math.max(...sorted.map((row) => row.distanceMeters ?? 0))
                const relatedCase = cases.find((item) => item.attendanceId === sorted[0]!.attendanceId)
                const latest = sorted[sorted.length - 1]!
                const subject = currentIdentity(userDirectory[latest.userId], { displayName: latest.userName })
                const status = evasionStatus(sorted, relatedCase)
                return (
                  <tr key={sorted[0]!.attendanceId}>
                    <td data-label="Subject"><span className="table-person"><Avatar name={subject.displayName} src={subject.photoURL} size={28} /><strong>{subject.displayName}</strong></span></td>
                    <td data-label="Role / organization">{latest.userRole || 'Member'} · {latest.organizationName || latest.organizationId}</td>
                    <td data-label="Time in">{timestamp(latest.checkedInAt)}</td>
                    <td data-label="10 minutes">{formatDistance(value(10))}</td><td data-label="20 minutes">{formatDistance(value(20))}</td><td data-label="30 minutes">{formatDistance(value(30))}</td>
                    <td data-label="Maximum distance"><strong>{formatDistance(maximum)}</strong></td>
                    <td data-label="GPS accuracy">{latest.location?.accuracy ? `±${Math.round(latest.location.accuracy)} m` : '—'}</td>
                    <td data-label="Location status">{latest.locationStatus.replace('_', ' ')}</td>
                    <td data-label="Return detected">{sorted.some((row) => row.returnDetected) ? <Badge color="green">Detected</Badge> : '—'}</td>
                    <td data-label="Attendance method">{latest.attendanceMethod?.replace('_', ' ') ?? '—'}</td>
                    <td data-label="Scanner">{latest.scannerName ?? latest.scannerId?.slice(0, 9) ?? '—'}</td>
                    <td data-label="Risk / case"><span className="row" style={{ gap: 6, flexWrap: 'wrap' }}><Badge color={status === 'No Evasion Signal' ? 'green' : status.startsWith('Possible') ? 'yellow' : 'red'}>{status}</Badge>{relatedCase && <small>{relatedCase.status.replace('_', ' ')}</small>}</span></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="section-head" style={{ marginTop: 24 }}><span className="section-head-title">Presence and evasion cases</span></div>
      <CaseList cases={cases.filter((item) => item.evidence.some((signal) => ['EVENT_EVASION', 'LOCATION_EVASION', 'OFF_VENUE_SCANNER', 'SCANNER_LOCATION_EVASION', 'SUSPICIOUS_VENUE_MOVEMENT'].includes(signal.type)))} userDirectory={userDirectory} onOpen={onOpen} />
    </section>
  )
}

const formatDistance = (meters: number | null | undefined) => meters === null || meters === undefined ? '—' : meters >= 1_000 ? `${(meters / 1_000).toFixed(1)} km` : `${Math.round(meters)} m`

const evasionStatus = (rows: AttendanceLocationCheck[], relatedCase?: AntiCheatCase) => {
  const reliableFar = rows.some((row) =>
    (row.distanceMeters ?? 0) >= (row.evasionThresholdMeters ?? 1_000)
    && (row.location?.accuracy ?? 999) <= 150
  )
  const unavailable = rows.filter((row) => row.locationStatus !== 'AVAILABLE').length
  const hadLocation = rows.some((row) => row.locationStatus === 'AVAILABLE')
  const types = new Set(relatedCase?.evidence.map((signal) => signal.type) ?? [])
  if (types.has('SCANNER_LOCATION_EVASION') && types.has('OFF_VENUE_SCANNER')) return 'Critical Evasion With Attendance Activity'
  if (reliableFar) return 'Strong Event Evasion Signal'
  if (types.has('EVENT_EVASION')) return 'Possible Event Evasion'
  if (hadLocation && unavailable >= 2) return 'Strong Location Evasion Signal'
  if ((hadLocation && unavailable > 0) || types.has('LOCATION_EVASION')) return 'Possible Location Evasion'
  return 'No Evasion Signal'
}

function IntegrityView({ verifications, votes, userDirectory, busy, onAction }: {
  verifications: AttendanceVerification[]
  votes: IntegrityVote[]
  userDirectory: UserDirectory
  busy: boolean
  onAction: (item: AttendanceVerification, kind: 'approve' | 'reject') => void
}) {
  const pending = verifications.filter((item) => item.internalStatus.startsWith('PENDING_'))
  const eligibleVoters = new Set(verifications
    .filter((item) => item.internalStatus === 'VERIFIED_CLEAN')
    .map((item) => `${item.eventId}__${item.session}__${item.subjectId}`))
  const eligibleVotes = votes.filter((vote) => vote.eligibilityBasis === 'RECORDED_ATTENDANCE'
    || eligibleVoters.has(`${vote.eventId}__${vote.session}__${vote.voterId}`))
  const voteCounts = eligibleVotes.reduce<Record<string, { seen: number; notSeen: number; unsure: number }>>((acc, vote) => {
    const item = acc[vote.targetOfficerId] ?? { seen: 0, notSeen: 0, unsure: 0 }
    if (vote.vote === 'SEEN') item.seen += 1
    if (vote.vote === 'NOT_SEEN') item.notSeen += 1
    if (vote.vote === 'UNSURE') item.unsure += 1
    acc[vote.targetOfficerId] = item
    return acc
  }, {})
  return (
    <section>
      <div className="anti-cheat-section-intro"><UserRoundCheck size={22} /><div><h2>Integrity & approvals</h2><p>Independent attendance approvals and private member integrity responses. Voter identity remains inside this restricted view.</p></div></div>
      <div className="integrity-admin-grid">
        <div>
          <div className="section-head"><span className="section-head-title">Pending attendance approvals</span><Badge color="yellow">{pending.length}</Badge></div>
          {pending.length === 0 ? <EmptyState icon={CheckCircle2} title="No pending approvals" /> : (
            <div className="list-surface">{pending.map((item) => {
              const subject = currentIdentity(userDirectory[item.subjectId], { displayName: item.subjectName })
              return <div className="list-row" key={item.id}><Avatar name={subject.displayName} src={subject.photoURL} size={34} /><div style={{ flex: 1 }}><div className="list-row-title">{subject.displayName}</div><div className="list-row-meta">{item.method.replace('_', ' ')} · {item.approvers?.length ?? 0}/{item.requiredApprovals} approvals{item.requiresIntegrity && !item.integrityConfirmedAt ? ' · Integrity pending' : ''}</div></div><div className="row" style={{ gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}><Badge color="yellow">{item.internalStatus.replace(/_/g, ' ')}</Badge><Button size="sm" onClick={() => onAction(item, 'approve')} disabled={busy}>Approve</Button><Button size="sm" variant="danger" onClick={() => onAction(item, 'reject')} disabled={busy}>Reject</Button></div></div>
            })}</div>
          )}
        </div>
        <div>
          <div className="section-head"><span className="section-head-title">Officer integrity responses</span></div>
          {Object.keys(voteCounts).length === 0 ? <EmptyState icon={UserRoundCheck} title="No integrity responses yet" /> : (
            <div className="list-surface">{Object.entries(voteCounts).map(([officerId, count]) => {
              const officer = currentIdentity(userDirectory[officerId], { displayName: `Officer ${officerId.slice(0, 9)}…` })
              return <div className="list-row integrity-admin-vote" key={officerId}><Avatar name={officer.displayName} src={officer.photoURL} size={36} /><div style={{ flex: 1 }}><div className="list-row-title">{officer.displayName}</div><div className="list-row-meta">Recent eligible private responses</div><details className="case-linked-records"><summary>Inspect individual responses</summary>{eligibleVotes.filter((vote) => vote.targetOfficerId === officerId).map((vote) => {
                const voter = currentIdentity(userDirectory[vote.voterId], { displayName: vote.voterId })
                return <code key={vote.id}>{voter.displayName} · {vote.vote.replace('_', ' ')} · {timestamp(vote.createdAt)}</code>
              })}</details></div><span className="integrity-vote-counts"><b>{count.seen}</b> Seen <b>{count.notSeen}</b> Not seen <b>{count.unsure}</b> Unsure</span></div>
            })}</div>
          )}
        </div>
      </div>
    </section>
  )
}

function CaseDetail({ item, events, relationships, userDirectory, attendanceOverridesEnabled, onClose, onAction }: {
  item: AntiCheatCase | null
  events: AttendanceAuditEvent[]
  relationships: AntiCheatRelationshipEdge[]
  userDirectory: UserDirectory
  attendanceOverridesEnabled: boolean
  onClose: () => void
  onAction: (action: CaseAction) => void
}) {
  const [context, setContext] = useState<AntiCheatCaseContext | null>(null)
  useEffect(() => {
    let current = true
    setContext(null)
    if (item) void getAntiCheatCaseContext(item)
      .then((result) => { if (current) setContext(result) })
      .catch(() => { if (current) setContext({ users: [], attendance: [], devices: [] }) })
    return () => { current = false }
  }, [item])
  const subject = item ? currentIdentity(userDirectory[item.subjectId], { displayName: item.subjectName }) : null

  return (
    <Modal open={Boolean(item)} onClose={onClose} title="Investigation case" size="lg">
      {item && (
        <div className="case-detail">
          <header className="case-detail-head"><div className="case-subject-heading">{subject && (item.subjectKind === 'MEMBER' || item.subjectKind === 'OFFICER') && <Avatar name={subject.displayName} src={subject.photoURL} size={48} />}<div><span className="eyebrow">{item.subjectKind} · {item.status.replace('_', ' ')}</span><h2>{subject?.displayName ?? item.subjectName}</h2><p>{item.headline}</p></div></div><div className="case-score"><strong>{item.riskScore}</strong><span>combined risk</span>{riskBadge(item.riskLevel)}</div></header>
          <div className="case-detail-grid">
            <section><h3>Evidence</h3><ol className="evidence-rail">{item.evidence.map((signal, index) => <li key={`${signal.type}-${index}`}><span className="evidence-dot" /><time>{new Date(signal.occurredAt).toLocaleString()}</time><strong>{signal.label}</strong><span>{signal.description}</span><small>Weight {signal.weight}</small></li>)}</ol></section>
            <aside>
              <h3>Linked context</h3>
              <dl className="case-facts"><div><dt>Event</dt><dd>{item.eventTitle || '—'}</dd></div><div><dt>Attendance</dt><dd>{item.attendanceId || '—'}</dd></div><div><dt>Devices</dt><dd>{item.relatedDeviceIds.length}</dd></div><div><dt>Related people</dt><dd>{item.relatedUserIds.length}</dd></div></dl>
              {item.relatedUserIds.length > 0 && <details className="case-linked-records"><summary>Inspect related users</summary>{context === null ? <small>Loading canonical users…</small> : context.users.map((user) => <span className="case-context-row" key={user.uid}><Avatar name={user.displayName} src={user.photoURL} size={28} /><span><b>{user.displayName}</b><small>{user.globalRole === 'SUPER_ADMIN' ? 'Super Admin' : user.email || user.uid}</small></span></span>)}</details>}
              {item.relatedDeviceIds.length > 0 && <details className="case-linked-records"><summary>Inspect related devices</summary>{context === null ? <small>Loading canonical devices…</small> : context.devices.map((device) => <span className="case-context-row" key={device.id}><Fingerprint size={18} /><span><b>{device.lastUserName || 'Browser installation'}</b><small>{device.knownUserIds.length} known account{device.knownUserIds.length === 1 ? '' : 's'} · {device.id}</small></span></span>)}</details>}
              {(item.relatedAttendanceIds.length > 0 || item.attendanceId) && <details className="case-linked-records"><summary>Inspect related attendance</summary>{context === null ? <small>Loading canonical attendance…</small> : context.attendance.map((record) => <span className="case-context-row" key={record.id}><Clock3 size={18} /><span><b>{record.displayName} · {(record.session ?? 'am_in').replace('_', ' ')}</b><small>{record.eventTitle || record.eventId} · {(record.method ?? 'Unknown method').replace('_', ' ')} · {record.publicStatus?.replace(/_/g, ' ') || record.status}</small></span></span>)}</details>}
              {relationships.length > 0 && <div className="case-links"><strong>Behavioral relationships</strong>{relationships.slice(0, 6).map((edge) => <span key={edge.id}>{currentIdentity(userDirectory[edge.fromId], { displayName: edge.fromName }).displayName} → {currentIdentity(userDirectory[edge.toId], { displayName: edge.toName }).displayName} · {edge.relation}</span>)}</div>}
            </aside>
          </div>
          <section><h3>Investigation timeline</h3><InvestigationTimeline item={item} events={events} /></section>
          <section className="case-actions"><h3>Case decision</h3><div><Button size="sm" variant="secondary" onClick={() => onAction({ kind: 'status', value: 'UNDER_REVIEW', label: 'Keep under review' })}>Keep under review</Button><Button size="sm" variant="secondary" onClick={() => onAction({ kind: 'status', value: 'CLEARED', label: 'Clear case' })}>Clear case</Button><Button size="sm" variant="primary" onClick={() => onAction({ kind: 'status', value: 'CONFIRMED', label: 'Confirm finding' })}>Confirm finding</Button></div><h3>Attendance override</h3>{!attendanceOverridesEnabled ? <p className="text-sm text-secondary">Attendance overrides are paused in monitoring-only mode. Case decisions do not affect attendance.</p> : item.attendanceId ? <div><Button size="sm" variant="primary" onClick={() => onAction({ kind: 'attendance', value: 'APPROVE', label: 'Approve attendance' })}>Approve</Button><Button size="sm" variant="secondary" onClick={() => onAction({ kind: 'attendance', value: 'FORCE_PRESENT', label: 'Force Present' })}>Force Present</Button><Button size="sm" variant="secondary" onClick={() => onAction({ kind: 'attendance', value: 'FORCE_TIME_IN', label: 'Force Time In' })}>Force Time In</Button><Button size="sm" variant="secondary" onClick={() => onAction({ kind: 'attendance', value: 'FORCE_TIME_OUT', label: 'Force Time Out' })}>Force Time Out</Button><Button size="sm" variant="danger" onClick={() => onAction({ kind: 'attendance', value: 'REJECT', label: 'Reject attendance' })}>Reject</Button><Button size="sm" variant="danger" onClick={() => onAction({ kind: 'attendance', value: 'REVOKE', label: 'Revoke attendance' })}>Revoke</Button></div> : <p className="text-xs text-tertiary">This is a relationship or device-level case. Inspect its linked attendance records before applying an override from the event attendance dashboard.</p>}</section>
        </div>
      )}
    </Modal>
  )
}

function InvestigationTimeline({ item, events }: { item: AntiCheatCase; events: AttendanceAuditEvent[] }) {
  const rows = [
    ...item.evidence.map((signal, index) => ({
      id: `evidence-${index}`,
      occurredAt: signal.occurredAt,
      title: signal.label,
      detail: signal.description,
      meta: `Detector evidence · weight ${signal.weight}`,
    })),
    ...events.map((event) => ({
      id: `audit-${event.id}`,
      occurredAt: event.createdAt?.toDate?.().getTime() ?? 0,
      title: event.action.replace(/_/g, ' '),
      detail: `${event.subjectName} · performed by ${event.actorName}`,
      meta: event.reason ?? 'Immutable attendance audit',
    })),
  ].sort((a, b) => a.occurredAt - b.occurredAt)
  if (rows.length === 0) return <EmptyState icon={Activity} title="No linked timeline activity" />
  return (
    <ol className="evidence-rail">
      {rows.map((row) => (
        <li key={row.id}>
          <span className="evidence-dot" aria-hidden />
          <time>{row.occurredAt ? new Date(row.occurredAt).toLocaleString() : 'Time unavailable'}</time>
          <strong>{row.title}</strong>
          <span>{row.detail}</span>
          <small>{row.meta}</small>
        </li>
      ))}
    </ol>
  )
}
