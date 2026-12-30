import { useEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'
import { useAuth } from '../providers/AuthProvider'
import {
  ensureActivityTrackingStarted,
  flushActivityQueue,
  queueActivity,
  startActivitySession,
} from '../services/audit'

const readableControlName = (element: HTMLElement) => {
  const explicit = element.getAttribute('aria-label') || element.getAttribute('title')
  const text = explicit || element.textContent || element.getAttribute('name') || element.tagName.toLowerCase()
  return text.replace(/\s+/g, ' ').trim().slice(0, 100)
}

/**
 * Records meaningful interface activity without collecting passwords, search
 * terms, message bodies, or other text-field contents.
 */
export function ActivityTracker() {
  const { profile } = useAuth()
  const location = useLocation()
  const lastInteraction = useRef('')
  const currentRoute = `${location.pathname}${location.search}`

  useEffect(() => {
    if (!profile) return
    void ensureActivityTrackingStarted(profile)
    startActivitySession(profile)
  }, [profile])

  useEffect(() => {
    if (!profile) return
    queueActivity({
      actor: profile,
      action: 'Viewed page',
      targetType: 'route',
      targetId: location.pathname,
      details: currentRoute,
      category: 'NAVIGATION',
      route: currentRoute,
    })
  }, [currentRoute, location.pathname, profile])

  useEffect(() => {
    if (!profile) return

    const recordControl = (event: MouseEvent) => {
      const origin = event.target
      if (!(origin instanceof Element)) return
      const control = origin.closest<HTMLElement>('button, a, [role="button"], [role="tab"], [role="menuitem"]')
      if (!control || control.getAttribute('aria-disabled') === 'true' || control.hasAttribute('disabled')) return
      const name = readableControlName(control)
      const fingerprint = `${currentRoute}:${control.tagName}:${name}`
      if (fingerprint === lastInteraction.current) return
      lastInteraction.current = fingerprint
      setTimeout(() => {
        if (lastInteraction.current === fingerprint) lastInteraction.current = ''
      }, 600)
      queueActivity({
        actor: profile,
        action: control.tagName === 'A' ? 'Opened link' : 'Used control',
        targetType: control.getAttribute('role') || control.tagName.toLowerCase(),
        details: name,
        category: 'INTERACTION',
        route: currentRoute,
      })
    }

    const recordChoice = (event: Event) => {
      const control = event.target
      if (!(control instanceof HTMLSelectElement || control instanceof HTMLInputElement)) return
      if (control instanceof HTMLInputElement && !['checkbox', 'radio', 'file'].includes(control.type)) return
      const label = control.labels?.[0]?.textContent?.trim() || control.getAttribute('aria-label') || control.name || 'Form choice'
      queueActivity({
        actor: profile,
        action: control instanceof HTMLInputElement && control.type === 'file' ? 'Selected attachment' : 'Changed option',
        targetType: 'form_control',
        details: label.replace(/\s+/g, ' ').slice(0, 100),
        category: 'INTERACTION',
        route: currentRoute,
      })
    }

    const recordError = (event: ErrorEvent) => queueActivity({
      actor: profile,
      action: 'Client error',
      targetType: 'browser',
      details: (event.message || 'Unknown browser error').slice(0, 300),
      category: 'ERROR',
      route: currentRoute,
    })

    const recordRejection = (event: PromiseRejectionEvent) => queueActivity({
      actor: profile,
      action: 'Unhandled client error',
      targetType: 'browser',
      details: String(event.reason instanceof Error ? event.reason.message : event.reason).slice(0, 300),
      category: 'ERROR',
      route: currentRoute,
    })

    document.addEventListener('click', recordControl, true)
    document.addEventListener('change', recordChoice, true)
    window.addEventListener('error', recordError)
    window.addEventListener('unhandledrejection', recordRejection)
    return () => {
      document.removeEventListener('click', recordControl, true)
      document.removeEventListener('change', recordChoice, true)
      window.removeEventListener('error', recordError)
      window.removeEventListener('unhandledrejection', recordRejection)
    }
  }, [currentRoute, profile])

  useEffect(() => {
    const flush = () => void flushActivityQueue()
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', flush)
    return () => {
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', flush)
      void flushActivityQueue()
    }
  }, [])

  return null
}
