import { describe, expect, it } from 'vitest'
import { mark } from './marks'
import { progress, type FileLines } from './progress'

const file = (path: string, blob: string, cls: FileLines['cls'], added: number, removed: number): FileLines => ({ path, blob, cls, added, removed })

describe('progress', () => {
  it('counts added and removed lines still to read, leaving out pre-marked files as set aside', () => {
    const p = progress([file('package-lock.json', 'l1', 'lockfile', 900, 100), file('a.ts', 'a1', 'source', 10, 2), file('b.ts', 'b1', 'source', 5, 0)], {})
    expect(p.toRead).toEqual({ files: 2, added: 15, removed: 2 })
    expect(p.setAside).toEqual({ files: 1, added: 900, removed: 100 })
  })

  it('reopens a file changed since it was reviewed and keeps the reviews that still hold', () => {
    const marks = mark(mark({}, 'a.ts', 'a1', true), 'b.ts', 'b1', true)
    const p = progress([file('a.ts', 'a2', 'source', 10, 2), file('b.ts', 'b1', 'source', 5, 0)], marks, new Set(['a.ts']))
    expect(p.reopened).toEqual({ files: 1, added: 10, removed: 2 })
    expect(p.kept).toEqual({ files: 1, added: 5, removed: 0 })
  })

  it('does not reopen a file reviewed at another version of the same change, such as an earlier pull request in a stack', () => {
    const p = progress([file('a.ts', 'a2', 'source', 10, 2)], mark({}, 'a.ts', 'a1', true), new Set())
    expect(p.reopened.files).toBe(0)
    expect(p.toRead.files).toBe(1)
  })

  it('does not count a file you unticked as reopened', () => {
    const p = progress([file('a.ts', 'a1', 'source', 10, 2)], mark({}, 'a.ts', 'a1', false))
    expect(p.reopened.files).toBe(0)
    expect(p.toRead.files).toBe(1)
  })
})
