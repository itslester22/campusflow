/** Custom CSP solver for Chapter123_PROPOSAL, pp. 17–26. No third-party solver. */
export type GovernanceLevel = 1 | 2 | 3
export type SolverAlgorithm = 'chronological' | 'heuristic'
export interface ScheduleSlot {
  date: string
  start: number // minutes after midnight, Philippine local time
  end: number
  venue: string
  resources: string[] // exclusive, unit-capacity resources
}
export interface ScheduleVariable {
  id: string
  title: string
  level: GovernanceLevel
  domain: ScheduleSlot[]
  /** An explicitly reserved assignment; never relaxed by search. */
  fixed?: ScheduleSlot
}
export interface SchedulingProblem {
  events: ScheduleVariable[]
  academicStart: number
  academicEnd: number
}
export interface SolverMetrics {
  elapsedMs: number
  nodes: number
  backtracks: number
  checks: number
  pruned: number
}
export interface SchedulingResult {
  algorithm: SolverAlgorithm
  status: 'solved' | 'unsatisfiable' | 'limit'
  assignments: Record<string, ScheduleSlot>
  metrics: SolverMetrics
  explanation: string
}

const key = (s: string) => s.trim().normalize('NFKC').toLowerCase().replace(/\s+/g, ' ')
export const timeLabel = (n: number) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`
export function conflicts(a: ScheduleSlot, b: ScheduleSlot): boolean {
  if (a.date !== b.date || a.start >= b.end || b.start >= a.end) return false
  return key(a.venue) === key(b.venue) || a.resources.some((r) => b.resources.some((s) => key(r) === key(s)))
}

/** Validate untrusted API/JSON input without coercing malformed values. */
export function validateProblem(input: unknown): SchedulingProblem {
  if (!input || typeof input !== 'object') throw new Error('A scheduling problem is required.')
  const p = input as SchedulingProblem
  if (!Number.isInteger(p.academicStart) || !Number.isInteger(p.academicEnd) || p.academicStart < 0 || p.academicEnd > 1440 || p.academicStart >= p.academicEnd) throw new Error('Enter valid academic hours.')
  if (!Array.isArray(p.events) || p.events.length < 1 || p.events.length > 40) throw new Error('Use between 1 and 40 events per plan.')
  const ids = new Set<string>()
  const text = (s: unknown, max: number) => typeof s === 'string' && s.trim().length > 0 && s.length <= max
  const slot = (s: ScheduleSlot): ScheduleSlot => {
    if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s.date) || !Number.isFinite(Date.parse(s.date)) || new Date(s.date).toISOString().slice(0, 10) !== s.date || !Number.isInteger(s.start) || !Number.isInteger(s.end) || s.start < 0 || s.end > 1440 || s.start >= s.end || !text(s.venue, 160) || !Array.isArray(s.resources) || s.resources.length > 20 || !s.resources.every((r) => text(r, 80))) throw new Error('Every option needs a valid date, time range, venue and resource list.')
    return { date: s.date, start: s.start, end: s.end, venue: s.venue.trim(), resources: [...new Set(s.resources.map((r) => r.trim()))] }
  }
  return {
    academicStart: p.academicStart, academicEnd: p.academicEnd,
    events: p.events.map((e) => {
      if (!e || !text(e.id, 150) || !/^[\w-]+$/.test(e.id) || ids.has(e.id) || !text(e.title, 300) || ![1, 2, 3].includes(e.level) || !Array.isArray(e.domain) || e.domain.length > 120) throw new Error('Events need unique IDs, a title, a governance level and at most 120 options.')
      ids.add(e.id)
      return { id: e.id, title: e.title.trim(), level: e.level, domain: e.domain.map(slot), ...(e.fixed ? { fixed: slot(e.fixed) } : {}) }
    }),
  }
}

/**
 * Governance is a hard restriction, not a weighted preference: solve each tier,
 * freeze it, then solve the next. Lower tiers never backtrack into higher tiers.
 * A failure is relative to these committed choices (not a proof across other
 * possible higher-tier schedules). Baseline and heuristic share this policy.
 */
export function solveSchedule(input: SchedulingProblem, algorithm: SolverAlgorithm, limits: { maxMs?: number; maxNodes?: number } = {}): SchedulingResult {
  const problem = validateProblem(input)
  const started = performance.now()
  const maxMs = limits.maxMs ?? 1500
  const maxNodes = limits.maxNodes ?? 100_000
  const metrics: SolverMetrics = { elapsedMs: 0, nodes: 0, backtracks: 0, checks: 0, pruned: 0 }
  const assignments: Record<string, ScheduleSlot> = Object.create(null)
  let limited = false
  const budget = () => {
    if (performance.now() - started >= maxMs || metrics.nodes >= maxNodes) limited = true
    return !limited
  }
  const compatible = (a: ScheduleSlot, b: ScheduleSlot) => { metrics.checks++; return !conflicts(a, b) }
  const withinHours = (s: ScheduleSlot) => s.start >= problem.academicStart && s.end <= problem.academicEnd
  const finish = (status: SchedulingResult['status'], explanation: string): SchedulingResult => ({ algorithm, status, assignments, metrics: { ...metrics, elapsedMs: performance.now() - started }, explanation })
  // Explicit reservations of any tier are institutional constraints.
  for (const e of problem.events.filter((v) => v.fixed)) {
    if (!withinHours(e.fixed!) || Object.values(assignments).some((s) => !compatible(s, e.fixed!))) return finish('unsatisfiable', 'Reserved events conflict or fall outside academic hours. Revise the reservations.')
    assignments[e.id] = e.fixed!
  }
  for (const level of [1, 2, 3]) {
    const variables = problem.events.filter((e) => e.level === level && !e.fixed)
    if (!variables.length) continue
    type Domains = ScheduleSlot[][]
    const domains = variables.map((e) => e.domain.filter((s) => withinHours(s) && Object.values(assignments).every((fixed) => compatible(s, fixed))))
    metrics.pruned += variables.reduce((sum, e, i) => sum + e.domain.length - domains[i].length, 0)
    // AC-3: revise every directed arc; requeue incoming arcs after a reduction.
    const ac3 = (d: Domains): boolean => {
      const queue: [number, number][] = []
      const queued = new Set<string>()
      const enqueue = (i: number, j: number) => { const k = `${i}:${j}`; if (i !== j && !queued.has(k)) { queue.push([i, j]); queued.add(k) } }
      d.forEach((_, i) => d.forEach((_, j) => enqueue(i, j)))
      for (let q = 0; q < queue.length; q++) {
        if (!budget()) return false
        const [i, j] = queue[q]; queued.delete(`${i}:${j}`)
        const revised = d[i].filter((a) => d[j].some((b) => compatible(a, b)))
        if (revised.length !== d[i].length) {
          metrics.pruned += d[i].length - revised.length
          d[i] = revised
          if (!revised.length) return false
          d.forEach((_, k) => { if (k !== j) enqueue(k, i) })
        }
      }
      return true
    }
    const selected = new Map<number, ScheduleSlot>()
    const search = (d: Domains): boolean => {
      if (selected.size === variables.length) return true
      if (!budget()) return false
      const remaining = variables.map((_, i) => i).filter((i) => !selected.has(i))
      const legal = (i: number) => d[i].filter((v) => [...selected.values()].every((s) => compatible(s, v)))
      if (algorithm === 'heuristic') remaining.sort((a, b) => legal(a).length - legal(b).length || a - b)
      const i = remaining[0]
      let values = legal(i)
      if (algorithm === 'heuristic') {
        // LCV counts eliminated values among the still unassigned variables.
        const scored = values.map((v, order) => ({ v, order, eliminated: remaining.filter((j) => j !== i).reduce((n, j) => n + d[j].filter((s) => !compatible(v, s)).length, 0) }))
        values = scored.sort((a, b) => a.eliminated - b.eliminated || a.order - b.order).map((s) => s.v)
      }
      for (const value of values) {
        if (!budget()) return false
        metrics.nodes++ // one consistent partial assignment explored
        selected.set(i, value)
        const next = d.map((values) => values.slice())
        next[i] = [value]
        if ((algorithm !== 'heuristic' || ac3(next)) && search(next)) return true
        selected.delete(i)
        if (limited) return false
        metrics.backtracks++ // tentative assignment undone after a failed subtree
      }
      return false
    }
    const feasible = !domains.some((d) => !d.length) && (algorithm !== 'heuristic' || ac3(domains)) && search(domains)
    if (!feasible) return finish(limited ? 'limit' : 'unsatisfiable', limited ? 'Search limit reached; feasibility is unknown. Reduce the plan or increase the offline experiment budget.' : `No solution for level ${level} under the reserved and already-fixed higher-level assignments. Add options or review those reservations.`)
    for (const [i, value] of selected) assignments[variables[i].id] = value
  }
  return finish('solved', 'All included events fit the supplied hours, venues, exclusive resources and hierarchy. This is a proposal, not a published calendar change.')
}

export function validSolution(problem: SchedulingProblem, result: SchedulingResult): boolean {
  if (result.status !== 'solved' || Object.keys(result.assignments).length !== problem.events.length) return false
  const same = (a: ScheduleSlot, b: ScheduleSlot) => JSON.stringify(a) === JSON.stringify(b)
  return problem.events.every((e, i) => {
    const s = result.assignments[e.id]
    return s && s.start >= problem.academicStart && s.end <= problem.academicEnd && (e.fixed ? same(s, e.fixed) : e.domain.some((d) => same(d, s))) && problem.events.slice(i + 1).every((other) => !conflicts(s, result.assignments[other.id]))
  })
}
