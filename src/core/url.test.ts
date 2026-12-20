import { describe, expect, it } from 'vitest'
import { argFor, pathFor } from './url'

const repo = 'acme/shop'

describe('review addresses', () => {
  it('round-trip the working tree, a pull request, a range with slashes in a branch, and a plugin argument', () => {
    for (const arg of ['', '7', 'main...feature/tax', 'v1.2..HEAD', 'SHOP-42'])
      expect(argFor(pathFor(arg, repo), repo)).toBe(arg)
  })

  it('accept a pasted GitHub path with a tab suffix or a trailing slash', () => {
    expect(argFor('/acme/shop/pull/7/files', repo)).toBe('7')
    expect(argFor('/acme/shop/pull/7/', repo)).toBe('7')
  })

  it('match the repository case-insensitively, as GitHub does', () => {
    expect(argFor('/Acme/Shop/pull/7', repo)).toBe('7')
  })

  it('refuse another repository, naming both', () => {
    expect(() => argFor('/other/repo/pull/7', repo)).toThrow(/reviews acme\/shop, not other\/repo/)
  })

  it('refuse addresses that name no review', () => {
    expect(() => argFor('/acme/shop/issues/7', repo)).toThrow(/not a review address/)
    expect(() => argFor('/acme/shop/pull/latest', repo)).toThrow(/not a pull request number/)
  })
})
