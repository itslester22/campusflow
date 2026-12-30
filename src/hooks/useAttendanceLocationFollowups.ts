import { useEffect } from 'react'
import type { AttendanceRecord, UserProfile } from '../types'
import { getSessionDoc } from '../services/attendanceSessions'
import { captureAttendanceLocationResult } from '../services/locationIntegrity'
import { recordLocationCheckpoint } from '../services/antiCheat'
import { getAttendanceRuntimeSettings } from '../services/systemIntegrity'

const CHECKPOINTS = [10, 20, 30] as const

export function useAttendanceLocationFollowups(
  profile: UserProfile | null,
  records: AttendanceRecord[] | null
) {
  useEffect(() => {
    if (!profile || !records) return
    const timers: number[] = []
    const run = async (record: AttendanceRecord, checkpointMinutes: 10 | 20 | 30) => {
      const runtime = await getAttendanceRuntimeSettings(record.organizationId).catch(() => null)
      if (!runtime?.locationMonitoringEnabled) return
      const session = record.session ?? 'am_in'
      const sessionDoc = await getSessionDoc(record.eventId, session).catch(() => null)
      if (!sessionDoc || sessionDoc.status !== 'open') return
      const { location, status: locationStatus } = await captureAttendanceLocationResult()
      await recordLocationCheckpoint({
        record,
        profile,
        checkpointMinutes,
        sessionDoc,
        location,
        locationStatus,
      }).catch(() => undefined)
    }

    records
      .filter((record) =>
        (record.status === 'PRESENT' || record.publicStatus === 'PROCESSING')
        && (record.session ?? 'am_in').endsWith('_in')
        && record.submittedAt
      )
      .forEach((record) => {
        const submittedAt = record.submittedAt!.toDate().getTime()
        CHECKPOINTS.forEach((checkpointMinutes) => {
          const dueIn = submittedAt + checkpointMinutes * 60_000 - Date.now()
          if (dueIn < -10 * 60_000 || dueIn > 31 * 60_000) return
          const timer = window.setTimeout(
            () => void run(record, checkpointMinutes),
            Math.max(0, dueIn)
          )
          timers.push(timer)
        })
      })

    return () => timers.forEach((timer) => window.clearTimeout(timer))
  }, [profile, records])
}
