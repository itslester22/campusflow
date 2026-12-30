import { useEffect, useState } from 'react'
import { KeyRound } from 'lucide-react'
import { useAuth } from '../../providers/AuthProvider'
import { useToast } from '../../providers/ToastProvider'
import { useConfirm } from '../../providers/ConfirmProvider'
import { PageHeader } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { Input } from '../../components/ui/Input'
import { Modal } from '../../components/ui/Modal'
import { Badge } from '../../components/ui/Badge'
import { Spinner, EmptyState } from '../../components/ui/Spinner'
import { listRoles, createRole, updateRole, deleteRole } from '../../services/roles'
import { logActivity } from '../../services/audit'
import { errorMessage } from '../../utils/format'
import { ALL_PERMISSIONS, PERMISSION_LABELS, type Permission, type Role } from '../../types'

export function OrgRolesPage() {
  const { profile, memberships, isSuperAdmin, activeOrgId } = useAuth()
  const toast = useToast()
  const confirm = useConfirm()
  const [roles, setRoles] = useState<Role[] | null>(null)
  const [error, setError] = useState('')
  const [editorOpen, setEditorOpen] = useState(false)
  const [editing, setEditing] = useState<Role | null>(null)

  const membership = memberships.find((m) => m.organizationId === activeOrgId) ?? memberships[0]
  const orgId = membership?.organizationId ?? null

  const canManage =
    orgId != null &&
    (isSuperAdmin ||
      membership?.role === 'ADMIN' ||
      (membership?.permissions ?? []).includes('manageRoles') ||
      (membership?.permissions ?? []).includes('managePermissions'))

  const load = async () => {
    if (!orgId) return
    try {
      setError('')
      setRoles(await listRoles(orgId))
    } catch (err) {
      setError(errorMessage(err))
      setRoles([])
    }
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId])

  if (!orgId) return <EmptyState icon={KeyRound} title="No organization" subtitle="You are not a member of any organization yet." />

  if (!canManage) {
    return (
      <div>
        <PageHeader title="Roles & access" />
        <div className="alert alert-warning">
          You need the manageRoles or managePermissions permission to manage roles. Firestore
          security rules also enforce this.
        </div>
      </div>
    )
  }

  return (
    <div className="content-narrow">
      <PageHeader
        title="Roles & access"
        subtitle="Define officer roles and the granular permissions each role holds."
        actions={
          <Button variant="primary" onClick={() => { setEditing(null); setEditorOpen(true) }}>
            Create role
          </Button>
        }
      />

      {error && <div className="alert alert-error">{error}</div>}

      <div className="alert alert-info">
        The <strong>Admin</strong> role (organization President) always holds every permission.
        Moderators and members receive permissions from their assigned role template plus any
        individually granted permissions. All permissions are enforced by Firestore security rules.
      </div>

      {roles === null ? (
        <Spinner label="Loading roles…" />
      ) : roles.length === 0 ? (
        <EmptyState icon={KeyRound} title="No custom roles yet" subtitle="Create role templates like Secretary or Treasurer with tailored permissions." />
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Role</th>
                <th>Permissions</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {roles.map((r) => (
                <tr key={r.id}>
                  <td className="text-strong">{r.name}</td>
                  <td>
                    <div className="row wrap" style={{ gap: 4 }}>
                      {r.permissions.length === 0 ? (
                        <span className="text-tertiary text-sm">None</span>
                      ) : (
                        r.permissions.slice(0, 6).map((p) => <Badge key={p}>{p}</Badge>)
                      )}
                      {r.permissions.length > 6 && <Badge>+{r.permissions.length - 6}</Badge>}
                    </div>
                  </td>
                  <td>
                    <div className="row" style={{ gap: 4 }}>
                      <Button size="sm" variant="ghost" onClick={() => { setEditing(r); setEditorOpen(true) }}>Edit</Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-danger"
                        onClick={async () => {
                          const ok = await confirm({
                            title: 'Delete role?',
                            message: `“${r.name}” will be removed. Members using it keep their currently assigned permissions.`,
                            confirmLabel: 'Delete role',
                          })
                          if (!ok) return
                          try {
                            await deleteRole(r.id)
                            if (profile) await logActivity({ actor: profile, action: 'Deleted role', targetType: 'role', targetId: r.id, details: r.name, organizationId: orgId })
                            toast.success('Role deleted.')
                            load()
                          } catch (err) {
                            toast.error(errorMessage(err))
                          }
                        }}
                      >
                        Delete
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <RoleEditor
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        editing={editing}
        orgId={orgId}
        onSaved={() => {
          setEditorOpen(false)
          setEditing(null)
          toast.success(editing ? 'Role updated.' : 'Role created.')
          load()
        }}
      />
    </div>
  )
}

function RoleEditor({
  open,
  onClose,
  editing,
  orgId,
  onSaved,
}: {
  open: boolean
  onClose: () => void
  editing: Role | null
  orgId: string
  onSaved: () => void
}) {
  const { profile } = useAuth()
  const [name, setName] = useState('')
  const [perms, setPerms] = useState<Permission[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (open) {
      setName(editing?.name ?? '')
      setPerms(editing?.permissions ?? [])
      setError('')
    }
  }, [open, editing])

  const toggle = (p: Permission) => {
    setPerms((list) => (list.includes(p) ? list.filter((x) => x !== p) : [...list, p]))
  }

  const handleSave = async () => {
    if (!name.trim()) {
      setError('Role name is required.')
      return
    }
    setBusy(true)
    setError('')
    try {
      if (editing) {
        await updateRole(editing.id, { name: name.trim(), permissions: perms })
        if (profile) await logActivity({ actor: profile, action: 'Updated role', targetType: 'role', targetId: editing.id, details: name, organizationId: orgId })
      } else {
        await createRole({ name: name.trim(), organizationId: orgId, permissions: perms })
        if (profile) await logActivity({ actor: profile, action: 'Created role', targetType: 'role', details: name, organizationId: orgId })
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
      size="lg"
      title={editing ? `Edit role: ${editing.name}` : 'New role'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" onClick={handleSave} disabled={busy}>
            {busy ? 'Saving…' : 'Save role'}
          </Button>
        </>
      }
    >
      {error && <div className="alert alert-error">{error}</div>}
      <Input label="Role name" name="role-name" required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Secretary, Treasurer" />
      <div className="field">
        <label className="label">Permissions ({perms.length} selected)</label>
        <div className="perm-grid">
          {ALL_PERMISSIONS.map((p) => (
            <label key={p} className="perm-item">
              <input type="checkbox" checked={perms.includes(p)} onChange={() => toggle(p)} />
              {PERMISSION_LABELS[p]}
            </label>
          ))}
        </div>
      </div>
    </Modal>
  )
}
