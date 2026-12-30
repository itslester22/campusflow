import { useEffect, useState, type ComponentType } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  Building2,
  CalendarCheck,
  CalendarDays,
  FileClock,
  GraduationCap,
  KeyRound,
  Megaphone,
  Settings,
  Ticket,
  Users,
} from 'lucide-react'
import { listUsers } from '../../services/users'
import { listOrganizations, listColleges } from '../../services/organizations'
import { listEvents } from '../../services/events'
import { listMeetings } from '../../services/meetings'
import { collection, getDocs } from 'firebase/firestore'
import { db } from '../../lib/firebase/client'
import { errorMessage } from '../../utils/format'

type IconType = ComponentType<{ size?: number | string; strokeWidth?: number | string }>

const primaryActions: Array<{ to: string; icon: IconType; title: string; copy: string }> = [
  {
    to: '/system/people',
    icon: Users,
    title: 'People',
    copy: 'Accounts, access, and organization memberships',
  },
  {
    to: '/system/organizations',
    icon: Building2,
    title: 'Organizations',
    copy: 'Organization profiles, administrators, and members',
  },
  {
    to: '/system/colleges',
    icon: GraduationCap,
    title: 'Colleges',
    copy: 'Campus hierarchy and organization placement',
  },
  {
    to: '/system/roles',
    icon: KeyRound,
    title: 'Roles & access',
    copy: 'Permission catalog and secure role templates',
  },
]

const supportActions: Array<{ to: string; icon: IconType; title: string; copy: string }> = [
  {
    to: '/system/announcements',
    icon: Megaphone,
    title: 'Announcements',
    copy: 'Publish campus-wide updates',
  },
  {
    to: '/system/activity',
    icon: FileClock,
    title: 'Activity log',
    copy: 'Review recent administrative actions',
  },
  {
    to: '/system/settings',
    icon: Settings,
    title: 'System settings',
    copy: 'Registration and maintenance controls',
  },
]

export function SuperAdminDashboardPage() {
  const [stats, setStats] = useState<Record<string, number> | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    const run = async () => {
      try {
        setError('')
        const [users, orgs, colleges, events, meetings, posts, attendance, registrations] =
          await Promise.all([
            listUsers(),
            listOrganizations(),
            listColleges(),
            listEvents(),
            listMeetings(),
            getDocs(collection(db, 'posts')),
            getDocs(collection(db, 'attendance')),
            getDocs(collection(db, 'registrations')),
          ])
        setStats({
          users: users.length,
          organizations: orgs.length,
          colleges: colleges.length,
          events: events.length,
          meetings: meetings.length,
          posts: posts.size,
          attendance: attendance.size,
          registrations: registrations.size,
        })
      } catch (err) {
        setError(errorMessage(err))
      }
    }
    run()
  }, [])

  const metrics = [
    ['People', stats?.users],
    ['Organizations', stats?.organizations],
    ['Colleges', stats?.colleges],
    ['Events', stats?.events],
    ['Meetings', stats?.meetings],
    ['Posts', stats?.posts],
    ['Registrations', stats?.registrations],
    ['Attendance', stats?.attendance],
  ] as const

  return (
    <div>
      {error && <div className="alert alert-error">{error}</div>}

      <div className="system-overview">
        <div>
          <section className="system-overview-intro">
            <div className="eyebrow">CampusFlow system administration</div>
            <h1 className="system-overview-title">
              Keep campus life <span>moving together.</span>
            </h1>
            <p className="system-overview-copy">
              Manage people and organizations from one clear view. Counts below come directly
              from the dedicated Firebase project.
            </p>
            <div className="system-metrics" aria-label="System summary">
              {metrics.map(([label, value]) => (
                <div className="system-metric" key={label}>
                  <div className="system-metric-value">{value ?? '…'}</div>
                  <div className="system-metric-label">{label}</div>
                </div>
              ))}
            </div>
          </section>

          <div className="section-head" style={{ margin: '30px 2px 10px' }}>
            <span className="section-head-title">Core administration</span>
          </div>
          <div className="system-actions">
            {primaryActions.map(({ to, icon: Icon, title, copy }) => (
              <Link className="system-action" to={to} key={to}>
                <span className="system-action-icon"><Icon size={19} /></span>
                <span>
                  <span className="system-action-title" style={{ display: 'block' }}>{title}</span>
                  <span className="system-action-copy" style={{ display: 'block' }}>{copy}</span>
                </span>
                <ArrowRight className="system-action-arrow" size={18} />
              </Link>
            ))}
          </div>
        </div>

        <aside>
          <div className="section-head" style={{ margin: '2px 2px 10px' }}>
            <span className="section-head-title">System tools</span>
          </div>
          <div className="system-actions">
            {supportActions.map(({ to, icon: Icon, title, copy }) => (
              <Link className="system-action" to={to} key={to}>
                <span className="system-action-icon"><Icon size={19} /></span>
                <span>
                  <span className="system-action-title" style={{ display: 'block' }}>{title}</span>
                  <span className="system-action-copy" style={{ display: 'block' }}>{copy}</span>
                </span>
                <ArrowRight className="system-action-arrow" size={18} />
              </Link>
            ))}
          </div>

          <div className="summary-bar" style={{ marginTop: 18 }}>
            <span className="event-meta-icon blue"><CalendarDays size={18} /></span>
            <div>
              <div className="text-strong">Live activity</div>
              <div className="text-sm text-secondary">
                {stats?.registrations ?? '…'} registrations and {stats?.attendance ?? '…'} attendance records
              </div>
            </div>
          </div>
          <div className="summary-bar" style={{ marginTop: 12 }}>
            <span className="event-meta-icon purple"><Ticket size={18} /></span>
            <div>
              <div className="text-strong">Campus calendar</div>
              <div className="text-sm text-secondary">
                {stats?.events ?? '…'} events and {stats?.meetings ?? '…'} meetings
              </div>
            </div>
          </div>
          <span className="sr-only"><CalendarCheck /></span>
        </aside>
      </div>
    </div>
  )
}
