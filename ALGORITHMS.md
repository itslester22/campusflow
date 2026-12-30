# Algorithms and processing methods

This document describes the algorithms and processing methods **currently implemented** in the CampusFlow System. It covers the main application, attendance QR and student ID scanning, and the optional Anti-Cheat integrity modules. It describes the code rather than proposing features. "Algorithm" includes named mathematical methods, search and matching procedures, and deterministic business rules; the latter are identified as such.

Application version at the time of review: **1.1.75**. Anti-Cheat version: **1.0.68**. These values are defined in [`package.json`](package.json).

## 1. Authentication, onboarding, and identity

| Name | How the application uses it |
| --- | --- |
| Firebase Authentication token verification | The server verifies the bearer ID token before privileged API work, then loads the user's Firestore profile and rejects disabled accounts. |
| Input canonicalization | Onboarding trims and normalizes names, uppercases the school ID, and removes spaces and hyphens from the canonical ID. |
| Regular expression and allowlist validation | Name, ID, phone, course, year level, college, and organization values are checked before creating a profile. |
| SHA-256 hashing | The canonical school ID is hashed to make a stable Firestore lookup key for uniqueness. This is a lookup key, **not encryption** of the school ID; the profile also stores the ID. |
| Transactional uniqueness check | One Firestore transaction checks for an existing user and school ID, then creates the profile, organization membership, ID claim, and onboarding activity record together. |

Sources: [`shared/onboarding.ts`](shared/onboarding.ts), [`api/onboarding.ts`](api/onboarding.ts), [`api/_lib/http.ts`](api/_lib/http.ts).

## 2. Roles, permissions, and organization scope

| Name | How the application uses it |
| --- | --- |
| Role-based access control (RBAC) | Global Super Admin, organization Admin, Moderator, and Member roles determine broad capabilities. |
| Permission-based access control | Assigned permissions provide finer control inside an organization. Super Admin and active organization Admin have implicit full permission sets in the UI helper. |
| Scope-filtered queries | Events, announcements, meetings, and posts are read with global, college, or organization constraints appropriate to the user. |
| Server and Firestore rule authorization | Protected API operations verify the authenticated user and membership; Firestore rules enforce permitted direct data access. Hiding a button is not the authorization algorithm. |

Sources: [`src/utils/permissions.ts`](src/utils/permissions.ts), [`api/_lib/http.ts`](api/_lib/http.ts), [`firestore.rules`](firestore.rules).

## 3. News feed, posts, comments, and reactions

| Name | How the application uses it |
| --- | --- |
| Publish-subscribe / observer pattern | Firestore `onSnapshot` listeners push feed changes to the interface. |
| Multiway merge with hash-map deduplication | Global and organization post streams are merged by document ID using a `Map`. |
| Reverse-chronological sorting and top-K truncation | Merged posts are sorted by creation time, newest first, then limited to 60 displayed items. Per-scope queries have their own limits. |
| Transactional state transition | A pending post submission is approved or rejected only if it is still `PENDING`; approval creates the published post in the same Firestore transaction. |
| Atomic field increment and batched write | Like/comment counters use Firestore `increment`; adding or deleting a comment and updating its count use a batch. |

The feed is ordered by time. The code does not implement a personalized recommendation or engagement-ranking algorithm. The reaction toggle checks a client-side `likedBy` snapshot and is not itself a transaction.

Source: [`src/services/posts.ts`](src/services/posts.ts).

## 4. Global search and content discovery

| Name | How the application uses it |
| --- | --- |
| Lazy index construction | The app loads the user's visible events and announcements when global search is first focused. |
| Case-insensitive linear substring matching | It lowercases the query and titles, then uses `includes()` for matching. |
| Top-K truncation | It returns at most four event matches and three announcement matches, in the order provided by the loaded lists. |
| Temporal filtering and sorting | Event lists separate upcoming from past dates and place upcoming events nearest first. |

Global search does not currently use fuzzy matching, TF-IDF, semantic embeddings, or a search engine. The separate student ID scanner **does** use fuzzy matching (section 10).

Sources: [`src/components/layout/CommunityShell.tsx`](src/components/layout/CommunityShell.tsx), [`src/features/events/EventsPage.tsx`](src/features/events/EventsPage.tsx).

## 5. Events and registration

| Name | How the application uses it |
| --- | --- |
| Per-scope query and hash-map merge | Events are fetched for a user's organizations plus global scope, deduplicated by ID, and sorted by date. |
| Date-range expansion | When selected, a multi-day event is expanded into individual daily event records. |
| Registration state transition | A registration can be `REGISTERED` or `CANCELLED`; cancellation and restoration update the stored count. |
| Duplicate and capacity prechecks | The client checks existing registration and `registeredCount` before adding a registration. |

**Implementation limit:** Registration's duplicate/capacity checks and counter update are separate operations. They are **not an atomic capacity reservation**, so simultaneous registrations could race. Do not describe this as a guaranteed capacity-locking algorithm.

Sources: [`src/services/events.ts`](src/services/events.ts), [`src/features/events/EventsPage.tsx`](src/features/events/EventsPage.tsx).

## 6. Announcements and meetings

| Name | How the application uses it |
| --- | --- |
| Scope-filtered multi-query merge | Announcements combine global, matching college, and matching organization queries, deduplicate by ID, and sort newest first. |
| Chronological sorting | Meetings are sorted by date; the interface puts upcoming meetings before past meetings. |
| Deterministic participant key | Each meeting participant is stored under that user's ID, so adding the same user again addresses the same document. |
| Recount aggregation | After participant add/remove, the app recounts participant documents and updates the meeting's count. |

Sources: [`src/services/announcements.ts`](src/services/announcements.ts), [`src/services/meetings.ts`](src/services/meetings.ts), [`src/features/meetings/MeetingsPage.tsx`](src/features/meetings/MeetingsPage.tsx).

## 7. Calendar and scheduling

| Name | How the application uses it |
| --- | --- |
| Gregorian month-grid generation | A month view starts on the Sunday before or on the first of the month and generates 42 cells (six weeks). |
| Date bucketing with a hash map | Events, meetings, announcements, and private items are grouped by ISO date for fast day lookup. |
| Sliding period navigation | The cursor moves one month, seven days, or one day depending on the view. |
| Lexicographic multi-key sorting | Personal items sort by date, then start time, then title. |

Sources: [`src/features/calendar/CalendarPage.tsx`](src/features/calendar/CalendarPage.tsx), [`src/services/personalCalendar.ts`](src/services/personalCalendar.ts).

## 8. Notifications

| Name | How the application uses it |
| --- | --- |
| Fan-out on write | A notification is written separately for each selected recipient. |
| Batched writes | Recipient notifications and "mark all read" updates are submitted as Firestore batches. |
| Reverse-chronological query | A user reads their newest 50 notifications. |
| Boolean read-state transition | Each notification changes between unread and read. |

Source: [`src/services/notifications.ts`](src/services/notifications.ts).

## 9. Attendance records, statistics, absences, and fines

| Name | How the application uses it |
| --- | --- |
| Composite attendance key | The secure scan path identifies an attendance record by `eventId__session__userId`, preventing a second record for the same person and session in that path. |
| Transactional duplicate check | Scan submission rechecks the attendance record inside a Firestore transaction and treats an existing `PRESENT` or `PENDING` record as already scanned. |
| Finite-state processing | Attendance is submitted, may be pending, and is finalized as recorded when its session closes and required checks are satisfied. |
| Set difference | The officer's explicit "Mark absences" action compares organization members with users already recorded for that session to find missing users. |
| Percentage aggregation | The member attendance rate is `round(present / finalized records × 100)`; an empty finalized set yields 0%. |
| Conditional sum | Fine amounts are totaled separately as due, paid, or waived. |
| Time-block inference | Morning and afternoon attendance sessions are inferred from an event's start/end times. |

**Implementation detail:** Closing a session does **not** automatically create absences or fines. An officer must separately choose "Mark absences." The current absence action compares the supplied organization-member list, not strictly the event registration list. This distinction matters when explaining who may be marked absent.

Sources: [`api/_lib/antiCheatWorkflows.ts`](api/_lib/antiCheatWorkflows.ts), [`src/services/attendanceSessions.ts`](src/services/attendanceSessions.ts), [`src/features/attendance/AttendancePage.tsx`](src/features/attendance/AttendancePage.tsx), [`src/utils/fines.ts`](src/utils/fines.ts).

## 10. Student ID camera scanning and OCR fallback

| Name | How the application uses it |
| --- | --- |
| Frame-difference / motion threshold | Small camera frames are compared by luminance to detect a steady, sufficiently detailed image. Six stable samples trigger capture; a timer provides a fallback. |
| Region-of-interest crop | Only the visible ID guide is captured and resized for text recognition. |
| Tesseract OCR | The `tesseract.js` worker extracts text from the captured ID image using sparse-text page segmentation. |
| Text normalization | Accents, punctuation, whitespace, common OCR character substitutions, and program aliases are normalized before matching. |
| Levenshtein edit distance | Name and program similarity are computed from edit distance, normalized by the longer string length. |
| Sliding token-window search | The candidate name is compared against successive word windows from OCR output. |
| Greedy one-to-one token assignment | Uppercase ID-name fragments are matched to candidate name tokens without reusing the same OCR token. |
| Threshold and runner-up margin | Low-confidence or ambiguous matches are rejected; a program match may narrow candidate members but does not replace name matching. |

OCR is performed by a trained third-party engine. The application's **member-selection logic** is deterministic fuzzy matching, and the officer confirms the suggested match before attendance submission.

Source: [`src/services/idScanner.ts`](src/services/idScanner.ts).

## 11. Attendance QR generation and camera decoding

| Name | How the application uses it |
| --- | --- |
| Standard QR encoding with Reed–Solomon error correction | The `qrcode` library renders the credential payload using error-correction level **M**. QR masking, finder patterns, and error correction belong to the QR standard/library, not custom app algorithms. |
| Versioned payload format | The text in the code is `cf-ac:v1:<credentialId>`; parsing checks the prefix and ID shape. |
| Native barcode detection with fallback | The scanner tries the browser's `BarcodeDetector` for `qr_code`, then `html5-qrcode` when needed. |
| Periodic frame sampling and cooldown | Camera frames are checked every 500 ms. A 1.5-second client cooldown prevents immediate repeat handling. |

Sources: [`src/services/qr.ts`](src/services/qr.ts), [`src/services/antiCheat.ts`](src/services/antiCheat.ts), [`src/features/attendance/EventAttendanceDashboardPage.tsx`](src/features/attendance/EventAttendanceDashboardPage.tsx).

## 12. Rotating QR credential and attendance lookup

| Name | How the application uses it |
| --- | --- |
| Fixed time windows | `window = floor(current Unix milliseconds / interval milliseconds)`. The default interval is 5 seconds; Super Admin settings allow 3–60 seconds. |
| Cryptographic random UUID | The server uses Node's `randomUUID()` to generate an opaque credential ID for a new window. |
| Server-stored reference token | The QR contains an ID that the server resolves to a Firestore credential. The code itself contains no student name, ID, or signed claim. |
| Time-to-live with grace | The credential is valid from the window start until the next window boundary plus 5.5 seconds. |
| Authenticated scope lookup | The server checks expiry, permitted organization, active user, and active organization membership when an officer resolves the code. |
| Transactional same-window reuse | A per-user credential state is checked in a transaction so repeated issuance in the same window returns the same credential. |
| One-window prefetch | The client prepares the next credential in advance. The server limits prefetch to one future window and validates its start time when scanned. |
| Server-anchored monotonic countdown | The countdown follows the visible credential's server-provided rotation boundary using elapsed monotonic time. A delayed replacement shows an updating state rather than restarting the countdown on an old code. |

This is a **rotating opaque token** design. It is not TOTP, HOTP, JWT, or an HMAC-signed QR. QR issuance and attendance scanning still operate when optional integrity modules are turned off.

Sources: [`api/_lib/antiCheatWorkflows.ts`](api/_lib/antiCheatWorkflows.ts), [`api/_lib/antiCheatSettings.ts`](api/_lib/antiCheatSettings.ts), [`src/features/qr-pass/QrPassPage.tsx`](src/features/qr-pass/QrPassPage.tsx).

## 13. Anti-Cheat evidence scoring

| Name | How the application uses it |
| --- | --- |
| Rule-based signal detection | Explicit conditions produce evidence such as QR reuse, manual attendance, off-venue scanning, method switching, or unusual boundary timing. |
| Weighted-sum risk score | The authoritative server keeps the maximum weight of each distinct signal type, adds those weights, and caps the total at 100. |
| Corroboration bonus | Two different signal types add 5 points; three or more add 12 points total. |
| Threshold classification | `0–14 NORMAL`, `15–34 WATCH`, `35–59 SUSPICIOUS`, `60–79 HIGH`, `80–100 CRITICAL`. |
| Evidence deduplication | Case evidence is deduplicated by `(type, sourceId)` and the last 80 entries are retained. |

Examples of **server-side** weights: same scanner/member device 46, collusion cluster 42, multiple accounts on one installation 40, event evasion 40, QR replay 38, off-venue scanner 36, manual attendance 24, and unusual timing 10. The frontend helper has different weights for some signals; production case scores use the server table. This is a deterministic heuristic, **not a trained risk model**.

Sources: [`api/_lib/antiCheatWorkflows.ts`](api/_lib/antiCheatWorkflows.ts), [`src/services/antiCheatEngine.ts`](src/services/antiCheatEngine.ts).

## 14. Anti-Cheat approval and presence rules

| Name | How the application uses it |
| --- | --- |
| Dynamic quorum | Required approval count depends on attendance method, whether the subject is an officer or active checker, and the active checker team size. |
| Unique-approver and authority gates | A record needs enough distinct approvers and, where required, specific checkers, a higher authority, organization authority, and/or integrity confirmation. |
| Checker-team admission rule | An authorized officer normally joins the team after a successful scan, except when an outside officer scans an existing checker; that action counts only as an approval. |
| Verified-present voter eligibility | Only a member whose own attendance is internally verified can submit a presence response about an active checker. |
| Consensus thresholds | Two distinct `SEEN` responses can satisfy the presence gate; at least three `NOT_SEEN` responses comprising at least 65% of decisive responses open a review case. |

These are policy rules, not a statistical voting model. The full protection switch and individual module switches control whether approvals and presence checks run.

Sources: [`api/_lib/antiCheatWorkflows.ts`](api/_lib/antiCheatWorkflows.ts), [`api/_lib/antiCheatSettings.ts`](api/_lib/antiCheatSettings.ts).

## 15. Anti-Cheat location checks

| Name | How the application uses it |
| --- | --- |
| Haversine great-circle distance | Computes meters between two latitude/longitude points using Earth radius 6,371,000 m. |
| Accuracy-adjusted geofence | Scanner/venue tolerance is `max(120 m, scanner accuracy + venue accuracy)`; significant venue movement uses `max(250 m, old accuracy + new accuracy)`. |
| Scheduled follow-up windows | For time-in records, the browser schedules checks at 10, 20, and 30 minutes while the session remains open. |
| Threshold-based event-evasion signal | A reliable follow-up at least 1,000 m from the venue raises a signal by default; the server threshold can be configured. |
| Availability-transition detection | If location was previously available and later becomes unavailable, the system may raise a location-evasion signal. |

The follow-up scheduler runs in the browser. If the user closes the page, the browser cannot guarantee those future samples. GPS distance and accuracy are review signals, not proof of physical presence.

Sources: [`src/services/locationIntegrity.ts`](src/services/locationIntegrity.ts), [`src/hooks/useAttendanceLocationFollowups.ts`](src/hooks/useAttendanceLocationFollowups.ts), [`api/_lib/antiCheatWorkflows.ts`](api/_lib/antiCheatWorkflows.ts).

## 16. Anti-Cheat device and relationship analysis

| Name | How the application uses it |
| --- | --- |
| Installation/session identifiers | Random UUIDs identify a browser installation and an authentication session for correlation. |
| SHA-256 fingerprint hash | A hash of platform, language, time zone, screen size, and color depth supplements device records. It is a weak correlation clue, not a unique or tamper-proof device identity. |
| Sliding 30-minute sequence search | Recent sign-ins are searched for an `A → B → A` account sequence on one installation, then correlated with attendance activity. |
| Same-installation comparison | A review can open if the installation presenting a credential is also the scanning installation. |
| Directed weighted relationship graph | Officer-to-person interactions accumulate weights: scan +1, approval +2, student ID attendance +4, manual entry +6, same device +12. |
| Reciprocal-edge detection | Repeated mutual officer approvals can create an approval-ring case. |
| Common-neighbor / set-intersection search | Two officers who each repeatedly handle at least two of the same members can produce a collusion-cluster case. |

The system records patterns for human review. Shared devices and repeated interactions can be legitimate; none of these graph patterns alone establishes misconduct.

Sources: [`src/services/deviceIntegrity.ts`](src/services/deviceIntegrity.ts), [`api/_lib/antiCheatWorkflows.ts`](api/_lib/antiCheatWorkflows.ts).

## 17. Media handling

| Name | How the application uses it |
| --- | --- |
| MIME-type and size validation | The upload service checks allowed media types and file-size limits before sending. |
| Chunked upload | Large bug-report videos are split into 20 MiB chunks with `Content-Range` and one upload ID. |
| URL transformation | Cloudinary delivery URLs can request automatic format and quality selection, plus a requested size/crop transform. |

The current upload service uses **Cloudinary**. This describes the implementation in [`src/services/storage.ts`](src/services/storage.ts); it should not be labeled a Firebase Storage upload algorithm.

## Terminology and scope

- **Library algorithm vs app algorithm:** QR rendering, camera QR decoding, and Tesseract OCR are provided by libraries or the browser. The application defines the payload, timing, matching, validation, and attendance workflow around them.
- **Rule vs guarantee:** Thresholds and role checks are explicit business rules. A UI precheck for event capacity is weaker than an atomic server-side reservation.
- **Review signal vs verdict:** The anti-cheat module uses explainable heuristics. Risk levels and cases indicate what staff should inspect; they are not automated proof of cheating.
- **Feature switches:** Super Admin can disable all anti-cheat protections or individual modules (approvals, audit trail, risk detection, device monitoring, location monitoring, presence checks, and relationship analysis). Monitoring-only mode retains selected evidence modules but suspends attendance approvals, automatic reopening, and case-linked attendance overrides. Presence responses can use recorded-present attendance without approval records. Existing records are not rewritten when the mode changes. Session closure still controls public attendance publication. The QR interval is independently configurable. See [`api/_lib/antiCheatSettings.ts`](api/_lib/antiCheatSettings.ts).
