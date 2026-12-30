import { describe, expect, it } from 'vitest'
import { conflicts, solveSchedule, validateProblem, validSolution } from '../shared/scheduling'
import type { ScheduleSlot, SchedulingProblem, ScheduleVariable } from '../shared/scheduling'

const slot = (start = 480, venue = 'Hall', resources: string[] = []): ScheduleSlot => ({ date: '2026-10-09', start, end: start + 60, venue, resources })
const event = (id: string, domain: ScheduleSlot[], level: 1 | 2 | 3 = 3): ScheduleVariable => ({ id, title: id, domain, level })
const problem = (events: ScheduleVariable[]): SchedulingProblem => ({ events, academicStart: 420, academicEnd: 1080 })

describe('custom hierarchical scheduling CSP', () => {
  for (const algorithm of ['chronological', 'heuristic'] as const) {
    it(`${algorithm}: moves a flexible event instead of double booking`, () => {
      const p = problem([event('flexible', [slot(), slot(540)]), event('restricted', [slot()])])
      const r = solveSchedule(p, algorithm)
      expect(validSolution(p, r)).toBe(true)
      expect(r.assignments.flexible.start).toBe(540)
      expect(p.events[0].domain).toHaveLength(2)
    })
    it(`${algorithm}: respects hierarchy even when lower tier appears first`, () => {
      const p = problem([event('club', [slot(), slot(540)]), event('central', [slot()], 1)])
      const r = solveSchedule(p, algorithm)
      expect(validSolution(p, r)).toBe(true)
      expect(r.assignments.central.start).toBe(480)
      expect(r.assignments.club.start).toBe(540)
    })
    it(`${algorithm}: never moves a committed higher tier to rescue a lower tier`, () => {
      const p = problem([event('central', [slot(), slot(540)], 1), event('club', [slot()])])
      const r = solveSchedule(p, algorithm)
      expect(r.status).toBe('unsatisfiable')
      expect(r.assignments.central.start).toBe(480)
      expect(r.explanation).toContain('higher-level')
    })
    it(`${algorithm}: academic hours and shared equipment are hard constraints`, () => {
      const p = problem([event('a', [slot(480, 'A', [' Projector '])]), event('b', [slot(360, 'B'), slot(480, 'B', ['projector']), slot(540, 'B', ['projector'])])])
      expect(solveSchedule(p, algorithm).assignments.b.start).toBe(540)
    })
    it(`${algorithm}: distinguishes exhausted search from a limit`, () => {
      expect(solveSchedule(problem([event('a', [slot()]), event('b', [slot()])]), algorithm).status).toBe('unsatisfiable')
      expect(solveSchedule(problem([event('a', [slot()])]), algorithm, { maxMs: 0 }).status).toBe('limit')
    })
    it(`${algorithm}: respects a reserved choice and rejects conflicting reservations`, () => {
      const a = { ...event('a', [slot(540)]), fixed: slot() }
      const p = problem([a, event('b', [slot(), slot(540)])])
      expect(validSolution(p, solveSchedule(p, algorithm))).toBe(true)
      expect(solveSchedule(problem([a, { ...event('b', []), fixed: slot() }]), algorithm).status).toBe('unsatisfiable')
    })
  }
  it('treats end/start boundaries as non-overlapping, normalizes venue names', () => {
    expect(conflicts(slot(), slot(540))).toBe(false)
    expect(conflicts(slot(480, '  QA   Lab'), slot(500, 'qa lab'))).toBe(true)
    expect(conflicts(slot(), { ...slot(), date: '2026-10-10' })).toBe(false)
  })
  it('MRV selects restricted variables and AC-3 prunes unsupported values', () => {
    const p = problem([event('a', [slot(), slot(540)]), event('b', [slot()])])
    const a = solveSchedule(p, 'chronological'), b = solveSchedule(p, 'heuristic')
    expect(b.metrics.pruned).toBeGreaterThan(0)
    expect(b.metrics.backtracks).toBeLessThan(a.metrics.backtracks)
  })
  it('LCV leaves the most options for remaining events', () => {
    const p = problem([event('a', [slot(), slot(540)]), event('b', [slot(), slot(600)]), event('c', [slot(), slot(600), slot(660)])])
    expect(solveSchedule(p, 'heuristic').assignments.a.start).toBe(540)
  })
  it('rejects malformed/oversized domains and impossible dates', () => {
    expect(() => validateProblem(problem([event('a', [{ ...slot(), date: '2026-02-30' }])]))).toThrow()
    expect(() => validateProblem(problem([event('a', []), event('a', [])]))).toThrow()
    expect(() => validateProblem(problem([event('a', Array(121).fill(slot()))]))).toThrow()
  })
  it('agrees with independent exhaustive enumeration on all 343 small domain combinations', () => {
    const slots = [slot(), slot(540), slot(600)]
    const subsets = Array.from({ length: 7 }, (_, n) => slots.filter((_, i) => ((n + 1) & (1 << i)) !== 0))
    for (const a of subsets) for (const b of subsets) for (const c of subsets) {
      const p = problem([event('a', a), event('b', b), event('c', c)])
      const possible = a.some((x) => b.some((y) => c.some((z) => !conflicts(x, y) && !conflicts(y, z) && !conflicts(x, z))))
      for (const algorithm of ['chronological', 'heuristic'] as const) {
        const result = solveSchedule(p, algorithm)
        expect(result.status).toBe(possible ? 'solved' : 'unsatisfiable')
        if (possible) expect(validSolution(p, result)).toBe(true)
      }
    }
  })
})
