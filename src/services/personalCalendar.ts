import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore'
import { db } from '../lib/firebase/client'
import type { PersonalCalendarItem, PersonalCalendarItemKind } from '../types'

const personalCalendarCol = collection(db, 'personalCalendarItems')

export interface PersonalCalendarInput {
  kind: PersonalCalendarItemKind
  title: string
  date: string
  allDay: boolean
  startTime: string
  endTime: string
  location: string
  notes: string
}

function compareItems(a: PersonalCalendarItem, b: PersonalCalendarItem) {
  return (
    a.date.localeCompare(b.date) ||
    a.startTime.localeCompare(b.startTime) ||
    a.title.localeCompare(b.title)
  )
}

export function observePersonalCalendarItems(
  ownerId: string,
  onData: (items: PersonalCalendarItem[]) => void,
  onError?: (error: Error) => void
) {
  const ownerQuery = query(personalCalendarCol, where('ownerId', '==', ownerId))
  return onSnapshot(
    ownerQuery,
    (snapshot) => {
      const items = snapshot.docs.map((item) => ({
        id: item.id,
        ...(item.data() as Omit<PersonalCalendarItem, 'id'>),
      }))
      onData(items.sort(compareItems))
    },
    (error) => onError?.(error)
  )
}

export async function createPersonalCalendarItem(ownerId: string, input: PersonalCalendarInput) {
  const reference = await addDoc(personalCalendarCol, {
    ...input,
    ownerId,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  })
  return reference.id
}

export async function updatePersonalCalendarItem(id: string, input: PersonalCalendarInput) {
  await updateDoc(doc(db, 'personalCalendarItems', id), {
    ...input,
    updatedAt: serverTimestamp(),
  })
}

export async function deletePersonalCalendarItem(id: string) {
  await deleteDoc(doc(db, 'personalCalendarItems', id))
}
