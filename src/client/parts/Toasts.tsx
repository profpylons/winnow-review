import { useCallback, useEffect, useState } from 'react'

export interface Toast {
  id: number
  text: string
}

let next = 0

export function useToasts(): [Toast[], (text: string) => void, (id: number) => void] {
  const [toasts, setToasts] = useState<Toast[]>([])
  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), [])
  const show = useCallback((text: string) => setToasts((t) => [...t, { id: next++, text }]), [])
  return [toasts, show, dismiss]
}

function Item({ toast, onDismiss }: { toast: Toast; onDismiss(id: number): void }) {
  useEffect(() => {
    const timer = setTimeout(() => onDismiss(toast.id), 9000)
    return () => clearTimeout(timer)
  }, [toast.id, onDismiss])
  return (
    <div className="toast">
      <span>{toast.text}</span>
      <button type="button" className="icon" aria-label="Dismiss" onClick={() => onDismiss(toast.id)}>
        ✕
      </button>
    </div>
  )
}

export function Toasts({ toasts, onDismiss }: { toasts: Toast[]; onDismiss(id: number): void }) {
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <Item key={t.id} toast={t} onDismiss={onDismiss} />
      ))}
    </div>
  )
}
