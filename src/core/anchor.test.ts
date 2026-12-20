import { describe, expect, it } from 'vitest'
import { inDiff, lineMap } from './anchor'

// 1..10 becomes: "new" inserted first, 3 changed to "three", 5 deleted, 11 appended.
const merged = ['@@ -1,10 +1,11 @@', '+new', ' 1', ' 2', '-3', '+three', ' 4', '-5', ' 6', ' 7', ' 8', ' 9', ' 10', '+11'].join('\n')
// Zero-context hunks: two lines inserted after line 2, line 10 changed.
const separate = ['@@ -2,0 +3,2 @@', '+x', '+y', '@@ -10 +12 @@', '-ten', '+TEN'].join('\n')

describe('lineMap', () => {
  it('follows unchanged lines through insertions and deletions inside a hunk', () => {
    const map = lineMap(merged)
    expect([1, 2, 4, 6, 10].map(map)).toEqual([2, 3, 5, 6, 10])
  })

  it('has no place for a changed or deleted line', () => {
    const map = lineMap(merged)
    expect(map(3)).toBeUndefined()
    expect(map(5)).toBeUndefined()
  })

  it('leaves the line before an insertion alone and shifts lines between and after hunks', () => {
    const map = lineMap(separate)
    expect([1, 2, 3, 9, 15].map(map)).toEqual([1, 2, 5, 11, 17])
    expect(map(10)).toBeUndefined()
  })
})

describe('inDiff', () => {
  it('accepts context and changed lines on their side, and nothing outside the hunks', () => {
    expect(inDiff(merged, 'additions', 11)).toBe(true)
    expect(inDiff(merged, 'deletions', 5)).toBe(true)
    expect(inDiff(separate, 'additions', 3)).toBe(true)
    expect(inDiff(separate, 'additions', 6)).toBe(false)
    expect(inDiff(separate, 'deletions', 9)).toBe(false)
  })
})
