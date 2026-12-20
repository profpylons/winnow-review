import type { FileClass } from './classify.js'

// Keyed by path, then blob: a mark holds only for the content it was made on, so a later change reopens the file.
export type Marks = Record<string, Record<string, boolean>>

const PRE_MARKED: readonly FileClass[] = ['lockfile', 'generated']

export function isReviewed(path: string, blob: string, cls: FileClass, marks: Marks): boolean {
  return marks[path]?.[blob] ?? PRE_MARKED.includes(cls)
}

export const mark = (marks: Marks, path: string, blob: string, reviewed: boolean): Marks => ({
  ...marks,
  [path]: { ...marks[path], [blob]: reviewed },
})
