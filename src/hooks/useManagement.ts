import { useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../providers/AuthProvider'
import { canManageMembership } from '../utils/permissions'

/**
 * Access + navigation helpers for the management shells.
 * Super admins manage the whole system; org admins and moderators
 * with management permissions manage their active organization.
 */
export function useManagement() {
  const { memberships, isSuperAdmin, activeOrgId } = useAuth()
  const navigate = useNavigate()

  const activeMembership =
    memberships.find((m) => m.organizationId === activeOrgId) ?? memberships[0]

  const canManageOrg = canManageMembership(activeMembership)

  const canManage = isSuperAdmin || canManageOrg

  const managementRoot = isSuperAdmin ? '/system' : '/manage'

  const enterManagement = useCallback(() => {
    navigate(managementRoot)
  }, [navigate, managementRoot])

  const enterOrganizationManagement = useCallback(() => {
    navigate('/manage/overview')
  }, [navigate])

  const exitToCommunity = useCallback(() => {
    navigate('/feed')
  }, [navigate])

  return {
    canManage,
    canManageOrg,
    activeMembership,
    managementRoot,
    enterManagement,
    enterOrganizationManagement,
    exitToCommunity,
  }
}
