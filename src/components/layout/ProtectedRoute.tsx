import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '../../providers/AuthProvider'
import { canManageMembership } from '../../utils/permissions'
import { Spinner } from '../ui/Spinner'
import { SplashScreen } from './SplashScreen'

interface ProtectedRouteProps {
  children: ReactNode
  requireSuperAdmin?: boolean
  requireMembership?: boolean
  requireOrgManagement?: boolean
}

export function ProtectedRoute({
  children,
  requireSuperAdmin,
  requireMembership,
  requireOrgManagement,
}: ProtectedRouteProps) {
  const {
    firebaseUid,
    profile,
    memberships,
    loading,
    dataLoading,
    isSuperAdmin,
    activeOrgId,
  } = useAuth()
  const location = useLocation()

  if (loading || (firebaseUid && dataLoading && memberships.length === 0)) {
    return <SplashScreen />
  }

  if (!firebaseUid) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />
  }

  if (loading) return <Spinner />

  if (!profile) {
    return <Navigate to="/login" replace />
  }

  if (requireSuperAdmin && !isSuperAdmin) {
    return <Navigate to="/dashboard" replace />
  }

  if (requireOrgManagement) {
    const activeMembership =
      memberships.find((membership) => membership.organizationId === activeOrgId) ?? memberships[0]
    if (!activeMembership && isSuperAdmin) return <Navigate to="/system" replace />
    if (!isSuperAdmin && !canManageMembership(activeMembership)) return <Navigate to="/feed" replace />
  }

  if (requireMembership && !isSuperAdmin && memberships.length === 0) {
    return (
      <div className="card">
        <h2 className="card-title">No organization membership</h2>
        <p className="text-secondary">
          Your account is not yet a member of any organization. Please contact the Super Admin or
          your organization administrator to be added.
        </p>
      </div>
    )
  }

  return <>{children}</>
}
