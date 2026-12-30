import { describe, expect, it } from 'vitest'
import type { Membership } from '../src/types'
import { canManageMembership } from '../src/utils/permissions'

function membership(overrides: Partial<Membership>): Membership {
  return {
    id: 'membership',
    userId: 'user',
    organizationId: 'org',
    role: 'MEMBER',
    status: 'ACTIVE',
    permissions: [],
    ...overrides,
  }
}

describe('canManageMembership', () => {
  it('admits organization admins and moderators', () => {
    expect(canManageMembership(membership({ role: 'ADMIN' }))).toBe(true)
    expect(canManageMembership(membership({ role: 'MODERATOR' }))).toBe(true)
  })

  it('admits a member only when an organization-management permission is assigned', () => {
    expect(canManageMembership(membership({ permissions: ['manageMembers'] }))).toBe(true)
    expect(canManageMembership(membership({ permissions: ['createPost'] }))).toBe(false)
  })

  it('rejects a regular member and a missing membership', () => {
    expect(canManageMembership(membership({}))).toBe(false)
    expect(canManageMembership(membership({ role: 'ADMIN', status: 'INACTIVE' }))).toBe(false)
    expect(canManageMembership(undefined)).toBe(false)
  })
})
