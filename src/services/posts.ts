import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore'
import { db } from '../lib/firebase/client'
import type { Post, PostComment, PostSubmission, UserProfile } from '../types'

const postsCol = collection(db, 'posts')
const postSubmissionsCol = collection(db, 'postSubmissions')

export function observePosts(
  cb: (posts: Post[]) => void,
  onError?: (e: Error) => void,
  organizationId?: string | 'all'
) {
  let q
  if (organizationId && organizationId !== 'all') {
    q = query(
      postsCol,
      where('organizationId', '==', organizationId),
      orderBy('createdAt', 'desc'),
      limit(50)
    )
  } else {
    q = query(postsCol, orderBy('createdAt', 'desc'), limit(50))
  }
  return onSnapshot(
    q,
    (snap) => cb(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Post, 'id'>) }))),
    (err) => onError?.(err)
  )
}

/**
 * Merged live feed for a set of organizations + global posts.
 * Rules only allow org-scoped queries for members, so we run one
 * listener per scope and merge the results client-side.
 */
export function observeUserPosts(
  organizationIds: string[],
  cb: (posts: Post[]) => void,
  onError?: (e: Error) => void
) {
  const scopes = [...new Set(['global', ...organizationIds])]
  const merged = new Map<string, Post>()
  const emit = () => {
    const list = [...merged.values()].sort(
      (a, b) => (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0)
    )
    cb(list.slice(0, 60))
  }
  const unsubs = scopes.map((orgId) => {
    const q = query(postsCol, where('organizationId', '==', orgId), orderBy('createdAt', 'desc'), limit(30))
    return onSnapshot(
      q,
      (snap) => {
        const fresh = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Post, 'id'>) }))
        for (const p of fresh) merged.set(p.id, p)
        // drop posts no longer in this scope's window
        if (fresh.length < 30) {
          for (const [id, p] of merged) {
            if (p.organizationId === orgId && !fresh.some((f) => f.id === id)) merged.delete(id)
          }
        }
        emit()
      },
      (err) => onError?.(err)
    )
  })
  return () => unsubs.forEach((u) => u())
}

export async function createPost(input: {
  organizationId: string
  collegeId?: string | null
  author: UserProfile
  authorPosition?: string | null
  title?: string
  content: string
  imageURL?: string | null
  featured?: boolean
}): Promise<string> {
  const ref = await addDoc(postsCol, {
    organizationId: input.organizationId,
    collegeId: input.collegeId ?? null,
    authorId: input.author.uid,
    authorName: input.author.displayName,
    authorPhotoURL: input.author.photoURL ?? null,
    authorPosition: input.authorPosition ?? null,
    title: input.title ?? '',
    content: input.content,
    imageURL: input.imageURL ?? null,
    featured: input.featured ?? false,
    likeCount: 0,
    likedBy: [],
    commentCount: 0,
    createdAt: serverTimestamp(),
    updatedAt: null,
  })
  return ref.id
}

export async function createPostSubmission(input: {
  organizationId: string
  author: UserProfile
  authorPosition?: string | null
  title?: string
  content: string
  imageURL?: string | null
}): Promise<string> {
  const ref = await addDoc(postSubmissionsCol, {
    organizationId: input.organizationId,
    authorId: input.author.uid,
    authorName: input.author.displayName,
    authorPhotoURL: input.author.photoURL ?? null,
    authorPosition: input.authorPosition ?? 'Member',
    title: input.title ?? '',
    content: input.content,
    imageURL: input.imageURL ?? null,
    status: 'PENDING',
    createdAt: serverTimestamp(),
    updatedAt: null,
    reviewedAt: null,
    reviewedBy: null,
    reviewedByName: null,
    reviewNote: null,
    publishedPostId: null,
  })
  return ref.id
}

export function observePendingPostSubmissions(
  organizationId: string,
  cb: (submissions: PostSubmission[]) => void,
  onError?: (e: Error) => void
) {
  const q = query(postSubmissionsCol, where('organizationId', '==', organizationId), limit(100))
  return onSnapshot(
    q,
    (snap) => {
      const submissions = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<PostSubmission, 'id'>) }))
        .filter((submission) => submission.status === 'PENDING')
        .sort((a, b) => (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0))
      cb(submissions)
    },
    (err) => onError?.(err)
  )
}

export async function approvePostSubmission(
  submission: PostSubmission,
  reviewer: UserProfile
): Promise<string> {
  const submissionRef = doc(db, 'postSubmissions', submission.id)
  const postRef = doc(postsCol)
  await runTransaction(db, async (transaction) => {
    const currentSnap = await transaction.get(submissionRef)
    if (!currentSnap.exists() || currentSnap.data().status !== 'PENDING') {
      throw new Error('This submission has already been reviewed.')
    }
    const current = currentSnap.data() as Omit<PostSubmission, 'id'>
    transaction.set(postRef, {
      organizationId: current.organizationId,
      collegeId: null,
      authorId: current.authorId,
      authorName: current.authorName,
      authorPhotoURL: current.authorPhotoURL ?? null,
      authorPosition: current.authorPosition ?? 'Member',
      title: current.title ?? '',
      content: current.content,
      imageURL: current.imageURL ?? null,
      featured: false,
      likeCount: 0,
      likedBy: [],
      commentCount: 0,
      sourceSubmissionId: submission.id,
      approvedBy: reviewer.uid,
      approvedByName: reviewer.displayName,
      createdAt: serverTimestamp(),
      updatedAt: null,
    })
    transaction.update(submissionRef, {
      status: 'APPROVED',
      publishedPostId: postRef.id,
      reviewedBy: reviewer.uid,
      reviewedByName: reviewer.displayName,
      reviewedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  })
  return postRef.id
}

export async function rejectPostSubmission(
  submission: PostSubmission,
  reviewer: UserProfile,
  reviewNote = ''
): Promise<void> {
  await runTransaction(db, async (transaction) => {
    const submissionRef = doc(db, 'postSubmissions', submission.id)
    const currentSnap = await transaction.get(submissionRef)
    if (!currentSnap.exists() || currentSnap.data().status !== 'PENDING') {
      throw new Error('This submission has already been reviewed.')
    }
    transaction.update(submissionRef, {
      status: 'REJECTED',
      reviewNote: reviewNote.trim() || null,
      reviewedBy: reviewer.uid,
      reviewedByName: reviewer.displayName,
      reviewedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  })
}

export async function updatePost(id: string, data: Partial<Post>) {
  await updateDoc(doc(db, 'posts', id), { ...data, updatedAt: serverTimestamp() })
}

export async function deletePost(id: string) {
  await deleteDoc(doc(db, 'posts', id))
}

export async function toggleLike(post: Post, uid: string) {
  const liked = post.likedBy?.includes(uid)
  await updateDoc(doc(db, 'posts', post.id), {
    likedBy: liked ? post.likedBy.filter((x) => x !== uid) : [...(post.likedBy ?? []), uid],
    likeCount: liked ? increment(-1) : increment(1),
  })
}

// ---------- Comments ----------
export async function listComments(postId: string): Promise<PostComment[]> {
  const snap = await getDocs(
    query(collection(db, 'posts', postId, 'comments'), orderBy('createdAt', 'asc'))
  )
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PostComment, 'id'>) }))
}

export async function addComment(
  postId: string,
  author: UserProfile,
  content: string
) {
  const commentRef = doc(collection(db, 'posts', postId, 'comments'))
  const batch = writeBatch(db)
  batch.set(commentRef, {
    authorId: author.uid,
    authorName: author.displayName,
    authorPhotoURL: author.photoURL ?? null,
    content,
    likeCount: 0,
    likedBy: [],
    createdAt: serverTimestamp(),
  })
  batch.update(doc(db, 'posts', postId), { commentCount: increment(1) })
  await batch.commit()
}

export async function updateComment(postId: string, commentId: string, content: string) {
  await updateDoc(doc(db, 'posts', postId, 'comments', commentId), {
    content,
    updatedAt: serverTimestamp(),
  })
}

export async function toggleCommentLike(postId: string, comment: PostComment, uid: string) {
  const likedBy = comment.likedBy ?? []
  const liked = likedBy.includes(uid)
  await updateDoc(doc(db, 'posts', postId, 'comments', comment.id), {
    likedBy: liked ? likedBy.filter((id) => id !== uid) : [...likedBy, uid],
    likeCount: increment(liked ? -1 : 1),
  })
}

export async function deleteComment(postId: string, comment: PostComment) {
  const batch = writeBatch(db)
  batch.delete(doc(db, 'posts', postId, 'comments', comment.id))
  batch.update(doc(db, 'posts', postId), { commentCount: increment(-1) })
  await batch.commit()
}

export async function getPost(id: string): Promise<Post | null> {
  const snap = await getDoc(doc(db, 'posts', id))
  return snap.exists() ? { id: snap.id, ...(snap.data() as Omit<Post, 'id'>) } : null
}
