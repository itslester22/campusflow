import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ATTENDANCE_SESSION_KEYS,
  ATTENDANCE_SESSION_LABELS,
  type OrganizationAttendanceDefaults,
} from '../../types'
import { useAuth } from '../../providers/AuthProvider'
import { PageHeader, Card } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { Badge } from '../../components/ui/Badge'
import { Avatar } from '../../components/ui/Avatar'
import { OrganizationLogo } from '../../components/ui/OrganizationLogo'
import { Spinner } from '../../components/ui/Spinner'
import { Input, Textarea } from '../../components/ui/Input'
import { uploadImage } from '../../services/storage'
import { getCollege, getOrganization, updateOrganization } from '../../services/organizations'
import { listMembershipsByOrg, countMembersByOrg } from '../../services/memberships'
import { listEventsForUser } from '../../services/events'
import { listMeetings } from '../../services/meetings'
import { useToast } from '../../providers/ToastProvider'
import { hasPermission, roleLabel } from '../../utils/permissions'
import { errorMessage } from '../../utils/format'
import type { Organization, College, Membership, EventItem, Meeting } from '../../types'

export function OrganizationPage() {
  const { memberships, activeOrgId, isSuperAdmin } = useAuth()
  const [org, setOrg] = useState<Organization | null>(null)
  const [college, setCollege] = useState<College | null>(null)
  const [members, setMembers] = useState<Membership[] | null>(null)
  const [events, setEvents] = useState<EventItem[]>([])
  const [meetings, setMeetings] = useState<Meeting[]>([])
  const [memberCount, setMemberCount] = useState<number | null>(null)
  const [error, setError] = useState('')

  const membership = memberships.find((m) => m.organizationId === activeOrgId) ?? memberships[0]
  const orgId = membership?.organizationId ?? null

  const canManageEvents =
    isSuperAdmin ||
    (orgId
      ? hasPermission(memberships, false, orgId, 'createEvent') ||
        hasPermission(memberships, false, orgId, 'editEvent') ||
        hasPermission(memberships, false, orgId, 'deleteEvent')
      : false)
  const canManageMembers =
    isSuperAdmin ||
    (orgId ? hasPermission(memberships, false, orgId, 'manageMembers') : false)

  useEffect(() => {
    let cancelled = false
    const run = async () => {
      if (!orgId) return
      try {
        setError('')
        const [orgData, count, memberList] = await Promise.all([
          getOrganization(orgId),
          countMembersByOrg(orgId),
          listMembershipsByOrg(orgId),
        ])
        if (cancelled) return
        setOrg(orgData)
        setMemberCount(count)
        setMembers(memberList)
        if (orgData?.collegeId) setCollege(await getCollege(orgData.collegeId))
        const [allEvents, orgMeetings] = await Promise.all([
          listEventsForUser({ organizationIds: [orgId], isSuperAdmin: false }),
          listMeetings(orgId),
        ])
        if (cancelled) return
        setEvents(allEvents.filter((e) => e.organizationId === orgId))
        setMeetings(orgMeetings)
      } catch (err) {
        if (!cancelled) setError(errorMessage(err))
      }
    }
    run()
    return () => {
      cancelled = true
    }
  }, [orgId])

  if (!orgId) {
    return (
      <Card>
        <p className="text-secondary">You are not a member of any organization.</p>
      </Card>
    )
  }

  const admins = (members ?? []).filter((m) => m.role === 'ADMIN')
  const moderators = (members ?? []).filter((m) => m.role === 'MODERATOR')
  const regularMembers = (members ?? []).filter((m) => m.role === 'MEMBER')

  return (
    <div>
      {error && <div className="alert alert-error">{error}</div>}

      {org && (
        <div className="org-hero-card">
          <OrganizationLogo
            className="org-hero-logo"
            src={org.imageURL}
            acronym={org.acronym}
            name={org.name}
            pixelSize={160}
          />
          <div style={{ flex: 1, minWidth: 200 }}>
            <div className="org-hero-name">{org.name}</div>
            <div className="org-hero-sub">
              {college ? `${college.name} (${college.acronym})` : 'College not set'}
              {org.description ? ` · ${org.description}` : ''}
            </div>
          </div>
          <Badge color={org.active === false ? 'red' : 'green'}>{org.active === false ? 'Disabled' : 'Active'}</Badge>
        </div>
      )}

      <div className="org-metrics" aria-label="Organization summary">
        <div className="tint-chip green">
          <span className="num">{memberCount ?? '…'}</span>
          <span className="lbl">Members</span>
        </div>
        <div className="tint-chip blue">
          <span className="num">{moderators.length}</span>
          <span className="lbl">Officers</span>
        </div>
        <div className="tint-chip purple">
          <span className="num">{events.length}</span>
          <span className="lbl">Events</span>
        </div>
        <div className="tint-chip yellow">
          <span className="num">{meetings.length}</span>
          <span className="lbl">Meetings</span>
        </div>
      </div>

      <div className="grid-2">
        <div>
          <div className="section-head" style={{ margin: '0 2px 10px' }}>
            <span className="section-head-title">Upcoming events</span>
            <Link to={canManageEvents ? "/manage/events" : "/events"} className="see-all">See all</Link>
          </div>
          {events.filter((e) => e.date >= new Date().toISOString().slice(0, 10)).length === 0 ? (
            <Card>
              <p className="text-tertiary text-sm">
                {canManageEvents ? (
                  <>Nothing scheduled. <Link to="/manage/events">Create an event</Link> to get members involved.</>
                ) : (
                  'No upcoming events scheduled at this time.'
                )}
              </p>
            </Card>
          ) : (
            <div className="list-surface">
              {events
                .filter((e) => e.date >= new Date().toISOString().slice(0, 10))
                .sort((a, b) => (a.date < b.date ? -1 : 1))
                .slice(0, 4)
                .map((e) => {
                  const [ey, em, ed] = e.date.split('-').map(Number)
                  const edate = ey ? new Date(ey, em - 1, ed) : null
                  return (
                    <Link
                      key={e.id}
                      to={canManageEvents ? "/manage/events" : `/events/${e.id}`}
                      className="list-row"
                      style={{ textDecoration: 'none', color: 'inherit' }}
                    >
                      <span className="event-date-block" aria-hidden style={{ width: 48 }}>
                        <span className="mon">{edate ? edate.toLocaleString('en-US', { month: 'short' }) : ''}</span>
                        <span className="day" style={{ fontSize: 17 }}>{ed ?? ''}</span>
                      </span>
                      <span style={{ flex: 1, minWidth: 0 }}>
                        <span className="list-row-title" style={{ display: 'block' }}>{e.title}</span>
                        <span className="list-row-meta" style={{ display: 'block' }}>
                          {e.startTime} · {e.location}
                        </span>
                      </span>
                      <Badge>{e.registeredCount ?? 0} in</Badge>
                    </Link>
                  )
                })}
            </div>
          )}
        </div>

        <div>
          <div className="section-head" style={{ margin: '0 2px 10px' }}>
            <span className="section-head-title">Leadership</span>
            {canManageMembers && <Link to="/manage/members" className="see-all">Manage</Link>}
          </div>
          <div className="list-surface">
            {members === null ? (
              <Spinner />
            ) : (
              <>
                {[...admins, ...moderators].map((m) => (
                  <div key={m.id} className="list-row">
                    <Avatar name={m.displayName} src={m.photoURL} size={40} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="list-row-title">{m.displayName}</div>
                      <div className="list-row-meta">{m.officerPosition ?? roleLabel(m.role)}</div>
                    </div>
                    <Badge color={m.role === 'ADMIN' ? 'green' : 'blue'}>{m.role === 'ADMIN' ? 'Admin' : 'Officer'}</Badge>
                  </div>
                ))}
                {admins.length + moderators.length === 0 && (
                  <div className="list-row">
                    <p className="text-tertiary text-sm">
                      {canManageMembers ? (
                        <>No officers assigned yet. <Link to="/manage/members">Assign officers</Link>.</>
                      ) : (
                        'No officers assigned yet.'
                      )}
                    </p>
                  </div>
                )}
              </>
            )}
          </div>
          <p className="text-tertiary text-sm" style={{ margin: '10px 2px 0' }}>
            {regularMembers.length} regular member{regularMembers.length === 1 ? '' : 's'}
            {canManageMembers && <> · <Link to="/manage/members">Manage members</Link></>}
          </p>
        </div>
      </div>
    </div>
  )
}

const DEFAULT_ATTENDANCE: OrganizationAttendanceDefaults = {
  sessions: ['am_in', 'am_out'],
  guidance: {},
  fines: { am_in: 0, am_out: 0, pm_in: 0, pm_out: 0 },
  currency: 'PHP',
}

export function OrgSettingsPage() {
  const { memberships, isSuperAdmin, activeOrgId } = useAuth()
  const toast = useToast()
  const membership = memberships.find((m) => m.organizationId === activeOrgId) ?? memberships[0]
  const orgId = membership?.organizationId ?? null
  const [org, setOrg] = useState<Organization | null>(null)
  const [name, setName] = useState('')
  const [acronym, setAcronym] = useState('')
  const [description, setDescription] = useState('')
  const [imageURL, setImageURL] = useState<string | null>(null)
  const [orgImageFile, setOrgImageFile] = useState<File | null>(null)
  const [attendanceDefaults, setAttendanceDefaults] = useState<OrganizationAttendanceDefaults>(DEFAULT_ATTENDANCE)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const canManage =
    isSuperAdmin ||
    (orgId ? hasPermission(memberships, false, orgId, 'manageOrganization') || hasPermission(memberships, false, orgId, 'manageOrganizationSettings') : false)

  useEffect(() => {
    if (!orgId) return
    getOrganization(orgId).then((o) => {
      if (o) {
        setOrg(o)
        setName(o.name)
        setAcronym(o.acronym)
        setDescription(o.description ?? '')
        setImageURL(o.imageURL ?? null)
        setOrgImageFile(null)
        if (o.attendanceDefaults) {
          setAttendanceDefaults({
            sessions: o.attendanceDefaults.sessions ?? DEFAULT_ATTENDANCE.sessions,
            guidance: o.attendanceDefaults.guidance ?? {},
            guidanceEnd: o.attendanceDefaults.guidanceEnd ?? {},
            fines: { ...DEFAULT_ATTENDANCE.fines, ...(o.attendanceDefaults.fines ?? {}) },
            currency: o.attendanceDefaults.currency ?? 'PHP',
          })
        }
      }
    }).catch((err) => setError(errorMessage(err)))
  }, [orgId])

  const handleSave = async () => {
    if (!org) return
    if (!name.trim() || !acronym.trim()) {
      setError('Name and acronym are required.')
      return
    }
    setBusy(true)
    setError('')
    try {
      let finalImageURL: string | null | undefined = imageURL ?? null
      if (orgImageFile) {
        finalImageURL = await uploadImage(`organizations/${org.id}/logo-${Date.now()}`, orgImageFile)
        setImageURL(finalImageURL ?? null)
      }
      await updateOrganization(org.id, {
        imageURL: finalImageURL,
        name: name.trim(),
        acronym: acronym.trim().toUpperCase(),
        description,
        attendanceDefaults,
      })
      setOrg({ ...org, name: name.trim(), acronym: acronym.trim().toUpperCase(), description })
      toast.success('Organization profile updated.')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  if (!orgId) return <Card><p className="text-secondary">Not a member of any organization.</p></Card>

  if (!canManage) {
    return (
      <div>
        <PageHeader title="Organization" />
        <div className="alert alert-warning">
          You do not have permission to manage organization settings. This action is also blocked
          by Firestore security rules.
        </div>
      </div>
    )
  }

  return (
    <div className="content-narrow">
      <PageHeader title="Organization" subtitle="Update your organization's public profile shown across the app." />
      {error && <div className="alert alert-error">{error}</div>}
      <Card>
        <div className="field">
          <label className="label">Organization picture</label>
          {imageURL && <img src={imageURL} alt="Organization logo" style={{ width: 80, height: 80, borderRadius: 12, objectFit: 'cover', border: '1px solid var(--border)', marginBottom: 8 }} />}
          <input type="file" accept="image/*" className="input" onChange={(e) => setOrgImageFile(e.target.files?.[0] ?? null)} />
          {orgImageFile && <div className="text-xs text-tertiary" style={{ marginTop: 4 }}>{orgImageFile.name}</div>}
        </div>
        <Input label="Organization name" name="org-name" value={name} onChange={(e) => setName(e.target.value)} required />
        <Input label="Acronym" name="org-acr" value={acronym} onChange={(e) => setAcronym(e.target.value)} required />
        <Textarea label="Description" name="org-desc" value={description} onChange={(e) => setDescription(e.target.value)} />

        <hr className="divider" />
        <h3 className="card-title">Attendance defaults</h3>
        <p className="text-sm text-secondary mb-16">
          Prefilled into every new event's attendance settings. Officers still open and close
          sessions manually — these never fine anyone by themselves.
        </p>
        <div className="card" style={{ padding: '14px 16px', boxShadow: 'none', background: 'var(--bg-subtle)' }}>
          {ATTENDANCE_SESSION_KEYS.map((key) => (
            <div key={key} className="row-between" style={{ padding: '7px 0', borderBottom: '1px solid var(--border)' }}>
              <label className="perm-item" style={{ margin: 0, flex: '0 0 auto' }}>
                <input
                  type="checkbox"
                  checked={attendanceDefaults.sessions.includes(key)}
                  onChange={(e) =>
                    setAttendanceDefaults((d) => ({
                      ...d,
                      sessions: e.target.checked ? [...d.sessions, key] : d.sessions.filter((x) => x !== key),
                    }))
                  }
                />
                {ATTENDANCE_SESSION_LABELS[key]}
              </label>
              <div className="row" style={{ gap: 8 }}>
                <input
                  type="time"
                  className="input"
                  style={{ width: 95, padding: '6px 8px' }}
                  value={attendanceDefaults.guidance?.[key] ?? ''}
                  onChange={(e) =>
                    setAttendanceDefaults((d) => ({ ...d, guidance: { ...d.guidance, [key]: e.target.value } }))
                  }
                  aria-label={`${ATTENDANCE_SESSION_LABELS[key]} guidance start`}
                />
                <span style={{color:'var(--text-tertiary)'}}>—</span>
                <input
                  type="time"
                  className="input"
                  style={{ width: 95, padding: '6px 8px' }}
                  value={attendanceDefaults.guidanceEnd?.[key] ?? ''}
                  onChange={(e) =>
                    setAttendanceDefaults((d) => ({ ...d, guidanceEnd: { ...d.guidanceEnd, [key]: e.target.value } }))
                  }
                  aria-label={`${ATTENDANCE_SESSION_LABELS[key]} guidance end`}
                />
                <input
                  type="number"
                  min={0}
                  className="input"
                  style={{ width: 110, padding: '6px 10px' }}
                  value={attendanceDefaults.fines[key] ?? 0}
                  onChange={(e) =>
                    setAttendanceDefaults((d) => ({
                      ...d,
                      fines: { ...d.fines, [key]: Number(e.target.value) || 0 },
                    }))
                  }
                  aria-label={`${ATTENDANCE_SESSION_LABELS[key]} fine amount`}
                />
                <span className="text-xs text-tertiary" style={{ width: 34 }}>
                  {attendanceDefaults.currency === 'PHP' ? '₱' : attendanceDefaults.currency}
                </span>
              </div>
            </div>
          ))}
        </div>
        <div className="form-row mt-16">
          <Input
            label="Currency code"
            name="org-currency"
            value={attendanceDefaults.currency}
            onChange={(e) => setAttendanceDefaults((d) => ({ ...d, currency: e.target.value.toUpperCase() }))}
            hint="Shown next to fines (e.g. PHP)"
          />
        </div>

        <Button variant="primary" onClick={handleSave} disabled={busy}>
          {busy ? 'Saving…' : 'Save changes'}
        </Button>
      </Card>
    </div>
  )
}
