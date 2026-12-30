import { useRef, useState } from 'react'
import { useAuth } from '../../providers/AuthProvider'
import { useToast } from '../../providers/ToastProvider'
import { Avatar } from '../../components/ui/Avatar'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { Input, Select } from '../../components/ui/Input'
import { changeOwnPassword } from '../../services/auth'
import { uploadImage } from '../../services/storage'
import { logActivity } from '../../services/audit'
import { roleLabel } from '../../utils/permissions'
import { errorMessage } from '../../utils/format'
import type { UserProfile } from '../../types'

const YEAR_LEVELS = ['1st Year', '2nd Year', '3rd Year', '4th Year', '5th Year', 'Graduate']

export function ProfilePage() {
  const { profile, memberships, firebaseUid } = useAuth()

  if (!profile || !firebaseUid) return null

  return (
    <div className="content-narrow">
      <ProfileForm key={profile.uid} profile={profile} />
      <PasswordForm />

      <div className="card">
        <h3 className="card-title">Organization memberships</h3>
        {memberships.length === 0 ? (
          <p className="text-tertiary">You are not a member of any organization yet.</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Organization</th>
                  <th>Role</th>
                  <th>Officer position</th>
                  <th>Permissions</th>
                </tr>
              </thead>
              <tbody>
                {memberships.map((m) => (
                  <tr key={m.id}>
                    <td>
                      <strong>{m.organizationName}</strong>
                    </td>
                    <td>
                      <Badge color={m.role === 'ADMIN' ? 'green' : m.role === 'MODERATOR' ? 'blue' : 'default'}>
                        {roleLabel(m.role, m.officerPosition)}
                      </Badge>
                    </td>
                    <td>{m.officerPosition ?? '—'}</td>
                    <td className="text-tertiary">
                      {m.role === 'ADMIN' ? 'All organization permissions' : `${m.permissions?.length ?? 0} assigned`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}

function ProfileForm({ profile }: { profile: UserProfile }) {
  const { memberships, refreshProfile } = useAuth()
  const toast = useToast()
  const [displayName, setDisplayName] = useState(profile.displayName ?? '')
  const [course, setCourse] = useState(profile.course ?? '')
  const [yearLevel, setYearLevel] = useState(profile.yearLevel ?? '')
  const [contactNumber, setContactNumber] = useState(profile.contactNumber ?? '')
  const [photoFile, setPhotoFile] = useState<File | null>(null)
  const [photoURL, setPhotoURL] = useState<string | null>(profile.photoURL ?? null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  const { activeOrgId } = useAuth()

  const officerPosition = memberships.find((m) => m.organizationId === activeOrgId)?.officerPosition

  const handleSave = async () => {
    if (!displayName.trim()) {
      setError('Display name is required.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const { updateUser } = await import('../../services/users')
      const data: Partial<UserProfile> = {
        displayName: displayName.trim(),
        course: course.trim(),
        yearLevel,
        contactNumber: contactNumber.trim(),
      }
      if (photoFile) {
        const url = await uploadImage(`users/${profile.uid}/profile-${Date.now()}-${photoFile.name}`, photoFile)
        data.photoURL = url
        setPhotoURL(url)
      }
      await updateUser(profile.uid, data)
      await logActivity({ actor: profile, action: 'Updated own profile', targetType: 'user', targetId: profile.uid })
      await refreshProfile()
      toast.success('Profile updated. Changes will reflect shortly.')
      setPhotoFile(null)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="card mb-16">
      <h3 className="card-title">Personal information</h3>
      <div className="row mb-16" style={{ gap: 12 }}>
        <Avatar name={displayName} src={photoURL} size={56} />
        <div>
          <div className="text-strong">{profile.displayName}</div>
          {officerPosition && (
            <div className="mt-8" style={{ marginTop: 4 }}>
              <Badge color="green">{roleLabel('MODERATOR', officerPosition)}</Badge>
            </div>
          )}
        </div>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      <div className="field">
        <label className="label" htmlFor="pp-photo">Profile picture</label>
        <input
          id="pp-photo"
          ref={fileRef}
          type="file"
          accept="image/*"
          className="input"
          onChange={(e) => setPhotoFile(e.target.files?.[0] ?? null)}
        />
        <div className="field-hint">PNG or JPG, up to 5 MB. Uploaded to Cloudinary and delivered optimized.</div>
      </div>

      <Input label="Full name" name="pf-name" required value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
      <div className="form-row">
        <Input label="Student ID" name="pf-sid" value={profile.studentId ?? ''} disabled hint="Contact an administrator to correct your school ID." />
        <Input label="Course / program" name="pf-course" value={course} onChange={(e) => setCourse(e.target.value)} />
      </div>
      <div className="form-row">
        <Select label="Year level" name="pf-year" value={yearLevel} onChange={(e) => setYearLevel(e.target.value)}>
          <option value="">— Select —</option>
          {YEAR_LEVELS.map((y) => (
            <option key={y} value={y}>{y}</option>
          ))}
        </Select>
        <Input
          label="Contact number"
          name="pf-contact"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          value={contactNumber}
          onChange={(e) => setContactNumber(e.target.value)}
        />
      </div>

      <Button variant="primary" onClick={handleSave} disabled={busy}>
        {busy ? 'Saving…' : 'Save profile'}
      </Button>
    </div>
  )
}

function PasswordForm() {
  const toast = useToast()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const handleSubmit = async () => {
    if (next.length < 6) {
      setError('New password must be at least 6 characters.')
      return
    }
    if (next !== confirm) {
      setError('New passwords do not match.')
      return
    }
    setBusy(true)
    setError('')
    try {
      await changeOwnPassword(current, next)
      toast.success('Password changed successfully.')
      setCurrent('')
      setNext('')
      setConfirm('')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="card mb-16">
      <h3 className="card-title">Change password</h3>
      {error && <div className="alert alert-error">{error}</div>}
      <Input label="Current password" name="pw-current" type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" />
      <div className="form-row">
        <Input label="New password" name="pw-next" type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" />
        <Input label="Confirm new password" name="pw-confirm" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" />
      </div>
      <Button variant="primary" onClick={handleSubmit} disabled={busy || !current || !next}>
        {busy ? 'Changing…' : 'Change password'}
      </Button>
    </div>
  )
}
