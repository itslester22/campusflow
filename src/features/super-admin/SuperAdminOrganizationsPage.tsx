import { useEffect, useState } from 'react'
import { useAuth } from '../../providers/AuthProvider'
import { useToast } from '../../providers/ToastProvider'
import { useConfirm } from '../../providers/ConfirmProvider'
import { Building2 } from 'lucide-react'
import { PageHeader } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { Input, Select, Textarea } from '../../components/ui/Input'
import { Modal } from '../../components/ui/Modal'
import { Badge } from '../../components/ui/Badge'
import { Spinner, EmptyState } from '../../components/ui/Spinner'
import {
  listOrganizations,
  listColleges,
  createOrganization,
  updateOrganization,
} from '../../services/organizations'
import { listMembershipsByOrg, addMembership, removeMembership, updateMembership } from '../../services/memberships'
import { listUsers, searchUsersByEmail } from '../../services/users'
import { logActivity } from '../../services/audit'
import { errorMessage } from '../../utils/format'
import type { Organization, College, Membership, OrgRole, UserProfile } from '../../types'

export function SuperAdminOrganizationsPage() {
  const { profile } = useAuth()
  const toast = useToast()
  const [orgs, setOrgs] = useState<Organization[] | null>(null)
  const [colleges, setColleges] = useState<College[]>([])
  const [error, setError] = useState('')
  const [editorOpen, setEditorOpen] = useState(false)
  const [editing, setEditing] = useState<Organization | null>(null)
  const [manageTarget, setManageTarget] = useState<Organization | null>(null)

  const load = async () => {
    try {
      setError('')
      const [os, cs] = await Promise.all([listOrganizations(), listColleges()])
      setOrgs(os)
      setColleges(cs)
    } catch (err) {
      setError(errorMessage(err))
      setOrgs([])
    }
  }

  useEffect(() => {
    load()
     
  }, [])

  return (
    <div>
      <PageHeader
        title="Organizations"
        subtitle="Create, edit, disable organizations, and manage their administrators."
        actions={
          <Button variant="primary" onClick={() => { setEditing(null); setEditorOpen(true) }}>
            + New Organization
          </Button>
        }
      />

      {error && <div className="alert alert-error">{error}</div>}

      {orgs === null ? (
        <Spinner label="Loading organizations…" />
      ) : orgs.length === 0 ? (
        <EmptyState icon={Building2} title="No organizations" subtitle="Create the first organization." />
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Organization</th>
                <th>College</th>
                <th>Status</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {orgs.map((o) => (
                <tr key={o.id}>
                  <td>
                    <div className="text-strong">{o.name}</div>
                    <div className="text-xs text-tertiary">{o.acronym}</div>
                  </td>
                  <td className="text-tertiary">
                    {colleges.find((c) => c.id === o.collegeId)?.acronym ?? o.collegeId ?? '—'}
                  </td>
                  <td>
                    {o.active === false ? <Badge color="red">Disabled</Badge> : <Badge color="green">Active</Badge>}
                  </td>
                  <td>
                    <div className="row" style={{ gap: 4 }}>
                      <Button size="sm" variant="secondary" onClick={() => setManageTarget(o)}>Members</Button>
                      <Button size="sm" variant="ghost" onClick={() => { setEditing(o); setEditorOpen(true) }}>Edit</Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className={o.active === false ? 'text-success' : 'text-danger'}
                        onClick={async () => {
                          try {
                            await updateOrganization(o.id, { active: o.active === false })
                            if (profile) await logActivity({ actor: profile, action: o.active === false ? 'Enabled organization' : 'Disabled organization', targetType: 'organization', targetId: o.id })
                            toast.success(o.active === false ? 'Organization enabled.' : 'Organization disabled.')
                            load()
                          } catch (err) {
                            toast.error(errorMessage(err))
                          }
                        }}
                      >
                        {o.active === false ? 'Enable' : 'Disable'}
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <OrgEditor
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        editing={editing}
        colleges={colleges}
        onSaved={() => {
          setEditorOpen(false)
          setEditing(null)
          toast.success(editing ? 'Organization updated.' : 'Organization created.')
          load()
        }}
      />

      {manageTarget && (
        <OrgMembersAdminModal
          org={manageTarget}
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

function OrgEditor({
  open,
  onClose,
  editing,
  colleges,
  onSaved,
}: {
  open: boolean
  onClose: () => void
  editing: Organization | null
  colleges: College[]
  onSaved: () => void
}) {
  const { profile } = useAuth()
  const [name, setName] = useState('')
  const [acronym, setAcronym] = useState('')
  const [collegeId, setCollegeId] = useState('')
  const [description, setDescription] = useState('')
  const [adminEmail, setAdminEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (open) {
      setName(editing?.name ?? '')
      setAcronym(editing?.acronym ?? '')
      setCollegeId(editing?.collegeId ?? colleges[0]?.id ?? '')
      setDescription(editing?.description ?? '')
      setAdminEmail('')
      setError('')
    }
  }, [open, editing, colleges])

  const handleSave = async () => {
    if (!name.trim() || !acronym.trim() || !collegeId) {
      setError('Name, acronym, and college are required.')
      return
    }
    setBusy(true)
    setError('')
    try {
      if (editing) {
        await updateOrganization(editing.id, {
          name: name.trim(),
          acronym: acronym.trim().toUpperCase(),
          collegeId,
          description,
        })
        if (profile) await logActivity({ actor: profile, action: 'Updated organization', targetType: 'organization', targetId: editing.id, details: name })
      } else {
        const orgId = await createOrganization({
          name: name.trim(),
          acronym: acronym.trim().toUpperCase(),
          collegeId,
          description,
        })
        if (profile) await logActivity({ actor: profile, action: 'Created organization', targetType: 'organization', targetId: orgId, details: name })
        if (adminEmail.trim()) {
          const users = await searchUsersByEmail(adminEmail.trim().toLowerCase())
          const admin = users[0]
          if (admin) {
            await addMembership({
              userId: admin.uid,
              displayName: admin.displayName,
              email: admin.email,
              photoURL: admin.photoURL ?? null,
              organizationId: orgId,
              organizationName: name.trim(),
              organizationAcronym: acronym.trim().toUpperCase(),
              role: 'ADMIN',
              officerPosition: 'President',
              roleId: null,
              permissions: [],
            })
          } else {
            setError(`Organization created, but no account exists for ${adminEmail}. Assign the admin later via Members.`)
            return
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
      title={editing ? 'Edit Organization' : 'New Organization'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" onClick={handleSave} disabled={busy}>
            {busy ? 'Saving…' : editing ? 'Save changes' : 'Create organization'}
          </Button>
        </>
      }
    >
      {error && <div className="alert alert-error">{error}</div>}
      <Input label="Organization name" name="no-name" required value={name} onChange={(e) => setName(e.target.value)} />
      <div className="form-row">
        <Input label="Acronym" name="no-acr" required value={acronym} onChange={(e) => setAcronym(e.target.value)} />
        <Select label="College" name="no-college" required value={collegeId} onChange={(e) => setCollegeId(e.target.value)}>
          <option value="">— Select college —</option>
          {colleges.map((c) => (
            <option key={c.id} value={c.id}>{c.name} ({c.acronym})</option>
          ))}
        </Select>
      </div>
      <Textarea label="Description" name="no-desc" value={description} onChange={(e) => setDescription(e.target.value)} />
      {!editing && (
        <Input
          label="Admin email (optional)"
          name="no-admin"
          type="email"
          value={adminEmail}
          onChange={(e) => setAdminEmail(e.target.value)}
          hint="Existing account email to assign as organization Admin (President)."
        />
      )}
    </Modal>
  )
}

function OrgMembersAdminModal({
  org,
  onClose,
  onChanged,
}: {
  org: Organization
  onClose: () => void
  onChanged: (msg: string) => void
}) {
  const { profile } = useAuth()
  const confirm = useConfirm()
  const [members, setMembers] = useState<Membership[] | null>(null)
  const [users, setUsers] = useState<UserProfile[]>([])
  const [newEmail, setNewEmail] = useState('')
  const [newRole, setNewRole] = useState<OrgRole>('MEMBER')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const load = async () => {
    try {
      setError('')
      const [ms, us] = await Promise.all([listMembershipsByOrg(org.id), listUsers()])
      setMembers(ms)
      setUsers(us)
    } catch (err) {
      setError(errorMessage(err))
      setMembers([])
    }
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [org.id])

  const memberUserIds = new Set((members ?? []).map((m) => m.userId))
  const isGlobalAdminMember = (membership: Membership) =>
    membership.managedByGlobalRole === true ||
    users.some((user) => user.uid === membership.userId && user.globalRole === 'SUPER_ADMIN')

  const handleAdd = async () => {
    if (!newEmail.trim()) {
      setError('Enter the user email to add.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const found = await searchUsersByEmail(newEmail.trim().toLowerCase())
      const user = found[0]
      if (!user) {
        setError('No account found with that email.')
        return
      }
      if (memberUserIds.has(user.uid)) {
        setError('That user is already a member.')
        return
      }
      await addMembership({
        userId: user.uid,
        displayName: user.displayName,
        email: user.email,
        photoURL: user.photoURL ?? null,
        organizationId: org.id,
        organizationName: org.name,
        organizationAcronym: org.acronym,
        role: newRole,
        officerPosition: newRole === 'ADMIN' ? 'President' : null,
        roleId: null,
        permissions: [],
      })
      if (profile) await logActivity({ actor: profile, action: 'Added member', targetType: 'membership', targetId: user.uid, details: `${user.email} → ${org.name}`, organizationId: org.id })
      setNewEmail('')
      onChanged('Member added.')
      await load()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const changeRole = async (m: Membership, role: OrgRole) => {
    if (isGlobalAdminMember(m)) return
    setBusy(true)
    try {
      await updateMembership(m.id, { role, officerPosition: role === 'ADMIN' ? 'President' : m.officerPosition })
      if (profile) await logActivity({ actor: profile, action: 'Changed member role', targetType: 'membership', targetId: m.userId, details: `${m.displayName} → ${role}`, organizationId: org.id })
      onChanged('Role changed.')
      await load()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open onClose={onClose} size="lg" title={`Members of ${org.name}`} footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>
      {error && <div className="alert alert-error">{error}</div>}
      {members === null ? (
        <Spinner />
      ) : (
        <div className="table-wrap mb-16">
          <table className="data-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Role</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {members.map((m) => {
                const globalAdmin = isGlobalAdminMember(m)
                return (
                <tr key={m.id}>
                  <td className="text-strong">{m.displayName}</td>
                  <td className="text-tertiary">{m.email}</td>
                  <td>
                    {globalAdmin ? (
                      <Badge color="green">Global Super Admin</Badge>
                    ) : (
                      <select
                        className="select"
                        style={{ width: 'auto', padding: '4px 28px 4px 8px', fontSize: 13 }}
                        value={m.role}
                        disabled={busy}
                        onChange={(e) => changeRole(m, e.target.value as OrgRole)}
                        aria-label={`Role for ${m.displayName}`}
                      >
                        <option value="MEMBER">Member</option>
                        <option value="MODERATOR">Moderator</option>
                        <option value="ADMIN">Admin</option>
                      </select>
                    )}
                  </td>
                  <td>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-danger"
                      disabled={busy || globalAdmin}
                      title={globalAdmin ? 'Global Super Admin membership is managed automatically.' : undefined}
                      onClick={async () => {
                        const ok = await confirm({
                          title: 'Remove member?',
                          message: `${m.displayName} will lose access to ${org.name}.`,
                          confirmLabel: 'Remove member',
                        })
                        if (!ok) return
                        try {
                          await removeMembership(m.id)
                          if (profile) await logActivity({ actor: profile, action: 'Removed membership', targetType: 'membership', targetId: m.userId, organizationId: org.id })
                          onChanged('Membership removed.')
                          await load()
                        } catch (err) {
                          setError(errorMessage(err))
                        }
                      }}
                    >
                      Remove
                    </Button>
                  </td>
                </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      <h3 className="card-title">Add member</h3>
      <div className="form-row">
        <Input label="User email" name="oma-email" type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder="user@campus.edu" />
        <Select label="Role" name="oma-role" value={newRole} onChange={(e) => setNewRole(e.target.value as OrgRole)}>
          <option value="MEMBER">Member</option>
          <option value="MODERATOR">Moderator</option>
          <option value="ADMIN">Admin</option>
        </Select>
      </div>
      <Button variant="primary" onClick={handleAdd} disabled={busy || !newEmail}>
        Add member
      </Button>
      <div className="field-hint mt-8">{users.length} accounts exist in the system.</div>
    </Modal>
  )
}
