import type { ReactNode } from 'react'

export function Spinner({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="spinner-wrap" role="status" aria-live="polite">
      <div className="spinner" aria-hidden />
      <span className="text-secondary" style={{ marginLeft: 10, fontSize: 13.5 }}>
        {label}
      </span>
    </div>
  )
}

export function EmptyState({
  icon,
  title,
  subtitle,
  action,
}: {
  /** Lucide icon component, e.g. `CalendarDays`. Rendered inside a muted circle. */
  icon?: React.ComponentType<{ size?: number | string; strokeWidth?: number | string }>
  title: string
  subtitle?: string
  action?: ReactNode
}) {
  const Icon = icon
  return (
    <div className="empty-state">
      {Icon && (
        <div className="empty-icon" aria-hidden>
          <Icon size={24} strokeWidth={1.8} />
        </div>
      )}
      <div className="empty-title">{title}</div>
      {subtitle && <div className="empty-sub">{subtitle}</div>}
      {action && <div className="mt-16">{action}</div>}
    </div>
  )
}
