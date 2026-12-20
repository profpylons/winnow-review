import type { Side } from './feedback.js'

interface Hunk {
  oldStart: number
  oldCount: number
  newStart: number
  newCount: number
  lines: string[]
}

function hunks(patch: string): Hunk[] {
  const out: Hunk[] = []
  for (const line of patch.split('\n')) {
    const h = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line)
    if (h) out.push({ oldStart: +h[1], oldCount: +(h[2] ?? 1), newStart: +h[3], newCount: +(h[4] ?? 1), lines: [] })
    else if (out.length && /^[ +-]/.test(line)) out.at(-1)!.lines.push(line)
  }
  return out
}

/** Maps a line number in the old side of a one-file patch to the new side; undefined when the line was removed or changed. */
export function lineMap(patch: string): (line: number) => number | undefined {
  const parsed = hunks(patch)
  return (line) => {
    let offset = 0
    for (const h of parsed) {
      // A hunk that only inserts (oldCount 0) sits after oldStart, so oldStart itself is untouched.
      const first = h.oldCount === 0 ? h.oldStart + 1 : h.oldStart
      if (line < first) break
      if (line < first + h.oldCount) {
        let [o, n] = [h.oldStart, h.newStart]
        for (const l of h.lines) {
          if (l[0] === ' ') {
            if (o === line) return n
            o++, n++
          } else if (l[0] === '-') {
            if (o === line) return undefined
            o++
          } else n++
        }
      }
      offset = h.newStart + h.newCount - (first + h.oldCount)
    }
    return line + offset
  }
}

/** Whether a line appears in the patch on the given side: the only lines GitHub accepts a review comment on. */
export function inDiff(patch: string, side: Side, line: number): boolean {
  return hunks(patch).some((h) => {
    const [start, count] = side === 'additions' ? [h.newStart, h.newCount] : [h.oldStart, h.oldCount]
    return line >= start && line < start + count
  })
}
