import { useEffect, useRef, useState } from 'react'
import { reducedMotion } from './motion'

const fmt = new Intl.NumberFormat()

/** A number that rolls to each new value. */
export function Count({ value, prefix = '', className }: { value: number; prefix?: string; className?: string }) {
  const [shown, setShown] = useState(value)
  const from = useRef(value)
  useEffect(() => {
    if (reducedMotion()) return setShown((from.current = value))
    const start = performance.now()
    const begin = from.current
    let frame = requestAnimationFrame(function step(now) {
      const t = Math.min(1, (now - start) / 600)
      const current = Math.round(begin + (value - begin) * (1 - (1 - t) ** 3))
      setShown((from.current = current))
      if (t < 1) frame = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(frame)
  }, [value])
  return (
    <span className={className}>
      {prefix}
      {fmt.format(shown)}
    </span>
  )
}
