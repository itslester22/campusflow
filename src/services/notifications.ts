import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore'
import { db } from '../lib/firebase/client'
import type { AppNotification, NotificationType } from '../types'

const notificationsCol = collection(db, 'notifications')

export function observeMyNotifications(
  userId: string,
  cb: (items: AppNotification[]) => void,
  onError?: (e: Error) => void
) {
  const q = query(
    notificationsCol,
    where('userId', '==', userId),
    orderBy('createdAt', 'desc'),
    limit(50)
  )
  return onSnapshot(
    q,
    (snap) =>
      cb(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AppNotification, 'id'>) }))),
    (err) => onError?.(err)
  )
}

export async function createNotification(input: {
  userId: string
  type: NotificationType
  title: string
  message: string
  link?: string
  organizationId?: string | null
}) {
  await addDoc(notificationsCol, {
    ...input,
    read: false,
    createdAt: serverTimestamp(),
  })
}

export async function notifyUsers(
  userIds: string[],
  input: {
    type: NotificationType
    title: string
    message: string
    link?: string
    organizationId?: string | null
  }
) {
  if (userIds.length === 0) return
  const batch = writeBatch(db)
  for (const uid of userIds) {
    const ref = doc(notificationsCol)
    batch.set(ref, {
      ...input,
      userId: uid,
      read: false,
      createdAt: serverTimestamp(),
    })
  }
  await batch.commit()
}

export async function markRead(id: string, read = true) {
  await updateDoc(doc(db, 'notifications', id), { read })
}

export async function markAllRead(userId: string) {
  const q = query(notificationsCol, where('userId', '==', userId), where('read', '==', false))
  const snap = await getDocs(q)
  const batch = writeBatch(db)
  snap.docs.forEach((d) => batch.update(d.ref, { read: true }))
  await batch.commit()
}

export async function deleteNotification(id: string) {
  await deleteDoc(doc(db, 'notifications', id))
}
