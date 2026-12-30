import { useEffect, useMemo, useState } from 'react'
import { useAuth } from '../../providers/AuthProvider'
import { useToast } from '../../providers/ToastProvider'
import { useConfirm } from '../../providers/ConfirmProvider'
import { FileClock, Megaphone, Search } from 'lucide-react'
import { PageHeader } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { Input, Select, Textarea } from '../../components/ui/Input'
import { Modal } from '../../components/ui/Modal'
import { Badge } from '../../components/ui/Badge'
import { Spinner, EmptyState } from '../../components/ui/Spinner'
import { Tabs } from '../../components/ui/Tabs'
import { listAuditLogs } from '../../services/audit'
import { listAnnouncements, createAnnouncement, updateAnnouncement, deleteAnnouncement } from '../../services/announcements'
import { notifyUsers } from '../../services/notifications'
import { getDoc, doc, setDoc } from 'firebase/firestore'
import { db } from '../../lib/firebase/client'
import { errorMessage, formatDateTime } from '../../utils/format'
import type { AuditLog, Announcement, ContentScope, GlobalSettings } from '../../types'

const CATEGORIES = ['General', 'Event', 'Academic', 'Meeting', 'Emergency', 'Sports', 'Other']

export function SuperAdminAuditPage({
  initialTab,
}: {
  initialTab?: 'audit' | 'announcements' | 'settings'
} = {}) {
  const [tab, setTab] = useState<'logs' | 'announcements' | 'settings'>(
    initialTab === 'audit' || !initialTab ? 'logs' : initialTab
  )

  return (
    <div>
      <PageHeader
        title={
          tab === 'logs'
            ? 'Activity log'
            : tab === 'announcements'
              ? 'Global announcements'
              : 'System settings'
        }
        subtitle={
          tab === 'logs'
            ? 'Sessions, page visits, controls, changes, and errors across the system—newest first.'
            : tab === 'announcements'
              ? 'Announcements published to every organization and member.'
              : 'System name, registration toggle, and maintenance mode.'
        }
      />
      <Tabs
        tabs={[
          { id: 'logs', label: 'Activity log' },
          { id: 'announcements', label: 'Announcements' },
          { id: 'settings', label: 'Settings' },
        ]}
        active={tab}
        onChange={(id) => setTab(id as 'logs' | 'announcements' | 'settings')}
      />
      {tab === 'logs' && <AuditLogsTab />}
      {tab === 'announcements' && <GlobalAnnouncementsTab />}
      {tab === 'settings' && <GlobalSettingsTab />}
    </div>
  )
}

function AuditLogsTab() {
  const [logs, setLogs] = useState<AuditLog[] | null>(null)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('ALL')

  useEffect(() => {
    listAuditLogs()
      .then(setLogs)
      .catch((err) => {
        setError(errorMessage(err))
        setLogs([])
      })
  }, [])

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase()
    return (logs ?? []).filter((log) => {
      const logCategory = log.category ?? 'DATA_CHANGE'
      if (category !== 'ALL' && logCategory !== category) return false
      return !term || [log.actorName, log.actorEmail, log.action, log.targetType, log.details, log.route]
        .some((value) => value?.toLowerCase().includes(term))
    })
  }, [category, logs, search])

  const badgeColor = (logCategory?: AuditLog['category']) => {
    if (logCategory === 'ERROR') return 'red' as const
    if (logCategory === 'DATA_CHANGE') return 'yellow' as const
    if (logCategory === 'NAVIGATION') return 'blue' as const
    if (logCategory === 'SESSION') return 'green' as const
    return 'default' as const
  }

  const categoryName = (logCategory?: AuditLog['category']) => (logCategory ?? 'DATA_CHANGE')
    .toLowerCase()
    .replace('_', ' ')

  return (
    <div className="activity-log-page">
      {error && <div className="alert alert-error">{error}</div>}
      {logs && logs.length > 0 && (
        <>
          <div className="activity-log-summary">
            <div><strong>{logs.length}</strong><span>Recent actions</span></div>
            <div><strong>{new Set(logs.map((log) => log.actorId)).size}</strong><span>People</span></div>
            <div><strong>{logs.filter((log) => log.category === 'ERROR').length}</strong><span>Client errors</span></div>
          </div>
          <div className="activity-log-filters">
            <Input name="activity-search" aria-label="Search activity" placeholder="Search person, action, detail, or page…" value={search} onChange={(event) => setSearch(event.target.value)} />
            <Select name="activity-category" aria-label="Filter activity category" value={category} onChange={(event) => setCategory(event.target.value)}>
              <option value="ALL">All activity</option>
              <option value="SESSION">Sessions</option>
              <option value="NAVIGATION">Page visits</option>
              <option value="INTERACTION">Controls used</option>
              <option value="DATA_CHANGE">Data changes</option>
              <option value="ERROR">Client errors</option>
            </Select>
          </div>
        </>
      )}
      {logs === null ? (
        <Spinner label="Loading audit logs…" />
      ) : logs.length === 0 ? (
        <EmptyState icon={FileClock} title="No activity yet" subtitle="Page visits, controls, changes, sessions, and client errors will be organized here." />
      ) : filtered.length === 0 ? (
        <EmptyState icon={Search} title="No matching activity" subtitle="Try a different person, action, page, or category." />
      ) : (
        <div className="table-wrap">
          <table className="data-table activity-log-table">
            <thead>
              <tr>
                <th>When</th>
                <th>Actor</th>
                <th>Category</th>
                <th>Action</th>
                <th>Context</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((l) => (
                <tr key={l.id}>
                  <td className="text-tertiary" style={{ whiteSpace: 'nowrap' }}>{formatDateTime(l.createdAt)}</td>
                  <td><div className="text-strong">{l.actorName}</div><div className="text-xs text-tertiary">{l.actorEmail ?? l.actorId.slice(0, 8)}</div></td>
                  <td><Badge color={badgeColor(l.category)}>{categoryName(l.category)}</Badge></td>
                  <td><div>{l.action}</div><div className="text-xs text-tertiary">{l.targetType}{l.targetId ? ` · ${l.targetId.slice(0, 8)}…` : ''}</div></td>
                  <td><div className="text-sm">{l.details ?? '—'}</div><div className="text-xs text-tertiary">{l.route ?? 'Legacy activity'}</div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function GlobalAnnouncementsTab() {
  const toast = useToast()
  const confirm = useConfirm()
  const [items, setItems] = useState<Announcement[] | null>(null)
  const [editorOpen, setEditorOpen] = useState(false)
  const [editing, setEditing] = useState<Announcement | null>(null)
  const [error, setError] = useState('')

  const load = async () => {
    try {
      setError('')
      setItems(await listAnnouncements())
    } catch (err) {
      setError(errorMessage(err))
      setItems([])
    }
  }

  useEffect(() => {
    load()
     
  }, [])

  const scopeColor = (s: ContentScope) => (s === 'GLOBAL' ? 'blue' : s === 'COLLEGE' ? 'yellow' : 'green')

  return (
    <div>
      {error && <div className="alert alert-error">{error}</div>}
      <div className="row-between mb-16">
        <p className="text-secondary text-sm">Announcements across every scope in the system.</p>
        <Button variant="primary" onClick={() => { setEditing(null); setEditorOpen(true) }}>Create announcement</Button>
      </div>

      {items === null ? (
        <Spinner />
      ) : items.length === 0 ? (
        <EmptyState icon={Megaphone} title="No announcements" subtitle="Publish a global announcement to reach everyone." />
      ) : (
        items.map((a) => (
          <article key={a.id} className="post-card">
            <div className="post-header">
              <div style={{ flex: 1 }}>
                <div className="row wrap" style={{ gap: 6 }}>
                  <Badge color={scopeColor(a.scope)}>{a.scope}</Badge>
                  <Badge>{a.category}</Badge>
                  <Badge color={a.priority === 'HIGH' ? 'red' : 'default'}>{a.priority}</Badge>
                  {!a.published && <Badge color="yellow">Draft</Badge>}
                </div>
                <h3 style={{ marginTop: 8, fontSize: 16 }}>{a.title}</h3>
                <div className="post-author-meta">By {a.authorName} · {formatDateTime(a.createdAt)}</div>
              </div>
              <div className="row">
                <Button size="sm" variant="ghost" onClick={() => { setEditing(a); setEditorOpen(true) }}>Edit</Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-danger"
                  onClick={async () => {
                    if (!(await confirm({ title: 'Delete announcement?', message: 'The announcement will be permanently removed.', confirmLabel: 'Delete announcement' }))) return
                    try {
                      await deleteAnnouncement(a.id)
                      toast.success('Deleted.')
                      load()
                    } catch (err) {
                      toast.error(errorMessage(err))
                    }
                  }}
                >
                  Delete
                </Button>
              </div>
            </div>
            <div className="post-content">{a.content}</div>
          </article>
        ))
      )}

      <GlobalAnnouncementEditor
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        editing={editing}
        onSaved={() => {
          setEditorOpen(false)
          setEditing(null)
          toast.success(editing ? 'Announcement updated.' : 'Announcement published.')
          load()
        }}
      />
    </div>
  )
}

function GlobalAnnouncementEditor({
  open,
  onClose,
  editing,
  onSaved,
}: {
  open: boolean
  onClose: () => void
  editing: Announcement | null
  onSaved: () => void
}) {
  const { profile } = useAuth()
  const [form, setForm] = useState({
    title: '',
    content: '',
    category: 'General',
    priority: 'NORMAL' as Announcement['priority'],
    scope: 'GLOBAL' as ContentScope,
    published: true,
    notifyAll: false,
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (open) {
      setForm({
        title: editing?.title ?? '',
        content: editing?.content ?? '',
        category: editing?.category ?? 'General',
        priority: editing?.priority ?? 'NORMAL',
        scope: editing?.scope ?? 'GLOBAL',
        published: editing?.published ?? true,
        notifyAll: false,
      })
      setError('')
    }
  }, [open, editing])

  if (!profile) return null

  const set = (k: keyof typeof form, v: string | boolean) => setForm((f) => ({ ...f, [k]: v }))

  const handleSave = async () => {
    if (!form.title.trim() || !form.content.trim()) {
      setError('Title and content are required.')
      return
    }
    setBusy(true)
    setError('')
    try {
      if (editing) {
        await updateAnnouncement(editing.id, {
          title: form.title,
          content: form.content,
          category: form.category,
          priority: form.priority,
          published: form.published,
        })
      } else {
        await createAnnouncement(
          {
            title: form.title,
            content: form.content,
            category: form.category,
            priority: form.priority,
            scope: form.scope,
            organizationId: null,
            collegeId: form.scope === 'COLLEGE' ? (profile.collegeId ?? null) : null,
            published: form.published,
          },
          profile
        )
        if (form.notifyAll && form.scope === 'GLOBAL') {
          const { listUsers } = await import('../../services/users')
          const users = await listUsers()
          await notifyUsers(
            users.map((u) => u.uid).filter((u) => u !== profile.uid),
            {
              type: 'ANNOUNCEMENT',
              title: `System announcement: ${form.title}`,
              message: form.content.slice(0, 140),
              link: '/announcements',
              organizationId: null,
            }
          ).catch(() => undefined)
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
      title={editing ? 'Edit Announcement' : 'New Announcement'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" onClick={handleSave} disabled={busy}>
            {busy ? 'Saving…' : editing ? 'Save changes' : 'Publish'}
          </Button>
        </>
      }
    >
      {error && <div className="alert alert-error">{error}</div>}
      <Input label="Title" name="ga-title" required value={form.title} onChange={(e) => set('title', e.target.value)} />
      <Textarea label="Content" name="ga-content" required value={form.content} onChange={(e) => set('content', e.target.value)} />
      <div className="form-row">
        <Select label="Category" name="ga-cat" value={form.category} onChange={(e) => set('category', e.target.value)}>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </Select>
        <Select label="Priority" name="ga-pri" value={form.priority} onChange={(e) => set('priority', e.target.value as Announcement['priority'])}>
          <option value="LOW">Low</option>
          <option value="NORMAL">Normal</option>
          <option value="HIGH">High</option>
        </Select>
      </div>
      {!editing && (
        <Select label="Scope" name="ga-scope" value={form.scope} onChange={(e) => set('scope', e.target.value as ContentScope)}>
          <option value="GLOBAL">Global (entire system)</option>
          <option value="COLLEGE">College</option>
        </Select>
      )}
      <label className="perm-item" style={{ marginBottom: 8 }}>
        <input type="checkbox" checked={form.published} onChange={(e) => set('published', e.target.checked)} />
        Published
      </label>
      {!editing && form.scope === 'GLOBAL' && (
        <label className="perm-item">
          <input type="checkbox" checked={form.notifyAll} onChange={(e) => set('notifyAll', e.target.checked)} />
          Notify all users
        </label>
      )}
    </Modal>
  )
}

function GlobalSettingsTab() {
  const toast = useToast()
  const [settings, setSettings] = useState<GlobalSettings | null>(null)
  const [systemName, setSystemName] = useState('CampusFlow')
  const [banner, setBanner] = useState('')
  const [maintenance, setMaintenance] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    getDoc(doc(db, 'settings', 'global'))
      .then((snap) => {
        if (snap.exists()) {
          const data = snap.data() as GlobalSettings
          setSettings(data)
          setSystemName(data.systemName ?? 'CampusFlow')
          setBanner(data.announcementBanner ?? '')
          setMaintenance(!!data.maintenanceMode)
        }
      })
      .catch((err) => setError(errorMessage(err)))
  }, [])

  const handleSave = async () => {
    setBusy(true)
    setError('')
    try {
      await setDoc(
        doc(db, 'settings', 'global'),
        {
          systemName,
          announcementBanner: banner,
          maintenanceMode: maintenance,
        },
        { merge: true }
      )
      toast.success('Global settings saved.')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="content-narrow">
      {error && <div className="alert alert-error">{error}</div>}
      <div className="card">
        <h3 className="card-title">Global Settings</h3>
        <Input label="System name" name="gs-name" value={systemName} onChange={(e) => setSystemName(e.target.value)} />
        <Textarea
          label="System-wide announcement banner"
          name="gs-banner"
          value={banner}
          onChange={(e) => setBanner(e.target.value)}
          placeholder="Shown to all users (leave empty to hide)"
        />
        <label className="perm-item" style={{ marginBottom: 14 }}>
          <input type="checkbox" checked={maintenance} onChange={(e) => setMaintenance(e.target.checked)} />
          Maintenance mode flag (informational)
        </label>
        <Button variant="primary" onClick={handleSave} disabled={busy}>
          {busy ? 'Saving…' : 'Save settings'}
        </Button>
        {settings && <p className="text-xs text-tertiary mt-8">Last loaded settings are from Firestore.</p>}
      </div>
    </div>
  )
}
