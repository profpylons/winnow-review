export interface Suggestion {
  start: number // first and last replaced line of the file before the edit, 1-based
  end: number
  original: string[]
  replacement: string[]
}

/** What an edit of `before` changed, widened to cover lines start..end; undefined when nothing changed. */
export function suggestionFrom(before: string, after: string, start: number, end: number): Suggestion | undefined {
  if (before === after) return undefined
  const a = before.split('\n')
  const b = after.split('\n')
  let top = 0
  while (top < a.length && top < b.length && a[top] === b[top]) top++
  let tail = 0
  while (tail < a.length - top && tail < b.length - top && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++
  const from = Math.min(start, top + 1)
  const to = Math.max(end, a.length - tail)
  return { start: from, end: to, original: a.slice(from - 1, to), replacement: b.slice(from - 1, b.length - (a.length - to)) }
}

/** A GitHub review comment proposing `replacement` for the lines it is on. */
export function suggestionBody(note: string, replacement: string[]): string {
  const longest = Math.max(0, ...replacement.map((l) => Math.max(0, ...(l.match(/`+/g) ?? []).map((run) => run.length))))
  const fence = '`'.repeat(Math.max(3, longest + 1))
  return [note, `${fence}suggestion\n${replacement.map((l) => `${l}\n`).join('')}${fence}`].filter(Boolean).join('\n\n')
}
