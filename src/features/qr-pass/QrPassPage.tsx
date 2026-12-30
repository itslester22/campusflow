import { useEffect, useState } from 'react'
import { MapPin, QrCode, Radio, RefreshCw, Users } from 'lucide-react'
import { useAuth } from '../../providers/AuthProvider'
import { PageHeader } from '../../components/ui/Card'
import { Avatar } from '../../components/ui/Avatar'
import { Badge } from '../../components/ui/Badge'
import { Spinner } from '../../components/ui/Spinner'
import { renderQrDataUrl } from '../../services/qr'
import {
  issueRotatingCredential,
  listCheckingOfficers,
  retireRotatingCredential,
  rotatingQrPayload,
  type ActiveCheckingOfficer,
} from '../../services/antiCheat'
import { listEventsForUser } from '../../services/events'
import { listSessionsForEvent } from '../../services/attendanceSessions'
import {
  ATTENDANCE_SESSION_LABELS,
  type AttendanceSessionDoc,
  type EventItem,
} from '../../types'
import { EMPTY_QR_ROTATION, startQrRotation } from '../../services/qrRotation'

interface LiveSessionContext {
  session: AttendanceSessionDoc
  checkers: ActiveCheckingOfficer[]
}

interface LiveScanStatus {
  event: EventItem
  sessions: LiveSessionContext[]
  signature: string
}

export function QrPassPage() {
  const { profile, firebaseUid, memberships, activeOrgId, isSuperAdmin } = useAuth()
  const [rotation, setRotation] = useState(EMPTY_QR_ROTATION)
  const [scanStatus, setScanStatus] = useState<LiveScanStatus | null>(null)
  const [scanChecked, setScanChecked] = useState(false)
  const profileUid = profile?.uid
  useEffect(() => {
    if (!profileUid || !firebaseUid) return
    return startQrRotation({
      issue: issueRotatingCredential,
      render: (id) => renderQrDataUrl(rotatingQrPayload(id), 520),
      retire: retireRotatingCredential,
      publish: setRotation,
    })
  }, [firebaseUid, profileUid])

  useEffect(() => {
    setScanStatus(null)
    setScanChecked(false)
    const orgIds = memberships.map((membership) => membership.organizationId)
    if (orgIds.length === 0 && !isSuperAdmin) {
      setScanChecked(true)
      return
    }
    let cancelled = false
    let checking = false
    const checkSessions = async () => {
      if (checking) return
      checking = true
      try {
        const events = await listEventsForUser({ organizationIds: orgIds, isSuperAdmin })
        for (const event of events.filter((item) => item.attendance?.enabled)) {
          try {
            const sessions = await listSessionsForEvent(event.id, event.organizationId)
            const openSessions = sessions.filter((session) => session.status === 'open')
            if (openSessions.length > 0) {
              const liveSessions = await Promise.all(openSessions.map(async (session) => {
                let checkers = await listCheckingOfficers(
                  event.id,
                  event.organizationId,
                  session.id
                ).catch(() => [] as ActiveCheckingOfficer[])
                if (checkers.length === 0 && session.venueAnchorId) {
                  checkers = [{
                    id: `${session.id}__${session.venueAnchorId}`,
                    eventId: event.id,
                    sessionId: session.id,
                    organizationId: event.organizationId,
                    userId: session.venueAnchorId,
                    displayName: session.venueAnchorName ?? 'Venue anchor officer',
                    active: true,
                    isVenueAnchor: true,
                  }]
                }
                return { session, checkers }
              }))
              const signature = JSON.stringify(liveSessions.map(({ session, checkers }) => ({
                id: session.id,
                venueName: session.venueName,
                venueNotes: session.venueNotes,
                venueAnchorName: session.venueAnchorName,
                checkers: checkers.map((checker) => [
                  checker.userId,
                  checker.displayName,
                  checker.profilePhotoURL,
                  checker.isVenueAnchor,
                ]),
              })))
              if (!cancelled) {
                setScanStatus((current) => current?.event.id === event.id && current.signature === signature
                  ? current
                  : { event, sessions: liveSessions, signature })
                setScanChecked(true)
              }
              return
            }
          } catch {
            // Continue checking the user's other organizations.
          }
        }
        if (!cancelled) {
          setScanStatus(null)
          setScanChecked(true)
        }
      } catch {
        if (!cancelled) setScanChecked(true)
      } finally {
        checking = false
      }
    }
    void checkSessions()
    const timer = window.setInterval(() => void checkSessions(), 10_000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [memberships, isSuperAdmin])

  if (!profile || !firebaseUid || (!rotation.intervalMs && !rotation.error)) {
    return <Spinner label="Preparing your secure pass…" />
  }

  const org = memberships.find((membership) => membership.organizationId === activeOrgId)

  return (
    <div className="qr-pass-page">
      <PageHeader
        title="Live attendance pass"
        subtitle={rotation.intervalMs
          ? `Present this rotating code in person. It refreshes every ${rotation.intervalMs / 1_000} seconds.`
          : 'Present this rotating code in person.'}
      />

      {scanChecked && !scanStatus && (
        <div className="alert alert-warning qr-pass-status">
          <QrCode size={17} aria-hidden />
          <span>No event is accepting attendance right now. Keep your pass ready for the next session.</span>
        </div>
      )}

      <div className={`qr-pass-layout${scanStatus ? ' has-session' : ''}`}>
        <section className="qr-pass-card live-pass" aria-live="polite">
        <div className="qr-pass-head">
          <img src="/campusflow-logo.svg" alt="CampusFlow" width={40} height={40} className="qr-pass-logo" />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="text-strong" style={{ fontSize: 14 }}>Campus Event Pass</div>
            <div className="text-xs text-tertiary">Secure attendance credential</div>
          </div>
          <Badge color="green"><Radio size={11} /> LIVE</Badge>
        </div>

        <div className="live-pass-body">
          <div className="live-pass-person">
            <Avatar name={profile.displayName} src={profile.photoURL} size={54} />
            <div style={{ minWidth: 0 }}>
              <div className="text-strong">{profile.displayName}</div>
              <div className="text-sm text-secondary">{org?.organizationAcronym || org?.organizationName || profile.email}</div>
            </div>
          </div>

          <div className="live-qr-frame">
            {rotation.qr ? (
              <img src={rotation.qr} alt="Rotating attendance QR code" />
            ) : (
              <div className="live-qr-loading">
                <RefreshCw size={28} className="spin" />
                <span>Refreshing secure code</span>
              </div>
            )}
            <div className="live-qr-corners" aria-hidden />
          </div>

          <div className="live-pass-rotation">
            <span><RefreshCw size={14} aria-hidden /> {rotation.refreshing ? 'Updating code…' : `Refreshes in ${rotation.countdown}s`}</span>
            <span className="live-pass-code">{rotation.credentialId ? rotation.credentialId.slice(0, 8).toUpperCase() : 'PREPARING'}</span>
          </div>
          <div className="live-pass-progress" aria-hidden>
            <span style={{ width: `${rotation.progress}%` }} />
          </div>
          {rotation.error && <div className="alert alert-error">{rotation.error}</div>}
        </div>
        </section>

        {scanStatus && (
          <div
            className="live-pass-context live-pass-context-outside"
            aria-label="Active attendance session details"
            aria-live="polite"
          >
            {scanStatus.sessions.map(({ session, checkers }) => (
              <section className="live-session-context" key={session.id}>
                <strong className="live-session-event">{scanStatus.event.title}</strong>
                <div className="live-session-heading">
                  <span>{ATTENDANCE_SESSION_LABELS[session.session]}</span>
                  <Badge color="green">Open</Badge>
                </div>
                <div className="live-session-detail">
                  <MapPin size={17} aria-hidden />
                  <div>
                    <span className="live-session-label">Attendance venue</span>
                    <strong>{session.venueName || scanStatus.event.location || 'Venue not specified'}</strong>
                    {session.venueNotes && <small>{session.venueNotes}</small>}
                  </div>
                </div>
                <div className="live-session-detail">
                  <Users size={17} aria-hidden />
                  <div>
                    <span className="live-session-label">
                      Active attendance checker{checkers.length === 1 ? '' : 's'}
                    </span>
                    <div className="live-checker-list">
                      {checkers.length > 0 ? checkers.map((checker) => (
                        <span className="live-checker" key={checker.userId}>
                          <Avatar
                            name={checker.displayName || 'Attendance checker'}
                            src={checker.profilePhotoURL}
                            size={24}
                          />
                          <span>{checker.displayName || 'Attendance checker'}</span>
                          {checker.isVenueAnchor && <small>Venue anchor</small>}
                        </span>
                      )) : (
                        <span className="live-checker-empty">No active checker is registered for this session.</span>
                      )}
                    </div>
                  </div>
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
