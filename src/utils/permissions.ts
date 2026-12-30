import type { Membership, Permission } from '../types'
import { ALL_PERMISSIONS } from '../types'

/** All permissions a super admin implicitly holds. */
export const SUPER_ADMIN_PERMISSIONS: Permission[] = [...ALL_PERMISSIONS]

/** Default permission set for organization ADMIN role (informational; ADMIN is implicit-all). */
export const ADMIN_DEFAULT_PERMISSIONS: Permission[] = [...ALL_PERMISSIONS]

export const ORG_MANAGE_PERMISSIONS: Permission[] = [
  'moderatePosts',
  'manageMembers',
  'manageRoles',
  'managePermissions',
  'manageOrganization',
  'manageOrganizationSettings',
]

/**
 * Effective permissions for the current user within a given organization.
 * Super admin: everything. ADMIN: everything in the org. Others: assigned permissions.
 */
export function effectivePermissions(
  membership: Membership | undefined,
  isSuperAdmin: boolean
): Permission[] {
  if (isSuperAdmin) return SUPER_ADMIN_PERMISSIONS
  if (!membership) return []
  if (membership.role === 'ADMIN') return SUPER_ADMIN_PERMISSIONS
  return membership.permissions ?? []
}

export function hasPermission(
  memberships: Membership[],
  isSuperAdmin: boolean,
  organizationId: string,
  permission: Permission
): boolean {
  if (isSuperAdmin) return true
  const m = memberships.find((x) => x.organizationId === organizationId)
  return effectivePermissions(m, false).includes(permission)
}

export function isMemberOf(memberships: Membership[], organizationId: string): boolean {
  return memberships.some((m) => m.organizationId === organizationId)
}

export function getMembership(
  memberships: Membership[],
  organizationId: string
): Membership | undefined {
  return memberships.find((m) => m.organizationId === organizationId)
}

export function canManageMembership(membership: Membership | undefined): boolean {
  return !!membership &&
    membership.status !== 'INACTIVE' &&
    (membership.role === 'ADMIN' ||
      membership.role === 'MODERATOR' ||
      (membership.permissions ?? []).some((permission) => ORG_MANAGE_PERMISSIONS.includes(permission)))
}

export function roleLabel(role: string, officerPosition?: string | null): string {
  if (role === 'ADMIN') return officerPosition ? `${officerPosition} (Admin)` : 'Admin'
  if (role === 'MODERATOR') return officerPosition ? `${officerPosition} (Moderator)` : 'Moderator'
  return 'Member'
}
