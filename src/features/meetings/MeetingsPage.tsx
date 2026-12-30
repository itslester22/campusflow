import { useEffect, useMemo, useRef, useState } from 'react'
import {
  CalendarDays,
  Clock,
  MapPin,
  MoreHorizontal,
  Pencil,
  Trash2,
  UserRound,
  Users,
} from 'lucide-react'
import { useAuth } from '../../providers/AuthProvider'
import { useToast } from '../../providers/ToastProvider'
import { useConfirm } from '../../providers/ConfirmProvider'
import { PageHeader } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { Input, Select, Textarea } from '../../components/ui/Input'
import { Modal } from '../../components/ui/Modal'
import { Spinner, EmptyState } from '../../components/ui/Spinner'
import { Badge } from '../../components/ui/Badge'
import { Avatar } from '../../components/ui/Avatar'
import { Menu } from '../../components/ui/Menu'
import {
  listMeetingsForUser,
  getMeeting,
  createMeeting,
  updateMeeting,
  deleteMeeting,
  listParticipants,
  addParticipant,
  removeParticipant,
  updateParticipant,
} from '../../services/meetings'
import { listMembershipsByOrg } from '../../services/memberships'
import { notifyUsers } from '../../services/notifications'
import { logActivity } from '../../services/audit'
import { hasPermission } from '../../utils/permissions'
import { errorMessage, formatDateString, formatTime12h, todayISO } from '../../utils/format'
import type { Meeting, MeetingParticipant, Membership } from '../../types'

export function MeetingsPage({ management: _management = false }: { management?: boolean } = {}) {
  const { profile, memberships, isSuperAdmin, activeOrgId } = useAuth()
  const toast = useToast()
  const confirm = useConfirm()
  const [meetings, setMeetings] = useState<Meeting[] | null>(null)
  const [error, setError] = useState('')
  const [editorOpen, setEditorOpen] = useState(false)
  const [editing, setEditing] = useState<Meeting | null>(null)
  const [detail, setDetail] = useState<Meeting | null>(null)
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    if (!profile) return
    listMeetingsForUser({
      organizationIds: memberships.map((m) => m.organizationId),
      isSuperAdmin,
    })
      .then(setMeetings)
      .catch((err) => {
        setError(errorMessage(err))
        setMeetings([])
      })
  }, [profile, memberships, isSuperAdmin, reloadKey])

  const canCreate = isSuperAdmin || (activeOrgId ? hasPermission(memberships, false, activeOrgId, 'createMeeting') : false)

  const upcoming = useMemo(() => {
    if (!meetings) return null
    const today = todayISO()
    return [...meetings].sort((a, b) => {
      const aUp = a.date >= today
      const bUp = b.date >= today
      if (aUp !== bUp) return aUp ? -1 : 1
      return aUp ? (a.date < b.date ? -1 : 1) : a.date > b.date ? -1 : 1
    })
  }, [meetings])

  const handleDelete = async (meeting: Meeting) => {
    const ok = await confirm({
      title: 'Delete meeting?',
      message: `“${meeting.title}” and its participant list will be permanently removed.`,
      confirmLabel: 'Delete meeting',
    })
    if (!ok) return
    try {
      await deleteMeeting(meeting.id)
      toast.success('Meeting deleted.')
      setReloadKey((k) => k + 1)
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }

  return (
    <div>
      <PageHeader
        title="Meetings"
        subtitle="Organization meetings, schedules, and participant management."
        actions={
          canCreate && (
            <Button variant="primary" onClick={() => { setEditing(null); setEditorOpen(true) }}>
              Schedule meeting
            </Button>
          )
        }
      />

      {error && <div className="alert alert-error">{error}</div>}

      {upcoming === null ? (
        <Spinner label="Loading meetings…" />
      ) : upcoming.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No meetings scheduled"
          subtitle="Schedule a meeting to invite your organization members."
        />
      ) : (
        upcoming.map((m) => (
          <MeetingCard
            key={m.id}
            meeting={m}
            memberships={memberships}
            isSuperAdmin={isSuperAdmin}
            onEdit={() => { setEditing(m); setEditorOpen(true) }}
            onDelete={() => handleDelete(m)}
            onView={async () => {
              const fresh = await getMeeting(m.id)
              setDetail(fresh ?? m)
            }}
          />
        ))
      )}

      <MeetingEditor
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        editing={editing}
        onSaved={() => {
          setEditorOpen(false)
          setEditing(null)
          toast.success(editing ? 'Meeting updated.' : 'Meeting created.')
          setReloadKey((k) => k + 1)
        }}
      />

      {detail && (
        <MeetingDetailModal
          meeting={detail}
          memberships={memberships}
          isSuperAdmin={isSuperAdmin}
          onClose={() => { setDetail(null); setReloadKey((k) => k + 1) }}
        />
      )}
    </div>
  )
}

function MeetingCard({
  meeting,
  memberships,
  isSuperAdmin,
  onEdit,
  onView,
  onDelete,
}: {
  meeting: Meeting
  memberships: Membership[]
  isSuperAdmin: boolean
  onEdit: () => void
  onView: () => void
  onDelete: () => void
}) {
  const today = todayISO()
  const upcoming = meeting.date >= today
  const canManage =
    isSuperAdmin ||
    (hasPermission(memberships, false, meeting.organizationId, 'editMeeting') &&
      memberships.some((m) => m.organizationId === meeting.organizationId))
  const canDelete =
    isSuperAdmin ||
    (hasPermission(memberships, false, meeting.organizationId, 'deleteMeeting') &&
      memberships.some((m) => m.organizationId === meeting.organizationId))

  const statusColor = (s: Meeting['status']) =>
    s === 'COMPLETED' ? 'green' : s === 'CANCELLED' ? 'red' : s === 'ONGOING' ? 'yellow' : 'blue'

  const statusLabel = (s: Meeting['status']) =>
    s.charAt(0) + s.slice(1).toLowerCase()

  const [y, mo, d] = meeting.date.split('-').map(Number)
  const dateObj = y && mo && d ? new Date(y, mo - 1, d) : null
  const [menuOpen, setMenuOpen] = useState(false)
  const menuBtnRef = useRef<HTMLButtonElement>(null)

  return (
    <div className="card" style={{ display: 'flex', gap: 16, alignItems: 'flex-start' }}>
      <div className="rail-item-date" aria-hidden style={{ width: 52, height: 58 }}>
        <span className="mon">{dateObj ? dateObj.toLocaleString('en-US', { month: 'short' }) : ''}</span>
        <span className="day">{d ?? ''}</span>
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="row wrap" style={{ gap: 6 }}>
          <Badge color={statusColor(meeting.status)}>{statusLabel(meeting.status)}</Badge>
          <Badge color={upcoming ? 'green' : 'default'}>{upcoming ? 'Upcoming' : 'Past'}</Badge>
          <Badge>{memberships.find((m) => m.organizationId === meeting.organizationId)?.organizationAcronym ?? ''}</Badge>
        </div>
        <h3 style={{ marginTop: 8, fontSize: 16 }}>{meeting.title}</h3>
        <div className="event-meta mt-8" style={{ gap: 0 }}>
          <div className="event-meta-item" style={{ padding: '4px 0' }}>
            <Clock size={15} aria-hidden style={{ color: 'var(--text-tertiary)' }} />
            <span className="text-sm text-secondary">
              {formatTime12h(meeting.startTime)}–{formatTime12h(meeting.endTime)}
            </span>
          </div>
          <div className="event-meta-item" style={{ padding: '4px 0' }}>
            <MapPin size={15} aria-hidden style={{ color: 'var(--text-tertiary)' }} />
            <span className="text-sm text-secondary">{meeting.location}</span>
          </div>
          <div className="event-meta-item" style={{ padding: '4px 0' }}>
            <UserRound size={15} aria-hidden style={{ color: 'var(--text-tertiary)' }} />
            <span className="text-sm text-secondary">
              {meeting.organizerName ?? '—'} · {meeting.participantCount ?? 0} participants
            </span>
          </div>
        </div>
        <div className="row mt-16">
          <Button variant="secondary" size="sm" onClick={onView}>Details</Button>
          {(canManage || canDelete) && (
            <button
              ref={menuBtnRef}
              className="icon-btn icon-btn-sm"
              onClick={() => setMenuOpen((o) => !o)}
              aria-label={`Options for ${meeting.title}`}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
            >
              <MoreHorizontal size={18} />
            </button>
          )}
          <Menu
            open={menuOpen}
            onClose={() => setMenuOpen(false)}
            anchor={menuBtnRef.current}
            items={[
              ...(canManage ? [{ label: 'Edit meeting', icon: <Pencil size={16} />, onSelect: onEdit }] : []),
              ...(canDelete ? [{ label: 'Delete meeting', danger: true, icon: <Trash2 size={16} />, onSelect: onDelete }] : []),
            ]}
          />
        </div>
      </div>
    </div>
  )
}

// ---------- Editor ----------
function MeetingEditor({
  open,
  onClose,
  editing,
  onSaved,
}: {
  open: boolean
  onClose: () => void
  editing: Meeting | null
  onSaved: () => void
}) {
  const { profile, memberships, isSuperAdmin, activeOrgId } = useAuth()
  const [form, setForm] = useState({
    title: '',
    description: '',
    date: todayISO(),
    startTime: '13:00',
    endTime: '15:00',
    location: '',
    organizationId: '',
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (open) {
      setForm({
        title: editing?.title ?? '',
        description: editing?.description ?? '',
        date: editing?.date ?? todayISO(),
        startTime: editing?.startTime ?? '13:00',
        endTime: editing?.endTime ?? '15:00',
        location: editing?.location ?? '',
        organizationId: editing?.organizationId ?? activeOrgId ?? memberships[0]?.organizationId ?? '',
      })
      setError('')
    }
  }, [open, editing, activeOrgId, memberships])

  if (!profile) return null

  const manageableOrgs = memberships.filter(
    (m) => m.role === 'ADMIN' || (m.permissions ?? []).includes('createMeeting')
  )

  const set = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }))

  const handleSave = async () => {
    if (!form.title.trim() || !form.date || !form.location.trim()) {
      setError('Title, date, and location are required.')
      return
    }
    if (form.endTime <= form.startTime) {
      setError('End time must be after start time.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const payload = {
        title: form.title,
        description: form.description,
        date: form.date,
        startTime: form.startTime,
        endTime: form.endTime,
        location: form.location,
        organizationId: form.organizationId,
        status: (editing?.status ?? 'SCHEDULED') as Meeting['status'],
      }
      if (editing) {
        await updateMeeting(editing.id, payload)
        await logActivity({ actor: profile, action: 'Updated meeting', targetType: 'meeting', targetId: editing.id, organizationId: form.organizationId })
      } else {
        const ref = await createMeeting(payload, profile)
        await logActivity({ actor: profile, action: 'Created meeting', targetType: 'meeting', targetId: ref, organizationId: form.organizationId })
        try {
          const ms = await listMembershipsByOrg(form.organizationId)
          await notifyUsers(
            ms.map((m) => m.userId).filter((u) => u !== profile.uid),
            {
              type: 'MEETING',
              title: `New meeting: ${form.title}`,
              message: `${formatDateString(form.date)} at ${form.location}`,
              link: '/meetings',
              organizationId: form.organizationId,
            }
          )
        } catch {
          // non-fatal
        }
      }
      onSaved()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? 'Edit meeting' : 'Schedule meeting'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" onClick={handleSave} disabled={busy}>
            {busy ? 'Saving…' : editing ? 'Save changes' : 'Create meeting'}
          </Button>
        </>
      }
    >
      {error && <div className="alert alert-error">{error}</div>}
      <Input label="Meeting title" name="mt-title" required value={form.title} onChange={(e) => set('title', e.target.value)} />
      <Textarea label="Agenda / description" name="mt-desc" value={form.description} onChange={(e) => set('description', e.target.value)} />
      <div className="form-row">
        <Input label="Date" name="mt-date" type="date" required value={form.date} onChange={(e) => set('date', e.target.value)} />
        {!editing && (
          <Select
            label="Organization"
            name="mt-org"
            value={form.organizationId}
            onChange={(e) => set('organizationId', e.target.value)}
            disabled={!isSuperAdmin && manageableOrgs.length === 1}
          >
            {manageableOrgs.map((m) => (
              <option key={m.id} value={m.organizationId}>
                {m.organizationAcronym || m.organizationName}
              </option>
            ))}
          </Select>
        )}
      </div>
      <div className="form-row">
        <Input label="Start time" name="mt-start" type="time" required value={form.startTime} onChange={(e) => set('startTime', e.target.value)} />
        <Input label="End time" name="mt-end" type="time" required value={form.endTime} onChange={(e) => set('endTime', e.target.value)} />
      </div>
      <Input label="Location" name="mt-loc" required value={form.location} onChange={(e) => set('location', e.target.value)} />
    </Modal>
  )
}

// ---------- Detail with participants ----------
function MeetingDetailModal({
  meeting,
  memberships,
  isSuperAdmin,
  onClose,
}: {
  meeting: Meeting
  memberships: Membership[]
  isSuperAdmin: boolean
  onClose: () => void
}) {
  const { profile, firebaseUid } = useAuth()
  const toast = useToast()
  const confirm = useConfirm()
  const [participants, setParticipants] = useState<MeetingParticipant[] | null>(null)
  const [orgMembers, setOrgMembers] = useState<Membership[]>([])
  const [addUserId, setAddUserId] = useState('')
  const [busy, setBusy] = useState(false)

  const canManageParticipants =
    isSuperAdmin ||
    (hasPermission(memberships, false, meeting.organizationId, 'manageMeetingParticipants') &&
      memberships.some((m) => m.organizationId === meeting.organizationId))

  const load = async () => {
    try {
      const [parts, members] = await Promise.all([
        listParticipants(meeting.id),
        listMembershipsByOrg(meeting.organizationId),
      ])
      setParticipants(parts)
      setOrgMembers(members)
    } catch (err) {
      toast.error(errorMessage(err))
      setParticipants([])
    }
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meeting.id])

  const existingIds = new Set((participants ?? []).map((p) => p.userId))
  const addable = orgMembers.filter((m) => !existingIds.has(m.userId))

  const handleAdd = async () => {
    if (!addUserId) return
    const m = orgMembers.find((x) => x.userId === addUserId)
    if (!m) return
    setBusy(true)
    try {
      await addParticipant(meeting, { uid: m.userId, displayName: m.displayName ?? '', email: m.email, photoURL: m.photoURL })
      if (m.userId !== profile?.uid) {
        await notifyUsers([m.userId], {
          type: 'MEETING',
          title: `You're invited: ${meeting.title}`,
          message: `${formatDateString(meeting.date)} at ${meeting.location}`,
          link: '/meetings',
          organizationId: meeting.organizationId,
        }).catch(() => undefined)
      }
      toast.success('Participant added.')
      setAddUserId('')
      await load()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const handleRSVP = async (status: MeetingParticipant['status']) => {
    if (!participants || !firebaseUid) return
    const me = participants.find((p) => p.userId === firebaseUid)
    if (!me) return
    try {
      await updateParticipant(meeting, me, { status })
      toast.success(`RSVP saved: ${status}`)
      await load()
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }

  const handleAttendance = async (p: MeetingParticipant, attended: boolean) => {
    try {
      await updateParticipant(meeting, p, { attended, checkInAt: attended ? (new Date() as never) : null })
      await load()
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }

  const handleRemove = async (p: MeetingParticipant) => {
    const ok = await confirm({
      title: 'Remove participant?',
      message: `${p.displayName} will no longer be invited to this meeting.`,
      confirmLabel: 'Remove',
    })
    if (!ok) return
    try {
      await removeParticipant(meeting, p.id)
      await load()
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }

  const myParticipant = participants?.find((p) => p.userId === firebaseUid)

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={meeting.title}
      footer={<Button variant="secondary" onClick={onClose}>Close</Button>}
    >
      <div className="event-meta mb-16">
        <div className="event-meta-item">
          <span className="event-meta-icon" aria-hidden>
            <CalendarDays size={16} />
          </span>
          <div>
            <div className="event-meta-label">Date & time</div>
            <div className="event-meta-value">
              {formatDateString(meeting.date)} · {formatTime12h(meeting.startTime)}–{formatTime12h(meeting.endTime)}
            </div>
          </div>
        </div>
        <div className="event-meta-item">
          <span className="event-meta-icon" aria-hidden>
            <MapPin size={16} />
          </span>
          <div>
            <div className="event-meta-label">Location</div>
            <div className="event-meta-value">{meeting.location}</div>
          </div>
        </div>
        <div className="event-meta-item">
          <span className="event-meta-icon" aria-hidden>
            <UserRound size={16} />
          </span>
          <div>
            <div className="event-meta-label">Organizer</div>
            <div className="event-meta-value">{meeting.organizerName ?? '—'}</div>
          </div>
        </div>
      </div>
      {meeting.description && <div className="post-content mb-16">{meeting.description}</div>}

      {myParticipant && (
        <div className="alert alert-info">
          <div>
            <strong>Your RSVP:</strong> {myParticipant.status}
            <div className="row mt-8">
              <Button size="sm" variant={myParticipant.status === 'GOING' ? 'primary' : 'secondary'} onClick={() => handleRSVP('GOING')}>Going</Button>
              <Button size="sm" variant={myParticipant.status === 'DECLINED' ? 'danger' : 'secondary'} onClick={() => handleRSVP('DECLINED')}>Can't go</Button>
            </div>
          </div>
        </div>
      )}

      <h3 className="section-title">Participants ({participants?.length ?? 0})</h3>
      {participants === null ? (
        <Spinner label="Loading participants…" />
      ) : participants.length === 0 ? (
        <p className="text-tertiary">No participants invited yet.</p>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>RSVP</th>
                <th>Attended</th>
                {canManageParticipants && <th></th>}
              </tr>
            </thead>
            <tbody>
              {participants.map((p) => (
                <tr key={p.id}>
                  <td>
                    <div className="row">
                      <Avatar name={p.displayName} src={p.photoURL} size={26} />
                      {p.displayName}
                    </div>
                  </td>
                  <td>
                    <Badge color={p.status === 'GOING' ? 'green' : p.status === 'DECLINED' ? 'red' : 'default'}>
                      {p.status === 'GOING' ? 'Going' : p.status === 'DECLINED' ? "Can't go" : 'Invited'}
                    </Badge>
                  </td>
                  <td>
                    {p.attended ? (
                      <Badge color="green">Present</Badge>
                    ) : canManageParticipants ? (
                      <Button size="sm" variant="secondary" onClick={() => handleAttendance(p, true)}>Mark present</Button>
                    ) : (
                      <span className="text-tertiary">—</span>
                    )}
                  </td>
                  {canManageParticipants && (
                    <td>
                      <Button size="sm" variant="ghost" className="text-danger" onClick={() => handleRemove(p)}>
                        Remove
                      </Button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {canManageParticipants && addable.length > 0 && (
        <div className="row mt-16">
          <select className="select" style={{ flex: 1 }} value={addUserId} onChange={(e) => setAddUserId(e.target.value)} aria-label="Add participant">
            <option value="">Select a member to invite…</option>
            {addable.map((m) => (
              <option key={m.id} value={m.userId}>
                {m.displayName} ({m.organizationAcronym || m.organizationName})
              </option>
            ))}
          </select>
          <Button variant="primary" onClick={handleAdd} disabled={busy || !addUserId}>
            Invite
          </Button>
        </div>
      )}
    </Modal>
  )
}
