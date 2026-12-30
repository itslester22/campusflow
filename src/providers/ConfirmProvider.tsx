import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { AlertTriangle, Trash2 } from 'lucide-react'
import { Modal } from '../components/ui/Modal'
import { Button } from '../components/ui/Button'

interface ConfirmOptions {
  title: string
  message: string
  warningLabel?: string
  confirmLabel?: string
  cancelLabel?: string
  tone?: 'danger' | 'warning'
  icon?: 'trash' | 'alert'
  /** When set, the confirm button stays disabled until the user types this exact phrase. */
  confirmPhrase?: string
}

type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>

const ConfirmContext = createContext<ConfirmFn | undefined>(undefined)

interface PendingState extends ConfirmOptions {
  resolve: (ok: boolean) => void
}

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<PendingState | null>(null)
  const pendingRef = useRef<PendingState | null>(null)
  const [phraseInput, setPhraseInput] = useState('')

  const confirm = useCallback<ConfirmFn>((options) => {
    return new Promise<boolean>((resolve) => {
      const state = { ...options, resolve }
      pendingRef.current = state
      setPhraseInput('')
      setPending(state)
    })
  }, [])

  const settle = useCallback((ok: boolean) => {
    pendingRef.current?.resolve(ok)
    pendingRef.current = null
    setPending(null)
  }, [])

  const value = useMemo(() => confirm, [confirm])

  const tone = pending?.tone ?? 'danger'
  const icon = pending?.icon ?? (tone === 'danger' ? 'trash' : 'alert')

  const phraseSatisfied = !pending?.confirmPhrase || phraseInput.trim().toLowerCase() === pending.confirmPhrase.toLowerCase()

  const handleClose = useCallback(() => settle(false), [settle])

  return (
    <ConfirmContext.Provider value={value}>
      {children}
      <Modal
        open={!!pending}
        onClose={handleClose}
        title={pending?.title ?? ''}
        size="sm"
      >
        {pending && (
          <div className="confirm-body">
            <span className={`confirm-icon ${tone}`} aria-hidden>
              {icon === 'trash' ? <Trash2 size={22} /> : <AlertTriangle size={22} />}
            </span>
            {pending.warningLabel && <div className="confirm-warning-label">{pending.warningLabel}</div>}
            <div className="confirm-title">{pending.title}</div>
            <p className="confirm-message">{pending.message}</p>
            {pending.confirmPhrase && (
              <div className="field" style={{ width: '100%', marginTop: 14, marginBottom: 0 }}>
                <input
                  className="input"
                  style={{ textAlign: 'center' }}
                  placeholder={`Type “${pending.confirmPhrase}” to confirm`}
                  value={phraseInput}
                  onChange={(e) => setPhraseInput(e.target.value)}
                  aria-label={`Type ${pending.confirmPhrase} to confirm`}
                  autoComplete="off"
                />
              </div>
            )}
            <div className="confirm-actions">
              <Button variant="secondary" onClick={() => settle(false)}>
                {pending.cancelLabel ?? 'Cancel'}
              </Button>
              <Button
                variant={tone === 'danger' ? 'danger' : 'primary'}
                onClick={() => settle(true)}
                disabled={!phraseSatisfied}
              >
                {pending.confirmLabel ?? (tone === 'danger' ? 'Delete' : 'Confirm')}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </ConfirmContext.Provider>
  )
}

export function useConfirm(): ConfirmFn {
  const ctx = useContext(ConfirmContext)
  if (!ctx) throw new Error('useConfirm must be used within ConfirmProvider')
  return ctx
}
