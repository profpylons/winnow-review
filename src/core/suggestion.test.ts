import { describe, expect, it } from 'vitest'
import { suggestionBody, suggestionFrom } from './suggestion'

const file = 'one\ntwo\nthree\nfour\n'

describe('suggestionFrom', () => {
  it('replaces the selected lines with what they were edited to', () => {
    expect(suggestionFrom(file, 'one\nTWO\nthree\nfour\n', 2, 3)).toEqual({ start: 2, end: 3, original: ['two', 'three'], replacement: ['TWO', 'three'] })
  })

  it('grows to cover edits outside the selection', () => {
    expect(suggestionFrom(file, 'one\ntwo\nthree\nFOUR\n', 2, 2)).toEqual({ start: 2, end: 4, original: ['two', 'three', 'four'], replacement: ['two', 'three', 'FOUR'] })
  })

  it('keeps the selected line when lines are inserted after it, and can remove lines', () => {
    expect(suggestionFrom(file, 'one\ntwo\nnew\nthree\nfour\n', 2, 2)).toMatchObject({ start: 2, end: 2, replacement: ['two', 'new'] })
    expect(suggestionFrom(file, 'one\nthree\nfour\n', 2, 2)).toMatchObject({ start: 2, end: 2, replacement: [] })
  })

  it('is undefined when nothing changed', () => {
    expect(suggestionFrom(file, file, 1, 1)).toBeUndefined()
  })
})

describe('suggestionBody', () => {
  it('fences the replacement longer than any backticks inside it', () => {
    expect(suggestionBody('Shorter?', ['const a = `x`', '```'])).toBe('Shorter?\n\n````suggestion\nconst a = `x`\n```\n````')
  })
})
