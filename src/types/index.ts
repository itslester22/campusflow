// ---------- Domain types ----------

export type GlobalRole = 'SUPER_ADMIN' | 'USER'

export type OrgRole = 'ADMIN' | 'MODERATOR' | 'MEMBER'

export const ALL_PERMISSIONS = [
  'viewOrganization',
  'manageOrganization',
  'manageMembers',
  'manageRoles',
  'managePermissions',
  'createPost',
  'editPost',
  'deletePost',
  'moderatePosts',
  'createAnnouncement',
  'editAnnouncement',
  'deleteAnnouncement',
  'createEvent',
  'editEvent',
  'deleteEvent',
  'manageRegistrations',
  'manageAttendance',
  'createMeeting',
  'editMeeting',
  'deleteMeeting',
  'manageMeetingParticipants',
  'manageNotifications',
  'viewReports',
  'manageOrganizationSettings',
] as const

export type Permission = (typeof ALL_PERMISSIONS)[number]

export const PERMISSION_LABELS: Record<Permission, string> = {
  viewOrganization: 'View organization',
  manageOrganization: 'Manage organization profile',
  manageMembers: 'Manage members',
  manageRoles: 'Manage roles',
  managePermissions: 'Manage permissions',
  createPost: 'Create posts',
  editPost: 'Edit posts',
  deletePost: 'Delete posts',
  moderatePosts: 'Moderate posts & comments',
  createAnnouncement: 'Create announcements',
  editAnnouncement: 'Edit announcements',
  deleteAnnouncement: 'Delete announcements',
  createEvent: 'Create events',
  editEvent: 'Edit events',
  deleteEvent: 'Delete events',
  manageRegistrations: 'Manage event registrations',
  manageAttendance: 'Manage attendance',
  createMeeting: 'Create meetings',
  editMeeting: 'Edit meetings',
  deleteMeeting: 'Delete meetings',
  manageMeetingParticipants: 'Manage meeting participants',
  manageNotifications: 'Send notifications',
  viewReports: 'View reports & statistics',
  manageOrganizationSettings: 'Manage organization settings',
}

export interface UserProfile {
  uid: string
  email: string
  displayName: string
  photoURL?: string | null
  studentId?: string
  studentIdCanonical?: string
  course?: string
  yearLevel?: string
  contactNumber?: string
  collegeId?: string | null
  globalRole?: GlobalRole
  disabled?: boolean
  createdAt?: TimestampLike
  lastLoginAt?: TimestampLike
  activityTrackingStartedAt?: TimestampLike
}

export interface College {
  id: string
  name: string
  acronym: string
  description?: string
  active?: boolean
  createdAt?: TimestampLike
}

export interface Organization {
  id: string
  name: string
  acronym: string
  collegeId: string
  description?: string
  active?: boolean
  imageURL?: string | null
  attendanceDefaults?: OrganizationAttendanceDefaults
  createdAt?: TimestampLike
}

/** The four possible daily attendance sessions. */
export type AttendanceSessionKey = 'am_in' | 'am_out' | 'pm_in' | 'pm_out'

export const ATTENDANCE_SESSION_KEYS: AttendanceSessionKey[] = ['am_in', 'am_out', 'pm_in', 'pm_out']

export const ATTENDANCE_SESSION_LABELS: Record<AttendanceSessionKey, string> = {
  am_in: 'AM Time-in',
  am_out: 'AM Time-out',
  pm_in: 'PM Time-in',
  pm_out: 'PM Time-out',
}

/** Officer-controlled runtime state of one session of one event. */
export type AttendanceSessionStatus = 'pending' | 'open' | 'closed'

export interface AttendanceSessionDoc {
  id: string // `${eventId}_${session}`
  eventId: string
  organizationId: string
  session: AttendanceSessionKey
  status: AttendanceSessionStatus
  openedBy?: string | null
  openedByName?: string | null
  openedAt?: TimestampLike | null
  venueAnchorId?: string | null
  venueAnchorName?: string | null
  venueName?: string | null
  venueNotes?: string | null
  venueLocation?: AttendanceLocation | null
  venueUpdatedAt?: TimestampLike | null
  checkingOfficerIds?: string[]
  lastAttendanceAt?: TimestampLike | null
  checkingOfficers?: Array<{
    userId: string
    displayName: string
    organizationRole?: OrgRole | null
    officerPosition?: string | null
    joinedAtMs: number
  }>
  closedBy?: string | null
  closedByName?: string | null
  closedAt?: TimestampLike | null
}

/** Per-event attendance configuration. Times are guidance only —
 *  officers open/close sessions manually and nothing is fined by the clock. */
export interface EventAttendanceConfig {
  enabled: boolean
  mandatory: boolean
  sessions: AttendanceSessionKey[]
  guidance?: Partial<Record<AttendanceSessionKey, string>> // HH:mm start
  guidanceEnd?: Partial<Record<AttendanceSessionKey, string>> // HH:mm end of window
  fines: Record<AttendanceSessionKey, number>
  currency: string // e.g. 'PHP'
}

export interface OrganizationAttendanceDefaults {
  sessions: AttendanceSessionKey[]
  guidance?: Partial<Record<AttendanceSessionKey, string>>
  guidanceEnd?: Partial<Record<AttendanceSessionKey, string>>
  fines: Record<AttendanceSessionKey, number>
  currency: string
}

export interface Membership {
  id: string
  userId: string
  organizationId: string
  organizationName?: string
  organizationAcronym?: string
  role: OrgRole
  officerPosition?: string | null
  roleId?: string | null
  permissions: Permission[]
  displayName?: string
  email?: string
  photoURL?: string | null
  status: 'ACTIVE' | 'INACTIVE'
  managedByGlobalRole?: boolean
  createdAt?: TimestampLike
}

export interface Role {
  id: string
  name: string
  organizationId: string | 'global'
  permissions: Permission[]
  createdAt?: TimestampLike
}

export type ContentScope = 'GLOBAL' | 'COLLEGE' | 'ORG'

export interface Post {
  id: string
  organizationId: string // 'global' for system-wide posts
  collegeId?: string | null
  authorId: string
  authorName: string
  authorPhotoURL?: string | null
  authorPosition?: string | null
  title?: string
  content: string
  imageURL?: string | null
  featured?: boolean
  likeCount: number
  likedBy: string[]
  commentCount: number
  createdAt?: TimestampLike
  updatedAt?: TimestampLike
}

export type PostSubmissionStatus = 'PENDING' | 'APPROVED' | 'REJECTED'

export interface PostSubmission {
  id: string
  organizationId: string
  authorId: string
  authorName: string
  authorPhotoURL?: string | null
  authorPosition?: string | null
  title?: string
  content: string
  imageURL?: string | null
  status: PostSubmissionStatus
  createdAt?: TimestampLike
  updatedAt?: TimestampLike | null
  reviewedAt?: TimestampLike | null
  reviewedBy?: string | null
  reviewedByName?: string | null
  reviewNote?: string | null
  publishedPostId?: string | null
}

export interface PostComment {
  id: string
  authorId: string
  authorName: string
  authorPhotoURL?: string | null
  content: string
  likeCount?: number
  likedBy?: string[]
  createdAt?: TimestampLike
  updatedAt?: TimestampLike
}

export interface Announcement {
  id: string
  title: string
  content: string
  category: string
  priority: 'LOW' | 'NORMAL' | 'HIGH'
  scope: ContentScope
  organizationId?: string | null
  organizationName?: string | null
  collegeId?: string | null
  published: boolean
  authorId: string
  authorName: string
  createdAt?: TimestampLike
  updatedAt?: TimestampLike
}

export interface EventItem {
  id: string
  title: string
  description: string
  category: string
  date: string // yyyy-MM-dd
  endDate?: string | null // yyyy-MM-dd
  parentGroupId?: string | null // shared id for split multi-day group
  dayIndex?: number | null
  startTime: string // HH:mm
  endTime: string // HH:mm
  location: string
  organizer: string
  organizationId: string // 'global' allowed
  collegeId?: string | null
  capacity: number | null // null = unlimited
  imageURL?: string | null
  registeredCount: number
  attendance?: EventAttendanceConfig
  createdBy: string
  createdByName?: string
  createdAt?: TimestampLike
  updatedAt?: TimestampLike
}

export type PersonalCalendarItemKind = 'REMINDER' | 'EVENT'

export interface PersonalCalendarItem {
  id: string
  ownerId: string
  kind: PersonalCalendarItemKind
  title: string
  date: string // yyyy-MM-dd
  allDay: boolean
  startTime: string // HH:mm, blank for all-day items
  endTime: string // HH:mm, optional for reminders and all-day items
  location: string
  notes: string
  createdAt?: TimestampLike
  updatedAt?: TimestampLike
}

export interface Registration {
  id: string
  eventId: string
  eventTitle?: string
  eventDate?: string
  userId: string
  displayName: string
  email?: string
  organizationId: string
  status: 'REGISTERED' | 'CANCELLED'
  registeredAt?: TimestampLike
}

export type AttendanceStatus = 'PRESENT' | 'LATE' | 'ABSENT' | 'PENDING'

export type AttendanceMethod = 'ROTATING_QR' | 'STUDENT_ID' | 'MANUAL' | 'SUPER_ADMIN'

export type PublicAttendanceStatus =
  | 'ATTENDANCE_SUBMITTED'
  | 'PROCESSING'
  | 'ATTENDANCE_RECORDED'
  | 'ADDITIONAL_VERIFICATION_REQUIRED'

export type InternalAttendanceStatus =
  | 'VERIFIED_CLEAN'
  | 'PENDING_ID_APPROVAL'
  | 'PENDING_MANUAL_APPROVAL'
  | 'PENDING_OFFICER_APPROVAL'
  | 'PENDING_INDEPENDENT_VERIFICATION'
  | 'PENDING_HIGH_RISK_REVIEW'
  | 'PENDING_SUPERADMIN_REVIEW'
  | 'REJECTED'
  | 'REVOKED'

export type AntiCheatRiskLevel = 'NORMAL' | 'WATCH' | 'SUSPICIOUS' | 'HIGH' | 'CRITICAL'

export type LocationAvailability =
  | 'AVAILABLE'
  | 'NOT_GRANTED'
  | 'UNAVAILABLE'
  | 'POOR_ACCURACY'
  | 'BROWSER_RESTRICTED'

export interface AttendanceLocation {
  latitude: number
  longitude: number
  accuracy: number
  capturedAt: number
  availability: LocationAvailability
}

export interface AttendanceApprover {
  userId: string
  displayName: string
  roleLabel: string
  isCheckingOfficer?: boolean
  isHigherAuthority?: boolean
  isOrganizationAuthority?: boolean
  approvedAt?: TimestampLike
  location?: AttendanceLocation | null
}

export interface AttendanceRecord {
  id: string
  eventId: string
  eventTitle?: string
  userId: string
  displayName: string
  organizationId: string
  session?: AttendanceSessionKey // legacy records without session count as 'am_in'
  status: AttendanceStatus
  method?: AttendanceMethod
  publicStatus?: PublicAttendanceStatus
  attendanceKey?: string
  submittedAt?: TimestampLike | null
  recordedAt?: TimestampLike | null
  manualReason?: string | null
  checkedInAt?: TimestampLike | null
  checkedOutAt?: TimestampLike | null
  recordedBy?: string
  recordedByName?: string
  waived?: boolean
  waiverReason?: string
  waivedBy?: string
  waivedByName?: string
  waivedAt?: TimestampLike
  paid?: boolean
  paidBy?: string
  paidByName?: string
  paidAt?: TimestampLike
  createdAt?: TimestampLike
}

/** Protected from the attendance subject. Officers see workflow fields; only Super Admin sees risk evidence. */
export interface AttendanceVerification {
  id: string
  attendanceId: string
  attendanceKey: string
  eventId: string
  eventTitle?: string
  organizationId: string
  session: AttendanceSessionKey
  subjectId: string
  subjectName: string
  subjectRole: OrgRole
  subjectOfficerPosition?: string | null
  method: AttendanceMethod
  internalStatus: InternalAttendanceStatus
  requiredApprovals: number
  requiredAuthority?: 'NONE' | 'OFFICER' | 'PRESIDENT_OR_GOVERNOR' | 'INTEGRITY' | 'SUPER_ADMIN'
  activeCheckingOfficerIds?: string[]
  requiredCheckingOfficerIds?: string[]
  requiresHigherAuthority?: boolean
  requiresOrganizationAuthority?: boolean
  requiresIntegrity?: boolean
  integrityConfirmedAt?: TimestampLike | null
  approvers: AttendanceApprover[]
  createdBy: string
  createdByName: string
  manualReason?: string | null
  scannerLocation?: AttendanceLocation | null
  credentialId?: string | null
  createdAt?: TimestampLike
  updatedAt?: TimestampLike
  resolvedAt?: TimestampLike | null
  resolvedBy?: string | null
}

export interface RotatingAttendanceCredential {
  id: string
  userId: string
  displayName: string
  organizationIds: string[]
  installationId: string
  authSessionId: string
  knownAccountCount?: number
  window: number
  validFrom: TimestampLike
  expiresAt: TimestampLike
  consumedBy?: string[]
  createdAt?: TimestampLike
}

export type AntiCheatSignalType =
  | 'EXPIRED_QR'
  | 'QR_REPLAY'
  | 'RAPID_DUPLICATE'
  | 'ID_ATTENDANCE'
  | 'MANUAL_ATTENDANCE'
  | 'MULTI_ACCOUNT_DEVICE'
  | 'SAME_DEVICE_SCANNER_SUBJECT'
  | 'OFF_VENUE_SCANNER'
  | 'SUSPICIOUS_VENUE_MOVEMENT'
  | 'INTEGRITY_NOT_SEEN'
  | 'RELATIONSHIP_CONCENTRATION'
  | 'APPROVAL_RING'
  | 'COLLUSION_CLUSTER'
  | 'METHOD_SWITCH'
  | 'UNUSUAL_TIMING'
  | 'EVENT_EVASION'
  | 'LOCATION_EVASION'
  | 'SCANNER_LOCATION_EVASION'

export interface AntiCheatEvidence {
  type: AntiCheatSignalType
  label: string
  description: string
  weight: number
  occurredAt: number
  sourceId?: string | null
  metadata?: Record<string, string | number | boolean | null>
}

export type AntiCheatCaseStatus = 'OPEN' | 'UNDER_REVIEW' | 'CLEARED' | 'CONFIRMED'

export interface AntiCheatCase {
  id: string
  attendanceId?: string | null
  eventId?: string | null
  eventTitle?: string | null
  organizationId?: string | null
  subjectId: string
  subjectName: string
  subjectKind: 'MEMBER' | 'OFFICER' | 'DEVICE' | 'CLUSTER'
  relatedUserIds: string[]
  relatedDeviceIds: string[]
  relatedAttendanceIds: string[]
  riskScore: number
  riskLevel: AntiCheatRiskLevel
  status: AntiCheatCaseStatus
  headline: string
  summary: string
  evidence: AntiCheatEvidence[]
  createdAt?: TimestampLike
  updatedAt?: TimestampLike
  resolvedAt?: TimestampLike | null
  resolvedBy?: string | null
  resolutionNote?: string | null
}

export interface AttendanceAuditEvent {
  id: string
  attendanceId: string
  eventId: string
  organizationId: string
  subjectId: string
  subjectName: string
  action: string
  actorId: string
  actorName: string
  actorRole: string
  previousState?: string | null
  newState?: string | null
  method?: AttendanceMethod | null
  reason?: string | null
  override?: boolean
  deviceId?: string | null
  location?: AttendanceLocation | null
  antiCheatCaseId?: string | null
  createdAt?: TimestampLike
}

export interface AttendanceLocationCheck {
  id: string
  attendanceId: string
  eventId: string
  organizationId: string
  organizationName?: string
  userId: string
  userName?: string
  userRole: string
  attendanceMethod?: AttendanceMethod | null
  scannerId?: string | null
  scannerName?: string | null
  checkedInAt?: TimestampLike | null
  checkpointMinutes: 10 | 20 | 30
  location?: AttendanceLocation | null
  distanceMeters?: number | null
  evasionThresholdMeters?: number
  venueLocation?: AttendanceLocation | null
  locationStatus: LocationAvailability
  loginSessionAvailable: boolean
  locationEnabled: boolean
  returnDetected: boolean
  createdAt?: TimestampLike
}

export interface IntegrityVote {
  id: string
  eventId: string
  organizationId: string
  session: AttendanceSessionKey
  targetOfficerId: string
  voterId: string
  vote: 'SEEN' | 'NOT_SEEN' | 'UNSURE'
  eligibilityBasis?: 'VERIFIED_ATTENDANCE' | 'RECORDED_ATTENDANCE'
  createdAt?: TimestampLike
  expiresAt?: TimestampLike
}

export interface AntiCheatRelationshipEdge {
  id: string
  fromId: string
  fromName: string
  fromKind: 'MEMBER' | 'OFFICER' | 'DEVICE'
  toId: string
  toName: string
  toKind: 'MEMBER' | 'OFFICER' | 'DEVICE'
  relation: 'SCANNED' | 'APPROVED' | 'MANUAL_ENTRY' | 'SAME_DEVICE' | 'ID_ATTENDANCE'
  count: number
  riskScore: number
  relatedAttendanceIds?: string[]
  lastSeenAt?: TimestampLike
  organizationId?: string | null
}

export interface Meeting {
  id: string
  title: string
  description: string
  date: string
  startTime: string
  endTime: string
  location: string
  organizationId: string
  organizerId: string
  organizerName?: string
  status: 'SCHEDULED' | 'ONGOING' | 'COMPLETED' | 'CANCELLED'
  participantCount: number
  createdAt?: TimestampLike
  updatedAt?: TimestampLike
}

export type ParticipantStatus = 'INVITED' | 'GOING' | 'DECLINED'

export interface MeetingParticipant {
  id: string
  meetingId?: string
  userId: string
  displayName: string
  email?: string
  photoURL?: string | null
  status: ParticipantStatus
  attended?: boolean
  checkInAt?: TimestampLike | null
}

export type NotificationType =
  | 'EVENT'
  | 'MEETING'
  | 'ANNOUNCEMENT'
  | 'ATTENDANCE'
  | 'ORG'
  | 'SYSTEM'

export interface AppNotification {
  id: string
  userId: string
  type: NotificationType
  title: string
  message: string
  link?: string
  organizationId?: string | null
  read: boolean
  createdAt?: TimestampLike
}

export interface AuditLog {
  id: string
  actorId: string
  actorName: string
  action: string
  targetType: string
  targetId?: string
  details?: string
  organizationId?: string | null
  actorEmail?: string
  category?: AuditLogCategory
  route?: string
  sessionId?: string
  createdAt?: TimestampLike
}

export type AuditLogCategory = 'SESSION' | 'NAVIGATION' | 'INTERACTION' | 'DATA_CHANGE' | 'ERROR'

export type BugReportStatus = 'OPEN' | 'IN_REVIEW' | 'RESOLVED'

export interface BugReportAttachment {
  name: string
  url: string
  assetPath: string
  kind: 'image' | 'video'
  size: number
}

export interface BugReport {
  id: string
  reporterId: string
  reporterName: string
  reporterEmail: string
  organizationId?: string | null
  organizationName?: string | null
  title: string
  description: string
  steps?: string | null
  category: string
  severity: string
  status: BugReportStatus
  route: string
  attachments: BugReportAttachment[]
  userAgent: string
  viewport: string
  appVersion?: string
  antiCheatVersion?: string
  activityFrom: TimestampLike
  activityThrough: TimestampLike
  createdAt?: TimestampLike
  updatedAt?: TimestampLike
  reviewedBy?: string | null
}

export interface GlobalSettings {
  systemName?: string
  allowRegistration?: boolean
  maintenanceMode?: boolean
  announcementBanner?: string
}

export interface AntiCheatSettings {
  enabled: boolean
  monitoringOnly: boolean
  approvalsEnabled: boolean
  auditTrailEnabled: boolean
  riskDetectionEnabled: boolean
  deviceMonitoringEnabled: boolean
  locationMonitoringEnabled: boolean
  integrityChecksEnabled: boolean
  relationshipAnalysisEnabled: boolean
  qrRefreshIntervalSeconds: number
  updatedAt?: TimestampLike
  updatedBy?: string
  updatedByName?: string
}

export interface AttendanceRuntimeSettings {
  qrRefreshIntervalSeconds: number
  approvalsEnabled: boolean
  locationMonitoringEnabled: boolean
}

// Firestore timestamp-ish (client uses firestore.Timestamp; keep loose for typing ease)
export interface TimestampLike {
  toDate: () => Date
  seconds: number
  nanoseconds: number
}

export type AuthContextValue = {
  user: import('firebase/auth').User | null
  profile: UserProfile | null
  memberships: Membership[]
  loading: boolean
  isSuperAdmin: boolean
}
