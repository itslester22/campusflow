import { useEffect, useMemo, useState } from 'react'
import { Bug, CheckCircle2, Clock3, Eye, Paperclip, Search } from 'lucide-react'
import { PageHeader } from '../../components/ui/Card'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { Input, Select } from '../../components/ui/Input'
import { Modal } from '../../components/ui/Modal'
import { EmptyState, Spinner } from '../../components/ui/Spinner'
import { useAuth } from '../../providers/AuthProvider'
import { useToast } from '../../providers/ToastProvider'
import { listAuditLogsForActor } from '../../services/audit'
import { listBugReports, setBugReportStatus } from '../../services/bugReports'
import { optimizedUrl } from '../../services/storage'
import { errorMessage, formatDateTime } from '../../utils/format'
import type { AuditLog, BugReport, BugReportStatus } from '../../types'

const statusColor = (status: BugReportStatus) => status === 'RESOLVED' ? 'green' : status === 'IN_REVIEW' ? 'yellow' : 'red'
const severityColor = (severity: BugReport['severity']) => severity === 'HIGH' ? 'red' : severity === 'MEDIUM' ? 'yellow' : 'default'
const categoryLabel = (category?: AuditLog['category']) => (category ?? 'DATA_CHANGE').toLowerCase().replace('_', ' ')

export function SuperAdminBugReportsPage() {
  const { profile } = useAuth()
  const toast = useToast()
  const [reports, setReports] = useState<BugReport[] | null>(null)
  const [selected, setSelected] = useState<BugReport | null>(null)
  const [attachedLogs, setAttachedLogs] = useState<AuditLog[] | null>(null)
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState<'ALL' | BugReportStatus>('ALL')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const load = () => {
    setError('')
    listBugReports()
      .then(setReports)
      .catch((cause) => {
        setError(errorMessage(cause))
        setReports([])
      })
  }

  useEffect(load, [])

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase()
    return (reports ?? []).filter((report) => {
      if (status !== 'ALL' && report.status !== status) return false
      return !term || [report.title, report.reporterName, report.reporterEmail, report.category, report.route]
        .some((value) => value.toLowerCase().includes(term))
    })
  }, [reports, search, status])

  const openReport = (report: BugReport) => {
    setSelected(report)
    setAttachedLogs(null)
    listAuditLogsForActor(report.reporterId, report.activityFrom, report.activityThrough)
      .then(setAttachedLogs)
      .catch((cause) => {
        toast.error(errorMessage(cause))
        setAttachedLogs([])
      })
  }

  const updateStatus = async (nextStatus: BugReportStatus) => {
    if (!selected || !profile) return
    setSaving(true)
    try {
      await setBugReportStatus(selected.id, nextStatus, profile.uid)
      const updated = { ...selected, status: nextStatus }
      setSelected(updated)
      setReports((items) => items?.map((report) => report.id === updated.id ? updated : report) ?? null)
      toast.success(`Report marked ${nextStatus.toLowerCase().replace('_', ' ')}.`)
    } catch (cause) {
      toast.error(errorMessage(cause))
    } finally {
      setSaving(false)
    }
  }

  const counts = {
    open: reports?.filter((report) => report.status === 'OPEN').length ?? 0,
    review: reports?.filter((report) => report.status === 'IN_REVIEW').length ?? 0,
    resolved: reports?.filter((report) => report.status === 'RESOLVED').length ?? 0,
  }

  return (
    <div className="bug-admin-page">
      <PageHeader title="Bug reports" subtitle="Incident reports, image or video evidence, and the complete activity window attached by each reporter." />
      {error && <div className="alert alert-error">{error}</div>}

      <div className="bug-report-metrics" aria-label="Bug report summary">
        <div><Bug size={18} /><strong>{counts.open}</strong><span>Open</span></div>
        <div><Clock3 size={18} /><strong>{counts.review}</strong><span>In review</span></div>
        <div><CheckCircle2 size={18} /><strong>{counts.resolved}</strong><span>Resolved</span></div>
      </div>

      <div className="bug-admin-filters">
        <Input
          name="bug-report-search"
          aria-label="Search bug reports"
          placeholder="Search title, reporter, area, or page…"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <Select name="bug-report-status" aria-label="Filter reports by status" value={status} onChange={(event) => setStatus(event.target.value as typeof status)}>
          <option value="ALL">All statuses</option>
          <option value="OPEN">Open</option>
          <option value="IN_REVIEW">In review</option>
          <option value="RESOLVED">Resolved</option>
        </Select>
      </div>

      {reports === null ? (
        <Spinner label="Loading bug reports…" />
      ) : filtered.length === 0 ? (
        <EmptyState icon={search ? Search : Bug} title="No matching reports" subtitle="New reports will arrive here with their diagnostic context attached." />
      ) : (
        <div className="table-wrap">
          <table className="data-table bug-reports-table">
            <thead><tr><th>Report</th><th>Reporter</th><th>Area</th><th>Evidence</th><th>Status</th><th /></tr></thead>
            <tbody>
              {filtered.map((report) => (
                <tr key={report.id}>
                  <td>
                    <div className="text-strong">{report.title}</div>
                    <div className="text-xs text-tertiary">{formatDateTime(report.createdAt)} · {report.route}</div>
                  </td>
                  <td><div>{report.reporterName}</div><div className="text-xs text-tertiary">{report.reporterEmail}</div></td>
                  <td>
                    <div>{report.category || 'Not specified'}</div>
                    {report.severity && <Badge color={severityColor(report.severity)}>{report.severity}</Badge>}
                  </td>
                  <td><span className="bug-evidence-count"><Paperclip size={14} /> {report.attachments.length}</span></td>
                  <td><Badge color={statusColor(report.status)}>{report.status.replace('_', ' ')}</Badge></td>
                  <td><Button size="sm" variant="secondary" onClick={() => openReport(report)}><Eye size={15} /> Open</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal
        open={Boolean(selected)}
        onClose={() => { setSelected(null); setAttachedLogs(null) }}
        title={selected?.title ?? 'Bug report'}
        size="lg"
        footer={selected && (
          <>
            {selected.status !== 'IN_REVIEW' && <Button variant="secondary" disabled={saving} onClick={() => void updateStatus('IN_REVIEW')}>Mark in review</Button>}
            {selected.status !== 'RESOLVED' && <Button variant="primary" disabled={saving} onClick={() => void updateStatus('RESOLVED')}>Mark resolved</Button>}
          </>
        )}
      >
        {selected && (
          <div className="bug-report-detail">
            <div className="bug-detail-meta">
              <div><span>Reporter</span><strong>{selected.reporterName}</strong><small>{selected.reporterEmail}</small></div>
              <div><span>Submitted</span><strong>{formatDateTime(selected.createdAt)}</strong><small>{selected.viewport}</small></div>
              <div>
                <span>Status</span>
                <Badge color={statusColor(selected.status)}>{selected.status.replace('_', ' ')}</Badge>
                <small>{selected.category || 'Affected item not specified'}{selected.severity ? ` · ${selected.severity}` : ''}</small>
              </div>
            </div>
            <section><h3>What happened</h3><p>{selected.description}</p></section>
            {selected.steps && <section><h3>Steps to reproduce</h3><p className="preserve-lines">{selected.steps}</p></section>}
            <section><h3>Page and device</h3><p>{selected.route}</p><p className="text-xs text-tertiary bug-user-agent">{selected.userAgent}</p></section>
            {(selected.appVersion || selected.antiCheatVersion) && (
              <section>
                <h3>Reported versions</h3>
                <p>Application: {selected.appVersion ?? 'Not recorded'}</p>
                <p>Anti-Cheat: {selected.antiCheatVersion ?? 'Not recorded'}</p>
              </section>
            )}
            {selected.attachments.length > 0 && (
              <section>
                <h3>Attached evidence</h3>
                <div className="bug-detail-screenshots">
                  {selected.attachments.map((attachment) => (
                    <article key={attachment.assetPath}>
                      {attachment.kind === 'video' ? (
                        <video src={attachment.url} controls preload="metadata" aria-label={`Video evidence: ${attachment.name}`} />
                      ) : (
                        <a href={attachment.url} target="_blank" rel="noreferrer">
                          <img src={optimizedUrl(attachment.url, 'w_960,c_limit') ?? attachment.url} alt={attachment.name} />
                        </a>
                      )}
                      <a className="bug-evidence-file-link" href={attachment.url} target="_blank" rel="noreferrer">
                        {attachment.name}
                      </a>
                    </article>
                  ))}
                </div>
              </section>
            )}
            <section>
              <div className="row-between"><h3>Attached activity history</h3>{attachedLogs && <Badge>{attachedLogs.length} actions</Badge>}</div>
              {attachedLogs === null ? <Spinner label="Loading attached activity…" /> : attachedLogs.length === 0 ? (
                <p className="text-secondary text-sm">No activity was recorded in this report window.</p>
              ) : (
                <div className="bug-log-timeline">
                  {attachedLogs.map((log) => (
                    <div key={log.id}>
                      <span className={`bug-log-dot category-${(log.category ?? 'DATA_CHANGE').toLowerCase()}`} />
                      <div><strong>{log.action}</strong><p>{log.details ?? log.targetType}</p><small>{categoryLabel(log.category)} · {log.route ?? 'Unknown page'} · {formatDateTime(log.createdAt)}</small></div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </Modal>
    </div>
  )
}
