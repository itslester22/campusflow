import { conflicts, validateProblem } from './scheduling.js'
import type { ScheduleSlot, SchedulingProblem } from './scheduling.js'

export interface SchedulingEvent {
  id: string
  title: string
  organizationId: string
  date: string
  endDate: string | null
  startTime: string
  endTime: string
  location: string
}

export const venueKey = (value: string) => value.trim().normalize('NFKC').toLowerCase().replace(/\s+/g, ' ')
const minutes = (value: string) => /^\d{2}:\d{2}$/.test(value) ? Number(value.slice(0, 2)) * 60 + Number(value.slice(3)) : NaN

/** Generate real alternatives from current bookings, not user-entered CSP tuples. */
export function assistedProblem(catalog: SchedulingEvent[], ids: string[], start: number, end: number, superAdmin: boolean): SchedulingProblem {
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > 20 || new Set(ids).size !== ids.length) throw new Error('Choose between 1 and 20 events.')
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > 1440 || start >= end) throw new Error('Choose a valid time range.')
  const chosen = ids.map((id) => {
    const event = catalog.find((e) => e.id === id)
    if (!event) throw new Error('An event is no longer available. Refresh the event list.')
    if (!superAdmin && event.organizationId === 'global') throw new Error('Global events stay fixed. Choose your organization’s events instead.')
    if (!event.location.trim()) throw new Error(`Add a venue to “${event.title}” in Events first.`)
    return event
  })
  // All visible bookings on affected days and at affected venues are included,
  // even when outside the UI's month filter. Others remain untouched.
  const relevant = catalog.filter((e) => ids.includes(e.id) || chosen.some((c) => e.date <= c.date && (e.endDate || e.date) >= c.date && venueKey(e.location) === venueKey(c.location)))
  if (relevant.length > 40) throw new Error('Too many bookings to check at once. Choose fewer events or one day at a time.')
  const current = (e: SchedulingEvent): ScheduleSlot => {
    if (e.endDate && e.endDate !== e.date) throw new Error(`“${e.title}” spans several days. Split it into daily events in Events before using this helper.`)
    const s = { date: e.date, start: minutes(e.startTime), end: minutes(e.endTime), venue: e.location, resources: [] }
    if (!Number.isFinite(s.start) || !Number.isFinite(s.end) || s.start < 0 || s.end > 1440 || s.start >= s.end || Number(e.startTime.slice(3)) > 59 || Number(e.endTime.slice(3)) > 59) throw new Error(`Fix the start and end time of “${e.title}” in Events first.`)
    return s
  }
  const slots = relevant.map(current)
  const alreadyFits = slots.every((s, i) => (!ids.includes(relevant[i].id) || (s.start >= start && s.end <= end)) && slots.slice(i + 1).every((other) => !conflicts(s, other)))
  return validateProblem({
    // Search hours constrain movable domains only. Fixed bookings can extend
    // beyond the chosen search window and must still block their full interval.
    academicStart: 0, academicEnd: 1440,
    events: relevant.map((e, i) => {
      const original = slots[i]
      const selected = ids.includes(e.id)
      const duration = original.end - original.start
      const domain: ScheduleSlot[] = []
      if (original.start >= start && original.end <= end) domain.push(original)
      if (!alreadyFits && selected) for (let time = start; time + duration <= end; time += 30) {
        if (!domain.some((s) => s.start === time)) domain.push({ ...original, start: time, end: time + duration })
      }
      domain.sort((a, b) => Math.abs(a.start - original.start) - Math.abs(b.start - original.start) || a.start - b.start)
      return { id: e.id, title: e.title, level: e.organizationId === 'global' ? 1 : 3, domain: selected ? domain : [original], ...(!selected ? { fixed: original } : {}) }
    }),
  })
}
