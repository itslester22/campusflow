# Attendance anti-cheat verification matrix

This matrix maps `campusflow-ac.md` to the implementation and repeatable validation.
It distinguishes automated evidence from browser checks that require real roles,
camera/location permission, and human observation.

## Automated coverage

| Phases | Requirement | Authoritative implementation | Automated evidence |
| --- | --- | --- | --- |
| 1–3 | Rotating QR, private/public state split, trust hierarchy | `api/_lib/antiCheatWorkflows.ts`, `src/features/qr-pass/QrPassPage.tsx` | Server workflow and Firestore Rules tests cover server-only credential issuance, safe resolution, QR consumption, `PROCESSING`, and publication on session close. |
| 4–5 | ID/manual approval and role hierarchy | `submitAttendance`, `approveVerification`, `src/services/antiCheatEngine.ts` | Unit tests cover member, checker, two-checker loop breaker, President, Governor, and dual-role requirements. Emulator tests cover two independent ID/manual approvals and UID deduplication. |
| 6–7 | Immutable audit and Super Admin overrides | `attendanceAudit`, `superAdminAttendance`, Firestore Rules | Rules deny browser audit creation/update/delete. Emulator tests verify forced Time Out and its permanent override audit. |
| 8–10 | Device identity, multi-account, same-device conflict | `recordDeviceAuthentication`, `recordAttendanceDeviceLink` | Emulator tests verify server-owned device history and the officer→member→attendance→officer sequence reopening attendance for Super Admin review. Rules hide device evidence. |
| 11–13 | Venue anchor, active checking officers, scanner location | `setAttendanceSessionState`, `updateVenueLocation`, `submitAttendance`, `approveVerification` | Server validation requires a named venue, canonical open session, and manager membership. Unit and emulator tests prove that the opener becomes anchor/checker, a successful scanner joins the checking team, and a non-checker scanning an existing checker remains approval-only. Emulator tests also cover off-venue scanning and scanner GPS disappearance. |
| 14–15 | Integrity voting and private officer review | `submitIntegrityVote`, `reviewVerification` | Emulator tests prove only verified-present voters count, Seen consensus can satisfy Integrity, a Not Seen majority opens a hidden case, and two independent private reviews are required for rejection. |
| 16–19 | Relationship, approval-ring, collusion, graph | `recordRelationship`, `detectCollusionCluster`, `SuperAdminAntiCheatPage.tsx` | Emulator tests create reciprocal approval-ring and two-officer/two-member collusion-cluster cases. The restricted dashboard exposes evidence-ranked relationship drill-down. |
| 20–21 | Method switching and unusual timing | `submitAttendance`, `src/services/antiCheatEngine.ts` | Unit tests verify method changes and the configured boundary window remain supporting signals rather than standalone guilt. |
| 22–23 | Event and location evasion | `useAttendanceLocationFollowups`, `recordLocationCheckpoint`, `EvasionView` | Emulator tests record 10/20/30-minute evidence, detect reliable 1 km movement and location loss, preserve attendance, and validate canonical dashboard metadata. |
| 24 | Unified hidden risk engine | `aggregateEvidenceRisk`, `riskLevel`, `mergeCase` | Unit tests verify signal deduplication, corroboration bonus, and Normal/Watch/Suspicious/High/Critical classifications. Rules restrict risk collections to Super Admin. |
| 25–28 | Restricted dashboard, evasion view, timeline, case actions | `src/features/super-admin/SuperAdminAntiCheatPage.tsx` | TypeScript/build checks validate all eight dashboard categories, responsive evasion records, case detail, timeline, and audited case/attendance actions. Server and Rules tests validate the mutation boundary. |
| 29–30 | Responsive and end-to-end regression | application UI and workflow suite | Automated builds plus unit, Firestore Rules, and server integration suites cover the security and workflow invariants. Authenticated visual/camera/location checks remain a release-gate activity described below. |

Run the repeatable suite with:

```powershell
npm run build
npm run lint
npm test
$env:PATH='C:\Program Files\Eclipse Adoptium\jdk-21.0.11.10-hotspot\bin;' + $env:PATH
npm run test:rules
npx vercel build
```

## Authenticated browser release gate

Use the `anti-cheat-dev` preview with designated development accounts. Do not use
production member identities for adversarial tests.

1. Verify Super Admin desktop and mobile navigation for Command center,
   Identity & networks, Presence & patterns, Reviews & cases, and Integrity
   audit. Verify the paired sub-tabs within the middle three areas.
2. Open a case and verify evidence, linked people/devices/attendance,
   relationship context, chronological timeline, case decisions, and attendance
   overrides.
3. With an attendance manager, open a session and verify the required venue,
   optional landmark/notes, on-site confirmation, Venue Anchor identity, and
   checker count. Scan a normal attendee with a second authorized officer and
   verify that officer joins the checking team. Then have a third non-checker
   scan an existing checker and verify the action counts as approval without
   promoting the third officer. Close each session, obtain all remaining
   independent approvals, and verify public state never exposes internal
   classifications.
4. Verify the member QR at desktop and phone widths, camera scanner layout,
   permission-denied behavior, long names/dual roles, dialogs, touch targets, and
   bottom-navigation clearance.
5. Exercise location permission granted, denied, temporarily unavailable, poor
   accuracy, off-venue scanner, and venue-anchor movement. Wait through the real
   10/20/30-minute checkpoints for at least one Time In record.
6. Confirm case resolution and Super Admin force actions create immutable audit
   entries and never silently delete prior evidence.

## Preview verification completed

The `anti-cheat-dev` deployment at `https://campusflowcso56ac.vercel.app` was checked
with an authenticated Global Super Admin session after the Vercel Functions
migration:

- desktop: all eight restricted Attendance Integrity views render, including
  case drill-down and the Audit log; legacy relationship/device-level cases
  omit invalid attendance override controls and explain the safe fallback
- mobile (390 x 844): the restricted dashboard, horizontally scrollable tabs,
  case dialog, decision controls, member Attendance/Integrity views, rotating QR
  pass, and officer attendance dashboard fit without document-level overflow
- runtime: the browser console contains no warnings or errors on the restricted
  dashboard, member attendance, QR pass, or officer attendance dashboard
- live API: the rotating credential renders for an active session, while the
  officer dashboard loads canonical session/member state through the deployed
  backend

That read-only pass was followed by the persisted live drill below. Camera and
precise-location access remained denied throughout, so a final device release
check must still exercise real camera hardware and the granted-location cases in
steps 3-6 above.

## Live onboarding and role-boundary drill

On 2026-09-14, the `anti-cheat-dev` preview was exercised against the dedicated
Firebase project with a newly created QA identity. This is real persisted test
data rather than an in-memory fixture:

- self-service onboarding created `Codex QA Member` in CECE / PSITS with the
  Member role, a unique QA school ID, course, and year level
- a direct Firestore read confirmed the canonical user document and null contact
  number; the profile screen rendered the immutable school ID and enrollment
  fields correctly
- the ordinary member was redirected from `/manage` to `/feed`, while the organization
  President account could see the new identity in the organization member roster
- the browser exposed an email-autofill issue in the empty contact field; commit
  `d32442b` corrected its semantic type and autocomplete metadata, and the fix was
  deployed to `https://campusflowcso56ac.vercel.app`
- the PSITS President created `[QA E2E] Real-Life Attendance Drill 2026-09-14`
  (`yQ6bUBFZIOceDLiTTYqp`), and the QA member registered through the normal event
  flow; a direct Firestore REST read confirmed the persisted `REGISTERED` record
- PM Time-in and PM Time-out were opened without granting location access; the
  application used its supported null-location path and explicitly warned that
  submissions would receive additional review
- camera access also remained unavailable, so both sessions used the documented
  last-resort manual flow with a required reason; each entered the independent
  verification queue at one of two approvals instead of becoming Present
- a PSITS Moderator was correctly prevented from approving another member before
  first having verified attendance, proving the verifier-presence gate
- the Super Admin queue originally lacked decision controls; commit `9654e17`
  added audited Approve/Reject actions backed by the existing trusted Vercel API,
  after which Super Admin supplied the second approval for both sessions
- both sessions were closed through the normal confirmation flow and published as
  Present. The member-facing Attendance page showed a 100% rate, two Present,
  zero Absent, and only the safe `Attendance recorded` status
- live testing found that the dashboard denominator and bulk absence actions used
  every organization member rather than event registrations. No unrelated
  absences were created. Commit `af89d4c` changed the roster boundary to registered
  attendees while retaining organization members as controlled walk-in lookup
  candidates; the deployed page then showed `1/1` and `All 1 accounted for`
- Firestore REST verification confirmed both canonical attendance records as
  `PRESENT`, both session documents as `closed`, and both private verification
  documents as `VERIFIED_CLEAN` with two approvers and server-recorded resolution
- the restricted immutable audit showed, for each session, the ordered
  `ATTENDANCE SESSION OPENED`, `MANUAL ATTENDANCE SUBMITTED`,
  `ATTENDANCE VERIFIED`, and `ATTENDANCE SESSION CLOSED` entries with the expected
  actors and manual-review reason

The QA event, registration, and attendance records are intentionally retained as
traceable development evidence. No camera or precise-location permission was
granted, no absence or fine was applied, and no production/default-branch data or
deployment was changed.

## Account, navigation, and identity regression coverage

- All 13 seeded development accounts authenticate through the application and
  resolve to the expected member, moderator, organization-admin, or Super Admin
  identity.
- Browser route checks verify that ordinary members cannot enter `/manage` or
  `/system`, moderators and organization admins can enter `/manage` but not
  `/system`, and Super Admin is kept in `/system`.
- Feed post and comment avatars resolve against the current canonical user
  profile. The browser check verifies successful Cloudinary image loading for a
  post author and commenter, with initials retained when a profile has no image.
- Organization membership lists, attendance rosters, checking officers,
  meetings, post approvals, cases, relationships, responses, and votes use the
  same canonical profile-photo behavior rather than permanently stale snapshots.

## Known platform limitations

The web app cannot attest that browser-provided GPS coordinates are genuine and
cannot guarantee timers while the browser is suspended, force-closed, logged out,
or denied location access. These observations are therefore supporting evidence,
not automatic guilt or revocation. Durable background location enforcement would
require a native client with OS background permission or an external scheduled
push workflow. Device installation IDs are privacy-conscious browser identifiers,
not hardware attestation; clearing site data or changing browser profiles creates
a new installation identity.
