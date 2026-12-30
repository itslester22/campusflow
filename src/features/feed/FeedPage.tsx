import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../providers/AuthProvider'
import { useToast } from '../../providers/ToastProvider'
import { useConfirm } from '../../providers/ConfirmProvider'
import { Button } from '../../components/ui/Button'
import { Input, Textarea, Select } from '../../components/ui/Input'
import { Modal } from '../../components/ui/Modal'
import { Spinner, EmptyState } from '../../components/ui/Spinner'
import { Badge } from '../../components/ui/Badge'
import { Avatar } from '../../components/ui/Avatar'
import { Menu } from '../../components/ui/Menu'
import { observePosts, observeUserPosts, createPost, createPostSubmission, updatePost, deletePost, toggleLike, listComments, addComment, updateComment, toggleCommentLike, deleteComment } from '../../services/posts'
import { listEventsForUser } from '../../services/events'
import { useUserDirectory } from '../../hooks/useUserDirectory'
import { currentIdentity } from '../../utils/userIdentity'
import { CalendarClock, CalendarPlus, Megaphone } from 'lucide-react'
import { uploadImage, optimizedUrl } from '../../services/storage'
import { logActivity } from '../../services/audit'
import { hasPermission, roleLabel } from '../../utils/permissions'
import { errorMessage, timeAgo, todayISO } from '../../utils/format'
import { ImagePlus, MessageCircle, MoreHorizontal, Pencil, Star, ThumbsUp, Trash2, Newspaper } from 'lucide-react'
import type { EventItem, Membership, Post, PostComment } from '../../types'

export function FeedPage() {
  const { memberships, isSuperAdmin, activeOrgId, firebaseUid, profile } = useAuth()
  const toast = useToast()
  const navigate = useNavigate()
  const confirm = useConfirm()

  const defaultScope: string = activeOrgId ?? 'all'
  const [scope, setScope] = useState<string>(defaultScope)

  useEffect(() => {
    setScope(defaultScope)
  }, [defaultScope])

  const orgOptions = useMemo(() => {
    const opts: { id: string; label: string }[] = [{ id: 'all', label: 'All my organizations' }]
    for (const m of memberships) {
      opts.push({ id: m.organizationId, label: m.organizationAcronym || m.organizationName || 'Organization' })
    }
    if (isSuperAdmin) opts.unshift({ id: 'global', label: 'Global (system)' })
    return opts
  }, [memberships, isSuperAdmin])

  const [posts, setPosts] = useState<Post[] | null>(null)
  const [postError, setPostError] = useState('')
  const [composerOpen, setComposerOpen] = useState(false)
  const [editing, setEditing] = useState<Post | null>(null)

  // Next upcoming event for the Home hero
  const [nextUp, setNextUp] = useState<EventItem | null>(null)
  useEffect(() => {
    listEventsForUser({
      organizationIds: memberships.map((m) => m.organizationId),
      isSuperAdmin,
    })
      .then((events) => {
        const today = todayISO()
        setNextUp(
          events
            .filter((e) => e.date >= today)
            .sort((a, b) => (a.date < b.date ? -1 : 1))[0] ?? null
        )
      })
      .catch(() => undefined)
  }, [memberships, isSuperAdmin])

  useEffect(() => {
    if (scope === 'all' && !isSuperAdmin) {
      return observeUserPosts(
        memberships.map((m) => m.organizationId),
        (list) => {
          setPosts(list)
          setPostError('')
        },
        (err) => setPostError(errorMessage(err))
      )
    }
    const orgFilter = scope === 'all' ? undefined : scope
    const unsub = observePosts(
      (list) => {
        setPosts(list)
        setPostError('')
      },
      (err) => setPostError(errorMessage(err)),
      orgFilter
    )
    return unsub
  }, [scope, isSuperAdmin, memberships])

  const authorDirectory = useUserDirectory((posts ?? []).map((post) => post.authorId))

  const authorIdentityFor = (post: Post) => currentIdentity(
    post.authorId === firebaseUid && profile ? profile : authorDirectory[post.authorId],
    { displayName: post.authorName, photoURL: post.authorPhotoURL },
  )

  const canPublishDirectlyInOrg = (organizationId: string) => {
    if (isSuperAdmin) return true
    const membership = memberships.find((item) => item.organizationId === organizationId)
    return !!membership && (
      membership.role === 'ADMIN' ||
      membership.role === 'MODERATOR' ||
      (membership.permissions ?? []).includes('createPost')
    )
  }
  const canEdit = (post: Post) =>
    isSuperAdmin ||
    hasPermission(memberships, false, post.organizationId, 'editPost') ||
    (post.authorId === firebaseUid && canPublishDirectlyInOrg(post.organizationId))
  const canDelete = (post: Post) =>
    isSuperAdmin ||
    post.authorId === firebaseUid ||
    hasPermission(memberships, false, post.organizationId, 'deletePost')

  const composer = (
    <PostComposer
      open={composerOpen}
      onClose={() => setComposerOpen(false)}
      editing={editing}
      organizations={memberships}
      defaultOrg={activeOrgId ?? memberships[0]?.organizationId ?? 'global'}
      isSuperAdmin={isSuperAdmin}
      onSaved={(result) => {
        setComposerOpen(false)
        setEditing(null)
        if (result === 'submitted') {
          toast.success('Post submitted for approval. An admin or moderator will review it.')
        } else {
          toast.success(result === 'published' ? 'Post published.' : 'Post updated.')
        }
      }}
    />
  )

  const openComposer = () => {
    if (!isSuperAdmin && memberships.length === 0) {
      toast.info('Join an organization before submitting a post.')
      return
    }
    setEditing(null)
    setComposerOpen(true)
  }

  const scopeSelect = (
    <select
      className="select"
      style={{ width: 'auto', minWidth: 190 }}
      value={scope}
      onChange={(e) => setScope(e.target.value)}
      aria-label="Filter feed by organization"
    >
      {orgOptions.map((option) => (
        <option key={option.id} value={option.id}>
          {option.id === 'all' ? option.label : `${option.label} posts`}
        </option>
      ))}
    </select>
  )

  // ------- Community presentation: Facebook-style feed -------
  const daysUntil = nextUp
    ? Math.max(0, Math.round((new Date(nextUp.date + 'T00:00:00').getTime() - new Date(todayISO() + 'T00:00:00').getTime()) / 86400000))
    : null
  const [ny, nm, nd] = nextUp ? nextUp.date.split('-').map(Number) : [0, 0, 0]
  const nextDate = ny ? new Date(ny, nm - 1, nd) : null

  const canCreateEvent =
    isSuperAdmin ||
    (activeOrgId
      ? hasPermission(memberships, false, activeOrgId, 'createEvent')
      : false)
  const canCreateAnnouncement =
    isSuperAdmin ||
    (activeOrgId
      ? hasPermission(memberships, false, activeOrgId, 'createAnnouncement')
      : false)

  return (
    <div>
      {postError && <div className="alert alert-error">{postError}</div>}
      {composer}

      {nextUp && (
        <a
          href={`/events/${nextUp.id}`}
          className="next-up"
          style={{ textDecoration: 'none' }}
        >
          <span className="list-row-icon green" aria-hidden>
            <CalendarClock size={19} />
          </span>
          <span style={{ minWidth: 0 }}>
            <span className="next-up-label" style={{ display: 'block' }}>
              {daysUntil === 0 ? 'Happening today' : 'Next up'}
            </span>
            <span className="next-up-title" style={{ display: 'block' }}>{nextUp.title}</span>
            <span className="next-up-sub" style={{ display: 'block' }}>
              {nextDate ? nextDate.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' }) : ''}
              {nextUp.startTime ? ` · ${formatTime12hSafe(nextUp.startTime)}` : ''}
              {nextUp.location ? ` · ${nextUp.location}` : ''}
            </span>
          </span>
          <span className="when">
            <span className="big" style={{ display: 'block' }}>{daysUntil === 0 ? 'Now' : `${daysUntil}d`}</span>
            <span className="small">{daysUntil === 0 ? 'today' : 'to go'}</span>
          </span>
        </a>
      )}

      {(memberships.length > 1 || isSuperAdmin) && (
        <div className="row mb-16" style={{ justifyContent: 'center' }}>
          {scopeSelect}
        </div>
      )}

      <div className="post-composer" style={{ display: 'block' }}>
        <button
          onClick={openComposer}
          style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', background: 'none', border: 'none', cursor: 'pointer', padding: 0, fontFamily: 'inherit' }}
          aria-label="Create a post"
        >
          <Avatar name={profile?.displayName} src={profile?.photoURL} size={40} />
          <span className="composer-trigger">Share something with your organization…</span>
        </button>
        <div className="composer-quick">
          <button
            onClick={openComposer}
          >
            <ImagePlus size={17} /> Photo
          </button>
          {canCreateEvent && (
            <button className="composer-quick-event" onClick={() => navigate(isSuperAdmin ? '/events' : '/manage/events')}>
              <CalendarPlus size={17} /> Event
            </button>
          )}
          {canCreateAnnouncement && (
            <button className="composer-quick-announcement" onClick={() => navigate(isSuperAdmin ? '/announcements' : '/manage/announcements')}>
              <Megaphone size={17} /> Announcement
            </button>
          )}
        </div>
      </div>

      {posts === null ? (
        <Spinner label="Loading feed…" />
      ) : posts.length === 0 ? (
        <EmptyState
          icon={Newspaper}
          title="No posts yet"
          subtitle="When your organizations share posts, they will show up here."
        />
      ) : (
        posts.map((post) => (
          <PostCard
            key={post.id}
            post={post}
            authorIdentity={authorIdentityFor(post)}
            memberships={memberships}
            isSuperAdmin={isSuperAdmin}
            canEdit={canEdit(post)}
            canDelete={canDelete(post)}
            onEdit={() => { setEditing(post); setComposerOpen(true) }}
            onDelete={async () => {
              const ok = await confirm({
                title: 'Delete post?',
                message: `“${post.title || post.content.slice(0, 60)}” will be permanently removed.`,
                confirmLabel: 'Delete post',
              })
              if (!ok) return
              try {
                await deletePost(post.id)
                toast.success('Post deleted.')
              } catch (err) {
                toast.error(errorMessage(err))
              }
            }}
          />
        ))
      )}
    </div>
  )
}

function formatTime12hSafe(time?: string | null): string {
  if (!time) return ''
  const [h, m] = time.split(':').map(Number)
  if (Number.isNaN(h)) return time
  const period = h >= 12 ? 'PM' : 'AM'
  const hour = h % 12 === 0 ? 12 : h % 12
  return `${hour}:${String(m ?? 0).padStart(2, '0')} ${period}`
}

// ---------- Composer ----------

function PostComposer({
  open,
  onClose,
  editing,
  organizations,
  defaultOrg,
  isSuperAdmin,
  onSaved,
}: {
  open: boolean
  onClose: () => void
  editing: Post | null
  organizations: Membership[]
  defaultOrg: string
  isSuperAdmin: boolean
  onSaved: (result: 'published' | 'submitted' | 'updated') => void
}) {
  const { profile } = useAuth()
  const [organizationId, setOrganizationId] = useState(defaultOrg)
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [imageFile, setImageFile] = useState<File | null>(null)
  const [featured, setFeatured] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (open) {
      setOrganizationId(editing ? editing.organizationId : defaultOrg)
      setTitle(editing?.title ?? '')
      setContent(editing?.content ?? '')
      setFeatured(editing?.featured ?? false)
      setImageFile(null)
      setError('')
    }
  }, [open, editing, defaultOrg])

  if (!profile) return null

  const postableOrgs = organizations
  const selectedMembership = organizations.find((item) => item.organizationId === organizationId)
  const canPublishDirectly =
    isSuperAdmin ||
    selectedMembership?.role === 'ADMIN' ||
    selectedMembership?.role === 'MODERATOR' ||
    (selectedMembership?.permissions ?? []).includes('createPost')

  const handleSave = async () => {
    if (!content.trim()) {
      setError('Post content is required.')
      return
    }
    setBusy(true)
    setError('')
    try {
      let imageURL: string | null | undefined = editing?.imageURL ?? null
      if (imageFile) {
        imageURL = await uploadImage(`posts/${organizationId}/${Date.now()}-${imageFile.name}`, imageFile)
      }
      if (editing) {
        await updatePost(editing.id, {
          title,
          content,
          ...(canPublishDirectly ? { featured } : {}),
          ...(imageFile ? { imageURL } : {}),
        })
        await logActivity({ actor: profile, action: 'Updated post', targetType: 'post', targetId: editing.id, organizationId: editing.organizationId })
        onSaved('updated')
      } else {
        const m = organizations.find((x) => x.organizationId === organizationId)
        if (organizationId !== 'global' && !m) {
          throw new Error('Choose one of your organizations before submitting.')
        }
        if (canPublishDirectly) {
          const postId = await createPost({
            organizationId,
            author: profile,
            authorPosition: m ? roleLabel(m.role, m.officerPosition) : null,
            title,
            content,
            imageURL: imageURL ?? null,
            featured,
          })
          await logActivity({ actor: profile, action: 'Created post', targetType: 'post', targetId: postId, organizationId })
          onSaved('published')
        } else {
          const submissionId = await createPostSubmission({
            organizationId,
            author: profile,
            authorPosition: m ? roleLabel(m.role, m.officerPosition) : 'Member',
            title,
            content,
            imageURL: imageURL ?? null,
          })
          await logActivity({ actor: profile, action: 'Submitted post for approval', targetType: 'post_submission', targetId: submissionId, organizationId })
          onSaved('submitted')
        }
      }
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
      title={editing ? 'Edit post' : 'Create post'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" onClick={handleSave} disabled={busy}>
            {busy ? 'Saving…' : editing ? 'Save changes' : canPublishDirectly ? 'Publish post' : 'Submit for approval'}
          </Button>
        </>
      }
    >
      {error && <div className="alert alert-error">{error}</div>}
      {!editing && (
        <Select
          label="Post to"
          name="post-org"
          value={organizationId}
          onChange={(e) => setOrganizationId(e.target.value)}
        >
          {isSuperAdmin && <option value="global">Global (system-wide)</option>}
          {postableOrgs.map((m) => (
            <option key={m.id} value={m.organizationId}>
              {m.organizationAcronym || m.organizationName}
            </option>
          ))}
        </Select>
      )}
      <Input
        label="Title (optional)"
        name="post-title"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="Give your post a title"
      />
      <Textarea
        label="Content"
        name="post-content"
        required
        value={content}
        onChange={(e) => setContent(e.target.value)}
        placeholder="Share news, updates, or information with your organization…"
        style={{ minHeight: 130 }}
      />
      <div className="field">
        <label className="label">Image (optional)</label>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="input"
          onChange={(e) => setImageFile(e.target.files?.[0] ?? null)}
        />
        {editing?.imageURL && !imageFile && (
          <div className="field-hint">Current image will be kept unless you upload a new one.</div>
        )}
      </div>
      {canPublishDirectly && (
        <label className="perm-item" style={{ marginBottom: 6 }}>
          <input type="checkbox" checked={featured} onChange={(e) => setFeatured(e.target.checked)} />
          Feature this post (pinned to the top)
        </label>
      )}
    </Modal>
  )
}

// ---------- Post card ----------

function PostCard({
  post,
  authorIdentity,
  isSuperAdmin,
  canEdit,
  canDelete,
  onEdit,
  onDelete,
}: {
  post: Post
  authorIdentity: ReturnType<typeof currentIdentity>
  memberships: Membership[]
  isSuperAdmin: boolean
  canEdit: boolean
  canDelete: boolean
  onEdit: () => void
  onDelete: () => void
}) {
  const { firebaseUid, profile, memberships } = useAuth()
  const toast = useToast()
  const confirm = useConfirm()
  const [liked, setLiked] = useState(post.likedBy?.includes(firebaseUid ?? '') ?? false)
  const [likeCount, setLikeCount] = useState(post.likeCount ?? 0)
  const [comments, setComments] = useState<PostComment[] | null>(null)
  const [showComments, setShowComments] = useState(false)
  const [commentText, setCommentText] = useState('')
  const [commentBusy, setCommentBusy] = useState(false)
  const [commentActionBusy, setCommentActionBusy] = useState<string | null>(null)
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null)
  const [editingCommentText, setEditingCommentText] = useState('')
  const [menuOpen, setMenuOpen] = useState(false)
  const menuBtnRef = useRef<HTMLButtonElement>(null)

  const orgName = memberships.find((m) => m.organizationId === post.organizationId)?.organizationAcronym
    ?? (post.organizationId === 'global' ? 'System' : null)

  const loadComments = async () => {
    try {
      setComments(await listComments(post.id))
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }

  const commentDirectory = useUserDirectory((comments ?? []).map((comment) => comment.authorId))

  const commentIdentityFor = (comment: PostComment) => currentIdentity(
    comment.authorId === firebaseUid && profile ? profile : commentDirectory[comment.authorId],
    { displayName: comment.authorName, photoURL: comment.authorPhotoURL },
  )

  const handleLike = async () => {
    if (!firebaseUid) return
    const nextLiked = !liked
    setLiked(nextLiked)
    setLikeCount((c) => Math.max(0, c + (nextLiked ? 1 : -1)))
    try {
      await toggleLike(post, firebaseUid)
    } catch (err) {
      setLiked(!nextLiked)
      setLikeCount((c) => Math.max(0, c + (nextLiked ? -1 : 1)))
      toast.error(errorMessage(err))
    }
  }

  const handleComment = async () => {
    if (!commentText.trim() || !profile) return
    setCommentBusy(true)
    try {
      await addComment(post.id, profile, commentText.trim())
      setCommentText('')
      await loadComments()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setCommentBusy(false)
    }
  }

  const handleDeleteComment = async (c: PostComment) => {
    const ok = await confirm({
      title: 'Delete comment?',
      message: 'The comment will be permanently removed.',
      confirmLabel: 'Delete comment',
    })
    if (!ok) return
    try {
      await deleteComment(post.id, c)
      await loadComments()
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }

  const handleCommentLike = async (comment: PostComment) => {
    if (!firebaseUid || commentActionBusy === comment.id) return
    const wasLiked = comment.likedBy?.includes(firebaseUid) ?? false
    const nextLikedBy = wasLiked
      ? (comment.likedBy ?? []).filter((id) => id !== firebaseUid)
      : [...(comment.likedBy ?? []), firebaseUid]
    const nextLikeCount = Math.max(0, (comment.likeCount ?? 0) + (wasLiked ? -1 : 1))

    setCommentActionBusy(comment.id)
    setComments((current) => current?.map((item) => (
      item.id === comment.id
        ? { ...item, likedBy: nextLikedBy, likeCount: nextLikeCount }
        : item
    )) ?? null)

    try {
      await toggleCommentLike(post.id, comment, firebaseUid)
    } catch (err) {
      setComments((current) => current?.map((item) => (
        item.id === comment.id
          ? { ...item, likedBy: comment.likedBy ?? [], likeCount: comment.likeCount ?? 0 }
          : item
      )) ?? null)
      toast.error(errorMessage(err))
    } finally {
      setCommentActionBusy(null)
    }
  }

  const beginCommentEdit = (comment: PostComment) => {
    setEditingCommentId(comment.id)
    setEditingCommentText(comment.content)
  }

  const cancelCommentEdit = () => {
    setEditingCommentId(null)
    setEditingCommentText('')
  }

  const handleCommentEdit = async (comment: PostComment) => {
    const content = editingCommentText.trim()
    if (!content || comment.authorId !== firebaseUid || commentActionBusy === comment.id) return
    setCommentActionBusy(comment.id)
    try {
      await updateComment(post.id, comment.id, content)
      cancelCommentEdit()
      await loadComments()
      toast.success('Comment updated.')
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setCommentActionBusy(null)
    }
  }

  const canModerateComments =
    isSuperAdmin ||
    (post.organizationId !== 'global' &&
      hasPermission(memberships, false, post.organizationId, 'moderatePosts'))
  const commentCount = post.commentCount ?? 0

  return (
    <article className={`post-card ${post.featured ? 'post-featured' : ''}`}>
      <div className="post-header">
        <Avatar name={authorIdentity.displayName} src={authorIdentity.photoURL} size={40} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="row wrap" style={{ gap: 6 }}>
            <span className="post-author-name">{authorIdentity.displayName}</span>
            {orgName && <Badge color="green">{orgName}</Badge>}
            {post.featured && (
              <Badge color="green">
                <Star size={11} aria-hidden /> Featured
              </Badge>
            )}
          </div>
          <div className="post-author-meta">
            {post.authorPosition ? `${post.authorPosition} · ` : ''}
            {timeAgo(post.createdAt)}
          </div>
        </div>
        {(canEdit || canDelete) && (
          <>
            <button
              ref={menuBtnRef}
              className="icon-btn post-menu-btn"
              onClick={() => setMenuOpen((o) => !o)}
              aria-label="Post options"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
            >
              <MoreHorizontal size={20} />
            </button>
            <Menu
              open={menuOpen}
              onClose={() => setMenuOpen(false)}
              anchor={menuBtnRef.current}
              align="right"
              items={[
                ...(canEdit
                  ? [
                      {
                        label: 'Edit post',
                        icon: <Pencil size={16} />,
                        onSelect: onEdit,
                      } as const,
                    ]
                  : []),
                ...(canDelete
                  ? [
                      {
                        label: 'Delete post',
                        danger: true,
                        icon: <Trash2 size={16} />,
                        onSelect: onDelete,
                      } as const,
                    ]
                  : []),
              ]}
            />
          </>
        )}
      </div>

      <div className="post-body">
        {post.title && <h3 className="post-title">{post.title}</h3>}
        <div className="post-content">{post.content}</div>
      </div>

      {post.imageURL && (
        <div className="post-media">
          <img src={optimizedUrl(post.imageURL, 'w_1000') ?? post.imageURL} alt="Post attachment" loading="lazy" />
        </div>
      )}

      <div className="post-counts" aria-live="polite">
        <span className={`post-like-count${likeCount === 0 ? ' is-placeholder' : ''}`}>
          <span className="like-badge" aria-hidden>
            <ThumbsUp size={11} />
          </span>
          <span>{likeCount}</span>
        </span>
        <span className={`post-comment-count${commentCount === 0 ? ' is-placeholder' : ''}`}>
          {commentCount} comment{commentCount === 1 ? '' : 's'}
        </span>
      </div>

      <div className="post-actions">
        <button className={`post-action ${liked ? 'liked' : ''}`} onClick={handleLike} aria-pressed={liked}>
          <ThumbsUp size={17} /> Like
        </button>
        <button
          className="post-action"
          onClick={() => {
            setShowComments((s) => !s)
            if (!showComments && comments === null) loadComments()
          }}
          aria-expanded={showComments}
        >
          <MessageCircle size={17} /> Comment
        </button>
      </div>

      {showComments && (
        <div className="comments">
          {comments === null ? (
            <Spinner label="Loading comments…" />
          ) : (
            comments.map((c) => {
              const commentIdentity = commentIdentityFor(c)
              return (
              <div key={c.id} className="comment-item">
                <Avatar name={commentIdentity.displayName} src={commentIdentity.photoURL} size={30} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  {editingCommentId === c.id ? (
                    <div className="comment-edit">
                      <label className="sr-only" htmlFor={`comment-edit-${c.id}`}>Edit comment</label>
                      <textarea
                        id={`comment-edit-${c.id}`}
                        className="textarea comment-edit-input"
                        rows={2}
                        value={editingCommentText}
                        onChange={(event) => setEditingCommentText(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Escape') cancelCommentEdit()
                          if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') void handleCommentEdit(c)
                        }}
                        autoFocus
                      />
                      <div className="comment-edit-actions">
                        <button type="button" className="comment-action" onClick={cancelCommentEdit}>Cancel</button>
                        <button
                          type="button"
                          className="comment-action primary"
                          disabled={!editingCommentText.trim() || commentActionBusy === c.id}
                          onClick={() => void handleCommentEdit(c)}
                        >
                          Save
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="comment-bubble">
                      <div className="comment-author">{commentIdentity.displayName}</div>
                      <div className="comment-content">{c.content}</div>
                    </div>
                  )}
                  <div className="comment-meta">
                    <span>{timeAgo(c.createdAt)}{c.updatedAt ? ' · edited' : ''}</span>
                    <button
                      type="button"
                      className={`comment-action comment-like-action${c.likedBy?.includes(firebaseUid ?? '') ? ' liked' : ''}`}
                      aria-pressed={c.likedBy?.includes(firebaseUid ?? '') ?? false}
                      disabled={commentActionBusy === c.id}
                      onClick={() => void handleCommentLike(c)}
                    >
                      Like{(c.likeCount ?? 0) > 0 ? ` · ${c.likeCount}` : ''}
                    </button>
                    {c.authorId === firebaseUid && editingCommentId !== c.id && (
                      <button type="button" className="comment-action" onClick={() => beginCommentEdit(c)}>Edit</button>
                    )}
                    {(isSuperAdmin || c.authorId === firebaseUid || canModerateComments) && editingCommentId !== c.id && (
                      <button type="button" className="comment-action danger" onClick={() => void handleDeleteComment(c)}>Delete</button>
                    )}
                  </div>
                </div>
              </div>
              )
            })
          )}
          <div className="comment-form">
            <Avatar name={profile?.displayName} src={profile?.photoURL} size={30} />
            <input
              className="input"
              placeholder="Write a comment…"
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  handleComment()
                }
              }}
              aria-label="Write a comment"
            />
            <Button variant="primary" size="sm" onClick={handleComment} disabled={commentBusy || !commentText.trim()}>
              Send
            </Button>
          </div>
        </div>
      )}
    </article>
  )
}
