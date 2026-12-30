import { useEffect, useState } from 'react'
import { useToast } from '../../providers/ToastProvider'
import { useConfirm } from '../../providers/ConfirmProvider'
import { KeyRound } from 'lucide-react'
import { PageHeader } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { Input, Select } from '../../components/ui/Input'
import { Modal } from '../../components/ui/Modal'
import { Badge } from '../../components/ui/Badge'
import { Spinner, EmptyState } from '../../components/ui/Spinner'
import { listRoles, createRole, updateRole, deleteRole } from '../../services/roles'
import { listOrganizations } from '../../services/organizations'
import { errorMessage } from '../../utils/format'
import { ALL_PERMISSIONS, PERMISSION_LABELS, type Permission, type Role } from '../../types'

export function SuperAdminRolesPage() {
  const toast = useToast()
  const confirm = useConfirm()
  const [scope, setScope] = useState<'all' | 'global'>('all')
  const [roles, setRoles] = useState<Role[] | null>(null)
  const [orgs, setOrgs] = useState<{ id: string; name: string }[]>([])
  const [error, setError] = useState('')
  const [editorOpen, setEditorOpen] = useState(false)
  const [editing, setEditing] = useState<Role | null>(null)

  const load = async () => {
    try {
      setError('')
      const [rs, os] = await Promise.all([listRoles(), listOrganizations()])
      setRoles(scope === 'global' ? rs.filter((r) => r.organizationId === 'global') : rs)
      setOrgs(os.map((o) => ({ id: o.id, name: `${o.name} (${o.acronym})` })))
    } catch (err) {
      setError(errorMessage(err))
      setRoles([])
    }
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope])

  const orgName = (id: string) =>
    id === 'global' ? 'Global (all organizations)' : orgs.find((o) => o.id === id)?.name ?? id

  return (
    <div>
      <PageHeader
        title="Roles & access"
        subtitle="The system permission catalog and role templates (global or per-organization)."
        actions={
          <>
            <Select name="scope-filter" value={scope} onChange={(e) => setScope(e.target.value as 'all' | 'global')} style={{ width: 'auto' }}>
              <option value="all">All scopes</option>
              <option value="global">Global only</option>
            </Select>
            <Button variant="primary" onClick={() => { setEditing(null); setEditorOpen(true) }}>+ New Role</Button>
          </>
        }
      />

      <div className="alert alert-info">
        <div>
          <strong>Permission catalog:</strong>{' '}
          {ALL_PERMISSIONS.map((p) => (
            <Badge key={p} color="green">{p}</Badge>
          ))}
        </div>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      {roles === null ? (
        <Spinner label="Loading roles…" />
      ) : roles.length === 0 ? (
        <EmptyState icon={KeyRound} title="No role templates" subtitle="Create a role template to bundle permissions." />
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Role</th>
                <th>Scope</th>
                <th>Permissions</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {roles.map((r) => (
                <tr key={r.id}>
                  <td className="text-strong">{r.name}</td>
                  <td className="text-tertiary">{orgName(r.organizationId)}</td>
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

      <RoleEditorModal
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        editing={editing}
        orgs={orgs}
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

function RoleEditorModal({
  open,
  onClose,
  editing,
  orgs,
  onSaved,
}: {
  open: boolean
  onClose: () => void
  editing: Role | null
  orgs: { id: string; name: string }[]
  onSaved: () => void
}) {
  const [name, setName] = useState('')
  const [scopeId, setScopeId] = useState('global')
  const [perms, setPerms] = useState<Permission[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (open) {
      setName(editing?.name ?? '')
      setScopeId(editing?.organizationId ?? 'global')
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
      } else {
        await createRole({ name: name.trim(), organizationId: scopeId, permissions: perms })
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
      title={editing ? `Edit Role: ${editing.name}` : 'New Role'}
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
      <Input label="Role name" name="sa-role-name" required value={name} onChange={(e) => setName(e.target.value)} />
      {!editing && (
        <Select label="Scope" name="sa-role-scope" value={scopeId} onChange={(e) => setScopeId(e.target.value)}>
          <option value="global">Global (all organizations)</option>
          {orgs.map((o) => (
            <option key={o.id} value={o.id}>{o.name}</option>
          ))}
        </Select>
      )}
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
