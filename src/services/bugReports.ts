import {
  collection,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore'
import { db } from '../lib/firebase/client'
import { RELEASE_VERSIONS } from '../config/versions'
import type {
  BugReport,
  BugReportAttachment,
  BugReportStatus,
  TimestampLike,
  UserProfile,
} from '../types'

const reportsCol = collection(db, 'bugReports')

export const createBugReportId = () => doc(reportsCol).id

export async function createBugReport(input: {
  id: string
  reporter: UserProfile
  organizationId?: string | null
  organizationName?: string | null
  title: string
  description: string
  steps?: string
  category: string
  severity: string
  route: string
  attachments: BugReportAttachment[]
  activityFrom: TimestampLike
  activityThrough: TimestampLike
  userAgent: string
  viewport: string
}) {
  await setDoc(doc(reportsCol, input.id), {
    reporterId: input.reporter.uid,
    reporterName: input.reporter.displayName,
    reporterEmail: input.reporter.email,
    organizationId: input.organizationId ?? null,
    organizationName: input.organizationName ?? null,
    title: input.title.trim(),
    description: input.description.trim(),
    steps: input.steps?.trim() || null,
    category: input.category.trim(),
    severity: input.severity.trim(),
    status: 'OPEN',
    route: input.route,
    attachments: input.attachments,
    userAgent: input.userAgent.slice(0, 500),
    viewport: input.viewport,
    ...RELEASE_VERSIONS,
    activityFrom: input.activityFrom,
    activityThrough: input.activityThrough,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    reviewedBy: null,
  })
}

export async function listBugReports(limitCount = 200): Promise<BugReport[]> {
  const snapshot = await getDocs(query(reportsCol, orderBy('createdAt', 'desc'), limit(limitCount)))
  return snapshot.docs.map((reportDoc) => {
    const raw = reportDoc.data() as Omit<BugReport, 'id'> & { screenshots?: Array<Omit<BugReportAttachment, 'kind' | 'size'>> }
    const legacyAttachments: BugReportAttachment[] = (raw.screenshots ?? []).map((item) => ({
      ...item,
      kind: 'image',
      size: 0,
    }))
    const { screenshots: _legacyScreenshots, ...report } = raw
    return {
      id: reportDoc.id,
      ...report,
      attachments: raw.attachments ?? legacyAttachments,
    }
  })
}

export async function setBugReportStatus(reportId: string, status: BugReportStatus, reviewerId: string) {
  await updateDoc(doc(reportsCol, reportId), {
    status,
    reviewedBy: reviewerId,
    updatedAt: serverTimestamp(),
  })
}
