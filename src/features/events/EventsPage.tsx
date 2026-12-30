import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  CalendarDays,
  Clock,
  ImagePlus,
  MapPin,
  MoreHorizontal,
  Pencil,
  ScanLine,
  SearchX,
  Trash2,
  Users,
  X,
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
import { Menu } from '../../components/ui/Menu'
import {
  listEventsForUser,
  getEvent,
  createEvent,
  updateEvent,
  deleteEvent,
  registerForEvent,
  cancelRegistration,
  getMyRegistration,
  listRegistrationsForEvent,
} from '../../services/events'
import { getOrganization } from '../../services/organizations'
import { notifyUsers } from '../../services/notifications'
import { uploadImage, optimizedUrl } from '../../services/storage'
import { logActivity } from '../../services/audit'
import { hasPermission } from '../../utils/permissions'
import { inferGuidanceFromTimes, inferSessionsFromTimes } from '../../utils/fines'
import { errorMessage, formatDateString, formatDateTime, formatTime12h, todayISO } from '../../utils/format'
import { ATTENDANCE_SESSION_KEYS, ATTENDANCE_SESSION_LABELS, type AttendanceSessionKey, type EventAttendanceConfig, type EventItem, type Registration, type AttendanceRecord, type Membership } from '../../types'

const CATEGORIES = ['Seminar', 'Sports Fest', 'Competition', 'General Assembly', 'Meeting', 'Assembly', 'Outreach', 'Workshop']

// ================= Events list =================
export function EventsPage() {
  const { memberships, isSuperAdmin, activeOrgId, profile } = useAuth()
  const location = useLocation()
  const toast = useToast()
  const confirm = useConfirm()
  const [events, setEvents] = useState<EventItem[] | null>(null)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [when, setWhen] = useState('all')
  const [orgFilter, setOrgFilter] = useState('my')
  const [catFilter, setCatFilter] = useState('all')
  const [editorOpen, setEditorOpen] = useState(false)
  const [editing, setEditing] = useState<EventItem | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const eventDetailBase = location.pathname.startsWith('/manage') ? '/manage/events' : '/events'

  useEffect(() => {
    listEventsForUser({
      organizationIds: memberships.map((m) => m.organizationId),
      isSuperAdmin,
    })
      .then(setEvents)
      .catch((err) => {
        setError(errorMessage(err))
        setEvents([])
      })
  }, [memberships, isSuperAdmin, reloadKey, profile])

  const canCreate = isSuperAdmin || (activeOrgId ? hasPermission(memberships, false, activeOrgId, 'createEvent') : false)

  const filtered = useMemo(() => {
    if (!events) return null
    const today = todayISO()
    return events.filter((e) => {
      if (orgFilter === 'my' && !isSuperAdmin) {
        const my = memberships.some((m) => m.organizationId === e.organizationId)
        if (!my && e.organizationId !== 'global' && e.organizationId) return false
      }
      if (orgFilter !== 'my' && orgFilter !== 'all' && e.organizationId !== orgFilter) return false
      if (when === 'upcoming' && e.date < today) return false
      if (when === 'past' && e.date >= today) return false
      if (catFilter !== 'all' && e.category !== catFilter) return false
      if (search) {
        const t = search.toLowerCase()
        if (
          !e.title.toLowerCase().includes(t) &&
          !e.description.toLowerCase().includes(t) &&
          !e.location.toLowerCase().includes(t) &&
          !e.category.toLowerCase().includes(t)
        )
          return false
      }
      return true
    })
  }, [events, search, when, orgFilter, catFilter, memberships, isSuperAdmin])

  const sorted = useMemo(() => {
    if (!filtered) return null
    const today = todayISO()
    return [...filtered].sort((a, b) => {
      const aUp = a.date >= today
      const bUp = b.date >= today
      if (aUp !== bUp) return aUp ? -1 : 1
      return aUp ? (a.date < b.date ? -1 : 1) : a.date > b.date ? -1 : 1
    })
  }, [filtered])

  const orgOptions = isSuperAdmin
    ? [{ id: 'all', label: 'All organizations' }, { id: 'global', label: 'Global' }]
    : [
        { id: 'my', label: 'My organizations' },
        ...memberships.map((m) => ({ id: m.organizationId, label: m.organizationAcronym || m.organizationName })),
      ]

  const handleDelete = async (e: EventItem) => {
    const ok = await confirm({
      title: 'Delete event?',
      message: `“${e.title}” and its registrations and attendance records will be permanently removed.`,
      confirmLabel: 'Delete event',
    })
    if (!ok) return
    try {
      await deleteEvent(e.id)
      toast.success('Event deleted.')
      setReloadKey((k) => k + 1)
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }

  const openEditor = (e: EventItem | null) => {
    setEditing(e)
    setEditorOpen(true)
  }

  return (
    <div>
      <PageHeader
        title="Events"
        subtitle="Browse upcoming activities and register to attend."
        actions={
          canCreate && (
            <Button variant="primary" onClick={() => openEditor(null)}>
              Create event
            </Button>
          )
        }
      />

      <div className="filter-bar">
        <input
          className="input grow"
          placeholder="Search events…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="Search events"
        />
        <select className="select" value={when} onChange={(e) => setWhen(e.target.value)} aria-label="Filter by time">
          <option value="all">All events</option>
          <option value="upcoming">Upcoming</option>
          <option value="past">Past</option>
        </select>
        <select className="select" value={orgFilter} onChange={(e) => setOrgFilter(e.target.value)} aria-label="Filter by organization">
          {orgOptions.map((o) => (
            <option key={o.id} value={o.id}>{o.label}</option>
          ))}
        </select>
        <select className="select" value={catFilter} onChange={(e) => setCatFilter(e.target.value)} aria-label="Filter by category">
          <option value="all">All categories</option>
          {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      {sorted === null ? (
        <Spinner label="Loading events…" />
      ) : sorted.length === 0 ? (
        <EmptyState
          icon={CalendarDays}
          title="No events found"
          subtitle="Try changing the filters, or create a new event for your organization."
        />
      ) : (
        <div className="grid-2">
          {sorted.map((e) => (
            <EventCard
              key={e.id}
              event={e}
              detailBase={eventDetailBase}
              memberships={memberships}
              isSuperAdmin={isSuperAdmin}
              onEdit={() => openEditor(e)}
              onDelete={() => handleDelete(e)}
            />
          ))}
        </div>
      )}

      <EventEditor
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        editing={editing}
        onSaved={() => {
          setEditorOpen(false)
          setEditing(null)
          toast.success(editing ? 'Event updated.' : 'Event created.')
          setReloadKey((k) => k + 1)
        }}
      />
    </div>
  )
}

function RowMenu({
  event,
  onEdit,
  onDelete,
}: {
  event: EventItem
  onEdit: () => void
  onDelete: () => void
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLButtonElement>(null)
  return (
    <>
      <button ref={ref} className="icon-btn icon-btn-sm" onClick={() => setOpen((o) => !o)} aria-label={`Options for ${event.title}`} aria-haspopup="menu" aria-expanded={open}>
        <MoreHorizontal size={18} />
      </button>
      <Menu
        open={open}
        onClose={() => setOpen(false)}
        anchor={ref.current}
        align="right"
        items={[
          { label: 'Edit event', icon: <Pencil size={16} />, onSelect: onEdit },
          { label: 'Delete event', danger: true, icon: <Trash2 size={16} />, onSelect: onDelete },
        ]}
      />
    </>
  )
}

function EventCard({
  event,
  detailBase,
  memberships,
  isSuperAdmin,
  onEdit,
  onDelete,
}: {
  event: EventItem
  detailBase: string
  memberships: Membership[]
  isSuperAdmin: boolean
  onEdit: () => void
  onDelete: () => void
}) {
  const today = todayISO()
  const upcoming = event.date >= today
  const canManage =
    isSuperAdmin ||
    (event.organizationId !== 'global' &&
      hasPermission(memberships, false, event.organizationId, 'editEvent'))
  const orgLabel =
    event.organizationId === 'global' || !event.organizationId
      ? 'System-wide'
      : memberships.find((m) => m.organizationId === event.organizationId)?.organizationAcronym ?? ''
  const nav = useNavigate()
  const [y, m, d] = event.date.split('-').map(Number)
  const dateObj = y && m && d ? new Date(y, m - 1, d) : null

  const daysUntil = upcoming
    ? Math.max(0, Math.round((new Date(event.date + 'T00:00:00').getTime() - new Date(today + 'T00:00:00').getTime()) / 86400000))
    : null

  return (
    <div className="card event-card">
      <div style={{ padding: 16, display: 'flex', gap: 14, flex: 1, minWidth: 0 }}>
        <div className={`event-date-block ${upcoming ? '' : 'past'}`} aria-hidden>
          <span className="mon">{dateObj ? dateObj.toLocaleString('en-US', { month: 'short' }) : ''}</span>
          <span className="day">{d ?? ''}</span>
        </div>
        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
          <div className="row-between" style={{ gap: 8 }}>
            <span className="cat-label">{event.category}</span>
            {upcoming && daysUntil !== null && daysUntil <= 7 && (
              <Badge color="green">{daysUntil === 0 ? 'Today' : daysUntil === 1 ? 'Tomorrow' : `In ${daysUntil} days`}</Badge>
            )}
            {!upcoming && <Badge>Past</Badge>}
          </div>
          <h3 style={{ marginTop: 6, fontSize: 16.5, letterSpacing: '-0.015em' }}>
            <a href={`${detailBase}/${event.id}`} style={{ color: 'inherit' }}>{event.title}</a>
          </h3>
          <div className="list-row-sub" style={{ marginTop: 4 }}>
            {formatTime12h(event.startTime)}–{formatTime12h(event.endTime)} · {event.location}
          </div>
          <div className="list-row-meta">
            {event.organizer}
            {orgLabel ? ` · ${orgLabel}` : ''}
            {' · '}
            {event.registeredCount ?? 0}
            {event.capacity != null ? ` of ${event.capacity}` : ''} registered
          </div>
          {event.capacity != null && (
            <div className="progress-track" style={{ marginTop: 10 }} aria-hidden>
              <div
                className="progress-fill"
                style={{ width: `${Math.min(100, ((event.registeredCount ?? 0) / event.capacity) * 100)}%` }}
              />
            </div>
          )}
          <div className="row-between" style={{ marginTop: 'auto', paddingTop: 12 }}>
            <Button variant="secondary" size="sm" onClick={() => nav(`${detailBase}/${event.id}`)}>
              {upcoming ? 'View & register' : 'View details'}
            </Button>
            {canManage && <RowMenu event={event} onEdit={onEdit} onDelete={onDelete} />}
          </div>
        </div>
      </div>
      <button
        onClick={() => nav(`${detailBase}/${event.id}`)}
        aria-label={`View ${event.title}`}
        className="event-card-thumb"
      >
        {event.imageURL ? (
          <img
            src={optimizedUrl(event.imageURL, 'w_720,h_480,c_fill') ?? event.imageURL}
            alt={`${event.title} cover`}
            loading="lazy"
          />
        ) : (
          <span className="event-card-thumb-fallback" aria-hidden>
            <CalendarDays size={28} strokeWidth={1.6} />
            <span>No cover</span>
          </span>
        )}
      </button>
    </div>
  )
}

// ================= Event editor =================
function EventEditor({
  open,
  onClose,
  editing,
  onSaved,
}: {
  open: boolean
  onClose: () => void
  editing: EventItem | null
  onSaved: () => void
}) {
  const { profile, memberships, isSuperAdmin, activeOrgId } = useAuth()
  const [form, setForm] = useState({
    title: '',
    description: '',
    category: 'Seminar',
    date: todayISO(),
    endDate: '',
    startTime: '09:00',
    endTime: '12:00',
    location: '',
    organizer: '',
    capacity: '',
    unlimited: true,
    organizationId: '',
  })
  const [advancedMode, setAdvancedMode] = useState(false)
  const [splitIntoDaily, setSplitIntoDaily] = useState(false)
  const [subEvents, setSubEvents] = useState<Array<{date:string;titleSuffix:string;startTime:string;endTime:string;attendance:EventAttendanceConfig}>>([])
  const [attendance, setAttendance] = useState<EventAttendanceConfig>({
    enabled: true,
    mandatory: true,
    sessions: ['am_in', 'am_out'],
    guidance: {},
    fines: { am_in: 0, am_out: 0, pm_in: 0, pm_out: 0 },
    currency: 'PHP',
  })
  const [sessionsTouched, setSessionsTouched] = useState(false)
  const [imageFile, setImageFile] = useState<File | null>(null)
  const [imagePreview, setImagePreview] = useState<string | null>(null)
  const [imageRemoved, setImageRemoved] = useState(false)
  const [notify, setNotify] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!imageFile) {
      setImagePreview(null)
      return
    }
    const objectUrl = URL.createObjectURL(imageFile)
    setImagePreview(objectUrl)
    return () => URL.revokeObjectURL(objectUrl)
  }, [imageFile])

  // Keep the session selection aligned with the event schedule until the
  // user manually picks sessions (e.g. 7:00–19:00 → all four, 13:00–19:00 → PM only).
  useEffect(() => {
    if (!open || sessionsTouched) return
    setAttendance((a) => ({
      ...a,
      sessions: inferSessionsFromTimes(form.startTime, form.endTime),
      guidance: { ...inferGuidanceFromTimes(form.startTime, form.endTime), ...(sessionsTouched ? a.guidance : {}) },
    }))
  }, [open, form.startTime, form.endTime, sessionsTouched])

  // Prefill attendance settings from the organization's defaults
  useEffect(() => {
    if (!open || editing) return
    const orgId = form.organizationId || activeOrgId || memberships[0]?.organizationId
    if (!orgId || orgId === 'global') return
    getOrganization(orgId)
      .then((org) => {
        const d = org?.attendanceDefaults
        if (d) {
          setAttendance((a) => ({
            ...a,
            fines: { ...a.fines, ...(d.fines ?? {}) },
            currency: d.currency ?? 'PHP',
          }))
        }
      })
      .catch(() => undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing, form.organizationId])

  useEffect(() => {
    if (open) {
      setForm({
        title: editing?.title ?? '',
        description: editing?.description ?? '',
        category: editing?.category ?? 'Seminar',
        date: editing?.date ?? todayISO(),
        endDate: editing?.endDate ?? '',
        startTime: editing?.startTime ?? '09:00',
        endTime: editing?.endTime ?? '12:00',
        location: editing?.location ?? '',
        organizer: editing?.organizer ?? '',
        capacity: editing?.capacity != null ? String(editing.capacity) : '',
        unlimited: editing?.capacity == null,
        organizationId: editing?.organizationId ?? activeOrgId ?? memberships[0]?.organizationId ?? 'global',
      })
      setAttendance(
        editing?.attendance ?? {
          enabled: true,
          sessions: ['am_in', 'am_out'],
          mandatory: true,
          guidance: {},
          fines: { am_in: 0, am_out: 0, pm_in: 0, pm_out: 0 },
          currency: 'PHP',
        }
      )
      setSessionsTouched(false)
      setAdvancedMode(false)
      setSplitIntoDaily(false)
      setSubEvents([])
      setImageFile(null)
      setImageRemoved(false)
      setNotify(false)
      setError('')
    }
  }, [open, editing, activeOrgId, memberships])

  const prevWasMultiRef = useRef(false);
  useEffect(() => {
    const isMulti = !!(form.endDate && form.endDate > form.date);
    if (!editing && isMulti && !prevWasMultiRef.current) setSplitIntoDaily(true);
    if (!editing && !isMulti) setSplitIntoDaily(false);
    prevWasMultiRef.current = isMulti;
  }, [form.date, form.endDate, editing])

  // Generate daily rows when splitting
  useEffect(() => {
    if (!splitIntoDaily || !form.date || !form.endDate || form.endDate <= form.date) { setSubEvents([]); return }
    const s=new Date(form.date+'T00:00:00'); const e=new Date(form.endDate+'T00:00:00');
    const days: Array<{date:string;titleSuffix:string;startTime:string;endTime:string;attendance:EventAttendanceConfig}> = [];
    for(let d=new Date(s); d<=e; d.setDate(d.getDate()+1)){
      const iso=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
      const idx = days.length;
      const wholeAtt: EventAttendanceConfig = attendance.sessions.includes('pm_in') || attendance.sessions.includes('pm_out') ? attendance : { ...attendance, sessions: ['am_in','am_out','pm_in','pm_out'] as AttendanceSessionKey[], guidance: { ...attendance.guidance, pm_in: attendance.guidance?.pm_in ?? '13:00', pm_out: attendance.guidance?.pm_out ?? '17:00' }, fines: { ...attendance.fines, pm_in: attendance.fines.pm_in ?? 0, pm_out: attendance.fines.pm_out ?? 0 } };
      days.push({date:iso,titleSuffix:'Day '+(idx+1),startTime:form.startTime,endTime:form.endTime,attendance:{...wholeAtt,guidance:{...wholeAtt.guidance},guidanceEnd:{...wholeAtt.guidanceEnd},fines:{...wholeAtt.fines}}});
    }
    setSubEvents(prev=> prev.length===days.length ? days.map((dd,i)=>({...dd,titleSuffix:prev[i]?.titleSuffix??'',startTime:prev[i]?.startTime??dd.startTime,endTime:prev[i]?.endTime??dd.endTime,attendance:prev[i]?.attendance ?? dd.attendance})) : days);
  // Attendance is intentionally captured when the daily rows are generated;
  // later per-day edits must not be overwritten by parent form changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [splitIntoDaily, form.date, form.endDate, form.startTime, form.endTime])

  if (!profile) return null

  const manageableOrgs = memberships.filter(
    (m) => m.role === 'ADMIN' || (m.permissions ?? []).includes('createEvent')
  )

  const set = (k: keyof typeof form, v: string | boolean) =>
    setForm((f) => ({ ...f, [k]: v }))

  const handleSave = async () => {
    if (!form.title.trim() || !form.date) {
      setError('Title and date are required.')
      return
    }
    if (!form.category.trim()) {
      setError('Category is required — pick one or type a custom category.')
      return
    }
    if (form.endDate && form.endDate < form.date) {
      setError('End date cannot be before start date.')
      return
    }
    if (!splitIntoDaily && form.endTime <= form.startTime) {
      setError('End time must be after start time.')
      return
    }
    const capacity = form.unlimited || form.capacity === '' ? null : parseInt(form.capacity, 10)
    if (capacity != null && (Number.isNaN(capacity) || capacity < 1)) {
      setError('Capacity must be a positive number.')
      return
    }
    setBusy(true)
    setError('')
    try {
      let imageURL: string | null | undefined = imageRemoved ? null : editing?.imageURL ?? null
      if (imageFile) {
        imageURL = await uploadImage(`events/${form.organizationId}/${Date.now()}-${imageFile.name}`, imageFile)
      }
      const payload = {
        title: form.title,
        description: form.description,
        category: form.category,
        date: form.date,
        endDate: form.endDate || null,
        startTime: form.startTime,
        endTime: form.endTime,
        location: form.location,
        organizer: form.organizer,
        organizationId: form.organizationId,
        capacity,
        attendance: { ...attendance, sessions: attendance.enabled ? attendance.sessions : [] },
      }
      if (editing) {
        await updateEvent(editing.id, { ...payload, imageURL: imageURL ?? null })
        await logActivity({ actor: profile, action: 'Updated event', targetType: 'event', targetId: editing.id, organizationId: form.organizationId })
      } else if (splitIntoDaily && subEvents.length > 0) {
        const groupId='grp_'+Date.now().toString(36);
        for(let i=0;i<subEvents.length;i++){
          const se=subEvents[i];
          if(!se.titleSuffix.trim()){ setError('Day '+(i+1)+' ('+se.date+') needs a title'); setBusy(false); return; }
          if(se.endTime <= se.startTime){ setError('Day '+(i+1)+' end time after start'); setBusy(false); return; }
          const title=form.title+' — '+se.titleSuffix.trim();
          const dayAttendance=se.attendance ?? attendance;
          const ref=await createEvent({ title, description: form.description, category: form.category, date: se.date, endDate: null, startTime: se.startTime, endTime: se.endTime, location: form.location, organizer: form.organizer, organizationId: form.organizationId, capacity, attendance: { ...dayAttendance, sessions: dayAttendance.enabled ? dayAttendance.sessions : [] }, imageURL: imageURL ?? null, collegeId: null, parentGroupId: groupId, dayIndex: i }, profile);
          await logActivity({ actor: profile, action: 'Created sub-event', targetType: 'event', targetId: ref, organizationId: form.organizationId });
        }
        onSaved(); return;
      } else {
        const ref = await createEvent(
          { ...payload, imageURL: imageURL ?? null, collegeId: null },
          profile
        )
        await logActivity({ actor: profile, action: 'Created event', targetType: 'event', targetId: ref, organizationId: form.organizationId })
        if (notify) {
          try {
            const { listMembershipsByOrg } = await import('../../services/memberships')
            const ms = await listMembershipsByOrg(form.organizationId)
            await notifyUsers(
              ms.map((m) => m.userId).filter((u) => u !== profile.uid),
              {
                type: 'EVENT',
                title: `New event: ${form.title}`,
                message: `${form.endDate && form.endDate !== form.date ? `${formatDateString(form.date)} – ${formatDateString(form.endDate)}` : formatDateString(form.date)} at ${form.location}`,
                link: `/events/${ref}`,
                organizationId: form.organizationId,
              }
            )
          } catch {
            // non-fatal
          }
        }
      }
      onSaved()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const eventImagePreview = imagePreview ?? (imageRemoved ? null : editing?.imageURL ?? null)

  const chooseImage = (file: File | null) => {
    if (!file) return
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type)) {
      setError('Choose a JPG, PNG, WebP, or GIF image.')
      if (fileRef.current) fileRef.current.value = ''
      return
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('Event images must be 5 MB or smaller.')
      if (fileRef.current) fileRef.current.value = ''
      return
    }
    setImageFile(file)
    setImageRemoved(false)
    setError('')
  }

  const removeImage = () => {
    setImageFile(null)
    setImageRemoved(true)
    if (fileRef.current) fileRef.current.value = ''
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={editing ? 'Edit event' : 'Create event'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" onClick={handleSave} disabled={busy}>
            {busy ? 'Saving…' : editing ? 'Save changes' : 'Create event'}
          </Button>
        </>
      }
    >
      {error && <div className="alert alert-error">{error}</div>}
      <Input label="Event title" name="ev-title" required value={form.title} onChange={(e) => set('title', e.target.value)} />
      <Textarea label="Description" name="ev-desc" value={form.description} onChange={(e) => set('description', e.target.value)} />
      <div className="form-row">
        <Select label="Category" name="ev-cat" value={CATEGORIES.includes(form.category) ? form.category : 'Custom'} onChange={(e) => {
          const v = e.target.value;
          if (v === 'Custom') set('category', '');
          else set('category', v);
        }}>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
          <option value="Custom">Custom</option>
        </Select>
        {!CATEGORIES.includes(form.category) && (
          <Input label="Custom category" name="ev-cat-custom" value={form.category} onChange={(e) => set('category', e.target.value)} placeholder="e.g. Symposium" />
        )}
        <Input label="Start date" name="ev-date" type="date" required value={form.date} onChange={(e) => set('date', e.target.value)} />
        <Input label="End date" name="ev-end-date" type="date" value={form.endDate} onChange={(e) => set('endDate', e.target.value)} hint="Leave blank for single day; set for multi-day like Sep 1–7" />
      </div>
      <div className="form-row">
        <Input label="Start time" name="ev-start" type="time" required value={form.startTime} onChange={(e) => set('startTime', e.target.value)} />
        <Input label="End time" name="ev-end" type="time" required value={form.endTime} onChange={(e) => set('endTime', e.target.value)} />
      </div>
      <hr className="divider" />
      {form.endDate && form.endDate > form.date && (
      <label className="perm-item" style={{ margin: '12px 0', background: 'var(--surface-muted)', padding: '8px 12px', borderRadius: 8 }}><input type="checkbox" checked={advancedMode} onChange={(e)=> setAdvancedMode(e.target.checked)} /> Advanced Event Settings</label>
      )}
      <div className="field">
        <label className="perm-item" style={{ margin: 0 }}>
          <input type="checkbox" checked={attendance.enabled} onChange={(e) => setAttendance((a) => ({ ...a, enabled: e.target.checked }))} />
          Enable QR code attendance for this event
        </label>
        <div className="field-hint">When on, officers can scan member QR codes for this event — anyone not scanned when a session closes is marked absent. Guidance times below are for reference only; nothing is fined automatically.</div>
      </div>
      {!advancedMode && (
      <div className="card" style={{ padding: '14px 16px', marginBottom: 16 }}>
          <div className="section-head"><span className="section-head-title">Basic Event Settings</span><button type="button" className="see-all" style={{ background:'none',border:'none',cursor:'pointer' }} onClick={() => { setSessionsTouched(false); setAttendance((a) => ({ ...a, sessions: inferSessionsFromTimes(form.startTime, form.endTime), guidance: inferGuidanceFromTimes(form.startTime, form.endTime) })); }}>Auto-fill from event time</button></div>
          <div className="field" style={{ marginBottom: 12 }}><label className="label">Attendance scope</label><select className="select" value={attendance.sessions.includes('am_in') && attendance.sessions.includes('am_out') && attendance.sessions.includes('pm_in') && attendance.sessions.includes('pm_out') ? 'whole' : attendance.sessions.includes('am_in') && attendance.sessions.includes('am_out') ? 'am' : attendance.sessions.includes('pm_in') && attendance.sessions.includes('pm_out') ? 'pm' : 'custom'} onChange={(e) => { const v=e.target.value; if(v==='am') setAttendance((a)=>({...a, sessions:['am_in','am_out']})); else if(v==='pm') setAttendance((a)=>({...a, sessions:['pm_in','pm_out']})); else if(v==='whole') setAttendance((a)=>({...a, sessions:['am_in','am_out','pm_in','pm_out']})); setSessionsTouched(true); }}><option value="am">AM only — Time-in / Time-out</option><option value="pm">PM only — Time-in / Time-out</option><option value="whole">Whole day — AM & PM Time-in / Time-out</option><option value="custom" disabled>Custom (adjust times/fines below)</option></select><div className="field-hint">Scope is set here on the event. The scanner screen is for scanning only — it opens/closes sessions but does not change scope.</div></div>
          {ATTENDANCE_SESSION_KEYS.map((key) => { const on=attendance.sessions.includes(key); return (<div key={key} className="row-between" style={{ padding:'7px 0', borderBottom:'1px solid var(--border)', opacity: on ? 1 : 0.45 }}><span className="perm-item" style={{ margin:0, flex:'0 0 auto' }}>{ATTENDANCE_SESSION_LABELS[key]} {on ? '' : '(not in scope)'}</span><div className="row" style={{ gap:6, alignItems:'center' }}><input type="time" className="input" style={{ width:105, padding:'6px 8px' }} disabled={!on} value={attendance.guidance?.[key] ?? ''} onChange={(e)=> setAttendance((a)=>({...a, guidance:{...a.guidance,[key]:e.target.value}}))} /><span style={{color:'var(--text-tertiary)'}}>—</span><input type="time" className="input" style={{ width:105, padding:'6px 8px' }} disabled={!on} value={attendance.guidanceEnd?.[key] ?? ''} onChange={(e)=> setAttendance((a)=>({...a, guidanceEnd:{...a.guidanceEnd,[key]:e.target.value}}))} /><input type="text" inputMode="numeric" className="input" style={{ width:90, padding:'6px 8px' }} disabled={!on} value={attendance.fines[key]===0?'':String(attendance.fines[key]??'')} placeholder="fine" onChange={(e)=>{const raw=e.target.value.replace(/[^0-9]/g,''); setAttendance((a)=>({...a, fines:{...a.fines,[key]: raw===''?0:Number(raw)}}));}} /><span className="text-xs text-tertiary" style={{width:34}}>{attendance.currency==='PHP'?'₱':attendance.currency}</span></div></div>); })}
          <div className="form-row mt-16"><Input label="Currency code" name="ev-currency" value={attendance.currency} onChange={(e)=> setAttendance((a)=>({...a, currency:e.target.value.toUpperCase()}))} hint="Shown next to fines (e.g. PHP)" /></div>
        </div>
      )}
      {advancedMode && (
        form.endDate && form.endDate > form.date ? (
        <label className="perm-item" style={{ margin: '10px 0' }}><input type="checkbox" checked={splitIntoDaily} onChange={(e)=>setSplitIntoDaily(e.target.checked)} /> Split into daily sub-events — set title & time per day</label>
        ) : <div className="field-hint" style={{margin:'8px 0'}}>Pick an End date after Start date to enable daily sub-events splitting.</div>
      )}
      {advancedMode && splitIntoDaily && subEvents.length>0 && (
        <div className="card" style={{padding:12,marginBottom:12}}>
          <div className="section-head"><span className="section-head-title">Advanced — Daily sub-events — {form.title||'Event'} ({subEvents.length} days)</span><button type="button" className="see-all" style={{background:'none',border:'none',cursor:'pointer'}} onClick={()=>{ setSubEvents(p=>p.map(r=>({...r,startTime:form.startTime,endTime:form.endTime,attendance:{...attendance,guidance:{...attendance.guidance},guidanceEnd:{...attendance.guidanceEnd},fines:{...attendance.fines}}})));}}>Apply event time & attendance to all</button></div>
          <div style={{display:'flex',flexDirection:'column',gap:8,maxHeight:420,overflowY:'auto',paddingRight:'4px'}}>
            {subEvents.map((se,idx)=>(
              <div key={se.date} style={{border:'1px solid var(--border)',borderRadius:10,padding:10}}>
                <div className="row" style={{gap:8,alignItems:'center',flexWrap:'wrap',marginBottom:8}}>
                  <span className="text-xs" style={{fontWeight:700,background:'var(--surface-muted)',padding:'4px 8px',borderRadius:6}}>{se.date} — Day {idx+1}</span>
                  <input className="input" style={{flex:'1 1 160px'}} placeholder={'Title e.g. '+(idx===0?'Preparation':idx===1?'Sports':'Cultural')} value={se.titleSuffix} onChange={(e)=>setSubEvents(p=>p.map((r,i)=>i===idx?{...r,titleSuffix:e.target.value}:r))} />
                  <input type="time" className="input" style={{width:100}} value={se.startTime} onChange={(e)=>setSubEvents(p=>p.map((r,i)=>i===idx?{...r,startTime:e.target.value}:r))} />
                  <input type="time" className="input" style={{width:100}} value={se.endTime} onChange={(e)=>setSubEvents(p=>p.map((r,i)=>i===idx?{...r,endTime:e.target.value}:r))} />
                </div>
                <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit, minmax(220px, 1fr))',gap:8}}>
                  {ATTENDANCE_SESSION_KEYS.map((k)=>{
                    const on=se.attendance.sessions.includes(k);
                    return (<div key={k} className="row" style={{gap:6,alignItems:'center'}}><label className="perm-item" style={{margin:0,fontSize:12}}><input type="checkbox" checked={on} onChange={(e)=> setSubEvents(p=> p.map((r,i)=> i===idx ? {...r, attendance:{...r.attendance, sessions: e.target.checked ? [...r.attendance.sessions,k] : r.attendance.sessions.filter(x=>x!==k)}}:r))} /> {ATTENDANCE_SESSION_LABELS[k]}</label><input type="time" className="input" style={{width:82,padding:'4px 6px',fontSize:12}} disabled={!on} value={se.attendance.guidance?.[k]??''} onChange={(e)=> setSubEvents(p=> p.map((r,i)=> i===idx ? {...r, attendance:{...r.attendance, guidance:{...r.attendance.guidance,[k]:e.target.value}}}:r))} /><span style={{fontSize:10,color:'var(--text-tertiary)'}}>—</span><input type="time" className="input" style={{width:82,padding:'4px 6px',fontSize:12}} disabled={!on} value={se.attendance.guidanceEnd?.[k]??''} onChange={(e)=> setSubEvents(p=> p.map((r,i)=> i===idx ? {...r, attendance:{...r.attendance, guidanceEnd:{...r.attendance.guidanceEnd,[k]:e.target.value}}}:r))} /><input type="text" inputMode="numeric" className="input" style={{width:70,padding:'4px 6px',fontSize:12}} disabled={!on} value={se.attendance.fines[k]===0?'':String(se.attendance.fines[k]??'')} placeholder="fine" onChange={(e)=>{const raw=e.target.value.replace(/[^0-9]/g,''); setSubEvents(p=> p.map((r,i)=> i===idx ? {...r, attendance:{...r.attendance, fines:{...r.attendance.fines,[k]: raw==='' ? 0 : Number(raw)}}}:r));}} /></div>);
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      <div className="form-row">
        <Input label="Location" name="ev-loc" value={form.location} onChange={(e) => set('location', e.target.value)} />
        <Input label="Organizer" name="ev-org" value={form.organizer} onChange={(e) => set('organizer', e.target.value)} />
      </div>
      {!editing && (
        <Select
          label="Organization"
          name="ev-orgid"
          value={form.organizationId}
          onChange={(e) => set('organizationId', e.target.value)}
          disabled={!isSuperAdmin && manageableOrgs.length === 1}
        >
          {isSuperAdmin && <option value="global">Global (system-wide)</option>}
          {manageableOrgs.map((m) => (
            <option key={m.id} value={m.organizationId}>
              {m.organizationAcronym || m.organizationName}
            </option>
          ))}
        </Select>
      )}
      <div className="form-row">
        <div className="field">
          <label className="label" htmlFor="ev-cap">Capacity</label>
          <div className="row">
            <input
              id="ev-cap"
              className="input"
              type="number"
              min={1}
              disabled={form.unlimited}
              value={form.unlimited ? '' : form.capacity}
              onChange={(e) => set('capacity', e.target.value)}
              placeholder="e.g. 100"
            />
            <label className="perm-item" style={{ margin: 0 }}>
              <input type="checkbox" checked={form.unlimited} onChange={(e) => set('unlimited', e.target.checked)} />
              Unlimited
            </label>
          </div>
        </div>
      </div>
      <div className="field event-cover-field">
        <label className="label" htmlFor="ev-img">Event cover / thumbnail (optional)</label>
        <div className={`event-cover-picker ${eventImagePreview ? 'has-image' : ''}`}>
          <div className="event-cover-preview">
            {eventImagePreview ? (
              <img
                src={imagePreview || optimizedUrl(eventImagePreview, 'w_960,h_540,c_fill') || eventImagePreview}
                alt="Event cover preview"
              />
            ) : (
              <div className="event-cover-placeholder">
                <ImagePlus size={30} strokeWidth={1.6} />
                <strong>Add an event cover</strong>
                <span>Used on event cards and the event details header.</span>
              </div>
            )}
            <span className="event-cover-preview-label">Preview</span>
          </div>
          <div className="event-cover-actions">
            <Button type="button" variant="secondary" onClick={() => fileRef.current?.click()}>
              <ImagePlus size={16} /> {eventImagePreview ? 'Replace image' : 'Choose image'}
            </Button>
            {eventImagePreview && (
              <Button type="button" variant="ghost" onClick={removeImage}>
                <X size={16} /> Remove
              </Button>
            )}
            <span>JPG, PNG, WebP, or GIF · maximum 5 MB · landscape images work best.</span>
          </div>
        </div>
        <input
          id="ev-img"
          ref={fileRef}
          type="file"
          accept="image/*"
          className="sr-only"
          onChange={(e) => chooseImage(e.target.files?.[0] ?? null)}
        />
      </div>
      {!editing && (
        <label className="perm-item">
          <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
          Notify members of the organization
        </label>
      )}
    </Modal>
  )
}

// ================= Event detail =================
export function EventDetailPage() {
  const { eventId } = useParams()
  const location = useLocation()
  const { profile, memberships, isSuperAdmin } = useAuth()
  const toast = useToast()
  const navigate = useNavigate()
  const [event, setEvent] = useState<EventItem | null>(null)
  const [myReg, setMyReg] = useState<Registration | null>(null)
  const [myRecords, setMyRecords] = useState<AttendanceRecord[] | null>(null)
  const [registrations, setRegistrations] = useState<Registration[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const eventsPath = location.pathname.startsWith('/manage') ? '/manage/events' : '/events'

  const load = async () => {
    if (!eventId || !profile) return
    try {
      setLoading(true)
      const e = await getEvent(eventId)
      setEvent(e)
      if (!e) {
        setError('Event not found.')
        return
      }
      setMyReg(await getMyRegistration(e.id, profile.uid))
      const canManageRegs =
        isSuperAdmin ||
        (e.organizationId !== 'global' && hasPermission(memberships, false, e.organizationId, 'manageRegistrations'))
      if (canManageRegs) {
        setRegistrations(await listRegistrationsForEvent(e, isSuperAdmin))
      }
      const canManageAtt =
        isSuperAdmin ||
        (e.organizationId !== 'global' && hasPermission(memberships, false, e.organizationId, 'manageAttendance'))
      if (canManageAtt) {
        const { listMyAttendance } = await import('../../services/attendance')
        setMyRecords((await listMyAttendance(profile.uid)).filter((r) => r.eventId === e.id))
      }
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventId, profile?.uid])

  if (loading) return <Spinner label="Loading event…" />
  if (!event)
    return (
      <div>
        {error && <div className="alert alert-error">{error}</div>}
        <EmptyState
          icon={SearchX}
          title="Event not found"
          subtitle="It may have been removed, or you may not have access to it."
          action={<Button onClick={() => navigate(eventsPath)}>Back to events</Button>}
        />
      </div>
    )

  const isUpcoming = event.date >= todayISO()
  const isFull = event.capacity != null && (event.registeredCount ?? 0) >= event.capacity
  const registered = myReg?.status === 'REGISTERED'
  const canManageRegs =
    isSuperAdmin ||
    (event.organizationId !== 'global' && hasPermission(memberships, false, event.organizationId, 'manageRegistrations'))
  const canManageAtt =
    isSuperAdmin ||
    (event.organizationId !== 'global' && hasPermission(memberships, false, event.organizationId, 'manageAttendance'))

  const handleRegister = async () => {
    if (!profile) return
    setBusy(true)
    try {
      await registerForEvent(event, profile)
      toast.success('You are registered for this event.')
      await load()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const handleCancel = async () => {
    if (!profile || !myReg) return
    setBusy(true)
    try {
      await cancelRegistration(event, myReg)
      toast.info('Registration cancelled.')
      await load()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const [y, m, d] = event.date.split('-').map(Number)
  const dateObj = y && m && d ? new Date(y, m - 1, d) : null

  return (
    <div className="content-narrow">
      <button className="back-link" onClick={() => navigate(eventsPath)}>
        <ArrowLeft size={16} /> All events
      </button>

      <div className="event-hero">
        {event.imageURL ? (
          <img
            src={optimizedUrl(event.imageURL, 'w_1400,h_700,c_fill') ?? event.imageURL}
            alt={`${event.title} cover`}
          />
        ) : (
          <div className="event-hero-fallback" aria-hidden>
            <CalendarDays size={44} strokeWidth={1.5} />
          </div>
        )}
        <div className="event-hero-body">
          <div className="row wrap" style={{ gap: 6, marginBottom: 8 }}>
            <Badge color={isUpcoming ? 'green' : 'default'}>{isUpcoming ? 'Upcoming' : 'Past'}</Badge>
            <Badge>{event.category}</Badge>
            {event.organizationId === 'global' ? (
              <Badge color="blue">System-wide</Badge>
            ) : (
              <Badge>{memberships.find((mm) => mm.organizationId === event.organizationId)?.organizationAcronym ?? ''}</Badge>
            )}
            {isFull && <Badge color="red">Full</Badge>}
          </div>
          <h1 className="page-title">{event.title}</h1>
          <p className="page-subtitle">Organized by {event.organizer}</p>
        </div>
      </div>

      <div className="detail-layout">
        <div>
          <div className="card">
            <h3 className="card-title">About this event</h3>
            <div className="post-content">{event.description || 'No description provided.'}</div>
          </div>

          {canManageRegs && (
            <div className="card">
              <h3 className="card-title">Registrations ({registrations?.length ?? 0})</h3>
              {registrations === null ? (
                <Spinner />
              ) : registrations.length === 0 ? (
                <p className="text-tertiary">No registrations yet.</p>
              ) : (
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Name</th>
                        <th>Email</th>
                        <th>Registered</th>
                      </tr>
                    </thead>
                    <tbody>
                      {registrations.map((r) => (
                        <tr key={r.id}>
                          <td>{r.displayName}</td>
                          <td className="text-tertiary">{r.email ?? '—'}</td>
                          <td className="text-tertiary">{formatDateTime(r.registeredAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {canManageAtt && (
            <div className="card">
              <h3 className="card-title">Attendance sessions</h3>
              <p className="text-sm text-secondary mb-16">
                Open sessions, scan member QR codes, and close them to mark absences from the
                session dashboard.
              </p>
              <a href={`/manage/attendance/event/${event.id}`}>
                <Button variant="primary">
                  <ScanLine size={16} /> Open session dashboard
                </Button>
              </a>
            </div>
          )}
        </div>

        <aside>
          <div className="card">
            <div className="event-meta">
              <div className="event-meta-item">
                <span className="event-meta-icon" aria-hidden>
                  <CalendarDays size={17} />
                </span>
                <div>
                  <div className="event-meta-label">Date</div>
                  <div className="event-meta-value">
                    {event.endDate && event.endDate !== event.date ? `${formatDateString(event.date)} – ${formatDateString(event.endDate)}` : dateObj ? dateObj.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) : formatDateString(event.date)}
                  </div>
                </div>
              </div>
              <div className="event-meta-item">
                <span className="event-meta-icon" aria-hidden>
                  <Clock size={17} />
                </span>
                <div>
                  <div className="event-meta-label">Time</div>
                  <div className="event-meta-value">
                    {formatTime12h(event.startTime)} – {formatTime12h(event.endTime)}
                  </div>
                </div>
              </div>
              <div className="event-meta-item">
                <span className="event-meta-icon" aria-hidden>
                  <MapPin size={17} />
                </span>
                <div>
                  <div className="event-meta-label">Location</div>
                  <div className="event-meta-value">{event.location}</div>
                </div>
              </div>
              <div className="event-meta-item">
                <span className="event-meta-icon" aria-hidden>
                  <Users size={17} />
                </span>
                <div style={{ width: '100%' }}>
                  <div className="event-meta-label">Registration</div>
                  <div className="event-meta-value">
                    {event.registeredCount ?? 0}
                    {event.capacity != null ? ` of ${event.capacity}` : ''} registered
                  </div>
                  {event.capacity != null && (
                    <div className="progress-track mt-8">
                      <div className="progress-fill" style={{ width: `${Math.min(100, ((event.registeredCount ?? 0) / event.capacity) * 100)}%` }} />
                    </div>
                  )}
                </div>
              </div>
            </div>

            {event.attendance?.enabled && event.attendance.sessions.length > 0 && (
              <>
                <hr className="divider" />
                <div className="eyebrow" style={{ marginBottom: 8 }}>Attendance sessions</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {event.attendance.sessions.map((s) => {
                    const label =
                      s === 'am_in' ? 'AM Time-in' : s === 'am_out' ? 'AM Time-out' : s === 'pm_in' ? 'PM Time-in' : 'PM Time-out'
                    const rec = myRecords?.find((r) => (r.session ?? 'am_in') === s)
                    return (
                      <div key={s} className="row-between" style={{ fontSize: 13 }}>
                        <span className="text-secondary">{label}</span>
                        {rec?.status === 'PRESENT' ? (
                          <Badge color="green">Present</Badge>
                        ) : rec?.status === 'ABSENT' ? (
                          <Badge color="red">{rec.paid ? 'Absent · Paid' : rec.waived ? 'Absent · Waived' : 'Absent'}</Badge>
                        ) : (
                          <Badge>Not marked</Badge>
                        )}
                      </div>
                    )
                  })}
                </div>
                <div className="field-hint" style={{ marginTop: 8 }}>
                  Have your QR Pass (QR Pass tab) scanned by the officer at the venue.
                </div>
              </>
            )}

            <hr className="divider" />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {!registered && isUpcoming && !isFull && (
                <Button variant="primary" block onClick={handleRegister} disabled={busy}>
                  Register for this event
                </Button>
              )}
              {!registered && isUpcoming && isFull && (
                <Button variant="primary" block disabled>
                  Event is full
                </Button>
              )}
              {registered && isUpcoming && (
                <Button variant="secondary" block onClick={handleCancel} disabled={busy}>
                  Cancel my registration
                </Button>
              )}
            </div>
          </div>
        </aside>
      </div>
    </div>
  )
}
