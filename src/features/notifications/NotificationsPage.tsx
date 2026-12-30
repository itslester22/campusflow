import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Bell, CalendarDays, ClipboardCheck, Megaphone, Trash2, Users, Building2, Cog } from 'lucide-react'
import { useAuth } from '../../providers/AuthProvider'
import { useToast } from '../../providers/ToastProvider'
import { PageHeader } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { Spinner, EmptyState } from '../../components/ui/Spinner'
import { Badge } from '../../components/ui/Badge'
import { observeMyNotifications, markRead, markAllRead, deleteNotification } from '../../services/notifications'
import { errorMessage, timeAgo } from '../../utils/format'
import type { AppNotification } from '../../types'

const TYPE_LABELS: Record<AppNotification['type'], string> = {
  EVENT: 'Event',
  MEETING: 'Meeting',
  ANNOUNCEMENT: 'Announcement',
  ATTENDANCE: 'Attendance',
  ORG: 'Organization',
  SYSTEM: 'System',
}

const TYPE_ICONS: Record<AppNotification['type'], React.ComponentType<{ size?: number | string }>> = {
  EVENT: CalendarDays,
  MEETING: Users,
  ANNOUNCEMENT: Megaphone,
  ATTENDANCE: ClipboardCheck,
  ORG: Building2,
  SYSTEM: Cog,
}

export function NotificationsPage() {
  const { profile } = useAuth()
  const toast = useToast()
  const navigate = useNavigate()
  const [items, setItems] = useState<AppNotification[] | null>(null)
  const [filter, setFilter] = useState<'all' | 'unread'>('all')

  useEffect(() => {
    if (!profile) return
    const unsub = observeMyNotifications(
      profile.uid,
      (list) => setItems(list),
      () => setItems([])
    )
    return unsub
  }, [profile])

  const filtered = (items ?? []).filter((n) => filter === 'all' || !n.read)
  const unreadCount = (items ?? []).filter((n) => !n.read).length

  const handleOpen = async (n: AppNotification) => {
    try {
      if (!n.read) await markRead(n.id, true)
      if (n.link) navigate(n.link)
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }

  return (
    <div className="content-narrow">
      <PageHeader
        title="Notifications"
        subtitle={unreadCount > 0 ? `${unreadCount} unread notification${unreadCount === 1 ? '' : 's'}` : 'You are all caught up.'}
        actions={
          unreadCount > 0 && (
            <Button
              variant="secondary"
              onClick={async () => {
                if (!profile) return
                try {
                  await markAllRead(profile.uid)
                  toast.success('All notifications marked as read.')
                } catch (err) {
                  toast.error(errorMessage(err))
                }
              }}
            >
              Mark all as read
            </Button>
          )
        }
      />

      <div className="row mb-16" style={{ gap: 6 }}>
        <Button size="sm" variant={filter === 'all' ? 'primary' : 'secondary'} onClick={() => setFilter('all')}>
          All
        </Button>
        <Button size="sm" variant={filter === 'unread' ? 'primary' : 'secondary'} onClick={() => setFilter('unread')}>
          Unread
        </Button>
      </div>

      {items === null ? (
        <Spinner label="Loading notifications…" />
      ) : filtered.length === 0 ? (
        <EmptyState icon={Bell} title="No notifications" subtitle="Notifications about events, meetings, and announcements will appear here." />
      ) : (
        <div className="card" style={{ padding: 0 }}>
          {filtered.map((n) => (
            <div key={n.id} className={`notif-item ${n.read ? '' : 'unread'}`} onClick={() => handleOpen(n)} role="button" tabIndex={0}
              onKeyDown={(e) => { if (e.key === 'Enter') handleOpen(n) }}>
              <span className="notif-type-icon" aria-hidden>
                {(() => { const I = TYPE_ICONS[n.type]; return <I size={17} /> })()}
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="row" style={{ gap: 6 }}>
                  <span className="notif-title">{n.title}</span>
                  <Badge>{TYPE_LABELS[n.type]}</Badge>
                </div>
                <div className="notif-msg">{n.message}</div>
                <div className="notif-time">{timeAgo(n.createdAt)}</div>
              </div>
              {!n.read && <div className="unread-dot" aria-label="Unread" />}
              <button
                className="icon-btn icon-btn-sm"
                aria-label="Delete notification"
                onClick={async (e) => {
                  e.stopPropagation()
                  try {
                    await deleteNotification(n.id)
                  } catch (err) {
                    toast.error(errorMessage(err))
                  }
                }}
              >
                <Trash2 size={15} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
