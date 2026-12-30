import { useEffect, useState } from 'react'
import { Check, CheckCircle2, Clock3, ShieldCheck, X } from 'lucide-react'
import { useAuth } from '../../providers/AuthProvider'
import { useToast } from '../../providers/ToastProvider'
import { useConfirm } from '../../providers/ConfirmProvider'
import { Avatar } from '../../components/ui/Avatar'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { Card, PageHeader } from '../../components/ui/Card'
import { EmptyState, Spinner } from '../../components/ui/Spinner'
import {
  approvePostSubmission,
  observePendingPostSubmissions,
  rejectPostSubmission,
} from '../../services/posts'
import { createNotification } from '../../services/notifications'
import { logActivity } from '../../services/audit'
import { optimizedUrl } from '../../services/storage'
import { errorMessage, timeAgo } from '../../utils/format'
import { useUserDirectory } from '../../hooks/useUserDirectory'
import { currentIdentity } from '../../utils/userIdentity'
import type { PostSubmission } from '../../types'

export function PostApprovalsPage() {
  const { profile, memberships, isSuperAdmin, activeOrgId } = useAuth()
  const toast = useToast()
  const confirm = useConfirm()
  const membership = memberships.find((item) => item.organizationId === activeOrgId) ?? memberships[0]
  const organizationId = membership?.organizationId ?? null
  const canModerate =
    isSuperAdmin ||
    membership?.role === 'ADMIN' ||
    membership?.role === 'MODERATOR' ||
    (membership?.permissions ?? []).includes('moderatePosts')
  const [submissions, setSubmissions] = useState<PostSubmission[] | null>(null)
  const [error, setError] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)
  const authorDirectory = useUserDirectory((submissions ?? []).map((submission) => submission.authorId))

  useEffect(() => {
    if (!organizationId || !canModerate) {
      setSubmissions([])
      return
    }
    setSubmissions(null)
    return observePendingPostSubmissions(
      organizationId,
      (items) => {
        setSubmissions(items)
        setError('')
      },
      (err) => {
        setSubmissions([])
        setError(errorMessage(err))
      }
    )
  }, [organizationId, canModerate])

  const notifyAuthor = async (submission: PostSubmission, approved: boolean) => {
    if (!profile || submission.authorId === profile.uid) return
    await createNotification({
      userId: submission.authorId,
      type: 'ORG',
      title: approved ? 'Your post was approved' : 'Your post was not approved',
      message: approved
        ? 'Your post is now visible in the organization feed.'
        : 'An organization moderator reviewed your post submission.',
      link: '/feed',
      organizationId: submission.organizationId,
    }).catch(() => undefined)
  }

  const handleApprove = async (submission: PostSubmission) => {
    if (!profile) return
    setBusyId(submission.id)
    try {
      const postId = await approvePostSubmission(submission, profile)
      await logActivity({
        actor: profile,
        action: 'Approved member post',
        targetType: 'post',
        targetId: postId,
        organizationId: submission.organizationId,
      })
      await notifyAuthor(submission, true)
      toast.success('Post approved and published to the feed.')
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusyId(null)
    }
  }

  const handleReject = async (submission: PostSubmission) => {
    if (!profile) return
    const ok = await confirm({
      title: 'Reject this post?',
      message: 'The submission will not be published. The member will be notified.',
      confirmLabel: 'Reject post',
    })
    if (!ok) return
    setBusyId(submission.id)
    try {
      await rejectPostSubmission(submission, profile)
      await logActivity({
        actor: profile,
        action: 'Rejected member post',
        targetType: 'post_submission',
        targetId: submission.id,
        organizationId: submission.organizationId,
      })
      await notifyAuthor(submission, false)
      toast.info('Post rejected and removed from the approval queue.')
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div>
      <PageHeader
        title="Post approvals"
        subtitle="Review posts submitted by organization members before they appear in the feed."
        actions={submissions && submissions.length > 0 ? <Badge color="yellow">{submissions.length} pending</Badge> : undefined}
      />

      {!canModerate ? (
        <EmptyState
          icon={ShieldCheck}
          title="Moderator access required"
          subtitle="Only organization admins and moderators can review member posts."
        />
      ) : error ? (
        <div className="alert alert-error">{error}</div>
      ) : submissions === null ? (
        <Spinner label="Loading post submissions…" />
      ) : submissions.length === 0 ? (
        <EmptyState
          icon={CheckCircle2}
          title="No posts waiting for approval"
          subtitle="New member submissions will appear here."
        />
      ) : (
        <div className="post-approval-list">
          {submissions.map((submission) => {
            const busy = busyId === submission.id
            const author = currentIdentity(authorDirectory[submission.authorId], {
              displayName: submission.authorName,
              photoURL: submission.authorPhotoURL,
            })
            return (
              <Card key={submission.id} className="post-approval-card">
                <div className="row-between post-approval-header">
                  <div className="row" style={{ minWidth: 0 }}>
                    <Avatar name={author.displayName} src={author.photoURL} size={42} />
                    <div style={{ minWidth: 0 }}>
                      <div className="post-approval-author">{author.displayName}</div>
                      <div className="text-tertiary text-sm">
                        {submission.authorPosition || 'Member'} · {timeAgo(submission.createdAt)}
                      </div>
                    </div>
                  </div>
                  <Badge color="yellow"><Clock3 size={12} /> Pending</Badge>
                </div>

                {submission.title && <h2 className="post-approval-title">{submission.title}</h2>}
                <p className="post-approval-content">{submission.content}</p>
                {submission.imageURL && (
                  <img
                    className="post-approval-media"
                    src={optimizedUrl(submission.imageURL, 'w_1200,c_limit') ?? submission.imageURL}
                    alt="Submitted post attachment"
                  />
                )}

                <div className="post-approval-actions">
                  <Button variant="secondary" onClick={() => void handleReject(submission)} disabled={busy}>
                    <X size={16} /> Reject
                  </Button>
                  <Button variant="primary" onClick={() => void handleApprove(submission)} disabled={busy}>
                    <Check size={16} /> {busy ? 'Reviewing…' : 'Approve & publish'}
                  </Button>
                </div>
              </Card>
            )
          })}
        </div>
      )}
    </div>
  )
}
