export interface Suggestion {
  start: number // first and last replaced line of the file before the edit, 1-based
  end: number
  original: string[]
  replacement: string[]
}

/** What an edit of `before` changed, widened to cover lines start..end; undefined when nothing changed. */
export function suggestionFrom(before: string, after: string, start: number, end: number): Suggestion | undefined {
  if (before === after) return undefined
  const old = before.split('\n')
  const edited = after.split('\n')
  let top = 0
  while (top < old.length && top < edited.length && old[top] === edited[top]) top++
  let tail = 0
  while (tail < old.length - top && tail < edited.length - top && old[old.length - 1 - tail] === edited[edited.length - 1 - tail]) tail++
  const from = Math.min(start, top + 1)
  const to = Math.max(end, old.length - tail)
  return { start: from, end: to, original: old.slice(from - 1, to), replacement: edited.slice(from - 1, edited.length - (old.length - to)) }
}

/** A GitHub review comment proposing `replacement` for the lines it is on. */
export function suggestionBody(note: string, replacement: string[]): string {
  const longest = Math.max(0, ...replacement.map((line) => Math.max(0, ...(line.match(/`+/g) ?? []).map((run) => run.length))))
  const fence = '`'.repeat(Math.max(3, longest + 1))
  return [note, `${fence}suggestion\n${replacement.map((line) => `${line}\n`).join('')}${fence}`].filter(Boolean).join('\n\n')
}
