import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  BellRing,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock3,
  LockKeyhole,
  MapPin,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react'
import { useAuth } from '../../providers/AuthProvider'
import { useToast } from '../../providers/ToastProvider'
import { useConfirm } from '../../providers/ConfirmProvider'
import { PageHeader } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { EmptyState, Spinner } from '../../components/ui/Spinner'
import { Modal } from '../../components/ui/Modal'
import { Badge } from '../../components/ui/Badge'
import { Input, Select, Textarea } from '../../components/ui/Input'
import { Tabs } from '../../components/ui/Tabs'
import { listEventsForUser } from '../../services/events'
import { listMeetingsForUser } from '../../services/meetings'
import { listAnnouncementsForUser } from '../../services/announcements'
import {
  createPersonalCalendarItem,
  deletePersonalCalendarItem,
  observePersonalCalendarItems,
  updatePersonalCalendarItem,
  type PersonalCalendarInput,
} from '../../services/personalCalendar'
import { errorMessage, formatDateString, formatTime12h, toDate, todayISO } from '../../utils/format'
import type {
  Announcement,
  EventItem,
  Meeting,
  PersonalCalendarItem,
  PersonalCalendarItemKind,
} from '../../types'

type CalendarItemKind = 'event' | 'meeting' | 'deadline' | 'personal-event' | 'reminder'

interface CalendarItem {
  id: string
  kind: CalendarItemKind
  date: string
  title: string
  time: string
  location: string
  notes?: string
  personalItem?: PersonalCalendarItem
}

type ViewMode = 'month' | 'week' | 'day'
type CalendarTab = 'schedule' | 'personal'
type FilterMode = 'all' | 'event' | 'meeting' | 'deadline' | 'private'

interface PersonalItemForm {
  kind: PersonalCalendarItemKind
  title: string
  date: string
  allDay: boolean
  startTime: string
  endTime: string
  location: string
  notes: string
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function isoDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function blankPersonalForm(date = todayISO()): PersonalItemForm {
  return {
    kind: 'REMINDER',
    title: '',
    date,
    allDay: false,
    startTime: '09:00',
    endTime: '',
    location: '',
    notes: '',
  }
}

function personalTime(item: PersonalCalendarItem): string {
  if (item.allDay) return 'All day'
  if (!item.startTime) return 'Time not set'
  const start = formatTime12h(item.startTime)
  return item.endTime ? `${start}–${formatTime12h(item.endTime)}` : start
}

function toCalendarItem(item: PersonalCalendarItem): CalendarItem {
  return {
    id: `personal-${item.id}`,
    kind: item.kind === 'EVENT' ? 'personal-event' : 'reminder',
    date: item.date,
    title: item.title,
    time: personalTime(item),
    location: item.location,
    notes: item.notes,
    personalItem: item,
  }
}

function itemClass(item: CalendarItem) {
  if (item.kind === 'meeting') return 'calendar-item meeting'
  if (item.kind === 'deadline') return 'calendar-item deadline'
  if (item.kind === 'personal-event') return 'calendar-item personal-event'
  if (item.kind === 'reminder') return 'calendar-item reminder'
  return 'calendar-item'
}

function itemLabel(item: CalendarItem) {
  if (item.kind === 'event') return 'Event'
  if (item.kind === 'meeting') return 'Meeting'
  if (item.kind === 'deadline') return 'Announcement'
  if (item.kind === 'personal-event') return 'Private event'
  return 'Private reminder'
}

function itemBadgeColor(item: CalendarItem): 'green' | 'blue' | 'yellow' | 'default' {
  if (item.kind === 'event') return 'green'
  if (item.kind === 'meeting') return 'blue'
  if (item.kind === 'deadline') return 'yellow'
  return 'default'
}

export function CalendarPage() {
  const { memberships, isSuperAdmin, profile } = useAuth()
  const navigate = useNavigate()
  const toast = useToast()
  const confirm = useConfirm()
  const [scheduleItems, setScheduleItems] = useState<CalendarItem[] | null>(null)
  const [personalItems, setPersonalItems] = useState<PersonalCalendarItem[] | null>(null)
  const [scheduleError, setScheduleError] = useState('')
  const [personalError, setPersonalError] = useState('')
  const [tab, setTab] = useState<CalendarTab>('schedule')
  const [view, setView] = useState<ViewMode>('month')
  const [cursor, setCursor] = useState(() => new Date())
  const [filter, setFilter] = useState<FilterMode>('all')
  const [selected, setSelected] = useState<CalendarItem | null>(null)
  const [editorOpen, setEditorOpen] = useState(false)
  const [editing, setEditing] = useState<PersonalCalendarItem | null>(null)
  const [form, setForm] = useState<PersonalItemForm>(() => blankPersonalForm())
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let cancelled = false
    setScheduleItems(null)
    setScheduleError('')
    Promise.all([
      listEventsForUser({
        organizationIds: memberships.map((membership) => membership.organizationId),
        isSuperAdmin,
      }),
      listMeetingsForUser({
        organizationIds: memberships.map((membership) => membership.organizationId),
        isSuperAdmin,
      }),
      listAnnouncementsForUser({
        organizationIds: memberships.map((membership) => membership.organizationId),
        collegeId: profile?.collegeId ?? null,
        isSuperAdmin,
      }),
    ])
      .then(([events, meetings, announcements]) => {
        if (cancelled) return
        const organizationIds = new Set(memberships.map((membership) => membership.organizationId))
        const visible = (organizationId?: string | null) =>
          isSuperAdmin ||
          !organizationId ||
          organizationId === 'global' ||
          organizationIds.has(organizationId)
        const calendarItems: CalendarItem[] = []

        for (const event of events as EventItem[]) {
          if (!visible(event.organizationId)) continue
          calendarItems.push({
            id: `ev-${event.id}`,
            kind: 'event',
            date: event.date,
            title: event.title,
            time: `${formatTime12h(event.startTime)}–${formatTime12h(event.endTime)}`,
            location: event.location,
          })
        }
        for (const meeting of meetings as Meeting[]) {
          if (!visible(meeting.organizationId)) continue
          calendarItems.push({
            id: `mt-${meeting.id}`,
            kind: 'meeting',
            date: meeting.date,
            title: meeting.title,
            time: `${formatTime12h(meeting.startTime)}–${formatTime12h(meeting.endTime)}`,
            location: meeting.location,
          })
        }
        for (const announcement of announcements as Announcement[]) {
          if (!announcement.published) continue
          if (
            announcement.scope === 'ORG' &&
            announcement.organizationId &&
            !visible(announcement.organizationId)
          ) continue
          const date = announcement.createdAt
            ? isoDate(toDate(announcement.createdAt) ?? new Date())
            : null
          if (!date) continue
          calendarItems.push({
            id: `an-${announcement.id}`,
            kind: 'deadline',
            date,
            title: announcement.title,
            time: 'Announcement',
            location: '',
          })
        }
        setScheduleItems(calendarItems)
      })
      .catch((error) => {
        if (cancelled) return
        setScheduleError(errorMessage(error))
        setScheduleItems([])
      })

    return () => {
      cancelled = true
    }
  }, [memberships, isSuperAdmin, profile?.collegeId])

  useEffect(() => {
    if (!profile?.uid) {
      setPersonalItems([])
      return
    }
    setPersonalItems(null)
    setPersonalError('')
    return observePersonalCalendarItems(
      profile.uid,
      setPersonalItems,
      (error) => {
        setPersonalError(errorMessage(error))
        setPersonalItems([])
      }
    )
  }, [profile?.uid])

  const personalCalendarItems = useMemo(
    () => (personalItems ?? []).map(toCalendarItem),
    [personalItems]
  )

  const allItems = useMemo(
    () => [...(scheduleItems ?? []), ...personalCalendarItems],
    [scheduleItems, personalCalendarItems]
  )

  const filtered = useMemo(
    () => allItems.filter((item) => {
      if (filter === 'all') return true
      if (filter === 'private') return !!item.personalItem
      return item.kind === filter
    }),
    [allItems, filter]
  )

  const monthCells = useMemo(() => {
    const year = cursor.getFullYear()
    const month = cursor.getMonth()
    const first = new Date(year, month, 1)
    const start = new Date(first)
    start.setDate(1 - first.getDay())
    return Array.from({ length: 42 }, (_, index) => {
      const date = new Date(start)
      date.setDate(start.getDate() + index)
      return { date, inMonth: date.getMonth() === month }
    })
  }, [cursor])

  const weekCells = useMemo(() => {
    const start = new Date(cursor)
    start.setDate(cursor.getDate() - cursor.getDay())
    return Array.from({ length: 7 }, (_, index) => {
      const date = new Date(start)
      date.setDate(start.getDate() + index)
      return date
    })
  }, [cursor])

  const itemsByDate = useMemo(() => {
    const map = new Map<string, CalendarItem[]>()
    for (const item of filtered) {
      const list = map.get(item.date) ?? []
      list.push(item)
      map.set(item.date, list)
    }
    return map
  }, [filtered])

  const dayItems = (date: Date) => itemsByDate.get(isoDate(date)) ?? []
  const today = todayISO()

  const stepCursor = (direction: 1 | -1) => {
    const next = new Date(cursor)
    if (view === 'month') next.setMonth(next.getMonth() + direction)
    else if (view === 'week') next.setDate(next.getDate() + 7 * direction)
    else next.setDate(next.getDate() + direction)
    setCursor(next)
  }

  const headerLabel =
    view === 'month'
      ? cursor.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
      : view === 'week'
        ? `Week of ${formatDateString(isoDate(weekCells[0]!))}`
        : formatDateString(isoDate(cursor))

  const openCreate = (date = todayISO()) => {
    setEditing(null)
    setForm(blankPersonalForm(date))
    setFormError('')
    setEditorOpen(true)
  }

  const openEdit = (item: PersonalCalendarItem) => {
    setEditing(item)
    setForm({
      kind: item.kind,
      title: item.title,
      date: item.date,
      allDay: item.allDay,
      startTime: item.startTime,
      endTime: item.endTime,
      location: item.location,
      notes: item.notes,
    })
    setFormError('')
    setEditorOpen(true)
  }

  const closeEditor = () => {
    if (saving) return
    setEditorOpen(false)
    setEditing(null)
    setFormError('')
  }

  const savePersonalItem = async () => {
    if (!profile?.uid) {
      setFormError('Your account is still loading. Please try again.')
      return
    }
    const title = form.title.trim()
    if (!title || !form.date) {
      setFormError('Title and date are required.')
      return
    }
    if (!form.allDay && !form.startTime) {
      setFormError(form.kind === 'REMINDER' ? 'Choose a reminder time.' : 'Choose a start time.')
      return
    }
    if (
      !form.allDay &&
      form.kind === 'EVENT' &&
      form.endTime &&
      form.endTime <= form.startTime
    ) {
      setFormError('End time must be later than the start time.')
      return
    }

    const input: PersonalCalendarInput = {
      kind: form.kind,
      title,
      date: form.date,
      allDay: form.allDay,
      startTime: form.allDay ? '' : form.startTime,
      endTime: form.allDay || form.kind === 'REMINDER' ? '' : form.endTime,
      location: form.location.trim(),
      notes: form.notes.trim(),
    }

    try {
      setSaving(true)
      setFormError('')
      if (editing) {
        await updatePersonalCalendarItem(editing.id, input)
        toast.success('Private calendar item updated.')
      } else {
        await createPersonalCalendarItem(profile.uid, input)
        toast.success(form.kind === 'REMINDER' ? 'Private reminder created.' : 'Private event created.')
      }
      setEditorOpen(false)
      setEditing(null)
    } catch (error) {
      setFormError(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  const removePersonalItem = async (item: PersonalCalendarItem) => {
    const approved = await confirm({
      title: `Delete ${item.kind === 'REMINDER' ? 'reminder' : 'personal event'}?`,
      message: `“${item.title}” will be permanently removed from your private calendar.`,
      confirmLabel: 'Delete',
      tone: 'danger',
      icon: 'trash',
    })
    if (!approved) return
    try {
      await deletePersonalCalendarItem(item.id)
      setSelected(null)
      toast.success('Private calendar item deleted.')
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  const renderCalendarItem = (item: CalendarItem) => (
    <button
      key={item.id}
      className={itemClass(item)}
      onClick={(event) => {
        event.stopPropagation()
        setSelected(item)
      }}
      title={`${itemLabel(item)}: ${item.title} · ${item.time}`}
    >
      {item.personalItem && <LockKeyhole size={10} aria-hidden />}
      <span>{item.title}</span>
    </button>
  )

  const loading = scheduleItems === null || personalItems === null
  const combinedError = scheduleError || personalError

  return (
    <div>
      <PageHeader
        title="Calendar"
        subtitle={
          tab === 'personal'
            ? 'Private to your account — only you can see these reminders and events.'
            : 'Organization schedules and your private plans in one calendar.'
        }
        actions={(
          <Button variant="primary" onClick={() => openCreate()}>
            <Plus size={17} /> New private item
          </Button>
        )}
      />

      <div className="calendar-page-tabs">
        <Tabs
          tabs={[
            { id: 'schedule', label: 'Calendar' },
            { id: 'personal', label: 'Personal events' },
          ]}
          active={tab}
          onChange={(next) => setTab(next as CalendarTab)}
        />
      </div>

      {combinedError && <div className="alert alert-error">{combinedError}</div>}

      {tab === 'personal' ? (
        <section className="calendar-personal-panel" aria-label="Personal events">
          <div className="calendar-personal-heading">
            <div>
              <div className="calendar-private-kicker"><LockKeyhole size={14} /> Private calendar</div>
              <h2>Your reminders and events</h2>
              <p>Personal items never appear to organization officers, members, or Super Admins.</p>
            </div>
            <Button variant="secondary" onClick={() => openCreate()}>
              <Plus size={16} /> Add item
            </Button>
          </div>

          {personalItems === null ? (
            <Spinner label="Loading personal events…" />
          ) : personalItems.length === 0 ? (
            <EmptyState
              icon={CalendarDays}
              title="Your private calendar is empty"
              subtitle="Create a reminder or personal event. Only you will be able to see it."
              action={<Button variant="primary" onClick={() => openCreate()}>Create your first item</Button>}
            />
          ) : (
            <div className="calendar-personal-list">
              {personalItems.map((item) => (
                <button
                  key={item.id}
                  className="calendar-personal-card"
                  onClick={() => setSelected(toCalendarItem(item))}
                >
                  <span className="calendar-personal-date">
                    <strong>{new Date(`${item.date}T00:00:00`).toLocaleDateString('en-US', { day: '2-digit' })}</strong>
                    <span>{new Date(`${item.date}T00:00:00`).toLocaleDateString('en-US', { month: 'short' })}</span>
                  </span>
                  <span className="calendar-personal-content">
                    <span className="calendar-personal-title">{item.title}</span>
                    <span className="calendar-personal-meta">
                      {personalTime(item)}{item.location ? ` · ${item.location}` : ''}
                    </span>
                    {item.notes && <span className="calendar-personal-notes">{item.notes}</span>}
                  </span>
                  <span className="calendar-personal-kind">
                    {item.kind === 'REMINDER' ? <BellRing size={15} /> : <CalendarDays size={15} />}
                    {item.kind === 'REMINDER' ? 'Reminder' : 'Event'}
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>
      ) : (
        <>
          <div className="row-between mb-16 calendar-toolbar">
            <div className="row calendar-period-controls">
              <button className="icon-btn" onClick={() => stepCursor(-1)} aria-label="Previous period">
                <ChevronLeft size={20} />
              </button>
              <Button variant="secondary" size="sm" onClick={() => setCursor(new Date())}>Today</Button>
              <button className="icon-btn" onClick={() => stepCursor(1)} aria-label="Next period">
                <ChevronRight size={20} />
              </button>
              <strong className="calendar-period-label">{headerLabel}</strong>
            </div>
            <div className="row calendar-view-controls">
              <div className="tabs seg" role="tablist" style={{ marginBottom: 0 }}>
                {(['month', 'week', 'day'] as ViewMode[]).map((mode) => (
                  <button
                    key={mode}
                    role="tab"
                    aria-selected={view === mode}
                    className={`tab ${view === mode ? 'active' : ''}`}
                    onClick={() => setView(mode)}
                    style={{ textTransform: 'capitalize' }}
                  >
                    {mode}
                  </button>
                ))}
              </div>
              <select
                className="select calendar-filter"
                value={filter}
                onChange={(event) => setFilter(event.target.value as FilterMode)}
                aria-label="Filter calendar"
              >
                <option value="all">All</option>
                <option value="event">Organization events</option>
                <option value="meeting">Meetings</option>
                <option value="deadline">Announcements</option>
                <option value="private">Private items</option>
              </select>
            </div>
          </div>

          <div className="calendar-click-hint">
            <Plus size={14} /> Click any day to add a private reminder or event.
          </div>

          {loading ? (
            <Spinner label="Loading calendar…" />
          ) : (
            <div className="card calendar-shell">
              {view === 'month' && (
                <>
                  <div className="calendar-grid">
                    {WEEKDAYS.map((weekday) => (
                      <div key={weekday} className="calendar-weekday">{weekday}</div>
                    ))}
                  </div>
                  <div className="calendar-grid mt-8">
                    {monthCells.map(({ date, inMonth }) => {
                      const dateIso = isoDate(date)
                      const list = dayItems(date)
                      return (
                        <div
                          key={dateIso}
                          className={`calendar-cell calendar-cell-addable ${inMonth ? '' : 'other-month'} ${dateIso === today ? 'today' : ''}`}
                          title={`Add a private item on ${formatDateString(dateIso)}`}
                          onClick={() => openCreate(dateIso)}
                        >
                          <div className="calendar-day-head">
                            <span className="calendar-day-num">{date.getDate()}</span>
                            <button
                              className="calendar-day-add"
                              aria-label={`Add a private item on ${formatDateString(dateIso)}`}
                              onClick={(event) => {
                                event.stopPropagation()
                                openCreate(dateIso)
                              }}
                            >
                              <Plus size={13} />
                            </button>
                          </div>
                          {list.slice(0, 3).map(renderCalendarItem)}
                          {list.length > 3 && (
                            <div className="text-xs text-tertiary">+{list.length - 3} more</div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </>
              )}

              {view === 'week' && (
                <div className="calendar-week-layout">
                  {weekCells.map((date) => {
                    const dateIso = isoDate(date)
                    const list = dayItems(date)
                    return (
                      <div
                        key={dateIso}
                        className={`calendar-cell calendar-cell-addable calendar-week-cell ${dateIso === today ? 'today' : ''}`}
                        title={`Add a private item on ${formatDateString(dateIso)}`}
                        onClick={() => openCreate(dateIso)}
                      >
                        <div className="calendar-day-head">
                          <span className="calendar-day-num">
                            {date.toLocaleDateString('en-US', { weekday: 'short' })} {date.getDate()}
                          </span>
                          <button
                            className="calendar-day-add"
                            aria-label={`Add a private item on ${formatDateString(dateIso)}`}
                            onClick={(event) => {
                              event.stopPropagation()
                              openCreate(dateIso)
                            }}
                          >
                            <Plus size={13} />
                          </button>
                        </div>
                        {list.map(renderCalendarItem)}
                        {list.length === 0 && <div className="text-xs text-tertiary">No items</div>}
                      </div>
                    )
                  })}
                </div>
              )}

              {view === 'day' && (
                <div>
                  <div className="row-between calendar-day-title">
                    <h3>{formatDateString(isoDate(cursor))}</h3>
                    <Button variant="secondary" size="sm" onClick={() => openCreate(isoDate(cursor))}>
                      <Plus size={15} /> Add private item
                    </Button>
                  </div>
                  {dayItems(cursor).length === 0 ? (
                    <EmptyState
                      icon={CalendarDays}
                      title="Nothing scheduled for this day"
                      subtitle="You can add a private reminder or event for this date."
                      action={<Button variant="primary" size="sm" onClick={() => openCreate(isoDate(cursor))}>Add private item</Button>}
                    />
                  ) : (
                    dayItems(cursor).map((item) => (
                      <div key={item.id} className="calendar-day-row">
                        <div className="calendar-day-row-main">
                          {renderCalendarItem(item)}
                          <div className="text-sm text-secondary">
                            {item.time}{item.location ? ` · ${item.location}` : ''}
                          </div>
                        </div>
                        <Badge color={itemBadgeColor(item)}>{itemLabel(item)}</Badge>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          )}
        </>
      )}

      <Modal
        open={editorOpen}
        onClose={closeEditor}
        title={editing ? 'Edit private calendar item' : 'Add private calendar item'}
        footer={(
          <>
            <Button variant="secondary" onClick={closeEditor} disabled={saving}>Cancel</Button>
            <Button variant="primary" onClick={savePersonalItem} disabled={saving}>
              {saving ? 'Saving…' : editing ? 'Save changes' : 'Add to calendar'}
            </Button>
          </>
        )}
      >
        <div className="calendar-private-note">
          <span className="calendar-private-note-icon"><LockKeyhole size={18} /></span>
          <div>
            <strong>Private to you</strong>
            <span>Only your signed-in account can read this item. It is not shared with any organization or administrator.</span>
          </div>
        </div>

        {formError && <div className="alert alert-error mb-16">{formError}</div>}

        <div className="form-row">
          <Select
            label="Item type"
            value={form.kind}
            onChange={(event) => setForm((current) => ({
              ...current,
              kind: event.target.value as PersonalCalendarItemKind,
              endTime: event.target.value === 'REMINDER' ? '' : current.endTime,
            }))}
          >
            <option value="REMINDER">Reminder</option>
            <option value="EVENT">Personal event</option>
          </Select>
          <Input
            label="Date"
            type="date"
            value={form.date}
            onChange={(event) => setForm((current) => ({ ...current, date: event.target.value }))}
            required
          />
        </div>
        <Input
          label="Title"
          value={form.title}
          onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))}
          maxLength={160}
          placeholder={form.kind === 'REMINDER' ? 'What should you remember?' : 'Personal event name'}
          required
        />
        <label className="calendar-all-day-option">
          <input
            type="checkbox"
            checked={form.allDay}
            onChange={(event) => setForm((current) => ({ ...current, allDay: event.target.checked }))}
          />
          <span>
            <strong>All-day item</strong>
            <small>Keep this on the selected date without a specific time.</small>
          </span>
        </label>
        {!form.allDay && (
          <div className="form-row">
            <Input
              label={form.kind === 'REMINDER' ? 'Reminder time' : 'Start time'}
              type="time"
              value={form.startTime}
              onChange={(event) => setForm((current) => ({ ...current, startTime: event.target.value }))}
              required
            />
            {form.kind === 'EVENT' && (
              <Input
                label="End time"
                type="time"
                value={form.endTime}
                onChange={(event) => setForm((current) => ({ ...current, endTime: event.target.value }))}
              />
            )}
          </div>
        )}
        <Input
          label="Location (optional)"
          value={form.location}
          onChange={(event) => setForm((current) => ({ ...current, location: event.target.value }))}
          maxLength={240}
          placeholder="Room, building, or online"
        />
        <Textarea
          label="Notes (optional)"
          value={form.notes}
          onChange={(event) => setForm((current) => ({ ...current, notes: event.target.value }))}
          maxLength={4000}
          rows={4}
          placeholder="Details only you need to see"
        />
      </Modal>

      <Modal
        open={!!selected}
        onClose={() => setSelected(null)}
        title={selected?.title ?? ''}
        footer={(
          <>
            {selected?.personalItem && (
              <>
                <Button
                  variant="danger"
                  onClick={() => selected.personalItem && removePersonalItem(selected.personalItem)}
                >
                  <Trash2 size={16} /> Delete
                </Button>
                <Button
                  variant="primary"
                  onClick={() => {
                    if (!selected.personalItem) return
                    const item = selected.personalItem
                    setSelected(null)
                    openEdit(item)
                  }}
                >
                  <Pencil size={16} /> Edit
                </Button>
              </>
            )}
            {selected?.kind === 'event' && (
              <Button variant="primary" onClick={() => navigate(`/events/${selected.id.replace('ev-', '')}`)}>
                Open event
              </Button>
            )}
            {selected?.kind === 'meeting' && (
              <Button variant="primary" onClick={() => navigate('/meetings')}>Open meetings</Button>
            )}
            <Button variant="secondary" onClick={() => setSelected(null)}>Close</Button>
          </>
        )}
      >
        {selected && (
          <div className="event-meta">
            {selected.personalItem && (
              <div className="calendar-private-note compact">
                <span className="calendar-private-note-icon"><LockKeyhole size={17} /></span>
                <div>
                  <strong>Private to you</strong>
                  <span>This item is visible only to your account.</span>
                </div>
              </div>
            )}
            <div className="event-meta-item">
              <span className="event-meta-icon" aria-hidden><CalendarDays size={16} /></span>
              <div>
                <div className="event-meta-label">Type</div>
                <div className="event-meta-value">{itemLabel(selected)}</div>
              </div>
            </div>
            <div className="event-meta-item">
              <span className="event-meta-icon" aria-hidden><Clock3 size={16} /></span>
              <div>
                <div className="event-meta-label">When</div>
                <div className="event-meta-value">{formatDateString(selected.date)} · {selected.time}</div>
              </div>
            </div>
            {selected.location && (
              <div className="event-meta-item">
                <span className="event-meta-icon" aria-hidden><MapPin size={16} /></span>
                <div>
                  <div className="event-meta-label">Location</div>
                  <div className="event-meta-value">{selected.location}</div>
                </div>
              </div>
            )}
            {selected.notes && (
              <div className="calendar-detail-notes">
                <div className="event-meta-label">Notes</div>
                <p>{selected.notes}</p>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  )
}
