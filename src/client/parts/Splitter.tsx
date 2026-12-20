interface Props {
  label: string
  value: number
  min: number
  max: number
  onChange(value: number): void
}

export function Splitter({ label, value, min, max, onChange }: Props) {
  const clamp = (v: number) => Math.round(Math.min(max, Math.max(min, v)))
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
        if (e.key === 'ArrowLeft') onChange(clamp(value - step))
        if (e.key === 'ArrowRight') onChange(clamp(value + step))
      }}
      onPointerDown={(e) => {
        const start = e.clientX - value
        const el = e.currentTarget
        el.setPointerCapture(e.pointerId)
        el.onpointermove = (m) => onChange(clamp(m.clientX - start))
        el.onpointerup = () => (el.onpointermove = null)
      }}
    />
  )
}
