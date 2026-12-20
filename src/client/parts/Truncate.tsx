import type { ReactNode } from 'react'

export function Truncate({ text, className, children }: { text: string; className?: string; children?: ReactNode }) {
  return (
    <span
      className={`truncate ${className ?? ''}`}
      onMouseEnter={(e) => {
        const el = e.currentTarget
        if (el.scrollWidth > el.clientWidth) el.title = text
        else el.removeAttribute('title')
      }}
    >
      {children ?? text}
    </span>
  )
}
