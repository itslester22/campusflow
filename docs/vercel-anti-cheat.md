# Vercel anti-cheat backend

The attendance anti-cheat backend runs as the authenticated Vercel Function at
`POST /api/anti-cheat`. Firebase remains on the Spark plan for Authentication and
Cloud Firestore. Cloudinary remains the media delivery and upload provider.

## Trust boundary

Every API request must include a Firebase ID token in the `Authorization: Bearer`
header. The server verifies the token with revocation checking, loads the canonical
`users/{uid}` document, rejects disabled accounts, and resolves organization roles
and permissions from Firestore. Browser-supplied role names, risk weights, user
names, verification state, and case outcomes are not trusted.

The server owns these mutations:

- rotating QR credential issuance, safe scanner lookup, and consumption
- attendance submission and QR replay evaluation
- verification approvals, officer reviews, and Integrity votes
- attendance session open/close and publication of verified attendance
- venue-anchor movement and movement-risk correlation
- device authentication history and account-switch correlation
- same-device scanner/subject detection
- timed location checkpoints and event/location-evasion correlation
- relationship graph aggregation, collusion detection, and approval-ring detection
- anti-cheat case aggregation and Super Admin resolution/override actions
- immutable attendance audit creation

Firestore Security Rules deny direct browser writes to protected collections. The
remaining attendance writes available to authorized officers are restricted to
creating `ABSENT` bookkeeping records and changing waiver/payment fields.

## Vercel runtime credentials

Use one of these server-only configurations, in preference order:

1. Vercel OIDC with Google Cloud Workload Identity Federation (recommended).
2. `FIREBASE_SERVICE_ACCOUNT_JSON` as a Vercel encrypted environment variable.
3. `FIREBASE_CLIENT_EMAIL` and `FIREBASE_PRIVATE_KEY` as encrypted variables.

For OIDC, configure:

- `GCP_PROJECT_ID`
- `GCP_PROJECT_NUMBER`
- `GCP_SERVICE_ACCOUNT_EMAIL`
- `GCP_WORKLOAD_IDENTITY_POOL_ID`
- `GCP_WORKLOAD_IDENTITY_POOL_PROVIDER_ID`

`EVENT_EVASION_DISTANCE_METERS` optionally sets the reliable-distance threshold
for Event Evasion. It accepts 100–50,000 meters and defaults to 1,000. The server
stores the effective threshold with each location checkpoint so later case review
uses the policy that was active when evidence was collected.

At runtime, the Function reads the platform-injected `x-vercel-oidc-token` header
and writes only that current short-lived token
and a non-secret external-account configuration into its temporary directory.
Firebase Admin then consumes that configuration as Application Default
Credentials. No service-account private key is created or persisted.

Never prefix privileged variables with `VITE_`; Vite-prefixed values are included
in the browser bundle. `ALLOWED_APP_ORIGINS` is optional for additional explicit
origins. Same-origin requests are accepted automatically.

## Deployment order

1. Configure the Vercel runtime identity/environment variables.
2. Deploy the `anti-cheat-dev` preview and exercise authenticated API flows.
3. Deploy `firestore.rules` only after the preview API is confirmed healthy.
4. Merge to `master` for the production Vercel deployment.

Deploying the rules first will intentionally block the old browser-authoritative
flows.

## Platform limitations

- Web browsers cannot prove that GPS coordinates came from untampered hardware.
  The server validates coordinate shape, timing, ownership, session state, and
  distance from the canonical venue, but treats GPS as evidence rather than proof.
- A browser tab cannot reliably execute background work after it is suspended,
  force-closed, logged out, or deprived of location permission. The 10/20/30-minute
  checks run while the app remains active; missing or newly unavailable location is
  recorded as evasion evidence where prior state supports that conclusion.
- Vercel Functions are request-driven, so there is no continuous background GPS
  watcher. Durable checks would require a native mobile client with OS background
  permissions or an external scheduled/push workflow.
- Device installation IDs are privacy-conscious browser identifiers, not hardware
  attestation. Clearing site data or using another browser/profile can create a new
  installation identity.
