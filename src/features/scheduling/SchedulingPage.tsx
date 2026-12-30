import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, Check, ChevronLeft, ChevronRight, Download, LockKeyhole } from 'lucide-react'
import { PageHeader } from '../../components/ui/Card'
import { Input } from '../../components/ui/Input'
import { Button } from '../../components/ui/Button'
import { useAuth } from '../../providers/AuthProvider'
import { schedulingRequest } from '../../services/scheduling'
import type { PlannerEvent, SavedSchedulePlan } from '../../services/scheduling'
import type { ScheduleSlot } from '../../../shared/scheduling'
import './scheduling.css'

const currentMonth = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date()).slice(0, 7)
const minutes = (s: string) => { const [h, m] = s.split(':').map(Number); return h * 60 + m }
const clock = (n: number) => Number.isFinite(n) ? `${Math.floor(n / 60) % 12 || 12}:${String(n % 60).padStart(2, '0')} ${n < 720 ? 'AM' : 'PM'}` : '—'
const range = (s: ScheduleSlot) => `${clock(s.start)} – ${clock(s.end)}`
const dateLabel = (s: string) => new Date(`${s}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
const monthLabel = (s: string) => new Date(`${s}-01T12:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
function moveMonth(month: string, direction: number) {
  const [year, m] = month.split('-').map(Number)
  return new Date(Date.UTC(year, m - 1 + direction, 1)).toISOString().slice(0, 7)
}

export function SchedulingPage() {
  const { activeOrgId, isSuperAdmin } = useAuth()
  const org = isSuperAdmin ? 'global' : activeOrgId || ''
  return <SchedulingWorkspace key={org} org={org} isSuperAdmin={isSuperAdmin} />
}

function SchedulingWorkspace({ org, isSuperAdmin }: { org: string; isSuperAdmin: boolean }) {
  const [month, setMonth] = useState(currentMonth)
  const [catalog, setCatalog] = useState<PlannerEvent[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [start, setStart] = useState('07:00')
  const [end, setEnd] = useState('21:00')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const [tab, setTab] = useState<'plan' | 'saved'>('plan')
  const [plan, setPlan] = useState<SavedSchedulePlan | null>(null)
  const resultPanel = useRef<HTMLElement>(null)
  const [history, setHistory] = useState<Array<{ id: string; title: string; createdAt: number }>>([])

  useEffect(() => {
    if (plan && tab === 'plan') {
      resultPanel.current?.focus({ preventScroll: true })
      resultPanel.current?.scrollIntoView({ block: 'start' })
    }
  }, [plan, tab])

  useEffect(() => {
    let live = true
    setLoading(true); setError(''); setSelected([]); setCatalog([])
    if (!org) { setLoading(false); setError('Choose an organization to get started.'); return }
    const next = moveMonth(month, 1)
    const through = new Date(Date.parse(`${next}-01T00:00:00Z`) - 86400000).toISOString().slice(0, 10)
    schedulingRequest<PlannerEvent[]>('catalog', org, { from: `${month}-01`, to: through })
      .then((rows) => { if (live) setCatalog(rows) })
      .catch((e: Error) => { if (live) setError(e.message) })
      .finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [month, org, reload])

  useEffect(() => {
    let live = true
    if (org) schedulingRequest<typeof history>('list', org).then((rows) => { if (live) setHistory(rows) }).catch((e: Error) => { if (live) setError(e.message) })
    return () => { live = false }
  }, [org])

  async function task(fn: () => Promise<void>) {
    setBusy(true); setError('')
    try { await fn() } catch (e) { setError(e instanceof Error ? e.message : 'Please try again.') } finally { setBusy(false) }
  }
  function download() {
    if (!plan) return
    const url = URL.createObjectURL(new Blob([JSON.stringify(plan, null, 2)], { type: 'application/json' }))
    const a = document.createElement('a'); a.href = url; a.download = `schedule-${plan.id}.json`; a.click(); URL.revokeObjectURL(url)
  }
  const result = plan?.results.find((r) => r.algorithm === 'heuristic')
  const resultEvents = plan?.problem.events.filter((e) => !plan.selectedIds || plan.selectedIds.includes(e.id)) || []
  const changedCount = resultEvents.filter((e) => {
    const old = plan?.sourceEvents?.find((s) => s.id === e.id), next = result?.assignments[e.id]
    return old && next && (old.start !== next.start || old.end !== next.end || old.date !== next.date || old.venue !== next.venue)
  }).length

  return <div className="scheduler-page">
    <PageHeader title="Avoid venue conflicts" subtitle="Check whether events overlap at the same venue and find alternative times for the ones you select." />
    <section className="scheduler-guide" aria-label="How event scheduling works">
      <ol>
        <li><strong>Select events</strong><span>Tick the events whose times you’re willing to change.</span></li>
        <li><strong>Find available times</strong><span>We check other event bookings at the same venue.</span></li>
        <li><strong>Review suggestions</strong><span>You decide whether to edit an event. Nothing changes automatically.</span></li>
      </ol>
      <p>{isSuperAdmin ? 'Checks events across all organizations.' : 'Checks your organization’s events and global events only—not other organizations’ bookings.'} This is a venue check, not an attendee availability check.</p>
    </section>
    <nav className="scheduler-nav" aria-label="Scheduling sections">
      <button aria-current={tab === 'plan' ? 'page' : undefined} onClick={() => setTab('plan')}>Check event times</button>
      <button aria-current={tab === 'saved' ? 'page' : undefined} onClick={() => setTab('saved')}>Saved suggestions</button>
    </nav>
    {error && <div className="alert alert-error" role="alert">{error} <Button variant="ghost" disabled={busy} onClick={() => setReload((n) => n + 1)}>Refresh events</Button></div>}

    {tab === 'plan' && !plan && <section className="scheduler-section" aria-labelledby="choose-events">
      <div className="scheduler-section-heading"><div><h2 id="choose-events">Select events to check</h2><p>Selected events may get a new start time. Unticked events stay fixed. Dates, venues and event lengths stay the same.</p></div>
        <div className="scheduler-month"><Button variant="ghost" aria-label="Previous month" disabled={busy} onClick={() => setMonth(moveMonth(month, -1))}><ChevronLeft size={18} /></Button><span aria-live="polite">{monthLabel(month)}</span><Button variant="ghost" aria-label="Next month" disabled={busy} onClick={() => setMonth(moveMonth(month, 1))}><ChevronRight size={18} /></Button></div>
      </div>
      {loading ? <p role="status" className="scheduler-empty">Loading your events…</p> : !catalog.length ? <div className="scheduler-empty"><h3>No events this month</h3><p>Try another month, or create an event first.</p><Link className="btn btn-secondary" to="/manage/events">Go to events</Link></div> : <div className="scheduler-event-list">
        {catalog.map((e) => {
          const reason = !isSuperAdmin && e.organizationId === 'global' ? 'Global event · stays fixed' : !e.location.trim() ? 'Add a venue in Events first' : e.endDate && e.endDate !== e.date ? 'Split into daily events in Events first' : ''
          const checked = selected.includes(e.id)
          return <label key={e.id} className={`scheduler-choice ${checked ? 'is-selected' : ''} ${reason ? 'is-fixed' : ''}`}>
            <input type="checkbox" checked={checked} disabled={busy || Boolean(reason) || (!checked && selected.length >= 20)} onChange={() => setSelected((ids) => checked ? ids.filter((id) => id !== e.id) : [...ids, e.id])} />
            <span className="scheduler-choice-copy"><strong>{e.title}</strong><span>{dateLabel(e.date)} · {e.startTime}–{e.endTime}</span><span>{e.location || 'Venue missing'}</span>{reason && <small><LockKeyhole size={12} />{reason}</small>}</span>
            {checked && <span className="scheduler-selected-label">Time can change</span>}
          </label>
        })}
      </div>}
      <div className="scheduler-search-hours"><span>Look for times between <strong>{clock(minutes(start))} and {clock(minutes(end))}</strong>.</span><details><summary>Change hours</summary><div className="scheduler-hours-fields"><Input id="scheduler-start" label="Earliest start" type="time" value={start} disabled={busy} onChange={(e) => setStart(e.target.value)} /><Input id="scheduler-end" label="Latest finish" type="time" value={end} disabled={busy} onChange={(e) => setEnd(e.target.value)} /></div></details></div>
      <div className="scheduler-actions"><p aria-live="polite">{selected.length ? `${selected.length} event${selected.length === 1 ? '' : 's'} selected` : 'Select an event above to get started.'}</p><Button variant="primary" disabled={busy || loading || !selected.length || !start || !end} onClick={() => task(async () => {
        const saved = await schedulingRequest<SavedSchedulePlan>('assist', org, { selectedIds: selected, start: minutes(start), end: minutes(end) })
        setPlan(saved); setHistory((rows) => [{ id: saved.id, title: saved.title, createdAt: saved.createdAt }, ...rows])
      })}>{busy ? 'Checking venue bookings…' : 'Find available times'}{!busy && <ArrowRight size={18} />}</Button></div>
      <p className="scheduler-footnote">Suggestions only — no published events will change. {isSuperAdmin ? 'Checks event bookings across the system.' : 'Checks your organization’s events and global events, not other organizations’ bookings.'}</p>
    </section>}

    {tab === 'plan' && plan && <section ref={resultPanel} tabIndex={-1} className="scheduler-section scheduler-result" aria-labelledby="schedule-result">
      <div className="scheduler-section-heading"><div><h2 id="schedule-result">{result?.status === 'solved' ? changedCount ? 'Suggested times without venue conflicts' : 'No venue conflicts found' : result?.status === 'limit' ? 'Too many options to check at once' : 'No suitable times found in these hours'}</h2><p>{result?.status === 'solved' ? changedCount ? 'Compare your current times with the suggestions below. Saved for you; published events are unchanged.' : 'Your selected times fit the bookings checked. No time changes are needed. This result is saved for you.' : result?.status === 'limit' ? 'Select fewer events and try again. This does not mean a schedule is impossible.' : 'Try wider hours or select another event that can change time. You can also change a venue in Events.'}</p></div><Button variant="secondary" disabled={busy} onClick={() => setPlan(null)}>Choose different events</Button></div>
      {result?.status === 'solved' && <div className="scheduler-suggestions">{resultEvents.map((e) => {
        const next = result.assignments[e.id], old = plan.sourceEvents?.find((s) => s.id === e.id)
        const changed = old && (old.start !== next.start || old.end !== next.end || old.date !== next.date || old.venue !== next.venue)
        return <article className="scheduler-suggestion" key={e.id}><div><h3>{e.title}</h3><p>{dateLabel(next.date)} · {next.venue}</p></div><div className="scheduler-time-change">{changed ? <><div><small>Current time</small><span>{range(old)}</span></div><ArrowRight size={18} aria-hidden="true" /><div><small>Suggested time</small><strong>{range(next)}</strong></div></> : <span className="scheduler-unchanged"><Check size={17} />{range(next)} · No change needed</span>}</div>{changed && <Link className="btn btn-secondary" to={`/manage/events/${e.id}`}>Review event</Link>}</article>
      })}</div>}
      {result?.status === 'solved' && changedCount > 0 && <p className="scheduler-footnote">To use a suggestion, open “Review event” and update its time. Check the latest bookings before saving; this suggestion is a snapshot, not a reservation.</p>}
      <details className="scheduler-research"><summary>Technical details & export</summary><p>For research: both algorithms used the same input. These live server measurements are not a controlled thesis experiment.</p><div className="scheduler-table"><table><thead><tr><th>Method</th><th>Result</th><th>Elapsed ms</th><th>CPU ms</th><th>Nodes</th><th>Backtracks</th></tr></thead><tbody>{plan.results.map((r) => <tr key={r.algorithm}><th>{r.algorithm === 'heuristic' ? 'Backtracking + MRV + LCV + AC-3' : 'Standard backtracking'}</th><td>{r.status === 'limit' ? 'Inconclusive' : r.status}</td><td>{r.metrics.elapsedMs.toFixed(2)}</td><td>{r.cpuMs.toFixed(2)}</td><td>{r.metrics.nodes}</td><td>{r.metrics.backtracks}</td></tr>)}</tbody></table></div><p>MRV chooses the most restricted event; LCV leaves other events more options; AC-3 removes incompatible options; backtracking retries when necessary.</p><Button variant="secondary" onClick={download}><Download size={16} />Export inputs & results</Button></details>
    </section>}

    {tab === 'saved' && <section className="scheduler-section"><h2>Saved suggestions</h2><p>Previous results, not changes to the live calendar.</p>{!history.length && <div className="scheduler-empty">Your suggestions will appear here after you find a schedule.</div>}{history.map((p) => <div key={p.id} className="scheduler-history-row"><div><strong>{p.title}</strong><small>{new Date(p.createdAt).toLocaleString()}</small></div><Button variant="secondary" disabled={busy} onClick={() => task(async () => { setPlan(await schedulingRequest<SavedSchedulePlan>('get', org, { id: p.id })); setTab('plan') })}>Open</Button></div>)}</section>}
    <details className="scheduler-scope"><summary>What gets checked?</summary><p>{isSuperAdmin ? 'Event bookings across all organizations' : 'Your organization’s events and global events'} at matching venue names. Other bookings at that venue on the same day stay fixed unless selected. We try start times every 30 minutes, keeping event dates, venues and lengths unchanged. Equipment, participant availability and bookings outside this scope are not checked. Confirm venue availability before publishing.</p></details>
  </div>
}
