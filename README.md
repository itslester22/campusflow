# CampusFlow

**Open-source college event scheduling, multi-tier organization management, and anti-cheat QR attendance platform.**

CampusFlow helps colleges and student organizations publish campus events, prevent venue & resource conflicts automatically, and track attendance securely using rotating QR passes backed by device and location integrity checks. Built with React, TypeScript, Vite, and Firebase (Authentication, Cloud Firestore, Security Rules, and optional Vercel API routes).

---

## Screenshots

### Organization Community Feed
![CampusFlow Community Feed](screenshots/feed_desktop.png)

### Events Directory & Registration
![CampusFlow Events Directory](screenshots/events_desktop.png)

### Anti-Cheat Integrity Command Center
![CampusFlow Integrity Command Center](screenshots/integrity_desktop.png)

### Event Attendance Dashboard
![CampusFlow Event Attendance Dashboard](screenshots/attendance_desktop.png)

---

## Key Features

- **Anti-Cheat QR Attendance** — Rotating time-bound QR session passes (`qrRotation.ts`), HMAC/nonce verification, device fingerprint tracking, geofence/location integrity follow-ups, monitoring-only vs. enforced integrity modes, and Super Admin review controls.
- **Hierarchical CSP Event Scheduling** — Automatic event checklist workflow with venue and resource conflict detection (`SCHEDULING.md`) plus a scheduling benchmark harness (`npm run benchmark:scheduling`).
- **Multi-Tier Role-Based Access Control (RBAC)** — Global Super Admin, Organization Admin, Officer/Moderator (with granular per-officer permission templates), and Member roles enforced directly in `firestore.rules`.
- **OCR Student ID Scanning** — Built-in Tesseract.js ID parser to streamline member identity checks during onboarding and events.
- **Campus Community & Organization Tools** — Feeds, post approval queues, announcements, private personal calendars across all roles, attendance dashboards, fines calculator, PDF/image export (`jspdf`, `html2canvas`), and built-in bug reporting with automatic version tracking.
- **Optional Cloudinary Media Uploads** — Direct unsigned uploads for avatars, event covers, and bug evidence (`src/services/storage.ts` + `src/lib/cloudinary.ts`) with automatic optimization (`f_auto,q_auto`).

---

## Tech Stack

- **Frontend:** React 18, TypeScript, Vite 7, React Router 7, Lucide Icons
- **Backend & Security:** Firebase Authentication, Cloud Firestore, Firestore Security Rules, optional Vercel Serverless API routes (`api/`)
- **Anti-Cheat & Attendance:** `qrcode`, `html5-qrcode`, `tesseract.js`, `jspdf`, `html2canvas`
- **Testing & Quality:** Vitest, `@firebase/rules-unit-testing`, ESLint

---

## Getting Started

```bash
git clone https://github.com/itslester22/campusflow.git
cd campusflow
npm install
cp .env.example .env
npm run dev
```

Fill in your own Firebase project values (and optional Cloudinary unsigned upload preset) inside `.env`. See [`.env.example`](./.env.example) for every variable name.

### Local Emulator Quickstart

Set `VITE_USE_FIREBASE_EMULATORS=true` in `.env`, then run the Auth & Firestore emulators locally:

```bash
firebase emulators:start --only auth,firestore --project campusflow-demo
```

Seed sample data with `FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 npm run seed`.

Update `.firebaserc` with your own Firebase project ID before deploying rules or indexes:

```bash
firebase deploy --only firestore:rules,firestore:indexes
```

### Scripts

- `npm run dev` — Start the Vite development server
- `npm run build` — Type-check client + API routes and build into `dist/`
- `npm run typecheck:api` — Type-check serverless API routes (`tsconfig.api.json`)
- `npm run lint` — Run ESLint
- `npm test` — Run Vitest suite
- `npm run test:rules` — Run Firestore security rules & integration tests inside Firebase Emulator
- `npm run benchmark:scheduling` — Run the hierarchical CSP scheduling benchmark harness
- `npm run seed` — Seed sample organizations & accounts into your Firebase project (requires `VITE_FIREBASE_API_KEY` & `FIREBASE_PROJECT_ID`, or emulator host env vars)

---

## Documentation

- [ALGORITHMS.md](./ALGORITHMS.md) — Anti-cheat integrity & scheduling algorithm overview
- [SCHEDULING.md](./SCHEDULING.md) — Hierarchical CSP scheduling & venue conflict detection
- [docs/anti-cheat-qa.md](./docs/anti-cheat-qa.md) — Anti-cheat QA checklist & scenarios

---

## Release Versions

`package.json` is the single source of release versions: `version` for CampusFlow and `antiCheatVersion` for the anti-cheat module (re-exported via `src/config/versions.ts`).

---

## License

This project is licensed under the [MIT License](./LICENSE).
