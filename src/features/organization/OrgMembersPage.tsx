import { useEffect, useMemo, useState } from 'react'
import { UserPlus, Users, UserRound } from 'lucide-react'
import { useAuth } from '../../providers/AuthProvider'
import { useToast } from '../../providers/ToastProvider'
import { useConfirm } from '../../providers/ConfirmProvider'
import { PageHeader } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { Input, Select } from '../../components/ui/Input'
import { Modal } from '../../components/ui/Modal'
import { Badge } from '../../components/ui/Badge'
import { Avatar } from '../../components/ui/Avatar'
import { Spinner, EmptyState } from '../../components/ui/Spinner'
import { Tabs } from '../../components/ui/Tabs'
import {
  listMembershipsByOrg,
  addMembership,
  updateMembership,
  removeMembership,
} from '../../services/memberships'
import { listRoles } from '../../services/roles'
import { searchUsersByEmail } from '../../services/users'
import { logActivity } from '../../services/audit'
import { notifyUsers } from '../../services/notifications'
import { roleLabel } from '../../utils/permissions'
import { errorMessage } from '../../utils/format'
import { ALL_PERMISSIONS, PERMISSION_LABELS, type Membership, type OrgRole, type Role, type UserProfile } from '../../types'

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

export function OrgMembersPage() {
  const { profile, memberships, isSuperAdmin, activeOrgId, setActiveOrgId } = useAuth()
  const toast = useToast()
  const confirm = useConfirm()
  const [members, setMembers] = useState<Membership[] | null>(null)
  const [roles, setRoles] = useState<Role[]>([])
  const [tab, setTab] = useState('members')
  const [search, setSearch] = useState('')
  const [addOpen, setAddOpen] = useState(false)
  const [editTarget, setEditTarget] = useState<Membership | null>(null)
  const [error, setError] = useState('')

  const membership = memberships.find((m) => m.organizationId === activeOrgId) ?? memberships[0]
  const orgId = membership?.organizationId ?? null

  const canManageMembers =
    orgId != null &&
    (isSuperAdmin ||
      membership?.role === 'ADMIN' ||
      (membership?.permissions ?? []).includes('manageMembers'))

  const load = async () => {
    if (!orgId) return
    try {
      setError('')
      const [ms, rs] = await Promise.all([listMembershipsByOrg(orgId), listRoles(orgId)])
      setMembers(ms)
      setRoles(rs)
    } catch (err) {
      setError(errorMessage(err))
      setMembers([])
    }
  }

  const handleRemoveMember = async (member: Membership) => {
    const ok = await confirm({
      title: 'Remove member?',
      message: `${member.displayName} will lose access to ${membership?.organizationName ?? 'this organization'}.`,
      confirmLabel: 'Remove member',
    })
    if (!ok) return
    try {
      await removeMembership(member.id)
      toast.success('Membership removed.')
      load()
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId])

  const filtered = useMemo(() => {
    if (!members) return null
    if (!search) return members
    const t = search.toLowerCase()
    return members.filter(
      (m) =>
        m.displayName?.toLowerCase().includes(t) ||
        m.email?.toLowerCase().includes(t) ||
        m.officerPosition?.toLowerCase().includes(t)
    )
  }, [members, search])

  const officers = filtered?.filter((m) => m.role !== 'MEMBER') ?? null
  const regular = filtered?.filter((m) => m.role === 'MEMBER') ?? null

  if (!orgId) return <EmptyState icon={Users} title="No organization" subtitle="You are not a member of any organization yet." />

  return (
    <div>
      <PageHeader
        title="Members"
        subtitle={membership?.organizationName}
        actions={
          canManageMembers && (
            <Button variant="primary" onClick={() => setAddOpen(true)}>
              <UserPlus size={16} /> Add member
            </Button>
          )
        }
      />

      <div className="filter-bar">
        <input
          className="input grow"
          placeholder="Search members…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="Search members"
        />
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      <Tabs
        tabs={[
          { id: 'members', label: `Members (${regular?.length ?? 0})` },
          { id: 'officers', label: `Officers (${officers?.length ?? 0})` },
        ]}
        active={tab}
        onChange={setTab}
      />

      {filtered === null ? (
        <Spinner label="Loading members…" />
      ) : (tab === 'members' ? regular : officers)!.length === 0 ? (
        <EmptyState icon={UserRound} title="No members found" subtitle="Add your first member to get started." />
      ) : (
        <>
        <div className="table-wrap desktop-member-table">
          <table className="data-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Role</th>
                <th>Officer position</th>
                <th>Permissions</th>
                {canManageMembers && <th></th>}
              </tr>
            </thead>
            <tbody>
              {(tab === 'members' ? regular : officers)!.map((m) => (
                <tr key={m.id}>
                  <td>
                    <div className="row">
                      <Avatar name={m.displayName} src={m.photoURL} size={28} />
                      <span className="text-strong">{m.displayName}</span>
                      {m.userId === profile?.uid && <Badge color="green">You</Badge>}
                    </div>
                  </td>
                  <td className="text-tertiary">{m.email}</td>
                  <td>
                    <Badge color={m.role === 'ADMIN' ? 'green' : m.role === 'MODERATOR' ? 'blue' : 'default'}>
                      {roleLabel(m.role, m.officerPosition)}
                    </Badge>
                  </td>
                  <td>{m.officerPosition ?? '—'}</td>
                  <td className="text-tertiary">
                    {m.role === 'ADMIN' ? 'All' : `${m.permissions?.length ?? 0} assigned`}
                  </td>
                  {canManageMembers && (
                    <td>
                      <div className="row" style={{ gap: 4 }}>
                        <Button size="sm" variant="ghost" onClick={() => setEditTarget(m)}>Manage</Button>
                        {m.userId !== profile?.uid && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-danger"
                            onClick={() => handleRemoveMember(m)}
                          >
                            Remove
                          </Button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mobile-member-list list-surface">
          {(tab === 'members' ? regular : officers)!.map((m) => (
            <div className="mobile-member-row" key={`mobile-${m.id}`}>
              <div className="mobile-member-head">
                <Avatar name={m.displayName} src={m.photoURL} size={40} />
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="list-row-title">
                    {m.displayName} {m.userId === profile?.uid && <Badge color="green">You</Badge>}
                  </div>
                  <div className="list-row-meta">{m.email}</div>
                </div>
                <Badge color={m.role === 'ADMIN' ? 'green' : m.role === 'MODERATOR' ? 'blue' : 'default'}>
                  {roleLabel(m.role, m.officerPosition)}
                </Badge>
              </div>
              <div className="mobile-member-meta">
                <span>{m.officerPosition ?? 'No officer position'}</span>
                <span>{m.role === 'ADMIN' ? 'All permissions' : `${m.permissions?.length ?? 0} permissions`}</span>
              </div>
              {canManageMembers && (
                <div className="mobile-member-actions">
                  <Button size="sm" variant="secondary" onClick={() => setEditTarget(m)}>Manage</Button>
                  {m.userId !== profile?.uid && (
                    <Button size="sm" variant="ghost" className="text-danger" onClick={() => handleRemoveMember(m)}>
                      Remove
                    </Button>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
        </>
      )}

      {canManageMembers && (
        <AddMemberModal
          open={addOpen}
          onClose={() => setAddOpen(false)}
          orgId={orgId}
          orgName={membership?.organizationName ?? ''}
          orgAcronym={membership?.organizationAcronym ?? ''}
          roles={roles}
          onAdded={(newOrgId) => {
            setAddOpen(false)
            toast.success('Member added.')
            if (newOrgId !== activeOrgId) setActiveOrgId(newOrgId)
            load()
          }}
        />
      )}

      {editTarget && canManageMembers && (
        <ManageMemberModal
          target={editTarget}
          roles={roles}
          onClose={() => setEditTarget(null)}
          onSaved={() => {
            setEditTarget(null)
            toast.success('Member updated.')
            load()
          }}
          actorProfile={profile}
          orgId={orgId}
        />
      )}
    </div>
  )
}

function AddMemberModal({
  open,
  onClose,
  orgId,
  orgName,
  orgAcronym,
  roles,
  onAdded,
}: {
  open: boolean
  onClose: () => void
  orgId: string
  orgName: string
  orgAcronym: string
  roles: Role[]
  onAdded: (orgId: string) => void
}) {
  const { profile, memberships } = useAuth()
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<OrgRole>('MEMBER')
  const [officerPosition, setOfficerPosition] = useState('')
  const [roleId, setRoleId] = useState('')
  const [extraPerms, setExtraPerms] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  if (!profile) return null

  const selectedRole = roles.find((r) => r.id === roleId)

  const togglePerm = (p: string) => {
    setExtraPerms((list) => (list.includes(p) ? list.filter((x) => x !== p) : [...list, p]))
  }

  const handleAdd = async () => {
    if (!email.trim()) {
      setError('Email is required.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const users = await searchUsersByEmail(email.trim().toLowerCase())
      const user = users[0]
      if (!user) {
        setError(
          'No account found with that email. The Super Admin must create the account first (User Management).'
        )
        return
      }
      const perms = [...(selectedRole?.permissions ?? []), ...extraPerms] as Membership['permissions']
      await addMembership({
        userId: user.uid,
        displayName: user.displayName,
        email: user.email,
        photoURL: user.photoURL ?? null,
        organizationId: orgId,
        organizationName: orgName,
        organizationAcronym: orgAcronym,
        role,
        officerPosition: role === 'MEMBER' ? null : officerPosition || null,
        roleId: roleId || null,
        permissions: [...new Set(perms)],
      })
      await logActivity({ actor: profile, action: 'Added member', targetType: 'membership', targetId: user.uid, details: email, organizationId: orgId })
      await notifyUsers([user.uid], {
        type: 'ORG',
        title: `Welcome to ${orgName}!`,
        message: `You have been added as ${roleLabel(role, officerPosition)}.`,
        link: '/dashboard',
        organizationId: orgId,
      }).catch(() => undefined)
      setEmail('')
      setRole('MEMBER')
      setOfficerPosition('')
      setRoleId('')
      setExtraPerms([])
      onAdded(orgId)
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
      title="Add member"
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" onClick={handleAdd} disabled={busy}>
            {busy ? 'Adding…' : 'Add member'}
          </Button>
        </>
      }
    >
      {error && <div className="alert alert-error">{error}</div>}
      <Input
        label="User email (must already have an account)"
        name="am-email"
        type="email"
        required
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder="student@campus.edu"
      />
      <div className="form-row">
        <Select label="Organization role" name="am-role" value={role} onChange={(e) => setRole(e.target.value as OrgRole)}>
          <option value="MEMBER">Member</option>
          <option value="MODERATOR">Moderator (officer)</option>
          <option value="ADMIN">Admin</option>
        </Select>
        <Select
          label="Officer position"
          name="am-pos"
          value={officerPosition}
          onChange={(e) => setOfficerPosition(e.target.value)}
          disabled={role === 'MEMBER'}
        >
          <option value="">— None —</option>
          {OFFICER_POSITIONS.map((p) => (
            <option key={p} value={p}>{p}</option>
          ))}
        </Select>
      </div>
      <Select label="Assign role template (permission set)" name="am-template" value={roleId} onChange={(e) => setRoleId(e.target.value)}>
        <option value="">— No role template —</option>
        {roles.map((r) => (
          <option key={r.id} value={r.id}>{r.name} ({r.permissions.length} permissions)</option>
        ))}
      </Select>
      <div className="field">
        <label className="label">Extra permissions</label>
        <div className="perm-grid">
          {ALL_PERMISSIONS.map((p) => (
            <label key={p} className="perm-item">
              <input
                type="checkbox"
                checked={extraPerms.includes(p) || (selectedRole?.permissions ?? []).includes(p)}
                disabled={(selectedRole?.permissions ?? []).includes(p)}
                onChange={() => togglePerm(p)}
              />
              {PERMISSION_LABELS[p] ?? p}
            </label>
          ))}
        </div>
        <div className="field-hint">Admins always hold all permissions. Moderators/members get the assigned set.</div>
      </div>
      {/* memberships kept for future multi-org user support */}
      {memberships.length > 0 && null}
    </Modal>
  )
}

function ManageMemberModal({
  target,
  roles,
  onClose,
  onSaved,
  actorProfile,
  orgId,
}: {
  target: Membership
  roles: Role[]
  onClose: () => void
  onSaved: () => void
  actorProfile: UserProfile | null
  orgId: string
}) {
  const [role, setRole] = useState<OrgRole>(target.role)
  const [officerPosition, setOfficerPosition] = useState(target.officerPosition ?? '')
  const [roleId, setRoleId] = useState(target.roleId ?? '')
  const [extraPerms, setExtraPerms] = useState<string[]>(target.permissions ?? [])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const selectedRole = roles.find((r) => r.id === roleId)

  const togglePerm = (p: string) => {
    setExtraPerms((list) => (list.includes(p) ? list.filter((x) => x !== p) : [...list, p]))
  }

  const handleSave = async () => {
    setBusy(true)
    setError('')
    try {
      const perms = [...new Set([...(selectedRole?.permissions ?? []), ...extraPerms])] as Membership['permissions']
      await updateMembership(target.id, {
        role,
        officerPosition: role === 'MEMBER' ? null : officerPosition || null,
        roleId: roleId || null,
        permissions: perms,
      })
      if (actorProfile) {
        await logActivity({
          actor: actorProfile,
          action: 'Updated member role',
          targetType: 'membership',
          targetId: target.userId,
          details: `${target.displayName} → ${roleLabel(role, officerPosition)}`,
          organizationId: orgId,
        })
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
      open
      onClose={onClose}
      title={`Manage ${target.displayName}`}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" onClick={handleSave} disabled={busy}>
            {busy ? 'Saving…' : 'Save changes'}
          </Button>
        </>
      }
    >
      {error && <div className="alert alert-error">{error}</div>}
      <div className="form-row">
        <Select label="Organization role" name="mm-role" value={role} onChange={(e) => setRole(e.target.value as OrgRole)}>
          <option value="MEMBER">Member</option>
          <option value="MODERATOR">Moderator (officer)</option>
          <option value="ADMIN">Admin</option>
        </Select>
        <Select
          label="Officer position"
          name="mm-pos"
          value={officerPosition}
          onChange={(e) => setOfficerPosition(e.target.value)}
          disabled={role === 'MEMBER'}
        >
          <option value="">— None —</option>
          {OFFICER_POSITIONS.map((p) => (
            <option key={p} value={p}>{p}</option>
          ))}
        </Select>
      </div>
      <Select label="Role template" name="mm-template" value={roleId} onChange={(e) => setRoleId(e.target.value)}>
        <option value="">— No role template —</option>
        {roles.map((r) => (
          <option key={r.id} value={r.id}>{r.name} ({r.permissions.length} permissions)</option>
        ))}
      </Select>
      <div className="field">
        <label className="label">Effective permissions</label>
        <div className="perm-grid">
          {ALL_PERMISSIONS.map((p) => {
            const fromRole = (selectedRole?.permissions ?? []).includes(p)
            return (
              <label key={p} className="perm-item">
                <input
                  type="checkbox"
                  checked={role === 'ADMIN' || fromRole || extraPerms.includes(p)}
                  disabled={role === 'ADMIN' || fromRole}
                  onChange={() => togglePerm(p)}
                />
                {PERMISSION_LABELS[p] ?? p}
                {fromRole && <span className="text-xs text-tertiary">(from role)</span>}
              </label>
            )
          })}
        </div>
      </div>
    </Modal>
  )
}
