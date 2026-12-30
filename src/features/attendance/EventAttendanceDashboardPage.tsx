import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Html5Qrcode } from 'html5-qrcode'
import {
  Camera,
  CircleDollarSign,
  CreditCard,
  FlipHorizontal,
  Keyboard,
  MapPin,
  MoreHorizontal,
  Play,
  RefreshCw,
  ScanLine,
  Search,
  ShieldCheck,
  Square,
  Undo2,
  Users,
} from 'lucide-react'
import { useAuth } from '../../providers/AuthProvider'
import { useToast } from '../../providers/ToastProvider'
import { useConfirm } from '../../providers/ConfirmProvider'
import { PageHeader } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { Input, Textarea } from '../../components/ui/Input'
import { Modal } from '../../components/ui/Modal'
import { Spinner, EmptyState } from '../../components/ui/Spinner'
import { Avatar } from '../../components/ui/Avatar'
import { Badge } from '../../components/ui/Badge'
import { Menu } from '../../components/ui/Menu'
import { listAttendanceForEvent } from '../../services/attendance'
import {
  listRegistrationsForEventSafe,
  markAbsencesForSession,
  listSessionsForEvent,
  markFinePaid,
  setSessionState,
  updateVenueAnchorLocation,
  unmarkFinePaid,
  unwaiveFine,
  waiveFine,
  waiveAllAbsencesForSession as bulkWaive,
} from '../../services/attendanceSessions'
import { getEvent } from '../../services/events'
import { listMembershipsByOrg } from '../../services/memberships'
import { getUsersByIds } from '../../services/users'
import {
  approveAttendanceVerification,
  listPendingVerifications,
  parseRotatingQrPayload,
  resolveRotatingCredential,
  superAdminForceAttendance,
  submitOfficerAttendanceReview,
  submitSecureAttendance,
} from '../../services/antiCheat'
import { captureAttendanceLocation } from '../../services/locationIntegrity'
import { getAttendanceRuntimeSettings } from '../../services/systemIntegrity'
import {
  createIdScanner,
  findFuzzyMemberMatch,
  fuzzySearchMembers,
  type FuzzyMember,
  type IdScannerController,
  type IdScannerStatus,
} from '../../services/idScanner'
import { hasPermission } from '../../utils/permissions'
import { inferGuidanceFromTimes, inferSessionsFromTimes, money } from '../../utils/fines'
import { errorMessage, formatDateTime } from '../../utils/format'
import {
  ATTENDANCE_SESSION_KEYS,
  ATTENDANCE_SESSION_LABELS,
  type AttendanceRecord,
  type AttendanceSessionDoc,
  type AttendanceSessionKey,
  type AttendanceVerification,
  type AttendanceRuntimeSettings,
  type EventItem,
  type Registration,
} from '../../types'

function scannerParticipationNote(result: {
  scannerRole?: 'ATTENDANCE_CHECKER' | 'APPROVER_ONLY'
  joinedCheckingTeam?: boolean
}) {
  if (result.joinedCheckingTeam) return ' · You joined the attendance checking team'
  if (result.scannerRole === 'APPROVER_ONLY') return ' · Your scan counted as an approval; you remain outside the checking team'
  return ''
}

export function EventAttendanceDashboardPage() {
  const { eventId } = useParams()
  const { profile, memberships, isSuperAdmin, activeOrgId } = useAuth()
  const toast = useToast()
  const confirm = useConfirm()
  const navigate = useNavigate()

  // /manage/attendance has no :eventId — auto-pick the most relevant event
  const [autoEventId, setAutoEventId] = useState<string | null>(null)
  const [switcherEvents, setSwitcherEvents] = useState<EventItem[]>([])
  const effectiveEventId = eventId ?? autoEventId

  const [event, setEvent] = useState<EventItem | null>(null)
  const [orgMembers, setOrgMembers] = useState<(FuzzyMember & { id: string })[]>([])
  const [userPrograms, setUserPrograms] = useState<Record<string, string | undefined>>({})
  const [loading, setLoading] = useState(true)
  const [records, setRecords] = useState<AttendanceRecord[] | null>(null)
  const [registrations, setRegistrations] = useState<Registration[]>([])
  const [sessions, setSessions] = useState<Partial<Record<AttendanceSessionKey, AttendanceSessionDoc>>>({})
  const [selected, setSelected] = useState<AttendanceSessionKey | null>(null)
  const [configOpen, setConfigOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [pendingVerifications, setPendingVerifications] = useState<AttendanceVerification[]>([])
  const [openingSession, setOpeningSession] = useState<AttendanceSessionKey | null>(null)
  const [venueName, setVenueName] = useState('')
  const [venueNotes, setVenueNotes] = useState('')
  const [venueConfirmed, setVenueConfirmed] = useState(false)
  const [runtimeSettings, setRuntimeSettings] = useState<AttendanceRuntimeSettings | null>(null)

  const actorMembership = event
    ? memberships.find((membership) => membership.organizationId === event.organizationId)
    : undefined

  const canManage = event
    ? isSuperAdmin ||
      (event.organizationId !== 'global' &&
        hasPermission(memberships, false, event.organizationId, 'manageAttendance'))
    : false

  const refreshRecords = async () => {
    if (!event) { await load(); return; }
    try {
      const [recs, sessionDocs] = await Promise.all([
        listAttendanceForEvent(event.id, event.organizationId),
        listSessionsForEvent(event.id, event.organizationId),
      ]);
      setRecords(recs);
      const map: Partial<Record<AttendanceSessionKey, AttendanceSessionDoc>> = {};
      sessionDocs.forEach((d) => { map[d.session] = d; });
      setSessions(map);
      setPendingVerifications(runtimeSettings?.approvalsEnabled
        ? await listPendingVerifications(event.organizationId, event.id).catch(() => [])
        : []);
    } catch {
      // A background refresh failure is surfaced by the next full load.
    }
  };

  const load = async () => {
    let id = eventId ?? autoEventId
    if (!id && (activeOrgId || isSuperAdmin)) {
      const { listEventsForUser } = await import('../../services/events')
      const today = new Date().toISOString().slice(0, 10)
      const organizationIds = activeOrgId
        ? [activeOrgId]
        : memberships.map((membership) => membership.organizationId)
      const candidates = (await listEventsForUser({ organizationIds, isSuperAdmin }))
        .filter((candidate) =>
          candidate.attendance?.enabled &&
          (!activeOrgId || candidate.organizationId === activeOrgId)
        )
      setSwitcherEvents(candidates)
      if (candidates.length === 0) {
        setSwitcherEvents([])
        setLoading(false)
        return
      }
      // Soonest upcoming with attendance, else most recent past
      const upcoming = candidates
        .filter((e) => e.date >= today)
        .sort((x, y) => x.date.localeCompare(y.date))
      id = (upcoming[0] ?? candidates.sort((x, y) => y.date.localeCompare(x.date))[0]).id
      setAutoEventId(id)
    }
    if (!id || !profile) {
      setLoading(false)
      return
    }
    // Always keep the switcher list populated so the dropdown never vanishes
    if (activeOrgId && switcherEvents.length === 0) {
      const { listEventsForUser } = await import('../../services/events')
      listEventsForUser({ organizationIds: [activeOrgId], isSuperAdmin })
        .then((list) => setSwitcherEvents(list.filter((e) => e.organizationId === activeOrgId && e.attendance?.enabled)))
        .catch(() => undefined)
    }
    try {
      setLoading(true)
      const e = await getEvent(id)
      setEvent(e)
      if (!e) return
      const [recs, sessionDocs, runtime] = await Promise.all([
        listAttendanceForEvent(e.id, e.organizationId),
        listSessionsForEvent(e.id, e.organizationId),
        getAttendanceRuntimeSettings(e.organizationId),
      ])
      setRuntimeSettings(runtime)
      setRecords(recs)
      const map: Partial<Record<AttendanceSessionKey, AttendanceSessionDoc>> = {}
      sessionDocs.forEach((d) => {
        map[d.session] = d
      })
      setSessions(map)
      setPendingVerifications(runtime.approvalsEnabled
        ? await listPendingVerifications(e.organizationId, e.id).catch(() => [])
        : [])
      if (e.organizationId !== 'global' || isSuperAdmin) {
        let eventRegistrations: Registration[] = []
        try {
          eventRegistrations = await listRegistrationsForEventSafe(e, isSuperAdmin)
          setRegistrations(eventRegistrations)
        } catch {
          setRegistrations([])
        }
        const membershipsForOrg: import('../../types').Membership[] = await listMembershipsByOrg(e.organizationId).catch(() => [])
        const activeMembers = membershipsForOrg.filter((membership) => membership.status === 'ACTIVE')
        const profiles = await getUsersByIds([
          ...activeMembers.map((membership) => membership.userId),
          ...eventRegistrations.map((registration) => registration.userId),
        ]).catch(() => [])
        const programs = Object.fromEntries(profiles.map((user) => [user.uid, user.course]))
        setUserPrograms(programs)
        setOrgMembers(activeMembers.map((membership) => ({
          id: membership.id,
          userId: membership.userId,
          displayName: membership.displayName ?? 'Member',
          email: membership.email,
          photoURL: membership.photoURL,
          program: programs[membership.userId],
        })))
      }
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventId, autoEventId, profile?.uid, activeOrgId])

  const config = event?.attendance
  const enabledSessions = config?.enabled ? config.sessions : []
  const active = selected && enabledSessions.includes(selected) ? selected : enabledSessions[0] ?? null
  const registeredRoster = useMemo<FuzzyMember[]>(() => registrations
    .filter((registration) => registration.status === 'REGISTERED')
    .map((registration) => ({
      userId: registration.userId,
      displayName: registration.displayName,
      email: registration.email,
      program: userPrograms[registration.userId],
    })), [registrations, userPrograms])
  const scanCandidates = useMemo<FuzzyMember[]>(() => {
    const byUserId = new Map<string, FuzzyMember>()
    registrations
      .filter((registration) => registration.status === 'REGISTERED')
      .forEach((registration) => byUserId.set(registration.userId, {
        userId: registration.userId,
        displayName: registration.displayName,
        email: registration.email,
        program: userPrograms[registration.userId],
      }))
    orgMembers.forEach((member) => byUserId.set(member.userId, member))
    return [...byUserId.values()]
  }, [orgMembers, registrations, userPrograms])

  const sessionRecords = (session: AttendanceSessionKey) =>
    (records ?? []).filter((r) => r.eventId === effectiveEventId && (r.session ?? 'am_in') === session)

  const stateOf = (session: AttendanceSessionKey): 'pending' | 'open' | 'closed' =>
    sessions[session]?.status ?? 'pending'

  useEffect(() => {
    if (!event || !active || !profile || !runtimeSettings?.locationMonitoringEnabled) return
    const sessionDoc = sessions[active]
    if (sessionDoc?.status !== 'open' || sessionDoc.venueAnchorId !== profile.uid) return
    const refreshAnchor = async () => {
      const location = await captureAttendanceLocation()
      if (location) await updateVenueAnchorLocation(event.id, active, profile, location).catch(() => undefined)
    }
    const timer = window.setInterval(() => void refreshAnchor(), 60_000)
    return () => window.clearInterval(timer)
  }, [active, event, profile, runtimeSettings?.locationMonitoringEnabled, sessions])

  const toggleSession = async (session: AttendanceSessionKey) => {
    if (!event || !profile) return
    const current = stateOf(session)
    if (current === 'open') {
      const ok = await confirm({
        title: `Close ${ATTENDANCE_SESSION_LABELS[session]}?`,
        message:
          'Scanning stops for this session. Nobody is fined yet — absences are only recorded when you choose “Mark absences” afterwards. This action cannot be undone without reopening.',
        confirmLabel: 'Close session',
        icon: 'alert',
        tone: 'warning',
        confirmPhrase: 'close session',
      })
      if (!ok) return
      setBusy(true)
      try {
        await setSessionState(event, session, 'closed', profile)
        toast.success(`${ATTENDANCE_SESSION_LABELS[session]} closed. Reopen anytime to keep scanning.`)
        await load()
      } catch (err) {
        toast.error(errorMessage(err))
      } finally {
        setBusy(false)
      }
    } else {
      setOpeningSession(session)
      setVenueName(event.location?.trim() ?? '')
      setVenueNotes('')
      setVenueConfirmed(false)
    }
  }

  const openSessionAtVenue = async () => {
    if (!event || !profile || !openingSession || !venueName.trim() || !venueConfirmed) return
    setBusy(true)
    try {
      const venueLocation = runtimeSettings?.locationMonitoringEnabled
        ? await captureAttendanceLocation()
        : null
      await setSessionState(event, openingSession, 'open', profile, {
        venueName: venueName.trim(),
        venueNotes: venueNotes.trim() || null,
        venueLocation,
      }, memberships)
      toast.success(
        venueLocation || !runtimeSettings?.locationMonitoringEnabled
          ? `${ATTENDANCE_SESSION_LABELS[openingSession]} is open. You are the Venue Anchor and first Attendance Checking Officer.`
          : `${ATTENDANCE_SESSION_LABELS[openingSession]} is open. Location is unavailable, so attendance will receive additional review.`
      )
      setOpeningSession(null)
      await load()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const missingForSession = (session: AttendanceSessionKey) => {
    const accountedFor = new Set(sessionRecords(session).map((record) => record.userId))
    return registeredRoster.filter((member) => !accountedFor.has(member.userId))
  }

  const handleWaiveSession = async (session: AttendanceSessionKey) => {
    if (!event || !profile) return
    const ok = await confirm({
      title: `Waive ${ATTENDANCE_SESSION_LABELS[session]}?`,
      message: `Everyone for this session will be marked WAIVED — no one is fined and scanning stops. This is for “we are skipping ${ATTENDANCE_SESSION_LABELS[session]}” (e.g. no PM attendance). Type "waive attendance" to confirm.`,
      confirmLabel: 'Waive session',
      tone: 'warning',
      icon: 'alert',
      confirmPhrase: 'waive attendance',
    })
    if (!ok) return
    setBusy(true)
    try {
      const { waived } = await bulkWaive(event, session, registeredRoster, profile)
      await setSessionState(event, session, 'closed', profile)
      toast.success(waived > 0 ? `${ATTENDANCE_SESSION_LABELS[session]} waived — ${waived} excused, no fines. Session closed.` : `${ATTENDANCE_SESSION_LABELS[session]} waived. Session closed.`)
      await load()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const handleWaiveAll = async (session: AttendanceSessionKey) => {
    if (!event || !profile) return
    const ok = await confirm({
      title: `Waive all absences for ${ATTENDANCE_SESSION_LABELS[session]}?`,
      message:
        'Every unscanned registered member will be excused — no fines. Use when the session is over and rules no longer apply.',
      confirmLabel: 'Waive everyone',
      tone: 'warning',
      icon: 'alert',
    })
    if (!ok) return
    setBusy(true)
    try {
      const { waived } = await bulkWaive(event, session, registeredRoster, profile)
      toast.success(waived > 0 ? `${waived} member${waived === 1 ? '' : 's'} excused — no fines.` : 'Everyone is already accounted for.')
      await load()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const handleMarkAbsences = async (session: AttendanceSessionKey) => {
    if (!event || !profile) return
    const missing = missingForSession(session)
    const fine = config?.fines[session] ?? 0
    const ok = await confirm({
      title: `Mark ${missing.length} absence${missing.length === 1 ? '' : 's'}?`,
      message:
        fine > 0
          ? `Unscanned registered members will be marked ABSENT for ${ATTENDANCE_SESSION_LABELS[session]} and fined ${money(fine, config?.currency ?? 'PHP')} each. You can waive or scan over these later.`
          : `Unscanned registered members will be marked ABSENT for ${ATTENDANCE_SESSION_LABELS[session]}. No fine is configured for this session.`,
      confirmLabel: 'Mark absences',
      icon: 'alert',
      tone: 'warning',
    })
    if (!ok) return
    setBusy(true)
    try {
      const { created, fined } = await markAbsencesForSession(event, session, registeredRoster, profile)
      toast.success(
        created > 0
          ? `${created} absence${created === 1 ? '' : 's'} recorded${fined > 0 ? `, ${fined} member${fined === 1 ? '' : 's'} notified` : ''}.`
          : 'Everyone is already accounted for.'
      )
      await load()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const [waiveTarget, setWaiveTarget] = useState<AttendanceRecord | null>(null)

  const handleWaive = (record: AttendanceRecord) => {
    setWaiveTarget(record)
  }

  const handleWaiveConfirm = async (reason: string) => {
    if (!waiveTarget || !profile) return
    try {
      await waiveFine(waiveTarget, reason, profile)
      toast.success(`Absence waived for ${waiveTarget.displayName}.`)
      setWaiveTarget(null)
      await load()
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }

  const handlePaid = async (record: AttendanceRecord) => {
    if (!profile) return
    try {
      if (record.paid) {
        await unmarkFinePaid(record)
        toast.info('Marked as unpaid.')
      } else {
        await markFinePaid(record, profile)
        toast.success('Marked as paid.')
      }
      await load()
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }

  // ---------- Inline QR + school ID scanning (live scanner console) ----------
  const [scanOpen, setScanOpen] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [scanError, setScanError] = useState('')
  const [scanFeed, setScanFeed] = useState<{ id: string; name: string; message: string; at: string; ok: boolean }[]>([])
  const [manualMode, setManualMode] = useState(false)
  const [manualQuery, setManualQuery] = useState('')
  const [busyMember, setBusyMember] = useState<string | null>(null)
  const [flipped, setFlipped] = useState(false)
  const [autoId, setAutoId] = useState(false)
  const [cooldown, setCooldown] = useState(false)
  const [idStatus, setIdStatus] = useState<IdScannerStatus>({ state: 'idle' })
  const [idCandidate, setIdCandidate] = useState<{
    member: FuzzyMember
    rawText: string
    confidence: number
    score: number
    matchedText: string
    source: 'uppercase' | 'fullText' | 'partial'
    detectedProgram?: string
    programScore?: number
    programAssisted?: boolean
  } | null>(null)
  const [idNoMatch, setIdNoMatch] = useState<{ rawText: string; confidence: number } | null>(null)
  const [confirmingId, setConfirmingId] = useState(false)
  const [presenceConfirmed, setPresenceConfirmed] = useState(false)
  const [manualTarget, setManualTarget] = useState<FuzzyMember | null>(null)
  const [manualReason, setManualReason] = useState('')
  const [rejectTarget, setRejectTarget] = useState<AttendanceVerification | null>(null)
  const [rejectReason, setRejectReason] = useState('')
  const [forceQuery, setForceQuery] = useState('')
  const [forceTarget, setForceTarget] = useState<FuzzyMember | null>(null)
  const [forceAction, setForceAction] = useState<'FORCE_PRESENT' | 'FORCE_TIME_IN' | 'FORCE_TIME_OUT'>('FORCE_PRESENT')
  const [forceReason, setForceReason] = useState('')
  const scannerRef = useRef<Html5Qrcode | null>(null)
  const idScannerRef = useRef<IdScannerController | null>(null)
  const idVideoRef = useRef<HTMLVideoElement | null>(null)
  const idGuideRef = useRef<HTMLDivElement | null>(null)
  const startingScannerRef = useRef(false)
  const processingRef = useRef(false)
  const autoIdRef = useRef(false)
  const idRearmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const qrDecodingRef = useRef(false)
  const qrPollingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const qrPollingRunRef = useRef(0)
  const lastScanAtRef = useRef(0)
  const cooldownTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const scannerDivId = 'inline-qr-decoder'

  const playScannerChirp = () => {
    try {
      const ctx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)()
      const now = ctx.currentTime
      const osc = ctx.createOscillator()
      const sub = ctx.createOscillator()
      const gain = ctx.createGain()
      const subGain = ctx.createGain()
      osc.type = 'square'
      sub.type = 'square'
      osc.frequency.setValueAtTime(2600, now)
      osc.frequency.linearRampToValueAtTime(2800, now + 0.08)
      sub.frequency.setValueAtTime(120, now)
      gain.gain.setValueAtTime(0.45, now)
      gain.gain.exponentialRampToValueAtTime(0.01, now + 0.12)
      subGain.gain.setValueAtTime(0.35, now)
      subGain.gain.exponentialRampToValueAtTime(0.01, now + 0.03)
      osc.connect(gain).connect(ctx.destination)
      sub.connect(subGain).connect(ctx.destination)
      osc.start(now)
      sub.start(now)
      osc.stop(now + 0.12)
      sub.stop(now + 0.03)
      setTimeout(() => void ctx.close(), 300)
    } catch { /* audio blocked */ }
  }

  // Stop the camera whenever the scan panel closes, the session changes, or unmount
  useEffect(() => {
    if (!scanOpen) void stopScanner()
    // stopScanner is intentionally tied to panel/session state, not every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scanOpen, selected])

  useEffect(() => {
    return () => {
      qrPollingRunRef.current += 1
      if (qrPollingTimerRef.current) clearInterval(qrPollingTimerRef.current)
      if (cooldownTimerRef.current) clearTimeout(cooldownTimerRef.current)
      if (idRearmTimerRef.current) clearTimeout(idRearmTimerRef.current)
      try { scannerRef.current?.clear() } catch { /* already clear */ }
      void idScannerRef.current?.destroy()
    }
  }, [])

  const pushScan = (name: string, message: string, ok: boolean) =>
    setScanFeed((f) => [
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name,
        message,
        at: new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit' }),
        ok,
      },
      ...f.slice(0, 24),
    ])

  const resolveScanTarget = async (userId: string): Promise<{ userId: string; displayName: string; email?: string }> => {
    const reg = registrations.find((r) => r.userId === userId && r.status === 'REGISTERED')
    if (reg) return { userId, displayName: reg.displayName, email: reg.email }
    const member = orgMembers.find((m) => m.userId === userId)
    if (member) return { userId, displayName: member.displayName ?? 'Member', email: member.email }
    try {
      const { getUser } = await import('../../services/users')
      const doc0 = await getUser(userId).catch(() => null)
      return { userId, displayName: doc0?.displayName ?? 'Member' }
    } catch {
      return { userId, displayName: 'Member' }
    }
  }

  const handleDecoded = async (raw: string) => {
    if (!event || !active || !profile || processingRef.current) return
    const now = Date.now()
    if (now - lastScanAtRef.current < 1500) return
    const credentialId = parseRotatingQrPayload(raw)
    if (!credentialId) return
    processingRef.current = true
    lastScanAtRef.current = now
    setCooldown(true)
    if (cooldownTimerRef.current) clearTimeout(cooldownTimerRef.current)
    cooldownTimerRef.current = setTimeout(() => setCooldown(false), 1500)
    try {
      const credential = await resolveRotatingCredential(credentialId, event.organizationId)
      const target = await resolveScanTarget(credential.userId)
      const scannerLocation = runtimeSettings?.locationMonitoringEnabled ? await captureAttendanceLocation() : null
      const submission = await submitSecureAttendance({
        event,
        session: active,
        subject: target,
        actor: profile,
        actorMembership,
        actorMemberships: memberships,
        method: 'ROTATING_QR',
        credentialId,
        scannerLocation,
      })
      const { result } = submission
      const msg =
        result === 'recorded'
          ? `${target.displayName} — attendance recorded`
          : result === 'already'
            ? `${target.displayName} — already scanned`
            : runtimeSettings?.approvalsEnabled
              ? `${target.displayName} — verification in progress`
              : `${target.displayName} — attendance submitted`
      pushScan(target.displayName, `${msg}${runtimeSettings?.approvalsEnabled ? scannerParticipationNote(submission) : ''}`, true)
      playScannerChirp()
      try { navigator.vibrate?.([60, 30, 60] as unknown as number) } catch { try { navigator.vibrate?.(60) } catch { /* noop */ } }
      await refreshRecords()
    } catch (err) {
      pushScan('Code not accepted', errorMessage(err), false)
    } finally {
      processingRef.current = false
    }
  }

  const cameraErrorMessage = (cause: unknown) => {
    const message = cause instanceof Error ? cause.message : String(cause)
    if (typeof window !== 'undefined' && !window.isSecureContext) {
      return 'Camera needs HTTPS. Open this site with https:// (or localhost) and allow camera access, then try again. Manual entry is available below.'
    }
    if (/NotAllowed|Permission denied/i.test(message)) {
      return 'Camera permission denied. Allow camera access in your browser settings and tap Retry.'
    }
    if (/NotFound|no camera/i.test(message)) {
      return 'No camera found on this device. Use manual entry below.'
    }
    return `Could not start the camera (${message}). Allow camera access, or use manual entry below.`
  }

  const handleIdResult = ({ rawText, confidence }: { rawText: string; confidence: number }) => {
    const match = findFuzzyMemberMatch(rawText, scanCandidates)
    if (idRearmTimerRef.current) clearTimeout(idRearmTimerRef.current)
    if (match) {
      setPresenceConfirmed(false)
      setIdCandidate({
        member: match.member,
        rawText,
        confidence,
        score: match.score,
        matchedText: match.matchedText,
        source: match.source,
        detectedProgram: match.detectedProgram,
        programScore: match.programScore,
        programAssisted: match.programAssisted,
      })
      setIdNoMatch(null)
    } else {
      setIdCandidate(null)
      setIdNoMatch({ rawText, confidence })
      if (autoIdRef.current) {
        idRearmTimerRef.current = setTimeout(() => {
          if (autoIdRef.current) idScannerRef.current?.resumeAfterMovement()
        }, 900)
      }
    }
  }

  const handleIdState = (status: IdScannerStatus) => {
    if (status.state === 'loading' || status.state === 'reading') setIdNoMatch(null)
    setIdStatus(status)
  }

  const stopQrPolling = () => {
    qrPollingRunRef.current += 1
    if (qrPollingTimerRef.current) clearInterval(qrPollingTimerRef.current)
    qrPollingTimerRef.current = null
    qrDecodingRef.current = false
    try { scannerRef.current?.clear() } catch { /* already clear */ }
    scannerRef.current = null
  }

  const startQrPolling = (video: HTMLVideoElement) => {
    stopQrPolling()
    const run = qrPollingRunRef.current
    const frame = document.createElement('canvas')
    const context = frame.getContext('2d', { willReadFrequently: true })
    if (!context) throw new Error('This browser cannot prepare camera frames for QR scanning.')

    type DetectedBarcode = { rawValue?: string }
    type BarcodeDetectorLike = { detect: (source: CanvasImageSource) => Promise<DetectedBarcode[]> }
    type BarcodeDetectorConstructor = new (options: { formats: string[] }) => BarcodeDetectorLike
    const Detector = (window as unknown as { BarcodeDetector?: BarcodeDetectorConstructor }).BarcodeDetector
    let detector: BarcodeDetectorLike | null = null
    let fallback: Html5Qrcode | null = null
    const ensureFallback = () => {
      if (!fallback) fallback = new Html5Qrcode(scannerDivId, { verbose: false })
      scannerRef.current = fallback
      return fallback
    }
    if (Detector) {
      try { detector = new Detector({ formats: ['qr_code'] }) }
      catch { ensureFallback() }
    } else {
      ensureFallback()
    }

    const readFrame = async () => {
      if (
        run !== qrPollingRunRef.current
        || qrDecodingRef.current
        || processingRef.current
        || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA
        || !video.videoWidth
      ) return

      qrDecodingRef.current = true
      try {
        frame.width = Math.min(900, video.videoWidth)
        frame.height = Math.max(1, Math.round(frame.width * video.videoHeight / video.videoWidth))
        context.drawImage(video, 0, 0, frame.width, frame.height)
        let decoded = ''
        if (detector) {
          try {
            decoded = (await detector.detect(frame))[0]?.rawValue ?? ''
          } catch {
            detector = null
            ensureFallback()
          }
        } else {
          const decoder = ensureFallback()
          const blob = await new Promise<Blob | null>((resolve) => frame.toBlob(resolve, 'image/jpeg', 0.9))
          if (blob) {
            decoded = await decoder
              .scanFile(new File([blob], 'scanner-frame.jpg', { type: blob.type }), false)
              .catch(() => '')
          }
        }
        if (decoded && run === qrPollingRunRef.current) await handleDecoded(decoded)
      } catch {
        // Most frames do not contain a QR code; keep polling quietly.
      } finally {
        qrDecodingRef.current = false
      }
    }

    qrPollingTimerRef.current = setInterval(() => void readFrame(), 500)
    void readFrame()
  }

  const startUnifiedScanner = async () => {
    setScanError('')
    const video = idVideoRef.current
    const guide = idGuideRef.current
    if (!video || !guide) return
    try {
      await idScannerRef.current?.destroy()
      const scanner = createIdScanner({
        video,
        guide,
        autoCapture: autoId,
        autoCaptureDelay: 2500,
        onState: handleIdState,
        onResult: handleIdResult,
        onError: (error) => setScanError(cameraErrorMessage(error)),
      })
      idScannerRef.current = scanner
      await scanner.startCamera()
      startQrPolling(video)
      setScanning(true)
    } catch (error) {
      stopQrPolling()
      await idScannerRef.current?.destroy()
      idScannerRef.current = null
      setScanError(cameraErrorMessage(error))
      setScanning(false)
    }
  }

  const startScanner = async () => {
    if (startingScannerRef.current) return
    startingScannerRef.current = true
    try {
      await startUnifiedScanner()
    } finally {
      startingScannerRef.current = false
    }
  }

  const stopScanner = async () => {
    stopQrPolling()
    if (idRearmTimerRef.current) clearTimeout(idRearmTimerRef.current)
    idRearmTimerRef.current = null
    await idScannerRef.current?.destroy()
    idScannerRef.current = null
    setIdStatus({ state: 'idle' })
    setScanning(false)
  }

  const toggleScan = async () => {
    if (scanOpen) {
      await stopScanner()
      setScanOpen(false)
    } else {
      setScanOpen(true)
    }
  }

  const switchCamera = async () => {
    try {
      await idScannerRef.current?.switchCamera()
    } catch (error) {
      setScanError(cameraErrorMessage(error))
    }
  }

  const toggleAutoId = () => {
    const next = !autoId
    setAutoId(next)
    autoIdRef.current = next
    setIdCandidate(null)
    setIdNoMatch(null)
    if (idRearmTimerRef.current) clearTimeout(idRearmTimerRef.current)
    idRearmTimerRef.current = null
    idScannerRef.current?.setAutoCapture(next)
  }

  // Camera starts as soon as the scan panel opens for an open session
  useEffect(() => {
    if (scanOpen && !scanning && !scanError && active && stateOf(active) === 'open') {
      void startScanner()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scanOpen, active, scanning, scanError])

  const scanIdAgain = () => {
    setIdCandidate(null)
    setPresenceConfirmed(false)
    setIdNoMatch(null)
    if (idRearmTimerRef.current) clearTimeout(idRearmTimerRef.current)
    idRearmTimerRef.current = null
    idScannerRef.current?.reset()
  }

  const captureId = () => {
    setIdNoMatch(null)
    if (idRearmTimerRef.current) clearTimeout(idRearmTimerRef.current)
    idRearmTimerRef.current = null
    void idScannerRef.current?.scanNow()
  }

  const confirmIdAttendance = async () => {
    if (!event || !active || !profile || !idCandidate) return
    if (!presenceConfirmed) {
      toast.error('Confirm that the member is physically present before submitting ID attendance.')
      return
    }
    setConfirmingId(true)
    try {
      const scannerLocation = runtimeSettings?.locationMonitoringEnabled ? await captureAttendanceLocation() : null
      const submission = await submitSecureAttendance({
        event,
        session: active,
        subject: idCandidate.member,
        actor: profile,
        actorMembership,
        actorMemberships: memberships,
        method: 'STUDENT_ID',
        scannerLocation,
      })
      const { result } = submission
      const message =
        result === 'recorded'
          ? `${idCandidate.member.displayName} — attendance recorded`
          : result === 'already'
            ? `${idCandidate.member.displayName} — already scanned`
            : runtimeSettings?.approvalsEnabled
              ? `${idCandidate.member.displayName} — verification in progress`
              : `${idCandidate.member.displayName} — attendance submitted`
      pushScan(idCandidate.member.displayName, `${message}${runtimeSettings?.approvalsEnabled ? scannerParticipationNote(submission) : ''}`, true)
      playScannerChirp()
      await refreshRecords()
      scanIdAgain()
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setConfirmingId(false)
    }
  }

  const handleManualScan = async (member: { userId: string; displayName: string; email?: string }) => {
    setManualTarget(member)
    setManualReason('')
  }

  const confirmManualAttendance = async () => {
    if (!event || !active || !profile || !manualTarget) return
    if (!manualReason.trim()) {
      toast.error('Explain why QR and Student ID could not be used.')
      return
    }
    setBusyMember(manualTarget.userId)
    try {
      const scannerLocation = runtimeSettings?.locationMonitoringEnabled ? await captureAttendanceLocation() : null
      const submission = await submitSecureAttendance({
        event,
        session: active,
        subject: manualTarget,
        actor: profile,
        actorMembership,
        actorMemberships: memberships,
        method: 'MANUAL',
        manualReason,
        scannerLocation,
      })
      const { result } = submission
      const msg =
        result === 'recorded'
          ? `${manualTarget.displayName} — attendance recorded`
          : result === 'already'
            ? `${manualTarget.displayName} — already submitted`
            : runtimeSettings?.approvalsEnabled
              ? `${manualTarget.displayName} — verification in progress`
              : `${manualTarget.displayName} — attendance submitted`
      pushScan(manualTarget.displayName ?? 'Member', `${msg}${runtimeSettings?.approvalsEnabled ? scannerParticipationNote(submission) : ''}`, true)
      setManualTarget(null)
      setManualReason('')
      await refreshRecords()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusyMember(null)
    }
  }

  const approvePending = async (verification: AttendanceVerification) => {
    if (!profile) return
    setBusyMember(verification.id)
    try {
      const location = runtimeSettings?.locationMonitoringEnabled ? await captureAttendanceLocation() : null
      const completed = await approveAttendanceVerification(verification, profile, actorMembership, location)
      toast.success(completed ? 'Attendance recorded.' : 'Approval recorded. Another independent verifier is still required.')
      await refreshRecords()
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusyMember(null)
    }
  }

  const rejectPending = async () => {
    if (!profile || !rejectTarget) return
    if (!rejectReason.trim()) {
      toast.error('A rejection reason is required.')
      return
    }
    setBusyMember(rejectTarget.id)
    try {
      const rejected = await submitOfficerAttendanceReview(
        rejectTarget,
        profile,
        actorMembership,
        'NOT_SEEN',
        rejectReason,
        runtimeSettings?.locationMonitoringEnabled ? await captureAttendanceLocation() : null
      )
      toast.success(rejected ? 'Independent reviews completed; attendance was rejected.' : 'Private “not seen” review recorded. A second independent review is required.')
      setRejectTarget(null)
      setRejectReason('')
      await refreshRecords()
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusyMember(null)
    }
  }

  const markUnsure = async (verification: AttendanceVerification) => {
    if (!profile) return
    setBusyMember(verification.id)
    try {
      await submitOfficerAttendanceReview(verification, profile, actorMembership, 'UNSURE')
      toast.info('Private “unsure” review recorded without changing attendance.')
      await refreshRecords()
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusyMember(null)
    }
  }

  const manualMatches = useMemo(() => {
    return fuzzySearchMembers(manualQuery, scanCandidates)
  }, [manualQuery, scanCandidates])

  const forceMatches = useMemo(() => {
    if (forceQuery.trim().length < 2) return []
    return fuzzySearchMembers(forceQuery, scanCandidates).slice(0, 8)
  }, [forceQuery, scanCandidates])

  const openForceOverride = (
    member: FuzzyMember,
    action: 'FORCE_PRESENT' | 'FORCE_TIME_IN' | 'FORCE_TIME_OUT'
  ) => {
    setForceTarget(member)
    setForceAction(action)
    setForceReason('')
  }

  const confirmForceOverride = async () => {
    if (!event || !active || !profile || !forceTarget) return
    if (!forceReason.trim()) {
      toast.error('Record a reason for this Super Admin override.')
      return
    }
    setBusyMember(forceTarget.userId)
    try {
      await superAdminForceAttendance({
        event,
        session: active,
        subject: forceTarget,
        actor: profile,
        action: forceAction,
        reason: forceReason,
      })
      toast.success(`${forceTarget.displayName} was recorded by Super Admin override.`)
      setForceTarget(null)
      setForceReason('')
      setForceQuery('')
      await refreshRecords()
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusyMember(null)
    }
  }

  if (loading) return <Spinner label="Loading attendance dashboard…" />
  if (!event && !loading && switcherEvents.length === 0 && !eventId)
    return (
      <EmptyState
        icon={Users}
        title="No events with attendance yet"
        subtitle="Create an event and enable attendance scanning — its sessions will open here."
        action={<Button onClick={() => navigate('/manage/events')}>Go to events</Button>}
      />
    )
  if (!event)
    return (
      <EmptyState
        icon={Users}
        title="Event not found"
        action={<Button onClick={() => navigate('/manage/attendance')}>Back to attendance</Button>}
      />
    )
  if (!canManage)
    return (
      <EmptyState
        icon={Users}
        title="No access"
        subtitle="You need the manage attendance permission for this organization."
        action={<Button onClick={() => navigate('/manage/attendance')}>Back to attendance</Button>}
      />
    )

  return (
    <div>
      <div id={scannerDivId} className="qr-decoder-surface" aria-hidden="true" />
      <PageHeader
        title={event.title}
        subtitle={`Attendance · ${event.date}${event.location ? ` · ${event.location}` : ''}`}
        leading={
          switcherEvents.length > 1 ? (
            <select
              className="select"
              style={{ width: 'auto', maxWidth: 260, fontWeight: 600 }}
              value={effectiveEventId ?? ''}
              onChange={(e) => navigate(`/manage/attendance/event/${e.target.value}`)}
              aria-label="Event"
            >
              {switcherEvents.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.title}
                </option>
              ))}
            </select>
          ) : undefined
        }
        actions={
          <Button variant="secondary" onClick={() => navigate('/manage/events')}>
            Edit event
          </Button>
        }
      />

      {!config?.enabled ? (
        <div className="alert alert-warning">
          Attendance is off for this event. Turn it on in Settings, pick the sessions that apply,
          and they will show up here.
        </div>
      ) : enabledSessions.length === 0 ? (
        <div className="alert alert-warning">
          No sessions selected. Open Settings and pick at least one session (for example AM Time-in).
        </div>
      ) : (
        <>
          {/* Session switcher — decides what the whole page shows */}
          <div
            className="tabs seg"
            role="tablist"
            style={{ marginBottom: 18, maxWidth: '100%', flexWrap: 'wrap', borderRadius: 14 }}
          >
            {enabledSessions.map((session) => {
              const state = stateOf(session)
              const present = sessionRecords(session).filter((r) => r.status === 'PRESENT' || r.status === 'PENDING').length
                            const isActive = active === session
              return (
                <button
                  key={session}
                  role="tab"
                  aria-selected={isActive}
                  className={`tab ${isActive ? 'active' : ''}`}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 8, textTransform: 'none' }}
                  onClick={() => setSelected(session)}
                >
                  <span
                    aria-hidden
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: 999,
                      background:
                        state === 'open'
                          ? 'var(--accent)'
                          : state === 'closed'
                            ? 'var(--text-tertiary)'
                            : 'var(--warning)',
                    }}
                  />
                  {ATTENDANCE_SESSION_LABELS[session]}
                  <span className="text-tertiary" style={{ fontWeight: 600 }}>
                    {present}/{registeredRoster.length || '—'}
                  </span>
                </button>
              )
            })}
          </div>

          {active && (
            <SessionPanel
              waiveAllLabel={stateOf(active) === 'closed' ? 'Waive all absences' : undefined}
              onWaiveAll={() => handleWaiveAll(active)}
              config={config}
              session={active}
              sessionDoc={sessions[active]}
              state={stateOf(active)}
              records={sessionRecords(active)}
              registeredCount={registeredRoster.length}
              missing={missingForSession(active).length}
              busy={busy}
              onToggle={() => toggleSession(active)}
              onMarkAbsences={() => handleMarkAbsences(active)}
              onWaiveSession={() => handleWaiveSession(active)}
              scanOpen={scanOpen}
              onToggleScan={() => {
                void toggleScan()
              }}
            />
          )}

          {active && scanOpen && stateOf(active) === 'open' && (
            <div className="card" style={{ marginBottom: 20 }}>
              <div className="section-head scanner-toolbar">
                <span className="section-head-title">
                  <ScanLine size={15} /> QR + ID scanner · {ATTENDANCE_SESSION_LABELS[active]}
                </span>
                <div className="row scanner-toolbar-actions" style={{ gap: 6 }}>
                  <Button size="sm" variant="secondary" onClick={() => setFlipped((v) => !v)} title={flipped ? 'Unmirror camera' : 'Mirror camera'}>
                    <FlipHorizontal size={14} /> {flipped ? 'Unmirror' : 'Mirror'}
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => void switchCamera()} title="Switch camera">
                    <RefreshCw size={14} /> Switch camera
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => void stopScanner()}>
                    Stop
                  </Button>
                </div>
              </div>
              {!scanning && !scanError && <p className="text-tertiary text-sm" style={{ textAlign: 'center', margin: '8px 0' }}>Starting camera…</p>}
              <div className={`id-scanner-stage unified-scanner-stage${flipped ? ' is-mirrored' : ''}`}>
                <video ref={idVideoRef} muted playsInline aria-label="QR code and school ID camera preview" />
                <div ref={idGuideRef} className="id-scanner-guide" aria-hidden="true">
                  <span>{autoId ? 'Hold a clear ID steady · QR is automatic' : 'QR scans automatically · Align an ID here'}</span>
                </div>
                <div className="scanner-live-modes" aria-hidden="true">
                  <span><ScanLine size={13} /> QR auto</span>
                  <span className={autoId ? 'active' : ''}><CreditCard size={13} /> ID {autoId ? 'auto' : 'manual'}</span>
                </div>
                {cooldown && (
                  <div className="scanner-success-overlay">✓ SCANNED • NEXT IN 1.5S</div>
                )}
                {(idStatus.state === 'loading' || idStatus.state === 'reading') && (
                  <div className="id-scanner-progress">
                    <Spinner label={idStatus.state === 'loading' ? 'Preparing text reader…' : `Reading ID… ${Math.round(idStatus.progress * 100)}%`} />
                  </div>
                )}
              </div>
              <div className="scanner-id-controls">
                <div className="scanner-id-copy">
                  <div className="scanner-id-heading">
                    <CreditCard size={16} />
                    <span>Auto ID</span>
                    <label className="scanner-switch">
                      <input
                        type="checkbox"
                        checked={autoId}
                        onChange={toggleAutoId}
                        aria-label="Automatically scan IDs"
                      />
                      <span aria-hidden="true" />
                    </label>
                  </div>
                  <p>
                    {autoId
                      ? 'Looking for a clear, steady ID. Hold the card inside the frame.'
                      : 'QR codes stay automatic. Scan an ID only when the card is sharp and centered.'}
                  </p>
                </div>
                {!autoId && (
                  <Button
                    variant="primary"
                    onClick={captureId}
                    disabled={!scanning || idStatus.state === 'loading' || idStatus.state === 'reading'}
                  >
                    <Camera size={16} />
                    {idStatus.state === 'loading' || idStatus.state === 'reading' ? 'Reading ID…' : 'Scan ID'}
                  </Button>
                )}
              </div>
              {scanError && (<div className="alert alert-error mt-16" style={{display:'flex',gap:8,alignItems:'center',flexWrap:'wrap'}}><span style={{flex:1}}>{scanError}</span><button className="btn btn-secondary btn-sm" onClick={() => { setScanError(''); void startScanner(); }}>Retry</button></div>)}

              {idNoMatch && (
                <div className="alert alert-warning mt-16 id-scan-result">
                  <div>
                    <strong>No confident member match found.</strong>
                    <div className="text-xs" style={{ marginTop: 4 }}>
                      OCR confidence {Math.round(idNoMatch.confidence)}%.{' '}
                      {autoId ? 'Move or reposition the ID to retry automatically.' : 'Adjust the ID and try again.'}
                    </div>
                  </div>
                  <details>
                    <summary>View recognized text</summary>
                    <pre>{idNoMatch.rawText || 'No readable text'}</pre>
                  </details>
                  {!autoId && <Button size="sm" variant="secondary" onClick={scanIdAgain}>Scan again</Button>}
                </div>
              )}

              <div className="section-head" style={{ margin: '16px 2px 8px' }}>
                <span className="section-head-title">
                  <Keyboard size={15} style={{ verticalAlign: -2 }} /> Manual entry · last resort
                </span>
                <button
                  type="button"
                  className="see-all"
                  style={{ background: 'none', border: 'none', cursor: 'pointer' }}
                  onClick={() => setManualMode((m) => !m)}
                >
                  {manualMode ? 'Hide' : 'Search members'}
                </button>
              </div>
              {manualMode && (
                <>
                  <div className="alert alert-warning" style={{ marginBottom: 10 }}>
                    Scan the member&apos;s rotating QR whenever possible. If unavailable, scan the Student ID. Use manual entry only when neither option is available.
                  </div>
                  <input
                    className="input"
                    placeholder="Search attendee name, or paste a scanned code…"
                    value={manualQuery}
                    onChange={(e) => setManualQuery(e.target.value)}
                    aria-label="Search members"
                  />
                  {manualMatches.map((m) => (
                    <div key={m.userId} className="list-row" style={{ paddingLeft: 0, paddingRight: 0 }}>
                      <Avatar name={m.displayName} src={m.photoURL} size={30} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div className="list-row-title">{m.displayName}</div>
                        <div className="list-row-meta">{[m.email, m.program].filter(Boolean).join(' · ')}</div>
                      </div>
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={busyMember === m.userId}
                        onClick={() => handleManualScan(m)}
                      >
                        Start manual review
                      </Button>
                    </div>
                  ))}
                  {manualQuery.trim().length >= 2 && manualMatches.length === 0 && (
                    <p className="text-tertiary text-sm" style={{ padding: '8px 0' }}>
                      <Search size={13} style={{ verticalAlign: -2 }} /> No eligible attendee matches
                      “{manualQuery.trim()}”.
                    </p>
                  )}
                </>
              )}

              <div className="section-head" style={{ margin: '16px 2px 8px' }}>
                <span className="section-head-title">Scan log</span>
                <span className="eyebrow">{scanFeed.length} this session</span>
              </div>
              {scanFeed.length === 0 ? (
                <p className="text-tertiary text-sm">Scans will appear here as members come through.</p>
              ) : (
                <div className="list-surface" style={{ boxShadow: 'none' }}>
                  {scanFeed.map((f) => (
                    <div key={f.id} className="list-row" style={{ padding: '10px 14px' }}>
                      <span
                        className={`list-row-icon ${f.ok ? 'green' : 'red'}`}
                        style={{ width: 34, height: 34 }}
                        aria-hidden
                      >
                        <ScanLine size={16} />
                      </span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div className="list-row-title" style={{ fontSize: 13.5 }}>{f.message}</div>
                        <div className="list-row-meta">{f.at}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {runtimeSettings?.approvalsEnabled && active && pendingVerifications.length > 0 && (
            <ApprovalQueue
              session={active}
              requests={pendingVerifications.filter((item) => item.session === active)}
              currentUserId={profile?.uid ?? ''}
              busyId={busyMember}
              onApprove={(item) => void approvePending(item)}
              onReject={(item) => {
                setRejectTarget(item)
                setRejectReason('')
              }}
              onUnsure={(item) => void markUnsure(item)}
            />
          )}

          {active && isSuperAdmin && (
            <section className="card super-admin-override-panel" style={{ marginBottom: 20 }}>
              <div className="section-head">
                <span className="section-head-title"><ShieldCheck size={16} /> Super Admin override</span>
                <Badge color="red">Fully audited</Badge>
              </div>
              <p className="text-sm text-secondary">
                Force attendance even when this session is closed. Every action requires a reason and permanently records the normal requirements that were bypassed.
              </p>
              <Input
                label="Find a member"
                placeholder="Type at least two letters"
                value={forceQuery}
                onChange={(event) => setForceQuery(event.target.value)}
              />
              {forceMatches.length > 0 && (
                <div className="list-surface">
                  {forceMatches.map((member) => (
                    <div className="list-row" key={member.userId}>
                      <Avatar name={member.displayName} src={member.photoURL} size={34} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div className="list-row-title">{member.displayName}</div>
                        <div className="list-row-meta">{[member.email, member.program].filter(Boolean).join(' · ') || 'Organization member'}</div>
                      </div>
                      <div className="row super-admin-override-actions" style={{ gap: 6 }}>
                        <Button size="sm" variant="secondary" onClick={() => openForceOverride(member, 'FORCE_PRESENT')}>Force Present</Button>
                        <Button
                          size="sm"
                          variant="primary"
                          onClick={() => openForceOverride(member, active.endsWith('_in') ? 'FORCE_TIME_IN' : 'FORCE_TIME_OUT')}
                        >
                          {active.endsWith('_in') ? 'Force Time In' : 'Force Time Out'}
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {active && (
            <SessionRecords
                session={active}
                records={sessionRecords(active)}
                registeredCount={registeredRoster.length}
                fine={config.fines[active] ?? 0}
                currency={config.currency}
                onWaive={handleWaive}
                onPaid={handlePaid}
                onReload={load}
                toast={toast}
              />
          )}
        </>
      )}

      <Modal
        open={Boolean(openingSession)}
        onClose={() => {
          if (!busy) setOpeningSession(null)
        }}
        title={openingSession ? `Open ${ATTENDANCE_SESSION_LABELS[openingSession]}` : 'Open attendance session'}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpeningSession(null)} disabled={busy}>Cancel</Button>
            <Button
              variant="primary"
              onClick={() => void openSessionAtVenue()}
              disabled={busy || !venueName.trim() || !venueConfirmed}
            >
              <Play size={15} /> {busy ? 'Opening…' : 'Open at this venue'}
            </Button>
          </>
        }
      >
        <div style={{ display: 'grid', gap: 16 }}>
          <div className="alert alert-info">
            <strong>You become the Venue Anchor and first Attendance Checking Officer.</strong>
            <div className="text-sm" style={{ marginTop: 4 }}>
              {runtimeSettings?.locationMonitoringEnabled
                ? 'Your location anchors venue checks while this session is open.'
                : 'You are the primary attendance checker for this session.'}
            </div>
          </div>
          <Input
            label="Attendance venue / check-in point"
            value={venueName}
            onChange={(event) => setVenueName(event.target.value)}
            placeholder="Example: Main Campus Gymnasium entrance"
            maxLength={160}
            required
            hint="Be specific when an event has more than one entrance or room."
          />
          <Textarea
            label="Landmark or officer notes"
            value={venueNotes}
            onChange={(event) => setVenueNotes(event.target.value)}
            placeholder="Example: Registration desk beside the stage"
            maxLength={500}
            rows={3}
            hint="Optional. Saved with this attendance session."
          />
          {runtimeSettings?.approvalsEnabled && <div className="alert alert-warning">
            <strong>Attendance checker rules</strong>
            <div className="text-sm" style={{ marginTop: 6 }}>
              <p style={{ margin: 0 }}>
                An <strong>attendance checker</strong> is already part of this session's checking team. A <strong>non-attendance-checking officer</strong> is authorized to scan, but has not joined the team yet.
              </p>
              <ul style={{ margin: '8px 0 0', paddingLeft: 18, display: 'grid', gap: 5 }}>
                <li>
                  If a <strong>non-attendance-checking officer scans someone who is not a checker</strong>, the scan is processed and the scanning officer joins the checking team.
                </li>
                <li>
                  If a <strong>non-attendance-checking officer scans an attendance checker</strong>, it only approves that checker's presence. The scanning officer remains outside the checking team.
                </li>
                <li>
                  If an <strong>attendance checker scans a non-attendance-checking officer</strong>, that officer's attendance is submitted for the required approvals. Being scanned does not add them to the checking team.
                </li>
              </ul>
              <p style={{ margin: '8px 0 0', fontWeight: 700 }}>
                In short: only the person operating the scanner can join the checking team, and not when they scan an existing checker.
              </p>
            </div>
          </div>}
          <label className="physical-presence-confirmation">
            <input
              type="checkbox"
              checked={venueConfirmed}
              onChange={(event) => setVenueConfirmed(event.target.checked)}
            />
            <span>
              <strong>I am physically at this venue and will operate this attendance session.</strong>
              <small>Only the officer actually stationed at the check-in point should open the session.</small>
            </span>
          </label>
        </div>
      </Modal>

      <Modal
        open={Boolean(idCandidate)}
        onClose={scanIdAgain}
        title="Confirm attendance"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={scanIdAgain} disabled={confirmingId}>
              <RefreshCw size={15} /> Scan again
            </Button>
            <Button variant="primary" onClick={() => void confirmIdAttendance()} disabled={confirmingId || !presenceConfirmed}>
              <CreditCard size={15} /> {confirmingId ? 'Submitting…' : runtimeSettings?.approvalsEnabled ? 'Submit for verification' : 'Record attendance'}
            </Button>
          </>
        }
      >
        {idCandidate && (
          <div className="id-confirmation">
            <div className="id-confirmation-member">
              <Avatar name={idCandidate.member.displayName} src={idCandidate.member.photoURL} size={48} />
              <div>
                <div className="list-value">{idCandidate.member.displayName}</div>
                <div className="text-sm text-secondary">
                  {[idCandidate.member.email ?? 'Organization member', idCandidate.member.program].filter(Boolean).join(' · ')}
                </div>
              </div>
            </div>
            <div className="alert alert-info">
              Possible name match · {Math.round(idCandidate.score * 100)}% similarity
              {idCandidate.programAssisted && idCandidate.detectedProgram
                ? ` · program confirmed as ${idCandidate.detectedProgram}`
                : ''}. Confirm the person before recording attendance.
            </div>
            <label className="physical-presence-confirmation">
              <input
                type="checkbox"
                checked={presenceConfirmed}
                onChange={(event) => setPresenceConfirmed(event.target.checked)}
              />
              <span>
                <strong>I confirm that this member is physically present.</strong>
                <small>{runtimeSettings?.approvalsEnabled
                  ? 'Student ID proves identity, not presence. An independent verifier must also approve this attendance.'
                  : 'Student ID proves identity; confirm the person is physically present.'}</small>
              </span>
            </label>
            <div className="text-sm text-secondary">
              {idCandidate.source === 'uppercase'
                ? 'Prioritized uppercase ID text'
                : idCandidate.source === 'partial'
                  ? 'Matched the closest readable name fragment'
                  : 'Matched from the complete OCR result'}:{' '}
              <strong>{idCandidate.matchedText}</strong>
            </div>
            {idCandidate.detectedProgram && (
              <div className="text-sm text-secondary">
                Detected program: <strong>{idCandidate.detectedProgram}</strong>
                {typeof idCandidate.programScore === 'number' && ` · ${Math.round(idCandidate.programScore * 100)}% similarity`}
              </div>
            )}
            <details className="id-scan-result">
              <summary>Recognized ID text · OCR {Math.round(idCandidate.confidence)}%</summary>
              <pre>{idCandidate.rawText || 'No readable text'}</pre>
            </details>
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(manualTarget)}
        onClose={() => setManualTarget(null)}
        title="Manual attendance review"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setManualTarget(null)} disabled={Boolean(busyMember)}>Cancel</Button>
            <Button variant="primary" onClick={() => void confirmManualAttendance()} disabled={Boolean(busyMember) || !manualReason.trim()}>
              <ShieldCheck size={15} /> {runtimeSettings?.approvalsEnabled ? 'Submit for verification' : 'Record attendance'}
            </Button>
          </>
        }
      >
        {manualTarget && (
          <div className="manual-attendance-review">
            <div className="id-confirmation-member">
              <Avatar name={manualTarget.displayName} src={manualTarget.photoURL} size={48} />
              <div>
                <div className="list-value">{manualTarget.displayName}</div>
                <div className="text-sm text-secondary">{manualTarget.email || 'Organization member'}</div>
              </div>
            </div>
            {runtimeSettings?.approvalsEnabled && <div className="alert alert-warning">
              Manual attendance is the lowest-trust method and always requires independent approval.
            </div>}
            <label className="field">
              <span className="label">Why QR and Student ID could not be used</span>
              <textarea
                className="textarea"
                rows={4}
                value={manualReason}
                onChange={(event) => setManualReason(event.target.value)}
                placeholder="Example: member phone is unavailable and the physical ID was left with the registrar"
              />
            </label>
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(rejectTarget)}
        onClose={() => setRejectTarget(null)}
        title="Record a private not-seen review"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setRejectTarget(null)} disabled={Boolean(busyMember)}>Cancel</Button>
            <Button variant="danger" onClick={() => void rejectPending()} disabled={Boolean(busyMember) || !rejectReason.trim()}>
              Record review
            </Button>
          </>
        }
      >
        <label className="field">
          <span className="label">What did you observe?</span>
          <textarea
            className="textarea"
            rows={4}
            value={rejectReason}
            onChange={(event) => setRejectReason(event.target.value)}
            placeholder="State the observable reason for rejection"
          />
        </label>
      </Modal>

      <Modal
        open={Boolean(forceTarget)}
        onClose={() => setForceTarget(null)}
        title={forceAction.replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setForceTarget(null)} disabled={Boolean(busyMember)}>Cancel</Button>
            <Button variant="danger" onClick={() => void confirmForceOverride()} disabled={Boolean(busyMember) || !forceReason.trim()}>
              Confirm override
            </Button>
          </>
        }
      >
        <p className="text-sm text-secondary">
          {forceTarget?.displayName} · {active ? ATTENDANCE_SESSION_LABELS[active] : ''}. Normal approval requirements will be bypassed and the action cannot be removed from the audit trail.
        </p>
        <label className="field">
          <span className="label">Override reason <span className="required">*</span></span>
          <textarea className="textarea" rows={4} value={forceReason} onChange={(event) => setForceReason(event.target.value)} placeholder="Explain why this attendance override is necessary" />
        </label>
      </Modal>

      {waiveTarget && (
        <WaiveModal
          record={waiveTarget}
          onClose={() => setWaiveTarget(null)}
          onConfirm={handleWaiveConfirm}
        />
      )}

            {configOpen && event && config && (
        <div className="alert alert-info" style={{ marginTop: 16 }}>
          Attendance scope (AM / PM / whole day) is set on the event itself. <button className="btn btn-secondary btn-sm" onClick={() => navigate('/manage/events')}>Go to event editor</button>
          <button className="btn btn-ghost btn-sm" onClick={() => setConfigOpen(false)} style={{ marginLeft: 8 }}>Dismiss</button>
        </div>
      )}
    </div>
  )
}

function ApprovalQueue({
  session,
  requests,
  currentUserId,
  busyId,
  onApprove,
  onReject,
  onUnsure,
}: {
  session: AttendanceSessionKey
  requests: AttendanceVerification[]
  currentUserId: string
  busyId: string | null
  onApprove: (request: AttendanceVerification) => void
  onReject: (request: AttendanceVerification) => void
  onUnsure: (request: AttendanceVerification) => void
}) {
  if (requests.length === 0) return null
  return (
    <section className="verification-queue" aria-labelledby="verification-queue-title">
      <div className="section-head">
        <span className="section-head-title" id="verification-queue-title">
          <ShieldCheck size={16} /> Independent verification
        </span>
        <Badge color="yellow">{requests.length} pending</Badge>
      </div>
      <p className="text-sm text-secondary verification-queue-intro">
        Confirm only people you can physically see. One human UID can fill only one approval slot.
      </p>
      <div className="list-surface verification-list">
        {requests.map((request) => {
          const approvers = request.approvers ?? []
          const alreadyApproved = approvers.some((approver) => approver.userId === currentUserId)
          const isSubject = request.subjectId === currentUserId
          return (
            <article className="list-row verification-row" key={request.id}>
              <span className="verification-method" aria-hidden>
                {request.method === 'STUDENT_ID' ? <CreditCard size={18} /> : <Keyboard size={18} />}
              </span>
              <div className="verification-main">
                <div className="list-row-title">{request.subjectName}</div>
                <div className="list-row-meta">
                  {ATTENDANCE_SESSION_LABELS[session]} · {request.method === 'STUDENT_ID' ? 'Student ID' : request.method === 'MANUAL' ? 'Manual entry' : 'Attendance'}
                </div>
                <div className="verification-slots" aria-label={`${approvers.length} of ${request.requiredApprovals} approvals`}>
                  {Array.from({ length: request.requiredApprovals }, (_, index) => (
                    <span key={index} className={index < approvers.length ? 'filled' : ''} />
                  ))}
                  <small>{approvers.length}/{request.requiredApprovals} verified</small>
                </div>
                {request.requiresIntegrity && !request.integrityConfirmedAt && <div className="list-row-meta">Member Integrity confirmation is also required.</div>}
              </div>
              <div className="verification-actions">
                <Button
                  size="sm"
                  variant="primary"
                  disabled={busyId === request.id || alreadyApproved || isSubject}
                  onClick={() => onApprove(request)}
                >
                  {alreadyApproved ? 'Approval recorded' : isSubject ? 'Your attendance' : 'Confirm present'}
                </Button>
                <Button size="sm" variant="secondary" disabled={busyId === request.id || isSubject} onClick={() => onReject(request)}>
                  Not seen
                </Button>
                <Button size="sm" variant="ghost" disabled={busyId === request.id || isSubject} onClick={() => onUnsure(request)}>
                  Unsure
                </Button>
              </div>
            </article>
          )
        })}
      </div>
    </section>
  )
}

// ---------- Selected session: control panel ----------

function SessionPanel({
  config,
  session,
  sessionDoc,
  state,
  records,
  registeredCount,
  missing,
  busy,
  onToggle,
  onMarkAbsences,
  onWaiveSession,
  scanOpen,
  onToggleScan,
}: {
  config: NonNullable<EventItem['attendance']>
  session: AttendanceSessionKey
  sessionDoc?: AttendanceSessionDoc
  state: 'pending' | 'open' | 'closed'
  records: AttendanceRecord[]
  registeredCount: number
  missing: number
  busy: boolean
  onToggle: () => void
  onMarkAbsences: () => void
  onWaiveSession?: () => void
  waiveAllLabel?: string
  onWaiveAll?: () => void
  scanOpen: boolean
  onToggleScan: () => void
}) {
  const present = records.filter((r) => r.status === 'PRESENT' || r.status === 'PENDING').length
  const absent = records.filter((r) => r.status === 'ABSENT').length
  const fine = config.fines[session] ?? 0

  return (
    <div
      className="card"
      style={{ display: 'flex', gap: 20, alignItems: 'center', flexWrap: 'wrap', marginBottom: 20 }}
    >
      <div style={{ flex: '1 1 260px', minWidth: 0 }}>
        <div className="row" style={{ gap: 8, marginBottom: 4 }}>
          <span className="section-head-title" style={{ fontSize: 17 }}>
            {ATTENDANCE_SESSION_LABELS[session]}
          </span>
          {state === 'open' ? (
            <Badge color="green">Accepting scans</Badge>
          ) : state === 'closed' ? (
            <Badge>Closed</Badge>
          ) : (
            <Badge color="yellow">Not started</Badge>
          )}
        </div>
        <div className="text-sm text-secondary">
          {(config.guidance?.[session] || config.guidanceEnd?.[session]) ? `Guidance ${config.guidance?.[session] ?? ''}${config.guidanceEnd?.[session] ? ' — ' + config.guidanceEnd[session] : ''}` : 'No guidance time'}
          {fine > 0 ? ` · Absence fine ${money(fine, config.currency)}` : ' · No fine'}
        </div>
        {state === 'open' && (
          <div className="text-sm text-secondary" style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6 }}>
            <MapPin size={14} aria-hidden />
            <span>
              {sessionDoc?.venueName || 'Venue location captured'}
              {sessionDoc?.venueAnchorName ? ` · Anchor: ${sessionDoc.venueAnchorName}` : ''}
              {sessionDoc?.checkingOfficerIds?.length ? ` · ${sessionDoc.checkingOfficerIds.length} checker${sessionDoc.checkingOfficerIds.length === 1 ? '' : 's'}` : ''}
            </span>
          </div>
        )}
        <div className="text-xs text-tertiary" style={{ marginTop: 4 }}>
          {state === 'open'
            ? 'Members scanned now are marked present. Close the session to fine anyone who was not scanned.'
            : state === 'closed'
              ? 'Reopen to keep scanning, or fine anyone who was not scanned.'
              : 'Open the session to start accepting scans.'}
        </div>
      </div>

      <div className="scanner-metrics" style={{ flex: '1 1 280px', maxWidth: 360 }}>
        <div className="scanner-metric">
          <div className="scanner-metric-value">{registeredCount || '—'}</div>
          <div className="scanner-metric-label">Registered</div>
        </div>
        <div className="scanner-metric">
          <div className="scanner-metric-value" style={{ color: 'var(--accent-strong)' }}>{present}</div>
          <div className="scanner-metric-label">{state === 'open' ? 'Submitted' : 'Present'}</div>
        </div>
        <div className="scanner-metric">
          <div className="scanner-metric-value" style={{ color: absent > 0 ? 'var(--danger)' : 'var(--text)' }}>{absent}</div>
          <div className="scanner-metric-label">Absent</div>
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div className="row" style={{ gap: 8 }}>
          <Button variant={state === 'open' ? 'danger' : 'primary'} onClick={onToggle} disabled={busy} style={{ flex: 1 }}>
            {state === 'open' ? (
              <>
                <Square size={15} /> Close session
              </>
            ) : (
              <>
                <Play size={15} /> {state === 'closed' ? 'Reopen session' : 'Open session'}
              </>
            )}
          </Button>
          {onWaiveSession && (
            <Button variant="secondary" onClick={onWaiveSession} disabled={busy} title="Waive this session — everyone excused, no fines" style={{ flexShrink: 0 }}>
              Waive
            </Button>
          )}
        </div>
        {state === 'open' && (
          <Button variant={scanOpen ? 'danger' : 'secondary'} block onClick={onToggleScan}>
            <ScanLine size={15} /> {scanOpen ? 'Stop scanning' : 'Scan attendees'}
          </Button>
        )}
        {state === 'open' && (
          <div className="text-xs text-success" style={{ marginTop: 4 }}>
            Close the session, then click “Mark absences” to fine anyone not scanned.
          </div>
        )}
        {state === 'closed' && missing > 0 && (
          <Button variant="secondary" block onClick={onMarkAbsences} disabled={busy}>
            <CircleDollarSign size={15} />
            Mark {missing} absence{missing === 1 ? '' : 's'}
          </Button>
        )}
        {state === 'closed' && missing === 0 && (
          <Badge color="green" >
            All {registeredCount || present} accounted for
          </Badge>
        )}
      </div>
    </div>
  )
}

// ---------- Selected session: records ----------

function SessionRecords({
  session,
  records,
  registeredCount,
  fine,
  currency,
  onWaive,
  onPaid,
  onReload,
  toast,
}: {
  session: AttendanceSessionKey
  records: AttendanceRecord[]
  registeredCount: number
  fine: number
  currency: string
  onWaive: (r: AttendanceRecord) => void
  onPaid: (r: AttendanceRecord) => void
  onReload: () => Promise<void>
  toast: ReturnType<typeof useToast>
}) {
  const [menuFor, setMenuFor] = useState<string | null>(null)
  const [menuBtn, setMenuBtn] = useState<HTMLButtonElement | null>(null)

  return (
    <>
      <div className="section-head" style={{ margin: '4px 2px 8px' }}>
        <span className="section-head-title">{ATTENDANCE_SESSION_LABELS[session]} records</span>
        <span className="eyebrow">
          {records.length} scanned
          {registeredCount > 0 ? ` · ${registeredCount} registered` : ' · No registrations'}
        </span>
      </div>

      {records.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No records for this session yet"
          subtitle="Scan member QR codes or school IDs while the session is open, or close it to mark everyone absent."
        />
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Member</th>
                <th>Status</th>
                <th>Scanned</th>
                <th>Fine</th>
                <th style={{ width: 170 }}></th>
              </tr>
            </thead>
            <tbody>
              {records.map((r) => {
                const lineStatus =
                  r.status === 'PRESENT' || r.status === 'PENDING'
                    ? null
                    : r.paid
                      ? 'paid'
                      : r.waived
                        ? 'waived'
                        : fine > 0
                          ? 'due'
                          : 'nofine'
                return (
                  <tr key={r.id}>
                    <td className="text-strong">{r.displayName}</td>
                    <td>
                      {r.status === 'PENDING' ? (
                        <Badge color="yellow">Processing</Badge>
                      ) : r.status === 'PRESENT' ? (
                        <Badge color="green">Present</Badge>
                      ) : r.waived ? (
                        <Badge color="green">Waived</Badge>
                      ) : (
                        <Badge color="red">Absent</Badge>
                      )}
                    </td>
                    <td className="text-tertiary">{((session.endsWith('_out') ? r.checkedOutAt : r.checkedInAt) ?? r.recordedAt) ? formatDateTime(((session.endsWith('_out') ? r.checkedOutAt : r.checkedInAt) ?? r.recordedAt)!) : '—'}</td>
                    <td>
                      {r.status === 'PRESENT' || r.status === 'PENDING' ? (
                        <span className="text-tertiary">—</span>
                      ) : lineStatus === 'nofine' ? (
                        <span className="text-tertiary">No fine set</span>
                      ) : lineStatus === 'due' ? (
                        <span className="text-danger">{money(fine, currency)}</span>
                      ) : lineStatus === 'waived' ? (
                        <Badge color="green">Waived</Badge>
                      ) : (
                        <Badge color="blue">Paid</Badge>
                      )}
                    </td>
                    <td>
                      <div className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>
                        {r.status === 'ABSENT' && !r.waived && (
                          <Button size="sm" variant="ghost" className="text-success" onClick={() => onWaive(r)}>
                            Waive
                          </Button>
                        )}
                        <button
                          ref={menuFor === r.id ? setMenuBtn : undefined}
                          className="icon-btn icon-btn-sm"
                          onClick={() => setMenuFor(menuFor === r.id ? null : r.id)}
                          aria-label={`Actions for ${r.displayName}`}
                          aria-haspopup="menu"
                          aria-expanded={menuFor === r.id}
                        >
                          <MoreHorizontal size={17} />
                        </button>
                        {menuFor === r.id && (
                          <Menu
                            open
                            onClose={() => setMenuFor(null)}
                            anchor={menuBtn}
                            align="right"
                            items={[
                              ...(r.status === 'ABSENT' && fine > 0 && !r.paid && !r.waived
                                ? [
                                    {
                                      label: 'Waive fine',
                                      icon: <CircleDollarSign size={16} />,
                                      onSelect: () => onWaive(r),
                                    },
                                    {
                                      label: 'Mark fine paid',
                                      icon: <CircleDollarSign size={16} />,
                                      onSelect: () => {
                                        void onPaid(r)
                                      },
                                    },
                                  ]
                                : []),
                              ...(r.status === 'ABSENT' && r.waived
                                ? [
                                    {
                                      label: 'Unwaive fine',
                                      icon: <Undo2 size={16} />,
                                      onSelect: () =>
                                        unwaiveFine(r)
                                          .then(onReload)
                                          .catch((e) => toast.error(errorMessage(e))),
                                    },
                                  ]
                                : []),
                              ...(r.status === 'ABSENT' && r.paid
                                ? [
                                    {
                                      label: 'Unmark paid',
                                      icon: <Undo2 size={16} />,
                                      onSelect: () => {
                                        void onPaid(r)
                                      },
                                    },
                                  ]
                                : []),
                            ]}
                          />
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}

// ---------- Config editor modal ----------

function ConfigModal({
  event,
  config,
  onClose,
  onSaved,
}: {
  event: EventItem
  config: NonNullable<EventItem['attendance']>
  onClose: () => void
  onSaved: () => void
}) {
  const { profile } = useAuth()
  const [cfg, setCfg] = useState(config)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const handleSave = async () => {
    if (!profile) return
    setBusy(true)
    setError('')
    try {
      const { updateEvent } = await import('../../services/events')
      await updateEvent(event.id, {
        attendance: { ...cfg, sessions: cfg.enabled ? cfg.sessions : [] },
      })
      onSaved()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Attendance settings"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" onClick={handleSave} disabled={busy}>
            {busy ? 'Saving…' : 'Save settings'}
          </Button>
        </>
      }
    >
      {error && <div className="alert alert-error">{error}</div>}
      <label className="perm-item" style={{ marginBottom: 12 }}>
        <input
          type="checkbox"
          checked={cfg.enabled}
          onChange={(e) => {
            const on = e.target.checked
            setCfg((c) =>
              on
                ? {
                    ...c,
                    enabled: true,
                    sessions: inferSessionsFromTimes(event.startTime, event.endTime),
                    guidance: { ...inferGuidanceFromTimes(event.startTime, event.endTime), ...c.guidance },
                  }
                : { ...c, enabled: false }
            )
          }}
        />
        Attendance enabled for this event
      </label>
      <div className="section-head">
        <span className="section-head-title">Sessions &amp; fines</span>
        <button
          type="button"
          className="see-all"
          style={{ background: 'none', border: 'none', cursor: 'pointer' }}
          onClick={() =>
            setCfg((c) => ({
              ...c,
              sessions: inferSessionsFromTimes(event.startTime, event.endTime),
              guidance: inferGuidanceFromTimes(event.startTime, event.endTime),
            }))
          }
        >
          Auto-fill from event time
        </button>
      </div>
      {ATTENDANCE_SESSION_KEYS.map((key) => {
        const on = cfg.sessions.includes(key)
        return (
          <div key={key} className="row-between" style={{ padding: '7px 0', borderBottom: '1px solid var(--border)' }}>
            <label className="perm-item" style={{ margin: 0, flex: '0 0 auto' }}>
              <input
                type="checkbox"
                checked={on}
                onChange={(e) =>
                  setCfg((c) => ({
                    ...c,
                    sessions: e.target.checked ? [...c.sessions, key] : c.sessions.filter((x) => x !== key),
                  }))
                }
              />
              {ATTENDANCE_SESSION_LABELS[key]}
            </label>
            <div className="row" style={{ gap: 8 }}>
              <input
                type="time"
                className="input"
                style={{ width: 120, padding: '6px 10px' }}
                disabled={!on}
                value={cfg.guidance?.[key] ?? ''}
                onChange={(e) => setCfg((c) => ({ ...c, guidance: { ...c.guidance, [key]: e.target.value } }))}
                aria-label={`${ATTENDANCE_SESSION_LABELS[key]} guidance start`}
              />
              <span style={{color:'var(--text-tertiary)'}}>—</span>
              <input
                type="time"
                className="input"
                style={{ width: 95, padding: '6px 8px' }}
                value={cfg.guidanceEnd?.[key] ?? ''}
                onChange={(e) => setCfg((c) => ({ ...c, guidanceEnd: { ...c.guidanceEnd, [key]: e.target.value } }))}
                aria-label={`${ATTENDANCE_SESSION_LABELS[key]} guidance end`}
              />
              <input
                type="number"
                min={0}
                className="input"
                style={{ width: 110, padding: '6px 10px' }}
                disabled={!on}
                value={cfg.fines[key] ?? 0}
                onChange={(e) => setCfg((c) => ({ ...c, fines: { ...c.fines, [key]: Number(e.target.value) || 0 } }))}
                aria-label={`${ATTENDANCE_SESSION_LABELS[key]} fine`}
              />
              <span className="text-xs text-tertiary" style={{ width: 34 }}>
                {cfg.currency === 'PHP' ? '₱' : cfg.currency}
              </span>
            </div>
          </div>
        )
      })}
      <div className="form-row mt-16">
        <Input
          label="Currency code"
          name="cfg-currency"
          value={cfg.currency}
          onChange={(e) => setCfg((c) => ({ ...c, currency: e.target.value.toUpperCase() }))}
        />
      </div>
      <label className="perm-item" style={{ marginTop: 12 }}>
        <input type="checkbox" checked={cfg.mandatory ?? true} onChange={(e) => setCfg((c) => ({ ...c, mandatory: e.target.checked }))} />
        Mandatory attendance (absences carry fines)
      </label>
      <div className="field-hint">
        When off, absences are recorded for the record but no fines attach.
        Officers open/close sessions manually; times are guidance only.
      </div>
    </Modal>
  )
}

void ConfigModal

// ---------- Waive with reason ----------

function WaiveModal({
  record,
  onClose,
  onConfirm,
}: {
  record: AttendanceRecord
  onClose: () => void
  onConfirm: (reason: string) => void
}) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)

  return (
    <Modal open onClose={onClose} title="Waive attendance" size="sm">
      <div className="confirm-body" style={{ alignItems: 'flex-start', textAlign: 'left' }}>
        <div className="confirm-title">
          Waive {ATTENDANCE_SESSION_LABELS[record.session ?? 'am_in']} for {record.displayName}?
        </div>
        <p className="confirm-message" style={{ maxWidth: 'none' }}>
          Their absence for “{record.eventTitle}” will be marked as waived — no fine is due, and
          they will be notified.
        </p>
        <div className="field" style={{ width: '100%', marginTop: 12 }}>
          <label className="label" htmlFor="waive-reason">Reason (optional)</label>
          <input
            id="waive-reason"
            className="input"
            placeholder="e.g. Excused absence, represented the school…"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            autoFocus
          />
        </div>
        <div className="confirm-actions">
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={busy}
            onClick={() => {
              setBusy(true)
              onConfirm(reason)
            }}
          >
            {busy ? 'Waiving…' : 'Waive attendance'}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
