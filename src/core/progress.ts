import type { FileClass } from './classify.js'
import { isReviewed, type Marks } from './marks.js'

export interface FileLines {
  path: string
  blob: string
  cls: FileClass
  added: number
  removed: number
}

export interface Tally {
  files: number
  added: number
  removed: number
}

const tally = (files: FileLines[]): Tally => ({
  files: files.length,
  added: files.reduce((n, f) => n + f.added, 0),
  removed: files.reduce((n, f) => n + f.removed, 0),
})

export interface Progress {
  total: Tally
  toRead: Tally
  setAside: Tally // reviewed only because their class is pre-marked
  reopened: Tally // reviewed once, then changed
  kept: Tally // reviewed by you, and unchanged since
}

/** `changed`: paths changed since the head last reviewed against; without it, any earlier review of a file reopens it. */
export function progress(files: FileLines[], marks: Marks, changed?: Set<string>): Progress {
  const mine = (f: FileLines) => marks[f.path]?.[f.blob]
  const done = files.filter((f) => isReviewed(f.path, f.blob, f.cls, marks))
  const left = files.filter((f) => !done.includes(f))
  return {
    total: tally(files),
    toRead: tally(left),
    setAside: tally(done.filter((f) => mine(f) === undefined)),
    reopened: tally(left.filter((f) => mine(f) === undefined && (changed?.has(f.path) ?? true) && Object.values(marks[f.path] ?? {}).some(Boolean))),
    kept: tally(done.filter((f) => mine(f) === true)),
  }
}
