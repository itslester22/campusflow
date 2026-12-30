import { useEffect, useMemo, useRef, useState } from 'react'
import { Timestamp } from 'firebase/firestore'
import { Bug, CheckCircle2, ImagePlus, Video, X } from 'lucide-react'
import { useLocation } from 'react-router-dom'
import { PageHeader } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { Input, Textarea } from '../../components/ui/Input'
import { useAuth } from '../../providers/AuthProvider'
import { useConfirm } from '../../providers/ConfirmProvider'
import { useToast } from '../../providers/ToastProvider'
import { createBugReport, createBugReportId } from '../../services/bugReports'
import { ensureActivityTrackingStarted, flushActivityQueue, logActivity } from '../../services/audit'
import { uploadBugEvidence } from '../../services/storage'
import { errorMessage } from '../../utils/format'

const MAX_SCREENSHOTS = 7
const MAX_SCREENSHOT_SIZE = 10 * 1024 * 1024
const MAX_VIDEO_SIZE = 500 * 1024 * 1024

export function BugReportPage() {
  const { profile, memberships, activeOrgId } = useAuth()
  const toast = useToast()
  const confirm = useConfirm()
  const location = useLocation()
  const screenshotRef = useRef<HTMLInputElement>(null)
  const videoRef = useRef<HTMLInputElement>(null)
  const originRoute = (location.state as { from?: string } | null)?.from ?? location.pathname
  const [form, setForm] = useState({
    title: '',
    description: '',
    steps: '',
    category: '',
    severity: '',
    route: '',
  })
  const [screenshots, setScreenshots] = useState<File[]>([])
  const [video, setVideo] = useState<File | null>(null)
  const [videoUploadProgress, setVideoUploadProgress] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [submittedId, setSubmittedId] = useState<string | null>(null)

  const previews = useMemo(() => screenshots.map((file) => ({ file, url: URL.createObjectURL(file) })), [screenshots])
  useEffect(() => () => previews.forEach((preview) => URL.revokeObjectURL(preview.url)), [previews])
  const videoPreview = useMemo(() => video ? URL.createObjectURL(video) : null, [video])
  useEffect(() => () => { if (videoPreview) URL.revokeObjectURL(videoPreview) }, [videoPreview])

  if (!profile) return null
  const activeMembership = memberships.find((membership) => membership.organizationId === activeOrgId)
  const set = (key: keyof typeof form, value: string) => setForm((current) => ({ ...current, [key]: value }))

  const addScreenshots = (files: FileList | null) => {
    if (!files) return
    const next = [...screenshots, ...Array.from(files)].slice(0, MAX_SCREENSHOTS)
    const invalid = next.find((file) => !['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type) || file.size > MAX_SCREENSHOT_SIZE)
    if (invalid) {
      setError('Screenshots must be JPG, PNG, WebP, or GIF files no larger than 10 MB each.')
      return
    }
    setScreenshots(next)
    setError('')
    if (screenshotRef.current) screenshotRef.current.value = ''
  }

  const addVideo = (files: FileList | null) => {
    const file = files?.[0]
    if (!file) return
    if (!file.type.startsWith('video/')) {
      setError('Choose a video file such as MP4, WebM, MOV, AVI, or MPEG.')
      return
    }
    if (file.size > MAX_VIDEO_SIZE) {
      setError('The video must be no larger than 500 MB.')
      return
    }
    setVideo(file)
    setError('')
    if (videoRef.current) videoRef.current.value = ''
  }

  const submit = async () => {
    if (!form.title.trim() || !form.description.trim()) {
      setError('Add a short title and describe what went wrong.')
      return
    }
    const confirmed = await confirm({
      title: 'Is this report truthful and legitimate?',
      warningLabel: 'WARNING',
      message: 'Bug reports are for real problems that stop the app from working correctly. They help the system team find the cause and fix it. Your written report, attached evidence, and relevant activity history will be available to the Super Admin for investigation. Do not send jokes, tests, unrelated complaints, spam, or made-up reports. Only continue if every detail is honest and useful.',
      confirmLabel: 'Send truthful report',
      cancelLabel: 'Review my report',
      confirmPhrase: 'TRUTHFUL',
      tone: 'danger',
      icon: 'alert',
    })
    if (!confirmed) return
    setBusy(true)
    setError('')
    setVideoUploadProgress(null)
    try {
      const trackingStartedAt = await ensureActivityTrackingStarted(profile)
      const reportId = createBugReportId()
      const uploadedImages = await Promise.all(
        screenshots.map((file) => uploadBugEvidence(profile.uid, reportId, file))
      )
      const uploadedVideo = video
        ? await uploadBugEvidence(profile.uid, reportId, video, setVideoUploadProgress)
        : null
      await flushActivityQueue()
      const activityThrough = Timestamp.now()
      await createBugReport({
        id: reportId,
        reporter: profile,
        organizationId: activeMembership?.organizationId ?? null,
        organizationName: activeMembership?.organizationName ?? null,
        title: form.title,
        description: form.description,
        steps: form.steps,
        category: form.category,
        severity: form.severity,
        route: form.route.trim() || originRoute,
        attachments: uploadedVideo ? [...uploadedImages, uploadedVideo] : uploadedImages,
        activityFrom: trackingStartedAt,
        activityThrough,
        userAgent: navigator.userAgent,
        viewport: `${window.innerWidth} × ${window.innerHeight}`,
      })
      await logActivity({
        actor: profile,
        action: 'Submitted bug report',
        targetType: 'bug_report',
        targetId: reportId,
        details: form.title.trim(),
        category: 'DATA_CHANGE',
      })
      setSubmittedId(reportId)
      setForm((current) => ({ ...current, title: '', description: '', steps: '', category: '', severity: '', route: '' }))
      setScreenshots([])
      setVideo(null)
      toast.success('Bug report sent with your activity history.')
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setBusy(false)
      setVideoUploadProgress(null)
    }
  }

  return (
    <div className="bug-report-page">
      <PageHeader title="Report a bug" subtitle="Tell the system team what happened and include the context they need to reproduce it." />

      {submittedId && (
        <div className="bug-report-success" role="status">
          <CheckCircle2 size={22} />
          <div>
            <strong>Report received</strong>
            <span>Reference {submittedId.slice(0, 8).toUpperCase()} · You can send another report below.</span>
          </div>
        </div>
      )}
      {error && <div className="alert alert-error">{error}</div>}

      <div className="bug-report-layout">
        <section className="bug-report-form" aria-labelledby="bug-details-title">
          <div className="bug-report-section-head">
            <span className="bug-report-section-icon"><Bug size={19} /></span>
            <div>
              <h2 id="bug-details-title">What went wrong?</h2>
              <p>Be specific about what you expected and what actually happened.</p>
            </div>
          </div>
          <Input
            label="Short title"
            name="bug-title"
            required
            maxLength={120}
            placeholder="Example: Save PDF does nothing"
            value={form.title}
            onChange={(event) => set('title', event.target.value)}
          />
          <div className="form-row">
            <Input
              label="What has a problem?"
              hint="For example: a button, feature, form, page, or screen."
              name="bug-category"
              maxLength={120}
              placeholder="Example: Save PDF button or QR scanner"
              value={form.category}
              onChange={(event) => set('category', event.target.value)}
            />
            <Input
              label="Impact"
              hint="Explain how the problem affects what you are trying to do."
              name="bug-severity"
              maxLength={160}
              placeholder="Example: I cannot finish attendance"
              value={form.severity}
              onChange={(event) => set('severity', event.target.value)}
            />
          </div>
          <Textarea
            label="What happened?"
            name="bug-description"
            required
            rows={5}
            maxLength={3000}
            placeholder="Describe the result, any message you saw, and what you expected instead."
            value={form.description}
            onChange={(event) => set('description', event.target.value)}
          />
          <Textarea
            label="Steps to reproduce the bug"
            name="bug-steps"
            rows={4}
            maxLength={2000}
            placeholder={'1. Open…\n2. Tap…\n3. See…'}
            value={form.steps}
            onChange={(event) => set('steps', event.target.value)}
          />
          <Input
            label="Page, area, or screen where it happened"
            name="bug-route"
            placeholder="Example: QR Pass screen or Save PDF section"
            value={form.route}
            onChange={(event) => set('route', event.target.value)}
          />

          <div className="bug-upload-block">
            <div className="row-between">
              <div>
                <div className="label">Evidence</div>
                <div className="field-hint">Up to {MAX_SCREENSHOTS} screenshots (10 MB each) and 1 video (500 MB).</div>
              </div>
              <div className="bug-upload-actions">
                <Button type="button" size="sm" variant="secondary" disabled={screenshots.length >= MAX_SCREENSHOTS || busy} onClick={() => screenshotRef.current?.click()}>
                  <ImagePlus size={16} /> Add screenshots
                </Button>
                <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => videoRef.current?.click()}>
                  <Video size={16} /> {video ? 'Replace video' : 'Add video'}
                </Button>
              </div>
            </div>
            <input
              ref={screenshotRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              multiple
              hidden
              onChange={(event) => addScreenshots(event.target.files)}
            />
            <input
              ref={videoRef}
              type="file"
              accept="video/mp4,video/webm,video/quicktime,video/x-m4v,video/x-msvideo,video/mpeg"
              hidden
              onChange={(event) => addVideo(event.target.files)}
            />
            {previews.length > 0 && (
              <div className="bug-screenshot-grid">
                {previews.map(({ file, url }, index) => (
                  <figure key={`${file.name}-${file.lastModified}`}>
                    <img src={url} alt={`Screenshot ${index + 1}: ${file.name}`} />
                    <figcaption>{file.name}</figcaption>
                    <button type="button" aria-label={`Remove ${file.name}`} onClick={() => setScreenshots((items) => items.filter((_, itemIndex) => itemIndex !== index))}>
                      <X size={14} />
                    </button>
                  </figure>
                ))}
              </div>
            )}
            {video && videoPreview && (
              <div className="bug-video-preview">
                <video src={videoPreview} controls preload="metadata" aria-label={`Video evidence: ${video.name}`} />
                <div>
                  <strong>{video.name}</strong>
                  <span>{(video.size / (1024 * 1024)).toFixed(1)} MB video</span>
                </div>
                <button type="button" aria-label={`Remove ${video.name}`} onClick={() => setVideo(null)}>
                  <X size={15} />
                </button>
              </div>
            )}
          </div>

          <Button type="button" variant="primary" size="lg" disabled={busy} onClick={() => void submit()}>
            <Bug size={17} /> {busy
              ? videoUploadProgress !== null && videoUploadProgress < 100
                ? `Uploading video… ${videoUploadProgress}%`
                : 'Sending report…'
              : 'Send bug report'}
          </Button>
        </section>

      </div>
    </div>
  )
}
