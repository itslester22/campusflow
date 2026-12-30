import { useEffect, useMemo, useRef, useState } from 'react'
import { Megaphone, MoreHorizontal, Pencil, Trash2 } from 'lucide-react'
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
  listAnnouncementsForUser,
  createAnnouncement,
  updateAnnouncement,
  deleteAnnouncement,
} from '../../services/announcements'
import { notifyUsers } from '../../services/notifications'
import { listMembershipsByOrg } from '../../services/memberships'
import { logActivity } from '../../services/audit'
import { hasPermission } from '../../utils/permissions'
import { errorMessage, timeAgo } from '../../utils/format'
import type { Announcement, ContentScope, UserProfile } from '../../types'

const CATEGORIES = ['General', 'Event', 'Academic', 'Meeting', 'Emergency', 'Sports', 'Other']

export function AnnouncementsPage({ management = false }: { management?: boolean }) {
  const { profile, memberships, isSuperAdmin, activeOrgId } = useAuth()
  const toast = useToast()
  const confirm = useConfirm()
  const [items, setItems] = useState<Announcement[] | null>(null)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [scopeFilter, setScopeFilter] = useState('all')
  const [editorOpen, setEditorOpen] = useState(false)
  const [editing, setEditing] = useState<Announcement | null>(null)

  const canCreate = isSuperAdmin || (activeOrgId ? hasPermission(memberships, false, activeOrgId, 'createAnnouncement') : false)

  const load = async () => {
    try {
      setError('')
      setItems(
        await listAnnouncementsForUser({
          organizationIds: memberships.map((m) => m.organizationId),
          collegeId: profile?.collegeId ?? null,
          isSuperAdmin,
        })
      )
    } catch (err) {
      setError(errorMessage(err))
      setItems([])
    }
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const filtered = useMemo(() => {
    if (!items) return null
    return items.filter((a) => {
      if (search) {
        const t = search.toLowerCase()
        if (!a.title.toLowerCase().includes(t) && !a.content.toLowerCase().includes(t)) return false
      }
      if (scopeFilter !== 'all' && a.scope !== scopeFilter) return false
      return true
    })
  }, [items, search, scopeFilter])

  const canManage = (a: Announcement) =>
    isSuperAdmin ||
    (a.scope === 'ORG' && a.organizationId
      ? a.authorId === profile?.uid ||
        hasPermission(memberships, false, a.organizationId, 'editAnnouncement') ||
        hasPermission(memberships, false, a.organizationId, 'deleteAnnouncement')
      : false)

  const handleDelete = async (a: Announcement) => {
    const ok = await confirm({
      title: 'Delete announcement?',
      message: `“${a.title}” will be permanently removed.`,
      confirmLabel: 'Delete announcement',
    })
    if (!ok) return
    try {
      await deleteAnnouncement(a.id)
      toast.success('Announcement deleted.')
      load()
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }

  return (
    <div className={management ? '' : 'content-narrow'}>
      <PageHeader
        title="Announcements"
        subtitle={
          management
            ? 'Publish official announcements to your organization, college, or the whole system.'
            : 'Official announcements from your organizations, college, and the system.'
        }
        actions={
          canCreate && (
            <Button variant="primary" onClick={() => { setEditing(null); setEditorOpen(true) }}>
              Create announcement
            </Button>
          )
        }
      />

      <div className="filter-bar">
        <input
          className="input grow"
          placeholder="Search announcements…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="Search announcements"
        />
        <select className="select" value={scopeFilter} onChange={(e) => setScopeFilter(e.target.value)} aria-label="Filter by scope">
          <option value="all">All scopes</option>
          <option value="ORG">Organization</option>
          <option value="COLLEGE">College</option>
          <option value="GLOBAL">Global</option>
        </select>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      {filtered === null ? (
        <Spinner label="Loading announcements…" />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={Megaphone}
          title="No announcements"
          subtitle="Nothing has been announced yet. Announcements from your organizations will appear here."
        />
      ) : (
        <div className="list-surface">
          {filtered.map((a) => (
            <article
              key={a.id}
              className="list-row"
              style={a.priority === 'HIGH' ? { borderLeft: '3px solid var(--danger)', paddingLeft: 15 } : undefined}
            >
              <span
                className={`list-row-icon ${a.priority === 'HIGH' ? 'red' : a.priority === 'LOW' ? '' : 'green'}`}
                aria-hidden
              >
                <Megaphone size={19} />
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <span className="list-row-title">{a.title}</span>
                  {!a.published && <Badge color="yellow">Draft</Badge>}
                  <Badge color={a.scope === 'GLOBAL' ? 'blue' : a.scope === 'COLLEGE' ? 'yellow' : 'green'}>
                    {a.scope === 'GLOBAL' ? 'Global' : a.scope === 'COLLEGE' ? 'College' : a.organizationName || 'Organization'}
                  </Badge>
                </div>
                <div className="list-row-sub" style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                  {a.content}
                </div>
                <div className="list-row-meta">
                  {a.authorName} · {a.category} · {timeAgo(a.createdAt)}
                </div>
              </div>
              {canManage(a) && <AnnouncementMenu a={a} onEdit={() => { setEditing(a); setEditorOpen(true) }} onDelete={() => handleDelete(a)} />}
            </article>
          ))}
        </div>
      )}

      <AnnouncementEditor
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        editing={editing}
        profile={profile}
        isSuperAdmin={isSuperAdmin}
        activeOrgId={activeOrgId}
        memberships={memberships}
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

function AnnouncementMenu({
  a,
  onEdit,
  onDelete,
}: {
  a: Announcement
  onEdit: () => void
  onDelete: () => void
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLButtonElement>(null)
  return (
    <>
      <button ref={ref} className="icon-btn post-menu-btn" onClick={() => setOpen((o) => !o)} aria-label={`Options for ${a.title}`} aria-haspopup="menu" aria-expanded={open}>
        <MoreHorizontal size={20} />
      </button>
      <Menu
        open={open}
        onClose={() => setOpen(false)}
        anchor={ref.current}
        align="right"
        items={[
          { label: 'Edit announcement', icon: <Pencil size={16} />, onSelect: onEdit },
          { label: 'Delete announcement', danger: true, icon: <Trash2 size={16} />, onSelect: onDelete },
        ]}
      />
    </>
  )
}

function AnnouncementEditor({
  open,
  onClose,
  editing,
  profile,
  isSuperAdmin,
  activeOrgId,
  memberships,
  onSaved,
}: {
  open: boolean
  onClose: () => void
  editing: Announcement | null
  profile: UserProfile | null
  isSuperAdmin: boolean
  activeOrgId: string | null
  memberships: import('../../types').Membership[]
  onSaved: () => void
}) {
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [category, setCategory] = useState('General')
  const [priority, setPriority] = useState<Announcement['priority']>('NORMAL')
  const [scope, setScope] = useState<ContentScope>('ORG')
  const [organizationId, setOrganizationId] = useState(activeOrgId ?? '')
  const [published, setPublished] = useState(true)
  const [notify, setNotify] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (open) {
      setTitle(editing?.title ?? '')
      setContent(editing?.content ?? '')
      setCategory(editing?.category ?? 'General')
      setPriority(editing?.priority ?? 'NORMAL')
      setScope(editing?.scope ?? 'ORG')
      setOrganizationId(editing?.organizationId ?? activeOrgId ?? memberships[0]?.organizationId ?? '')
      setPublished(editing?.published ?? true)
      setNotify(false)
      setError('')
    }
  }, [open, editing, activeOrgId, memberships])

  if (!profile) return null

  const orgs = memberships.filter(
    (m) => m.role === 'ADMIN' || (m.permissions ?? []).includes('createAnnouncement')
  )

  const handleSave = async () => {
    if (!title.trim() || !content.trim()) {
      setError('Title and content are required.')
      return
    }
    setBusy(true)
    setError('')
    try {
      if (editing) {
        await updateAnnouncement(editing.id, {
          title,
          content,
          category,
          priority,
          published,
        })
        await logActivity({ actor: profile, action: 'Updated announcement', targetType: 'announcement', targetId: editing.id, organizationId: editing.organizationId })
      } else {
        const ref = await createAnnouncement(
          {
            title,
            content,
            category,
            priority,
            scope,
            organizationId: scope === 'ORG' ? organizationId : null,
            collegeId: scope === 'COLLEGE' ? (profile.collegeId ?? null) : null,
            published,
          },
          profile
        )
        await logActivity({ actor: profile, action: 'Created announcement', targetType: 'announcement', targetId: ref, organizationId: scope === 'ORG' ? organizationId : null })
        if (notify && scope === 'ORG' && organizationId && published) {
          try {
            const ms = await listMembershipsByOrg(organizationId)
            await notifyUsers(
              ms.map((m) => m.userId).filter((u) => u !== profile.uid),
              {
                type: 'ANNOUNCEMENT',
                title: `New announcement: ${title}`,
                message: content.slice(0, 140),
                link: '/announcements',
                organizationId,
              }
            )
          } catch {
            // notification failure should not block announcement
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

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? 'Edit announcement' : 'New announcement'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" onClick={handleSave} disabled={busy}>
            {busy ? 'Saving…' : editing ? 'Save changes' : 'Publish announcement'}
          </Button>
        </>
      }
    >
      {error && <div className="alert alert-error">{error}</div>}
      <Input label="Title" name="ann-title" required value={title} onChange={(e) => setTitle(e.target.value)} />
      <Textarea label="Content" name="ann-content" required value={content} onChange={(e) => setContent(e.target.value)} style={{ minHeight: 120 }} />
      <div className="form-row">
        <Select label="Category" name="ann-cat" value={category} onChange={(e) => setCategory(e.target.value)}>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </Select>
        <Select label="Priority" name="ann-pri" value={priority} onChange={(e) => setPriority(e.target.value as Announcement['priority'])}>
          <option value="LOW">Low</option>
          <option value="NORMAL">Normal</option>
          <option value="HIGH">High</option>
        </Select>
      </div>
      {!editing && (
        <Select
          label="Scope"
          name="ann-scope"
          value={scope}
          onChange={(e) => setScope(e.target.value as ContentScope)}
          disabled={!isSuperAdmin}
          hint={isSuperAdmin ? 'Global and college scopes are reserved for the Super Admin.' : undefined}
        >
          {isSuperAdmin && <option value="GLOBAL">Global (entire system)</option>}
          {isSuperAdmin && <option value="COLLEGE">College</option>}
          <option value="ORG">Organization</option>
        </Select>
      )}
      {!editing && scope === 'ORG' && (
        <Select label="Organization" name="ann-org" value={organizationId} onChange={(e) => setOrganizationId(e.target.value)}>
          {orgs.map((m) => (
            <option key={m.id} value={m.organizationId}>
              {m.organizationAcronym || m.organizationName}
            </option>
          ))}
        </Select>
      )}
      <label className="perm-item" style={{ marginBottom: 8 }}>
        <input type="checkbox" checked={published} onChange={(e) => setPublished(e.target.checked)} />
        Published (visible to members)
      </label>
      {!editing && (
        <label className="perm-item">
          <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
          Notify organization members
        </label>
      )}
    </Modal>
  )
}
