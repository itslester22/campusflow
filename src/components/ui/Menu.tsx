import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

export interface MenuItem {
  kind?: 'item' | 'separator' | 'header'
  label?: string
  sublabel?: string
  icon?: ReactNode
  danger?: boolean
  disabled?: boolean
  selected?: boolean
  onSelect?: () => void
}

interface MenuProps {
  open: boolean
  onClose: () => void
  /** Element the menu is anchored to (usually the trigger button). */
  anchor: HTMLElement | null
  items: MenuItem[]
  align?: 'left' | 'right'
}

/**
 * Dropdown menu rendered in a portal, positioned against its anchor.
 * Closes on outside click, Escape, and scroll/reposition.
 */
export function Menu({ open, onClose, anchor, items, align = 'left' }: MenuProps) {
  const menuRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)

  useLayoutEffect(() => {
    if (!open || !anchor) {
      setPos(null)
      return
    }
    const place = () => {
      const rect = anchor.getBoundingClientRect()
      const menuEl = menuRef.current
      const menuW = menuEl?.offsetWidth ?? 230
      const menuH = menuEl?.offsetHeight ?? 200
      let left = align === 'right' ? rect.right - menuW : rect.left
      left = Math.max(8, Math.min(left, window.innerWidth - menuW - 8))
      let top = rect.bottom + 6
      if (top + menuH > window.innerHeight - 8) {
        // Flip above if there is more room
        top = Math.max(8, rect.top - menuH - 6)
      }
      setPos({ top, left })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open, anchor, align])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open || !anchor || !pos) return null

  return createPortal(
    <>
      <div className="menu-backdrop" onMouseDown={onClose} aria-hidden />
      <div className="menu" ref={menuRef} role="menu" style={{ top: pos.top, left: pos.left }}>
        {items.map((item, i) => {
          if (item.kind === 'separator') return <div key={i} className="menu-sep" role="separator" />
          if (item.kind === 'header')
            return (
              <div key={i} className="menu-header">
                {item.label}
              </div>
            )
          return (
            <button
              key={i}
              role={item.selected === undefined ? 'menuitem' : 'menuitemradio'}
              aria-checked={item.selected === undefined ? undefined : item.selected}
              className={`menu-item ${item.danger ? 'danger' : ''} ${item.selected ? 'selected' : ''}`}
              disabled={item.disabled}
              onClick={() => {
                onClose()
                item.onSelect?.()
              }}
            >
              {item.icon}
              <span>
                {item.label}
                {item.sublabel && <span className="menu-sub">{item.sublabel}</span>}
              </span>
            </button>
          )
        })}
      </div>
    </>,
    document.body
  )
}
