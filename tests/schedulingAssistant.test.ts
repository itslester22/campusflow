import { describe, expect, it } from 'vitest'
import { assistedProblem } from '../shared/schedulingAssistant'
import type { SchedulingEvent } from '../shared/schedulingAssistant'
import { solveSchedule, validSolution } from '../shared/scheduling'

const event = (id: string, changes: Partial<SchedulingEvent> = {}): SchedulingEvent => ({ id, title: id, organizationId: 'org', date: '2026-10-09', endDate: null, startTime: '09:00', endTime: '10:00', location: 'Hall', ...changes })
describe('simple scheduling assistant', () => {
  it('keeps current times when they already fit', () => {
    const p = assistedProblem([event('a'), event('b', { startTime: '10:00', endTime: '11:00' })], ['a'], 420, 1260, false)
    expect(p.events.find((e) => e.id === 'a')?.domain).toHaveLength(1)
    expect(solveSchedule(p, 'heuristic').assignments.a.start).toBe(540)
  })
  it('automatically generates alternatives and protects unselected bookings', () => {
    const p = assistedProblem([event('move'), event('fixed')], ['move'], 480, 720, false)
    expect(p.events.find((e) => e.id === 'fixed')?.fixed?.start).toBe(540)
    expect(p.events.find((e) => e.id === 'move')?.domain.length).toBeGreaterThan(1)
    const r = solveSchedule(p, 'heuristic')
    expect(validSolution(p, r)).toBe(true)
    expect(r.assignments.fixed.start).toBe(540)
    expect(r.assignments.move.start).not.toBe(540)
    expect(r.assignments.move.end - r.assignments.move.start).toBe(60)
    expect(r.assignments.move.venue).toBe('Hall')
    expect(r.assignments.move.date).toBe('2026-10-09')
  })
  it('includes global bookings and normalized matching venue names', () => {
    const p = assistedProblem([event('a'), event('g', { organizationId: 'global', location: ' hall ' })], ['a'], 480, 720, false)
    expect(p.events.find((e) => e.id === 'g')?.fixed).toBeDefined()
    expect(() => assistedProblem([event('g', { organizationId: 'global' })], ['g'], 480, 720, false)).toThrow('Global events stay fixed')
  })
  it('allows fixed bookings outside search hours without extending movable options', () => {
    const p = assistedProblem([event('a'), event('late', { startTime: '20:00', endTime: '23:00' })], ['a'], 480, 1080, false)
    expect(solveSchedule(p, 'heuristic').status).toBe('solved')
    expect(p.events.find((e) => e.id === 'a')?.domain.every((s) => s.start >= 480 && s.end <= 1080)).toBe(true)
  })
  it('ignores other dates/venues but refuses relevant ambiguous multi-day bookings', () => {
    expect(assistedProblem([event('a'), event('other', { location: 'Room B' }), event('tomorrow', { date: '2026-10-10' })], ['a'], 480, 720, false).events).toHaveLength(1)
    expect(() => assistedProblem([event('a'), event('multi', { date: '2026-10-08', endDate: '2026-10-10' })], ['a'], 480, 720, false)).toThrow('spans several days')
  })
  it('does not invent a venue or accept bad times and missing events', () => {
    expect(() => assistedProblem([event('a', { location: '' })], ['a'], 480, 720, false)).toThrow('Add a venue')
    expect(() => assistedProblem([event('a', { startTime: '09:90' })], ['a'], 480, 720, false)).toThrow('Fix the start')
    expect(() => assistedProblem([], ['a'], 480, 720, false)).toThrow('no longer available')
    expect(() => assistedProblem([event('a')], ['a'], NaN, 720, false)).toThrow('valid time range')
  })
  it('reports no fit rather than shortening an event to squeeze it in', () => {
    const p = assistedProblem([event('a', { endTime: '13:00' })], ['a'], 540, 600, false)
    expect(solveSchedule(p, 'heuristic').status).toBe('unsatisfiable')
  })
})
