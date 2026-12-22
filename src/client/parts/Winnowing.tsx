import { useEffect, useState, type CSSProperties } from 'react'

/** A wait: grain tossed from a winnowing basket falls back and chaff blows away, under a line that changes every 3 s. */
export function Winnowing({ puns, status }: { puns: string[]; status: string }) {
  const [n, setN] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => setN((i) => i + 1), 3000)
    return () => clearInterval(timer)
  }, [])
  return (
    <div className="winnowing">
      <div className="basket" aria-hidden="true">
        {[0, 1, 2, 3, 4, 5, 6].map((i) => (
          <i key={i} className={i % 2 ? 'chaff' : 'grain'} style={{ '--i': i } as CSSProperties} />
        ))}
      </div>
      <p className="pun" aria-hidden="true">
        {puns[n % puns.length]}
      </p>
      <p className="muted" role="status">
        {status}
      </p>
    </div>
  )
}
