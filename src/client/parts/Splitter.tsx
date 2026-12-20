interface Props {
  label: string
  value: number
  min: number
  max: number
  onChange(value: number): void
}

export function Splitter({ label, value, min, max, onChange }: Props) {
  const clamp = (v: number) => Math.round(Math.min(max, Math.max(min, v)))
  // The pane before may have grown past `value` to fill spare width; drag from what is on screen.
  const shown = (el: Element) => el.previousElementSibling?.getBoundingClientRect().width ?? value
  return (
    <div
      className="splitter"
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 64 : 16
        if (e.key === 'ArrowLeft') onChange(clamp(shown(e.currentTarget) - step))
        if (e.key === 'ArrowRight') onChange(clamp(shown(e.currentTarget) + step))
      }}
      onPointerDown={(e) => {
        const start = e.clientX - shown(e.currentTarget)
        const el = e.currentTarget
        el.setPointerCapture(e.pointerId)
        el.onpointermove = (m) => onChange(clamp(m.clientX - start))
        el.onpointerup = () => (el.onpointermove = null)
      }}
    />
  )
}
