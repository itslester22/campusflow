import type { ReactNode } from 'react'
import { AlertTriangle, CheckCircle2, Info } from 'lucide-react'

type BadgeColor = 'default' | 'green' | 'red' | 'yellow' | 'blue'

export function Badge({
  color = 'default',
  children,
}: {
  color?: BadgeColor
  children: ReactNode
}) {
  const cls = color === 'default' ? 'badge' : `badge badge-${color}`
  return <span className={cls}>{children}</span>
}

export function Alert({
  kind = 'info',
  children,
}: {
  kind?: 'info' | 'error' | 'success' | 'warning'
  children: ReactNode
}) {
  const Icon = kind === 'error' ? AlertTriangle : kind === 'success' ? CheckCircle2 : kind === 'warning' ? AlertTriangle : Info
  return (
    <div className={`alert alert-${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      <Icon size={16} aria-hidden />
      <div>{children}</div>
    </div>
  )
}
