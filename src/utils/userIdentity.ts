import type { UserProfile } from '../types'

export interface IdentitySnapshot {
  displayName?: string | null
  email?: string | null
  photoURL?: string | null
}

/** Prefer the current canonical profile, falling back to historical snapshots only when absent. */
export function currentIdentity(canonical: UserProfile | undefined, snapshot: IdentitySnapshot) {
  return {
    displayName: canonical?.displayName?.trim() || snapshot.displayName?.trim() || 'Unknown user',
    email: canonical?.email || snapshot.email || null,
    // A canonical null means the user intentionally removed their current photo.
    photoURL: canonical ? canonical.photoURL ?? null : snapshot.photoURL ?? null,
  }
}
