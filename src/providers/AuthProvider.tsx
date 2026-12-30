import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import type { Membership, UserProfile } from '../types'
import { fetchUserProfile, logout, observeAuth } from '../services/auth'
import { observeMembershipsByUser } from '../services/memberships'
import { syncAllSuperAdminMemberships } from '../services/superAdminMemberships'
import {
  recordDeviceAuthentication,
  recordDeviceSignOut,
  touchDeviceSession,
} from '../services/deviceIntegrity'

interface AuthContextShape {
  firebaseUid: string | null
  profile: UserProfile | null
  memberships: Membership[]
  loading: boolean
  dataLoading: boolean
  isSuperAdmin: boolean
  activeOrgId: string | null
  setActiveOrgId: (orgId: string | null) => void
  refreshProfile: () => Promise<void>
  signOut: () => Promise<void>
}

const AuthContext = createContext<AuthContextShape | undefined>(undefined)
const ACTIVE_ORGANIZATION_SESSION_KEY = 'campusflow.activeOrganizationId'

function readActiveOrganization(): string | null {
  try {
    return window.sessionStorage.getItem(ACTIVE_ORGANIZATION_SESSION_KEY)
  } catch {
    return null
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [firebaseUid, setFirebaseUid] = useState<string | null>(null)
  const [profile, setProfile] = useState<UserProfile | null>(null)
  const [memberships, setMemberships] = useState<Membership[]>([])
  const [authLoading, setAuthLoading] = useState(true)
  const [dataLoading, setDataLoading] = useState(false)
  const [activeOrgId, setActiveOrgIdState] = useState<string | null>(readActiveOrganization)

  const setActiveOrgId = useCallback((orgId: string | null) => {
    setActiveOrgIdState(orgId)
    try {
      if (orgId) window.sessionStorage.setItem(ACTIVE_ORGANIZATION_SESSION_KEY, orgId)
      else window.sessionStorage.removeItem(ACTIVE_ORGANIZATION_SESSION_KEY)
    } catch {
      // Session storage can be unavailable in hardened/private browser contexts.
    }
  }, [])

  useEffect(() => {
    const unsub = observeAuth(async (uid) => {
      setAuthLoading(true)
      setFirebaseUid(uid)
      if (!uid) {
        setProfile(null)
        setMemberships([])
        setActiveOrgId(null)
        setAuthLoading(false)
        return
      }
      try {
        const p = await fetchUserProfile(uid)
        if (!p || p.disabled) {
          // No profile or disabled account: sign out immediately.
          await logout().catch(() => undefined)
          setProfile(null)
          setFirebaseUid(null)
          setAuthLoading(false)
          return
        }
        setProfile(p)
      } catch {
        setProfile(null)
      }
      setAuthLoading(false)
    })
    return unsub
  }, [setActiveOrgId])

  useEffect(() => {
    if (!firebaseUid) return
    setDataLoading(true)
    const unsub = observeMembershipsByUser(
      firebaseUid,
      (ms) => {
        setMemberships(ms)
        setDataLoading(false)
      },
      () => setDataLoading(false)
    )
    return unsub
  }, [firebaseUid])

  useEffect(() => {
    if (!profile) return
    void recordDeviceAuthentication(profile).catch(() => undefined)
    const timer = window.setInterval(() => void touchDeviceSession(), 60_000)
    return () => window.clearInterval(timer)
  }, [profile])

  useEffect(() => {
    if (profile?.globalRole !== 'SUPER_ADMIN') return
    void syncAllSuperAdminMemberships().catch(() => undefined)
  }, [profile])

  // Keep the selected organization when it is still available; otherwise use the first membership.
  useEffect(() => {
    const selectionIsAvailable = memberships.some(
      (membership) => membership.organizationId === activeOrgId
    )
    if (memberships.length > 0 && !selectionIsAvailable) {
      setActiveOrgId(memberships[0]!.organizationId)
    }
    if (memberships.length === 0 && profile?.globalRole !== 'SUPER_ADMIN') {
      // no-op; member may have no org yet
    }
  }, [memberships, activeOrgId, profile, setActiveOrgId])

  const signOut = useCallback(async () => {
    if (profile) await recordDeviceSignOut(profile).catch(() => undefined)
    await logout()
    setProfile(null)
    setMemberships([])
    setActiveOrgId(null)
  }, [profile, setActiveOrgId])

  /** Reloads the signed-in user's Firestore profile (e.g. after an edit). */
  const refreshProfile = useCallback(async () => {
    if (!firebaseUid) return
    const fresh = await fetchUserProfile(firebaseUid)
    if (fresh && !fresh.disabled) setProfile(fresh)
  }, [firebaseUid])

  const isSuperAdmin = profile?.globalRole === 'SUPER_ADMIN'

  const value = useMemo<AuthContextShape>(
    () => ({
      firebaseUid,
      profile,
      memberships,
      loading: authLoading,
      dataLoading,
      isSuperAdmin,
      activeOrgId,
      setActiveOrgId,
      refreshProfile,
      signOut,
    }),
    [firebaseUid, profile, memberships, authLoading, dataLoading, isSuperAdmin, activeOrgId, setActiveOrgId, refreshProfile, signOut]
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextShape {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
