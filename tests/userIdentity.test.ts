import { describe, expect, it } from 'vitest'
import { currentIdentity } from '../src/utils/userIdentity'
import type { UserProfile } from '../src/types'

const canonical: UserProfile = {
  uid: 'member-1',
  displayName: 'Current Member',
  email: 'current@example.test',
  globalRole: 'USER',
  disabled: false,
  photoURL: 'https://res.cloudinary.com/demo/image/upload/current.png',
}

describe('canonical user identity', () => {
  it('replaces stale names and profile photos in denormalized records', () => {
    expect(currentIdentity(canonical, {
      displayName: 'Old Name',
      email: 'old@example.test',
      photoURL: 'https://example.test/old.png',
    })).toEqual({
      displayName: 'Current Member',
      email: 'current@example.test',
      photoURL: 'https://res.cloudinary.com/demo/image/upload/current.png',
    })
  })

  it('keeps a historical snapshot when no canonical profile can be loaded', () => {
    expect(currentIdentity(undefined, {
      displayName: 'Historical Member',
      email: 'history@example.test',
      photoURL: 'https://example.test/history.png',
    })).toEqual({
      displayName: 'Historical Member',
      email: 'history@example.test',
      photoURL: 'https://example.test/history.png',
    })
  })

  it('does not resurrect a stale image after the user removes their photo', () => {
    expect(currentIdentity({ ...canonical, photoURL: null }, {
      displayName: 'Old Name',
      photoURL: 'https://example.test/old.png',
    }).photoURL).toBeNull()
  })
})
