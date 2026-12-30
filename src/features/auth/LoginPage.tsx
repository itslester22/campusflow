import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { BadgeCheck, Building2, GraduationCap, UserPlus } from 'lucide-react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { ONBOARDING_PROGRAMS, ONBOARDING_YEAR_LEVELS, OnboardingValidationError, validateOnboardingProfile } from '../../../shared/onboarding'
import type { OnboardingCatalog } from '../../../shared/onboarding'
import { fetchUserProfile, login, logout, sendReset } from '../../services/auth'
import { createMemberAccount, getOnboardingCatalog } from '../../services/onboarding'
import { useAuth } from '../../providers/AuthProvider'
import { useToast } from '../../providers/ToastProvider'
import { Button } from '../../components/ui/Button'
import { Input, Select } from '../../components/ui/Input'
import { Alert } from '../../components/ui/Badge'
import { Spinner } from '../../components/ui/Spinner'
import { errorMessage } from '../../utils/format'

type AuthMode = 'signin' | 'signup'

const emptySignup = {
  displayName: '',
  email: '',
  password: '',
  confirmPassword: '',
  studentId: '',
  course: '',
  yearLevel: '',
  contactNumber: '',
  collegeId: '',
  organizationId: '',
  website: '',
  accepted: false,
}

export function LoginPage() {
  const { firebaseUid, profile, loading } = useAuth()
  const toast = useToast()
  const navigate = useNavigate()
  const location = useLocation()
  const [mode, setMode] = useState<AuthMode>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [signup, setSignup] = useState(emptySignup)
  const [catalog, setCatalog] = useState<OnboardingCatalog | null>(null)
  const [catalogError, setCatalogError] = useState('')
  const [catalogBusy, setCatalogBusy] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [resetBusy, setResetBusy] = useState(false)

  useEffect(() => {
    if (mode !== 'signup' || catalog || catalogBusy) return
    setCatalogBusy(true)
    setCatalogError('')
    getOnboardingCatalog()
      .then((next) => {
        setCatalog(next)
        if (next.colleges.length === 1) {
          const collegeId = next.colleges[0]!.id
          const matchingOrganizations = next.organizations.filter((item) => item.collegeId === collegeId)
          setSignup((current) => ({
            ...current,
            collegeId,
            organizationId: matchingOrganizations.length === 1 ? matchingOrganizations[0]!.id : '',
          }))
        }
      })
      .catch((cause) => setCatalogError(errorMessage(cause)))
      .finally(() => setCatalogBusy(false))
  }, [catalog, catalogBusy, mode])

  const availableOrganizations = useMemo(
    () => (catalog?.organizations ?? []).filter((item) => item.collegeId === signup.collegeId),
    [catalog, signup.collegeId]
  )
  const selectedCollege = catalog?.colleges.find((item) => item.id === signup.collegeId)
  const selectedOrganization = catalog?.organizations.find((item) => item.id === signup.organizationId)

  if (loading) {
    return <div className="auth-page"><Spinner label="Checking your session…" /></div>
  }

  if (firebaseUid && profile) {
    const from = (location.state as { from?: string } | null)?.from
    return <Navigate to={from ?? '/feed'} replace />
  }

  const changeMode = (next: AuthMode) => {
    setMode(next)
    setError('')
  }

  const setSignupField = <K extends keyof typeof signup>(key: K, value: (typeof signup)[K]) => {
    setSignup((current) => ({ ...current, [key]: value }))
  }

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      const credential = await login(email.trim(), password)
      const existingProfile = await fetchUserProfile(credential.user.uid)
      if (!existingProfile) {
        await logout().catch(() => undefined)
        throw new Error('This account has not completed CampusFlow onboarding. Create your account from this screen or contact an administrator.')
      }
      setPassword('')
      navigate('/feed', { replace: true })
    } catch (cause) {
      const message = errorMessage(cause)
      setError(message)
    } finally {
      setBusy(false)
    }
  }

  const handleSignup = async (event: FormEvent) => {
    event.preventDefault()
    setError('')
    if (!/^\S+@\S+\.\S+$/.test(signup.email.trim())) {
      setError('Enter a valid email address.')
      return
    }
    if (signup.password.length < 8) {
      setError('Create a password with at least 8 characters.')
      return
    }
    if (signup.password !== signup.confirmPassword) {
      setError('The passwords do not match.')
      return
    }
    if (!signup.accepted) {
      setError('Confirm that your student and organization details are accurate.')
      return
    }
    try {
      validateOnboardingProfile(signup)
    } catch (cause) {
      setError(cause instanceof OnboardingValidationError ? cause.message : errorMessage(cause))
      return
    }

    setBusy(true)
    try {
      const created = await createMemberAccount(signup)
      toast.success(`Welcome to ${created.organizationAcronym}. Your member account is ready.`)
      navigate('/feed', { replace: true })
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setBusy(false)
    }
  }

  const handleReset = async () => {
    if (!email.trim()) {
      setError('Enter your email first, then click "Forgot password" to receive a reset link.')
      return
    }
    setResetBusy(true)
    setError('')
    try {
      await sendReset(email.trim())
      toast.success('Password reset email sent. Check your inbox.')
    } catch (cause) {
      const message = errorMessage(cause)
      setError(message)
    } finally {
      setResetBusy(false)
    }
  }

  return (
    <div className="auth-page">
      <div className={`auth-login-layout auth-login-layout--${mode}`}>
        <main className={`auth-card ${mode === 'signup' ? 'auth-card--onboarding' : ''}`}>
          <header className="auth-heading">
            <img src="/campusflow-logo.svg" alt="CampusFlow" width={56} height={56} />
            <div>
              <span className="auth-eyebrow">CampusFlow</span>
              <h1 className="auth-title">{mode === 'signin' ? 'Welcome back' : 'Create your student account'}</h1>
              <p className="auth-sub">
                {mode === 'signin'
                  ? 'Events, attendance, and your organization in one place.'
                  : 'Use your current school and organization details. You will join as a member.'}
              </p>
            </div>
          </header>

          {error && <Alert kind="error">{error}</Alert>}

          {mode === 'signin' ? (
            <form onSubmit={handleSubmit} noValidate>
              <Input label="Email" type="email" name="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" />
              <Input label="Password" type="password" name="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} placeholder="••••••••" />
              <Button type="submit" variant="primary" block size="lg" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</Button>
            </form>
          ) : catalogBusy ? (
            <div className="auth-catalog-state"><Spinner label="Loading departments and clubs…" /></div>
          ) : catalogError ? (
            <div className="auth-catalog-state">
              <Alert kind="error">{catalogError}</Alert>
              <Button type="button" variant="secondary" onClick={() => { setCatalogError(''); setCatalog(null) }}>Try again</Button>
            </div>
          ) : catalog && !catalog.registrationOpen ? (
            <Alert kind="warning">New account registration is currently closed. Contact the campus administrator for access.</Alert>
          ) : (
            <form onSubmit={handleSignup} noValidate className="onboarding-form">
              <section className="onboarding-section">
                <div className="onboarding-section-heading"><span>1</span><div><strong>Account essentials</strong><small>Your sign-in and contact details</small></div><UserPlus size={20} aria-hidden="true" /></div>
                <div className="onboarding-fields two-column">
                  <Input label="Complete name" name="signup-name" autoComplete="name" required value={signup.displayName} onChange={(event) => setSignupField('displayName', event.target.value)} placeholder="Full name" />
                  <Input label="Email address" name="signup-email" type="email" autoComplete="email" required value={signup.email} onChange={(event) => setSignupField('email', event.target.value)} placeholder="you@example.com" />
                  <Input label="Password" name="signup-password" type="password" autoComplete="new-password" minLength={8} required value={signup.password} onChange={(event) => setSignupField('password', event.target.value)} hint="At least 8 characters" />
                  <Input label="Confirm password" name="signup-confirm-password" type="password" autoComplete="new-password" minLength={8} required value={signup.confirmPassword} onChange={(event) => setSignupField('confirmPassword', event.target.value)} />
                </div>
              </section>

              <section className="onboarding-section">
                <div className="onboarding-section-heading"><span>2</span><div><strong>Student record</strong><small>Used for attendance identity checks</small></div><GraduationCap size={20} aria-hidden="true" /></div>
                <div className="onboarding-fields two-column">
                  <Input label="School ID" name="signup-student-id" autoComplete="off" required value={signup.studentId} onChange={(event) => setSignupField('studentId', event.target.value)} placeholder="2026-00001" />
                  <Select label="Course / program" name="signup-course" autoComplete="organization-title" required value={signup.course} onChange={(event) => setSignupField('course', event.target.value)}>
                    <option value="">Select course or program</option>
                    {ONBOARDING_PROGRAMS.map((program) => <option key={program} value={program}>{program}</option>)}
                  </Select>
                  <Select label="Year level" name="signup-year" required value={signup.yearLevel} onChange={(event) => setSignupField('yearLevel', event.target.value)}>
                    <option value="">Select year level</option>
                    {ONBOARDING_YEAR_LEVELS.map((year) => <option key={year} value={year}>{year}</option>)}
                  </Select>
                  <Input label="Contact number" name="signup-contact" type="tel" autoComplete="tel" value={signup.contactNumber} onChange={(event) => setSignupField('contactNumber', event.target.value)} placeholder="09XX XXX XXXX" hint="Optional" />
                </div>
              </section>

              <section className="onboarding-section">
                <div className="onboarding-section-heading"><span>3</span><div><strong>Campus membership</strong><small>Choose your department and primary club</small></div><Building2 size={20} aria-hidden="true" /></div>
                <div className="onboarding-fields two-column">
                  <Select label="Department / college" name="signup-college" required value={signup.collegeId} onChange={(event) => {
                    const collegeId = event.target.value
                    const matching = (catalog?.organizations ?? []).filter((item) => item.collegeId === collegeId)
                    setSignup((current) => ({ ...current, collegeId, organizationId: matching.length === 1 ? matching[0]!.id : '' }))
                  }}>
                    <option value="">Select department</option>
                    {(catalog?.colleges ?? []).map((college) => <option key={college.id} value={college.id}>{college.acronym} — {college.name}</option>)}
                  </Select>
                  <Select label="Club / organization" name="signup-organization" required value={signup.organizationId} disabled={!signup.collegeId} onChange={(event) => setSignupField('organizationId', event.target.value)}>
                    <option value="">{signup.collegeId ? 'Select club' : 'Select a department first'}</option>
                    {availableOrganizations.map((organization) => <option key={organization.id} value={organization.id}>{organization.acronym} — {organization.name}</option>)}
                  </Select>
                </div>
                {selectedCollege && selectedOrganization && (
                  <div className="onboarding-membership-summary"><BadgeCheck size={19} aria-hidden="true" /><span>You’ll join <strong>{selectedOrganization.acronym}</strong> as a member under <strong>{selectedCollege.acronym}</strong>.</span></div>
                )}
              </section>

              <input className="onboarding-honeypot" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" value={signup.website} onChange={(event) => setSignupField('website', event.target.value)} />
              <label className="onboarding-accuracy-check"><input type="checkbox" checked={signup.accepted} onChange={(event) => setSignupField('accepted', event.target.checked)} /><span>I confirm that my school ID, course, department, and club are accurate.</span></label>
              <Button type="submit" variant="primary" block size="lg" disabled={busy || !catalog?.registrationOpen}>{busy ? 'Creating your account…' : 'Create member account'}</Button>
              <p className="onboarding-security-note">New accounts receive member access only. Officer permissions are assigned separately by organization administrators.</p>
            </form>
          )}

          <div className="auth-footer">
            {mode === 'signin' ? (
              <>
                <button className="btn btn-ghost btn-sm" type="button" onClick={handleReset} disabled={resetBusy}>{resetBusy ? 'Sending…' : 'Forgot password?'}</button>
                <button className="btn btn-ghost btn-sm" type="button" onClick={() => changeMode('signup')}>Don’t have an account? Create account</button>
              </>
            ) : (
              <button className="btn btn-ghost btn-sm" type="button" onClick={() => changeMode('signin')}>Already have an account? Sign in</button>
            )}
          </div>
        </main>
      </div>
    </div>
  )
}
