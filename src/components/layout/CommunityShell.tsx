import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import type { LucideIcon } from 'lucide-react'
import {
  ArrowLeftRight,
  Bell,
  Building2,
  Bug,
  CircleDollarSign,
  CalendarDays,
  CalendarRange,
  ClipboardCheck,
  FileClock,
  Fingerprint,
  GraduationCap,
  Home,
  Info,
  KeyRound,
  ListChecks,
  LogOut,
  Megaphone,
  MessageSquareWarning,
  MapPin,
  Menu as MenuIcon,
  Moon,
  QrCode,
  ScanLine,
  Search,
  Settings,
  ShieldCheck,
  ShieldAlert,
  Sun,
  User,
  Users,
  X,
} from 'lucide-react'
import { useAuth } from '../../providers/AuthProvider'
import { useTheme } from '../../providers/ThemeProvider'
import { useToast } from '../../providers/ToastProvider'
import { useManagement } from '../../hooks/useManagement'
import { Avatar } from '../ui/Avatar'
import { OrganizationLogo } from '../ui/OrganizationLogo'
import { Menu } from '../ui/Menu'
import { roleLabel } from '../../utils/permissions'
import { observeMyNotifications } from '../../services/notifications'
import { getOrganization } from '../../services/organizations'
import { listEventsForUser } from '../../services/events'
import { listAnnouncementsForUser } from '../../services/announcements'
import type { Announcement, EventItem, Organization } from '../../types'
import { endActivitySession, flushActivityQueue } from '../../services/audit'

type NavItem = {
  to: string
  label: string
  icon: LucideIcon
  end?: boolean
}

type NavEntry = NavItem | { section: string }

const communityNav: NavEntry[] = [
  { section: 'Community' },
  { to: '/feed', label: 'Home', icon: Home },
  { to: '/overview', label: 'Overview', icon: ShieldCheck },
  { section: 'Discover' },
  { to: '/events', label: 'Events', icon: CalendarDays },
  { to: '/calendar', label: 'Calendar', icon: CalendarRange },
  { to: '/announcements', label: 'Announcements', icon: Megaphone },
  { section: 'My activity' },
  { to: '/qr-pass', label: 'QR Pass', icon: QrCode },
  { to: '/attendance', label: 'Attendance', icon: ClipboardCheck },
  { to: '/notifications', label: 'Notifications', icon: Bell },
  { section: 'Support' },
  { to: '/report-bug', label: 'Report a bug', icon: Bug },
  { to: '/about', label: 'About', icon: Info },
]

const studentMobileNav: Array<{ to: string; label: string; icon: LucideIcon; fab?: true; end?: boolean }> = [
  { to: '/feed', label: 'Feed', icon: Home, end: true },
  { to: '/calendar', label: 'Calendar', icon: CalendarRange, end: true },
  { to: '/qr-pass', label: 'QR Pass', icon: QrCode, fab: true as const },
  { to: '/events', label: 'Events', icon: CalendarDays, end: true },
  { to: '/overview', label: 'Overview', icon: ShieldCheck, end: true },
]

const officerMobileNav: Array<{ to: string; label: string; icon: LucideIcon; fab?: true; end?: boolean }> = [
  { to: '/manage', label: 'Feed', icon: Home, end: true },
  { to: '/manage/calendar', label: 'Calendar', icon: CalendarRange },
  { to: '/manage/attendance', label: 'Scanner', icon: ScanLine, fab: true as const },
  { to: '/manage/events', label: 'Events', icon: CalendarDays },
  { to: '/manage/overview', label: 'Overview', icon: ShieldCheck },
]

const systemMobileNav: Array<{ to: string; label: string; icon: LucideIcon; fab?: true; end?: boolean }> = [
  { to: '/system', label: 'System', icon: ShieldCheck, end: true },
  { to: '/system/people', label: 'People', icon: Users },
  { to: '/system/integrity', label: 'Integrity', icon: ShieldAlert, fab: true as const },
  { to: '/system/organizations', label: 'Organizations', icon: Building2 },
  { to: '/system/activity', label: 'Activity', icon: FileClock },
]

type ManageNavItem = {
  to: string
  label: string
  icon: LucideIcon
  end?: boolean
  moderationOnly?: boolean
}

type ManageNavEntry = ManageNavItem | { section: string }

const orgManageNav: ManageNavEntry[] = [
  { section: 'Workspace' },
  { to: '/manage', label: 'Feed', icon: Home, end: true },
  { to: '/manage/overview', label: 'Overview', icon: ShieldCheck, end: false },
  { section: 'Content & schedule' },
  { to: '/manage/post-approvals', label: 'Post approvals', icon: ListChecks, end: false, moderationOnly: true },
  { to: '/manage/announcements', label: 'Announcements', icon: Megaphone, end: false },
  { to: '/manage/events', label: 'Events', icon: CalendarDays, end: false },
  { to: '/manage/calendar', label: 'Calendar', icon: CalendarRange, end: false },
  { to: '/manage/scheduling', label: 'Event scheduling', icon: CalendarRange, end: false },
  { section: 'People & attendance' },
  { to: '/manage/attendance', label: 'Scanner', icon: ScanLine, end: false },
  { to: '/manage/fines', label: 'Fines', icon: CircleDollarSign, end: false },
  { to: '/manage/members', label: 'Members', icon: User, end: false },
  { section: 'Access & settings' },
  { to: '/manage/roles', label: 'Roles & access', icon: KeyRound, end: false },
  { to: '/manage/settings', label: 'Organization', icon: Settings, end: false },
  { section: 'Support' },
  { to: '/manage/report-bug', label: 'Report a bug', icon: Bug, end: false },
  { to: '/manage/about', label: 'About', icon: Info, end: false },
]

const systemManageNav: ManageNavEntry[] = [
  { section: 'System' },
  { to: '/system', label: 'System overview', icon: ShieldCheck, end: true },
  { to: '/system/people', label: 'People', icon: Users, end: false },
  { to: '/system/organizations', label: 'Organizations', icon: Building2, end: false },
  { to: '/system/colleges', label: 'Colleges', icon: GraduationCap, end: false },
  { to: '/system/roles', label: 'Roles & access', icon: KeyRound, end: false },
  { to: '/system/announcements', label: 'Announcements', icon: Megaphone, end: false },
  { to: '/system/scheduling', label: 'Event scheduling', icon: CalendarRange, end: false },
  { section: 'Attendance integrity' },
  { to: '/manage/attendance', label: 'Scanner', icon: ScanLine, end: false },
  { to: '/system/integrity', label: 'Command center', icon: ShieldAlert, end: true },
  { to: '/system/integrity/signals', label: 'Identity & networks', icon: Fingerprint, end: false },
  { to: '/system/integrity/presence', label: 'Presence & patterns', icon: MapPin, end: false },
  { to: '/system/integrity/reviews', label: 'Reviews & cases', icon: ListChecks, end: false },
  { to: '/system/integrity/audit', label: 'Integrity audit', icon: FileClock, end: false },
  { to: '/system/integrity/settings', label: 'Integrity settings', icon: Settings, end: false },
  { section: 'Operations' },
  { to: '/system/bug-reports', label: 'Bug reports', icon: MessageSquareWarning, end: false },
  { to: '/system/activity', label: 'Activity log', icon: FileClock, end: false },
  { to: '/system/report-bug', label: 'Report a bug', icon: Bug, end: false },
  { to: '/system/settings', label: 'System settings', icon: Settings, end: false },
  { to: '/system/about', label: 'About', icon: Info, end: false },
]

export function CommunityShell() {
  const { profile, memberships, isSuperAdmin, activeOrgId, setActiveOrgId, signOut } = useAuth()
  const { theme, palette, toggleTheme, setPalette } = useTheme()
  const toast = useToast()
  const navigate = useNavigate()
  const location = useLocation()
  const {
    canManage,
    activeMembership,
    enterManagement,
    enterOrganizationManagement,
    exitToCommunity,
  } = useManagement()

  const [mobileOpen, setMobileOpen] = useState(false)
  const [unread, setUnread] = useState(0)
  const [activeOrg, setActiveOrg] = useState<Organization | null>(null)
  const [organizationsById, setOrganizationsById] = useState<Record<string, Organization>>({})
  const [avatarMenuOpen, setAvatarMenuOpen] = useState(false)
  const avatarBtnRef = useRef<HTMLButtonElement>(null)

  // Global search state
  const [query, setQuery] = useState('')
  const [searchFocused, setSearchFocused] = useState(false)
  const [searchIndex, setSearchIndex] = useState<{
    events: EventItem[]
    announcements: Announcement[]
  } | null>(null)
  const searchRef = useRef<HTMLDivElement>(null)

  const isFeed = location.pathname === '/feed' || location.pathname === '/manage'
  const isSystemArea = location.pathname.startsWith('/system')
  const isOrgManageArea = location.pathname.startsWith('/manage')
  const isManageArea = isOrgManageArea || isSystemArea
  const canReviewMemberPosts =
    isSuperAdmin ||
    activeMembership?.role === 'ADMIN' ||
    activeMembership?.role === 'MODERATOR' ||
    (activeMembership?.permissions ?? []).includes('moderatePosts')
  const manageNav = isSystemArea
    ? systemManageNav
    : orgManageNav.filter((item) => !('to' in item) || !item.moderationOnly || canReviewMemberPosts)
  const bottomNav = isSystemArea ? systemMobileNav : isOrgManageArea ? officerMobileNav : studentMobileNav

  useEffect(() => {
    setMobileOpen(false)
    setQuery('')
    setSearchFocused(false)
  }, [location.pathname])

  useEffect(() => {
    if (!profile) return
    const unsub = observeMyNotifications(
      profile.uid,
      (items) => setUnread(items.filter((n) => !n.read).length),
      () => undefined
    )
    return unsub
  }, [profile])

  useEffect(() => {
    if (activeOrgId) {
      getOrganization(activeOrgId)
        .then((organization) => {
          setActiveOrg(organization)
          if (organization) {
            setOrganizationsById((current) => ({ ...current, [organization.id]: organization }))
          }
        })
        .catch(() => setActiveOrg(null))
    } else {
      setActiveOrg(null)
    }
  }, [activeOrgId])

  useEffect(() => {
    let cancelled = false
    const organizationIds = [...new Set(memberships.map((membership) => membership.organizationId))]
    if (organizationIds.length === 0) {
      setOrganizationsById({})
      return
    }
    Promise.all(organizationIds.map((organizationId) => getOrganization(organizationId)))
      .then((organizations) => {
        if (cancelled) return
        setOrganizationsById(
          Object.fromEntries(
            organizations
              .filter((organization): organization is Organization => Boolean(organization))
              .map((organization) => [organization.id, organization])
          )
        )
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [memberships])

  // Lazy-build the search index the first time search is used
  useEffect(() => {
    if (!searchFocused || searchIndex) return
    const orgIds = memberships.map((m) => m.organizationId)
    Promise.all([
      listEventsForUser({ organizationIds: orgIds, isSuperAdmin }),
      listAnnouncementsForUser({
        organizationIds: orgIds,
        collegeId: profile?.collegeId ?? null,
        isSuperAdmin,
      }),
    ])
      .then(([events, announcements]) => setSearchIndex({ events, announcements }))
      .catch(() => setSearchIndex({ events: [], announcements: [] }))
  }, [searchFocused, searchIndex, memberships, isSuperAdmin, profile])

  const searchResults = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!searchIndex || q.length < 2) return null
    const events = searchIndex.events
      .filter((e) => e.title.toLowerCase().includes(q))
      .slice(0, 4)
    const announcements = searchIndex.announcements
      .filter((a) => a.title.toLowerCase().includes(q))
      .slice(0, 3)
    return { events, announcements }
  }, [query, searchIndex])

  // Right-rail digest data
  const [railEvents, setRailEvents] = useState<EventItem[]>([])
  const [railAnnouncements, setRailAnnouncements] = useState<Announcement[]>([])

  useEffect(() => {
    if (!isFeed) return
    const orgIds = memberships.map((m) => m.organizationId)
    let cancelled = false
    Promise.all([
      listEventsForUser({ organizationIds: orgIds, isSuperAdmin }),
      listAnnouncementsForUser({
        organizationIds: orgIds,
        collegeId: profile?.collegeId ?? null,
        isSuperAdmin,
      }),
    ])
      .then(([events, announcements]) => {
        if (cancelled) return
        const today = new Date()
        const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
        setRailEvents(
          events
            .filter((e) => e.date >= todayStr)
            .sort((a, b) => (a.date < b.date ? -1 : 1))
            .slice(0, 4)
        )
        setRailAnnouncements(announcements.slice(0, 3))
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [isFeed, memberships, isSuperAdmin, profile])

  const roleText = isSuperAdmin
    ? 'Global Super Admin'
    : (() => {
        const m = memberships.find((x) => x.organizationId === activeOrgId)
        return m ? roleLabel(m.role, m.officerPosition) : 'Member'
      })()

  const enterManagementWithToast = () => {
    enterManagement()
    toast.info(isSuperAdmin ? 'Switched to system administration.' : 'Switched to managing view.')
  }

  const enterOrganizationManagementWithToast = () => {
    enterOrganizationManagement()
    toast.info(`Managing ${activeOrg?.acronym || activeOrg?.name || 'organization'}.`)
  }

  const switchOrganization = (organizationId: string, openWorkspace = false) => {
    setActiveOrgId(organizationId)
    const membership = memberships.find((item) => item.organizationId === organizationId)
    if (openWorkspace) navigate('/manage/overview')
    toast.info(`Switched to ${membership?.organizationAcronym || membership?.organizationName || 'organization'}.`)
  }

  const organizationRail = (openWorkspace: boolean) => (
    <>
      <div className="rail-section">Organizations</div>
      {memberships.map((membership) => (
        <button
          key={membership.id}
          className={`rail-org ${membership.organizationId === activeOrgId ? 'active' : ''}`}
          onClick={() => switchOrganization(membership.organizationId, openWorkspace)}
          title={membership.organizationName}
        >
          <OrganizationLogo
            className="rail-org-logo"
            src={organizationsById[membership.organizationId]?.imageURL}
            acronym={membership.organizationAcronym}
            name={membership.organizationName}
            pixelSize={96}
          />
          <span style={{ minWidth: 0 }}>
            <span className="rail-org-name">
              {membership.organizationAcronym || membership.organizationName}
            </span>
            <span className="rail-org-role" style={{ display: 'block' }}>
              {roleLabel(membership.role, membership.officerPosition)}
            </span>
          </span>
        </button>
      ))}
    </>
  )

  const exitToCommunityWithToast = () => {
    exitToCommunity()
    toast.info('Switched to community view.')
  }

  const handleSignOut = async () => {
    await flushActivityQueue()
    endActivitySession()
    await signOut()
    toast.info('You have been signed out.')
    navigate('/login')
  }

  const avatarMenu = (
    <Menu
      open={avatarMenuOpen}
      onClose={() => setAvatarMenuOpen(false)}
      anchor={avatarBtnRef.current}
      align="right"
      items={[
        {
          kind: 'header',
          label: profile?.displayName ?? 'Account',
        },
        {
          label: 'View profile',
          icon: <User size={17} />,
          onSelect: () => navigate('/profile'),
        },
        {
          label: 'Organization overview',
          icon: <ShieldCheck size={17} />,
          onSelect: () => navigate('/overview'),
        },
        { kind: 'separator' },
        { kind: 'header', label: 'Color theme' },
        {
          label: 'Light green theme',
          sublabel: palette === 'green' ? 'Current · Original emerald palette' : 'Original emerald palette',
          icon: <span className="theme-swatch green" aria-hidden />,
          selected: palette === 'green',
          onSelect: () => setPalette('green'),
        },
        {
          label: 'Purple theme',
          sublabel: palette === 'purple' ? 'Current theme' : 'Lavender classic',
          icon: <span className="theme-swatch purple" aria-hidden />,
          selected: palette === 'purple',
          onSelect: () => setPalette('purple'),
        },
        {
          label: 'Monochrome theme',
          sublabel: palette === 'mono' ? 'Current theme' : 'Quiet and neutral',
          icon: <span className="theme-swatch mono" aria-hidden />,
          selected: palette === 'mono',
          onSelect: () => setPalette('mono'),
        },
        {
          label: theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode',
          icon: theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />,
          onSelect: toggleTheme,
        },
        ...(canManage
          ? [
              {
                label: isManageArea
                  ? 'Back to community'
                  : isSuperAdmin
                    ? 'System administration'
                    : 'Switch to managing',
                sublabel: isManageArea ? 'Return to the member experience' : isSuperAdmin ? 'Global controls' : 'Organization tools',
                icon: <Settings size={17} />,
                onSelect: isManageArea ? exitToCommunityWithToast : enterManagementWithToast,
              } as const,
            ]
          : []),
        ...(isSuperAdmin && isSystemArea
          ? [
              {
                label: 'Organization workspace',
                sublabel: activeOrg?.acronym || activeOrg?.name || 'Selected organization',
                icon: <Building2 size={17} />,
                onSelect: enterOrganizationManagementWithToast,
              } as const,
            ]
          : []),
        ...(isSuperAdmin && isOrgManageArea
          ? [
              {
                label: 'System administration',
                sublabel: 'Global controls',
                icon: <ShieldAlert size={17} />,
                onSelect: enterManagementWithToast,
              } as const,
            ]
          : []),
        { kind: 'separator' },
        {
          label: 'Sign out',
          danger: true,
          icon: <LogOut size={17} />,
          onSelect: handleSignOut,
        },
      ]}
    />
  )

  const leftRail = (
    <aside className="rail-left" aria-label="Primary">
      <div className="rail-context">
        <span className="rail-context-mark" aria-hidden>
          {activeOrg?.imageURL ? (
            <img className="rail-context-logo" src={activeOrg.imageURL} alt="" />
          ) : isSystemArea ? (
            <img className="rail-context-logo" src="/campusflow-logo.svg" alt="" />
          ) : (
            <span className="rail-context-fallback">
              {(activeOrg?.acronym || activeOrg?.name || 'CF').slice(0, 4)}
            </span>
          )}
        </span>
        <span style={{ minWidth: 0 }}>
          <span className="rail-context-eyebrow">
            {isSystemArea ? 'System administration' : isOrgManageArea ? 'Managing' : 'Community'}
          </span>
          <span className="rail-context-title">
            {isSystemArea ? 'CF' : activeOrg?.acronym || activeOrg?.name || 'Campus'}
          </span>
        </span>
      </div>
      {isManageArea ? (
        <>
          <nav style={{ display: 'flex', flexDirection: 'column', gap: 2, marginTop: 8 }}>
            {manageNav.map((item) => 'section' in item ? (
              <div className="rail-section" key={`section-${item.section}`}>{item.section}</div>
            ) : (
              <NavLink
                key={item.to}
                to={item.to}
                state={item.to.endsWith('/report-bug') ? { from: `${location.pathname}${location.search}` } : undefined}
                end={item.end}
                className={({ isActive }) => `rail-link ${isActive ? 'active' : ''}`}
              >
                <span className="rail-link-icon" aria-hidden>
                  <item.icon size={19} strokeWidth={1.9} />
                </span>
                {item.label}
              </NavLink>
            ))}
          </nav>

          {isSystemArea && isSuperAdmin && memberships.length > 0 && organizationRail(true)}

          {isOrgManageArea && isSuperAdmin && (
            <>
              <div className="rail-section">Global controls</div>
              <NavLink to="/system" className="rail-link">
                <span className="rail-link-icon" aria-hidden>
                  <ShieldAlert size={19} strokeWidth={1.9} />
                </span>
                System administration
              </NavLink>
            </>
          )}

          {isOrgManageArea && memberships.length > 1 && organizationRail(true)}

        </>
      ) : (
        <>
          <nav style={{ display: 'flex', flexDirection: 'column', gap: 2, marginTop: 8 }}>
            {communityNav.map((item) => 'section' in item ? (
              <div className="rail-section" key={`section-${item.section}`}>{item.section}</div>
            ) : (
              <NavLink
                key={item.to}
                to={item.to}
                state={item.to.endsWith('/report-bug') ? { from: `${location.pathname}${location.search}` } : undefined}
                className={({ isActive }) => `rail-link ${isActive ? 'active' : ''}`}
              >
                <span className="rail-link-icon" aria-hidden>
                  <item.icon size={19} strokeWidth={1.9} />
                  {item.to === '/notifications' && unread > 0 && (
                    <span className="notif-dot">{unread > 99 ? '99+' : unread}</span>
                  )}
                </span>
                {item.label}
              </NavLink>
            ))}
          </nav>

          {memberships.length > 1 && organizationRail(false)}

        </>
      )}
    </aside>
  )

  const todayStr = (() => {
    const t = new Date()
    return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`
  })()
  const daysUntil = (dateStr: string) =>
    Math.max(0, Math.round((new Date(dateStr + 'T00:00:00').getTime() - new Date(todayStr + 'T00:00:00').getTime()) / 86400000))

  const rightRail = (
    <aside className="rail-right" aria-label="Highlights">
      {activeOrg && (
        <div className="rail-card">
          <div className="org-card-head">
            <OrganizationLogo
              className="org-card-logo"
              src={activeOrg.imageURL}
              acronym={activeOrg.acronym}
              name={activeOrg.name}
              pixelSize={128}
            />
            <div style={{ minWidth: 0 }}>
              <div className="org-card-name">{activeOrg.name}</div>
              <div className="org-card-sub">{roleText}</div>
            </div>
          </div>
          {canManage ? (
            <button
              className="btn btn-secondary btn-sm btn-block"
              style={{ marginTop: 12 }}
              onClick={isSuperAdmin ? enterOrganizationManagementWithToast : enterManagementWithToast}
            >
              <Settings size={14} /> Manage organization
            </button>
          ) : (
            <Link
              to="/overview"
              className="btn btn-secondary btn-sm btn-block"
              style={{
                marginTop: 12,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                textDecoration: 'none',
              }}
            >
              <ShieldCheck size={14} /> Organization overview
            </Link>
          )}
        </div>
      )}

      <div>
        <div className="section-head" style={{ margin: '2px 2px 10px' }}>
          <span className="section-head-title">Upcoming events</span>
          <Link to="/events" className="see-all">See all</Link>
        </div>
        {railEvents.length === 0 && (
          <div className="rail-card"><div className="rail-empty">Nothing scheduled yet.</div></div>
        )}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {railEvents.map((e) => {
            const du = daysUntil(e.date)
            const pct = e.capacity ? Math.min(100, Math.round(((e.registeredCount ?? 0) / e.capacity) * 100)) : null
            return (
              <Link key={e.id} to={`/events/${e.id}`} className="evt-chip">
                <span className="row1">
                  <span>{e.category}</span>
                  <span className="days">{du === 0 ? 'Today' : du === 1 ? 'Tomorrow' : `In ${du} days`}</span>
                </span>
                <span className="title">{e.title}</span>
                <span className="meta">
                  {e.startTime ?? 'All day'} · {e.location}
                </span>
                {pct !== null && (
                  <span className="progress-row">
                    <span className="progress-track" aria-hidden>
                      <span className="progress-fill" style={{ width: `${pct}%`, background: 'currentColor', opacity: 0.5 }} />
                    </span>
                    <span>{e.registeredCount ?? 0}/{e.capacity}</span>
                  </span>
                )}
              </Link>
            )
          })}
        </div>
      </div>

      <div>
        <div className="section-head" style={{ margin: '14px 2px 10px' }}>
          <span className="section-head-title">Announcements</span>
          <Link to="/announcements" className="see-all">See all</Link>
        </div>
        {railAnnouncements.length === 0 && (
          <div className="rail-card"><div className="rail-empty">No announcements yet.</div></div>
        )}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {railAnnouncements.map((a) => {
            return (
              <Link key={a.id} to="/announcements" className="evt-chip rail-accent-card" style={{ opacity: a.published === false ? 0.65 : 1 }}>
                <span className="row1">
                  <span>{a.category}</span>
                  {!a.published && <span className="days">Draft</span>}
                </span>
                <span className="title">{a.title}</span>
                <span className="meta">{a.authorName}</span>
              </Link>
            )
          })}
        </div>
      </div>
    </aside>
  )

  return (
    <div className="community">
      <header className="appbar">
        <button
          className="icon-btn mobile-only"
          onClick={() => setMobileOpen(true)}
          aria-label="Open menu"
        >
          <MenuIcon size={21} />
        </button>
        <Link to="/feed" className="appbar-brand">
          <img src="/campusflow-logo.svg" alt="CampusFlow" className="brand-logo-img" width={36} height={36} />
          <span className="appbar-brand-text">CampusFlow</span>
        </Link>

        <div className="appbar-search" ref={searchRef}>
          <span className="icon-inline" aria-hidden>
            <Search size={16} />
          </span>
          <input
            className="input"
            type="search"
            placeholder="Search events and announcements"
            aria-label="Search events and announcements"
            value={query}
            onFocus={() => setSearchFocused(true)}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && searchResults && searchResults.events[0]) {
                navigate(`/events/${searchResults.events[0].id}`)
                setQuery('')
              }
              if (e.key === 'Escape') setSearchFocused(false)
            }}
          />
          {searchFocused && searchResults && (
            <div className="search-pop">
              {searchResults.events.length === 0 && searchResults.announcements.length === 0 && (
                <div className="search-pop-empty">No matches for “{query.trim()}”</div>
              )}
              {searchResults.events.map((e) => (
                <button
                  key={e.id}
                  className="search-pop-item"
                  onClick={() => {
                    navigate(`/events/${e.id}`)
                    setQuery('')
                  }}
                >
                  <CalendarDays size={16} />
                  {e.title}
                  <span className="kind">Event</span>
                </button>
              ))}
              {searchResults.announcements.map((a) => (
                <button
                  key={a.id}
                  className="search-pop-item"
                  onClick={() => {
                    navigate('/announcements')
                    setQuery('')
                  }}
                >
                  <Megaphone size={16} />
                  {a.title}
                  <span className="kind">Notice</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="appbar-actions">
          {canManage && (
            <button
              className="mode-switch"
              onClick={isManageArea ? exitToCommunityWithToast : enterManagementWithToast}
              title={isManageArea ? 'Back to community view' : 'Switch to managing view'}
              aria-label={isManageArea ? 'Back to community view' : 'Switch to managing view'}
            >
              <ArrowLeftRight size={15} />
            </button>
          )}
          <NavLink to="/notifications" className="icon-btn appbar-tool" title="Notifications" aria-label={`Notifications${unread > 0 ? `, ${unread} unread` : ''}`}>
            <Bell size={20} />
            {unread > 0 && <span className="notif-dot">{unread > 99 ? '99+' : unread}</span>}
          </NavLink>
          <button
            className="icon-btn appbar-tool"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            {theme === 'dark' ? <Sun size={19} /> : <Moon size={18} />}
          </button>
          <button
            ref={avatarBtnRef}
            className="appbar-identity"
            onClick={() => setAvatarMenuOpen((o) => !o)}
            aria-haspopup="menu"
            aria-expanded={avatarMenuOpen}
            aria-label="Account menu"
          >
            <Avatar name={profile?.displayName} src={profile?.photoURL} size={36} />
            <span className="who">
              <span className="nm">{profile?.displayName}</span>
              <span className="rl">{roleText}</span>
            </span>
          </button>
          {avatarMenu}
        </div>
      </header>

      <div className={`community-body ${isFeed ? 'community-body-feed' : ''}`}>
        {leftRail}
        <div
          className={isFeed ? 'feed-col' : 'community-content'}
          style={isManageArea && !isFeed ? { maxWidth: 1040 } : undefined}
        >
          <Outlet />
        </div>
        {isFeed && rightRail}
      </div>

      {/* Mobile menu panel */}
      {mobileOpen && (
        <>
          <div className="sidebar-backdrop show" onClick={() => setMobileOpen(false)} aria-hidden />
          <aside className="sidebar open" style={{ width: 280 }} aria-label="Menu">
            <div className="sidebar-brand">
              <img src="/campusflow-logo.svg" alt="CampusFlow" className="brand-logo-img" width={34} height={34} style={{ borderRadius: 9 }} />
              <div>
                <div className="brand-name">CampusFlow</div>
                <div className="brand-sub">{roleText}</div>
              </div>
              <button
                className="icon-btn"
                style={{ marginLeft: 'auto' }}
                onClick={() => setMobileOpen(false)}
                aria-label="Close menu"
              >
                <X size={19} />
              </button>
            </div>
            <nav className="sidebar-nav">
              {isManageArea ? (
                <>
                  {manageNav.map((item) => 'section' in item ? (
                    <div className="nav-section" key={`section-${item.section}`}>{item.section}</div>
                  ) : (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      state={item.to.endsWith('/report-bug') ? { from: `${location.pathname}${location.search}` } : undefined}
                      end={item.end}
                      className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
                    >
                      <span className="nav-icon" aria-hidden>
                        <item.icon size={18} />
                      </span>
                      {item.label}
                    </NavLink>
                  ))}
                  {isOrgManageArea && isSuperAdmin && (
                    <>
                      <div className="nav-section">Global controls</div>
                      <NavLink to="/system" className="nav-link">
                        <span className="nav-icon" aria-hidden>
                          <ShieldAlert size={18} />
                        </span>
                        System administration
                      </NavLink>
                    </>
                  )}
                </>
              ) : (
                <>
                  {communityNav.map((item) => 'section' in item ? (
                    <div className="nav-section" key={`section-${item.section}`}>{item.section}</div>
                  ) : (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      state={item.to.endsWith('/report-bug') ? { from: `${location.pathname}${location.search}` } : undefined}
                      className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
                    >
                      <span className="nav-icon" aria-hidden>
                        <item.icon size={18} />
                      </span>
                      {item.label}
                      {item.to === '/notifications' && unread > 0 && (
                        <span className="badge badge-red" style={{ marginLeft: 'auto', padding: '0 7px' }}>
                          {unread > 99 ? '99+' : unread}
                        </span>
                      )}
                    </NavLink>
                  ))}

                </>
              )}
              {memberships.length > 1 && (
                <>
                  <div className="nav-section">Organizations</div>
                  {memberships.map((m) => (
                    <button
                      key={m.id}
                      className={`nav-link ${m.organizationId === activeOrgId ? 'active' : ''}`}
                      onClick={() => switchOrganization(m.organizationId, isManageArea)}
                    >
                      <OrganizationLogo
                        className="nav-icon rail-org-logo"
                        src={organizationsById[m.organizationId]?.imageURL}
                        acronym={m.organizationAcronym}
                        name={m.organizationName}
                        pixelSize={96}
                      />
                      {m.organizationAcronym || m.organizationName}
                    </button>
                  ))}
                </>
              )}
              <div className="nav-section">Account</div>
              <NavLink to="/profile" className="nav-link">
                <span className="nav-icon" aria-hidden>
                  <User size={18} />
                </span>
                Profile
              </NavLink>
            </nav>
            <div className="sidebar-footer">
              <button className="user-chip" onClick={handleSignOut}>
                <Avatar name={profile?.displayName} src={profile?.photoURL} size={34} />
                <span className="user-chip-info">
                  <span className="user-chip-name">{profile?.displayName}</span>
                  <span className="user-chip-role">Sign out</span>
                </span>
                <LogOut size={16} aria-hidden style={{ color: 'var(--text-tertiary)' }} />
              </button>
            </div>
          </aside>
        </>
      )}

      <nav className="bottom-nav" aria-label="Primary">
        {bottomNav.map((item) => {
          const Fab = (item as { fab?: boolean }).fab
          const isEnd = (item as { end?: boolean }).end
          return (
            <NavLink end={isEnd} key={`${item.to}-${item.label}`} to={item.to} className={({ isActive }) => `bottom-nav-item${isActive ? ' active' : ''}${Fab ? ' fab' : ''}`}>
              <item.icon size={Fab ? 24 : 22} strokeWidth={1.9} aria-hidden />
              {item.label}
              {item.to === '/notifications' && unread > 0 && <span className="notif-dot">{unread > 99 ? '99+' : unread}</span>}
            </NavLink>
          )
        })}
      </nav>
    </div>
  )
}
