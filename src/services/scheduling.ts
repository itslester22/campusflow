import { auth } from '../lib/firebase/client'
import type { SchedulingProblem, SchedulingResult } from '../../shared/scheduling'
import type { ScheduleSlot } from '../../shared/scheduling'

export interface PlannerEvent {
  id: string
  title: string
  organizationId: string
  date: string
  endDate: string | null
  startTime: string
  endTime: string
  location: string
}
export interface SavedSchedulePlan {
  id: string
  title: string
  problem: SchedulingProblem
  results: Array<SchedulingResult & { cpuMs: number }>
  createdAt: number
  selectedIds?: string[]
  sourceEvents?: Array<ScheduleSlot & { id: string; title: string; organizationId: string }>
}
export async function schedulingRequest<T>(action: string, organizationId: string, payload: Record<string, unknown> = {}): Promise<T> {
  if (!auth.currentUser) throw new Error('Sign in to use the scheduler.')
  const response = await fetch('/api/scheduling', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await auth.currentUser.getIdToken()}` },
    body: JSON.stringify({ ...payload, action, organizationId }),
  })
  const data = await response.json().catch(() => null)
  if (!response.ok || !data?.ok) throw new Error(data?.error || 'The scheduling service is unavailable. Run the full app server, not Vite alone.')
  return data.result as T
}
