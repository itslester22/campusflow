import { useEffect, useState } from 'react'
import { getUsersByIds } from '../services/users'
import type { UserProfile } from '../types'

export type UserDirectory = Record<string, UserProfile>

/**
 * Resolves denormalized identities back to the canonical `users/{uid}` profile.
 * Firestore records keep identity snapshots for historical readability, while
 * this directory makes current names and profile photos consistent everywhere.
 */
export function useUserDirectory(userIds: readonly (string | null | undefined)[]): UserDirectory {
  const key = [...new Set(userIds.filter((value): value is string => Boolean(value)))]
    .sort()
    .join('\u001f')
  const [directory, setDirectory] = useState<UserDirectory>({})

  useEffect(() => {
    let current = true
    const ids = key ? key.split('\u001f') : []
    if (ids.length === 0) {
      setDirectory({})
      return () => { current = false }
    }

    void getUsersByIds(ids)
      .then((profiles) => {
        if (current) setDirectory(Object.fromEntries(profiles.map((profile) => [profile.uid, profile])))
      })
      .catch(() => {
        if (current) setDirectory({})
      })

    return () => { current = false }
  }, [key])

  return directory
}
