import { useEffect, useMemo, useState } from 'react'
import { useAuth } from '../../providers/AuthProvider'
import { useToast } from '../../providers/ToastProvider'
import { Users } from 'lucide-react'
import { PageHeader } from '../../components/ui/Card'
import { Card } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { Input, Select } from '../../components/ui/Input'
import { Modal } from '../../components/ui/Modal'
import { Badge } from '../../components/ui/Badge'
import { Avatar } from '../../components/ui/Avatar'
import { Spinner, EmptyState } from '../../components/ui/Spinner'
import {
  listUsers,
  createUser,
  setUserDisabled,
  setUserGlobalRole,
  updateUser,
} from '../../services/users'
import {
  listOrganizations,
} from '../../services/organizations'
import {
  listMembershipsByUser,
  addMembership,
  removeMembership,
} from '../../services/memberships'
import { listRoles } from '../../services/roles'
import { logActivity } from '../../services/audit'
import { errorMessage } from '../../utils/format'
import type { GlobalRole, Membership, OrgRole, Organization, Role, UserProfile } from '../../types'

const OFFICER_POSITIONS = [
  'President',
  'Vice President Internal',
  'Vice President External',
  'Secretary',
  'Treasurer',
  'Auditor',
  'Public Relations Officer',
  '1st Year Representative',
  '2nd Year Representative',
  '3rd Year Representative',
  '4th Year Representative',
]

export function SuperAdminUsersPage() {
  const { profile } = useAuth()
  const toast = useToast()
  const [users, setUsers] = useState<UserProfile[] | null>(null)
  const [orgs, setOrgs] = useState<Organization[]>([])
  const [roles, setRoles] = useState<Role[]>([])
  const [search, setSearch] = useState('')
  const [error, setError] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [manageTarget, setManageTarget] = useState<UserProfile | null>(null)

  const load = async () => {
    try {
      setError('')
      const [us, os, rs] = await Promise.all([listUsers(), listOrganizations(), listRoles()])
      setUsers(us)
      setOrgs(os)
      setRoles(rs)
    } catch (err) {
      setError(errorMessage(err))
      setUsers([])
    }
  }

  useEffect(() => {
    load()
     
  }, [])

  const filtered = useMemo(() => {
    if (!users) return null
    if (!search) return users
    const t = search.toLowerCase()
    return users.filter(
      (u) =>
        u.displayName?.toLowerCase().includes(t) ||
        u.email?.toLowerCase().includes(t) ||
        u.studentId?.toLowerCase().includes(t)
    )
  }, [users, search])

  return (
    <div>
      <PageHeader
        title="People"
        subtitle="Create accounts, manage roles, memberships, and account status."
        actions={<Button variant="primary" onClick={() => setCreateOpen(true)}>+ Create User</Button>}
      />

      <div className="filter-bar">
        <input
          className="input grow"
          placeholder="Search by name, email, or student ID…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="Search users"
        />
        <Button variant="secondary" onClick={load}>Refresh</Button>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      {filtered === null ? (
        <Spinner label="Loading users…" />
      ) : filtered.length === 0 ? (
        <EmptyState icon={Users} title="No users found" subtitle="Create the first account or adjust your search." />
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>User</th>
                <th>Email</th>
                <th>Global role</th>
                <th>Status</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((u) => (
                <tr key={u.uid}>
                  <td>
                    <div className="row">
                      <Avatar name={u.displayName} src={u.photoURL} size={28} />
                      <div>
                        <div className="text-strong">{u.displayName}</div>
                        {u.studentId && <div className="text-xs text-tertiary">{u.studentId}</div>}
                      </div>
                    </div>
                  </td>
                  <td className="text-tertiary">{u.email}</td>
                  <td>
                    {u.globalRole === 'SUPER_ADMIN' ? (
                      <Badge color="green">Super Admin</Badge>
                    ) : (
                      <Badge>User</Badge>
                    )}
                  </td>
                  <td>
                    {u.disabled ? <Badge color="red">Disabled</Badge> : <Badge color="green">Active</Badge>}
                  </td>
                  <td>
                    <Button size="sm" variant="secondary" onClick={() => setManageTarget(u)}>
                      Manage
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <CreateUserModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={() => {
          setCreateOpen(false)
          toast.success('User account created.')
          load()
        }}
      />

      {manageTarget && (
        <ManageUserModal
          target={manageTarget}
          orgs={orgs}
          roles={roles}
          actorProfile={profile}
          onClose={() => setManageTarget(null)}
          onChanged={(msg) => {
            toast.success(msg)
            load()
          }}
        />
      )}
    </div>
  )
}

function CreateUserModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: () => void }) {
  const { profile } = useAuth()
  const [form, setForm] = useState({
    displayName: '',
    email: '',
    password: '123456',
    studentId: '',
    course: '',
    yearLevel: '',
    globalRole: 'USER' as GlobalRole,
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const set = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }))

  const handleCreate = async () => {
    if (!form.displayName.trim() || !form.email.trim() || form.password.length < 6) {
      setError('Name, email, and a password of at least 6 characters are required.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const uid = await createUser({
        email: form.email.trim().toLowerCase(),
        password: form.password,
        displayName: form.displayName.trim(),
        studentId: form.studentId.trim() || undefined,
        course: form.course.trim() || undefined,
        yearLevel: form.yearLevel || undefined,
        globalRole: form.globalRole,
      })
      if (profile) {
        await logActivity({
          actor: profile,
          action: 'Created user account',
          targetType: 'user',
          targetId: uid,
          details: form.email,
        })
      }
      onCreated()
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
      title="Create user account"
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" onClick={handleCreate} disabled={busy}>
            {busy ? 'Creating…' : 'Create account'}
          </Button>
        </>
      }
    >
      {error && <div className="alert alert-error">{error}</div>}
      <div className="form-row">
        <Input label="Full name" name="cu-name" required value={form.displayName} onChange={(e) => set('displayName', e.target.value)} />
        <Input label="Email" name="cu-email" type="email" required value={form.email} onChange={(e) => set('email', e.target.value)} />
      </div>
      <div className="form-row">
        <Input label="Password" name="cu-pass" type="text" required value={form.password} onChange={(e) => set('password', e.target.value)} hint="Firebase Authentication password (min 6 chars)" />
        <Select label="Global role" name="cu-role" value={form.globalRole} onChange={(e) => set('globalRole', e.target.value as GlobalRole)}>
          <option value="USER">User</option>
          <option value="SUPER_ADMIN">Super Admin</option>
        </Select>
      </div>
      <div className="form-row">
        <Input label="Student ID" name="cu-sid" value={form.studentId} onChange={(e) => set('studentId', e.target.value)} />
        <Input label="Course / program" name="cu-course" value={form.course} onChange={(e) => set('course', e.target.value)} />
      </div>
      <Input label="Year level" name="cu-year" value={form.yearLevel} onChange={(e) => set('yearLevel', e.target.value)} />
    </Modal>
  )
}

function ManageUserModal({
  target,
  orgs,
  roles,
  actorProfile,
  onClose,
  onChanged,
}: {
  target: UserProfile
  orgs: Organization[]
  roles: Role[]
  actorProfile: UserProfile | null
  onClose: () => void
  onChanged: (msg: string) => void
}) {
  const toast = useToast()
  const [memberships, setMemberships] = useState<Membership[] | null>(null)
  const [displayName, setDisplayName] = useState(target.displayName)
  const [globalRole, setGlobalRole] = useState<GlobalRole>(target.globalRole ?? 'USER')
  const [newOrgId, setNewOrgId] = useState('')
  const [newRole, setNewRole] = useState<OrgRole>('MEMBER')
  const [newPosition, setNewPosition] = useState('')
  const [newRoleId, setNewRoleId] = useState('')
  const [resetEmail, setResetEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const load = async () => {
    try {
      setMemberships(await listMembershipsByUser(target.uid))
    } catch (err) {
      setError(errorMessage(err))
      setMemberships([])
    }
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target.uid])

  const act = async (fn: () => Promise<void>, msg: string) => {
    setBusy(true)
    setError('')
    try {
      await fn()
      if (actorProfile) {
        await logActivity({
          actor: actorProfile,
          action: msg,
          targetType: 'user',
          targetId: target.uid,
          details: target.email,
        })
      }
      onChanged(msg)
      await load()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const selectedOrgRole = roles.find((r) => r.id === newRoleId)

  return (
    <Modal open onClose={onClose} size="lg" title={`Manage ${target.displayName}`} footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>
      {error && <div className="alert alert-error">{error}</div>}

      <Card className="mb-16">
        <h3 className="card-title">Account</h3>
        <div className="row wrap mb-16">
          <Avatar name={target.displayName} src={target.photoURL} size={44} />
          <div>
            <div className="text-strong">{target.email}</div>
            <div className="text-xs text-tertiary">{target.studentId ?? 'No student ID'} {target.course ? `· ${target.course}` : ''}</div>
          </div>
        </div>
        <Input label="Display name" name="mu-name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
        <div className="row wrap">
          <Select label="Global role" name="mu-grole" value={globalRole} onChange={(e) => setGlobalRole(e.target.value as GlobalRole)}>
            <option value="USER">User</option>
            <option value="SUPER_ADMIN">Super Admin</option>
          </Select>
          <div className="row" style={{ marginTop: 22 }}>
            <Button
              variant="primary"
              disabled={busy}
              onClick={() => act(async () => {
                await updateUser(target.uid, { displayName: displayName.trim() })
                await setUserGlobalRole(target.uid, globalRole)
              }, 'Updated user profile & role')}
            >
              Save account
            </Button>
            {target.disabled ? (
              <Button variant="secondary" disabled={busy} onClick={() => act(() => setUserDisabled(target.uid, false), 'Enabled user account')}>
                Enable account
              </Button>
            ) : (
              <Button variant="danger" disabled={busy} onClick={() => act(() => setUserDisabled(target.uid, true), 'Disabled user account')}>
                Disable account
              </Button>
            )}
          </div>
        </div>
        <div className="field mt-16">
          <label className="label" htmlFor="mu-reset">Send password reset email</label>
          <div className="row">
            <input
              id="mu-reset"
              className="input"
              value={resetEmail || target.email}
              onChange={(e) => setResetEmail(e.target.value)}
              placeholder={target.email}
            />
            <Button
              variant="secondary"
              disabled={busy}
              onClick={async () => {
                setBusy(true)
                try {
                  const { sendReset } = await import('../../services/auth')
                  await sendReset(resetEmail || target.email)
                  toast.success('Password reset email sent.')
                } catch (err) {
                  setError(errorMessage(err))
                } finally {
                  setBusy(false)
                }
              }}
            >
              Send reset
            </Button>
          </div>
          <div className="field-hint">
            Firebase Authentication sends a secure reset link — passwords are never stored in the app.
          </div>
        </div>
      </Card>

      <Card className="mb-16">
        <h3 className="card-title">Organization Memberships</h3>
        {memberships === null ? (
          <Spinner />
        ) : memberships.length === 0 ? (
          <p className="text-tertiary text-sm">No memberships.</p>
        ) : (
          <div className="table-wrap mb-16">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Organization</th>
                  <th>Role</th>
                  <th>Position</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {memberships.map((m) => (
                  <tr key={m.id}>
                    <td>{m.organizationName}</td>
                    <td><Badge color={m.role === 'ADMIN' ? 'green' : m.role === 'MODERATOR' ? 'blue' : 'default'}>{m.role}</Badge></td>
                    <td>{m.officerPosition ?? '—'}</td>
                    <td>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-danger"
                        disabled={busy}
                        onClick={() => act(async () => {
                          await removeMembership(m.id)
                        }, 'Removed membership')}
                      >
                        Remove
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <h3 className="card-title">Assign to organization</h3>
        <div className="form-row">
          <Select label="Organization" name="mu-org" value={newOrgId} onChange={(e) => setNewOrgId(e.target.value)}>
            <option value="">— Select organization —</option>
            {orgs.map((o) => (
              <option key={o.id} value={o.id}>{o.name} ({o.acronym})</option>
            ))}
          </Select>
          <Select label="Role" name="mu-orole" value={newRole} onChange={(e) => setNewRole(e.target.value as OrgRole)}>
            <option value="MEMBER">Member</option>
            <option value="MODERATOR">Moderator</option>
            <option value="ADMIN">Admin</option>
          </Select>
        </div>
        <div className="form-row">
          <Select label="Officer position" name="mu-opos" value={newPosition} onChange={(e) => setNewPosition(e.target.value)} disabled={newRole === 'MEMBER'}>
            <option value="">— None —</option>
            {OFFICER_POSITIONS.map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </Select>
          <Select label="Role template" name="mu-rtpl" value={newRoleId} onChange={(e) => setNewRoleId(e.target.value)}>
            <option value="">— None —</option>
            {roles.filter((r) => r.organizationId === newOrgId).map((r) => (
              <option key={r.id} value={r.id}>{r.name}</option>
            ))}
          </Select>
        </div>
        <Button
          variant="primary"
          disabled={busy || !newOrgId}
          onClick={() => act(async () => {
            const org = orgs.find((o) => o.id === newOrgId)
            if (!org) throw new Error('Select an organization.')
            await addMembership({
              userId: target.uid,
              displayName: displayName.trim() || target.displayName,
              email: target.email,
              photoURL: target.photoURL ?? null,
              organizationId: org.id,
              organizationName: org.name,
              organizationAcronym: org.acronym,
              role: newRole,
              officerPosition: newRole === 'MEMBER' ? null : newPosition || null,
              roleId: newRoleId || null,
              permissions: [...new Set([...(selectedOrgRole?.permissions ?? [])])] as Membership['permissions'],
            })
          }, 'Assigned organization membership')}
        >
          Assign membership
        </Button>
      </Card>
    </Modal>
  )
}
