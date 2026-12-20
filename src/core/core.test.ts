import { describe, expect, it } from 'vitest'
import { classify, generatedGlobs } from './classify'
import { isReviewed, mark } from './marks'
import { isShown, SHOW_ALL } from './rules'

describe('showing only', () => {
  it('shows everything by default', () => {
    expect(isShown('any/file.ts', SHOW_ALL)).toBe(true)
  })

  it('shows a folder and its subfolders but not a sibling sharing its prefix', () => {
    const only = { folders: ['web'], query: '' }
    expect(isShown('web/a.ts', only)).toBe(true)
    expect(isShown('web/deep/b.ts', only)).toBe(true)
    expect(isShown('web2/a.ts', only)).toBe(false)
  })

  it('matches folders with glob characters in their names literally', () => {
    const only = { folders: ['app/[id]'], query: '' }
    expect(isShown('app/[id]/page.tsx', only)).toBe(true)
    expect(isShown('app/i/page.tsx', only)).toBe(false)
  })

  it('treats a plain query as a case-insensitive substring and a glob query as a glob', () => {
    expect(isShown('src/TaxRules.ts', { folders: [], query: 'taxrules' })).toBe(true)
    expect(isShown('src/a.test.ts', { folders: [], query: '**/*.test.ts' })).toBe(true)
    expect(isShown('src/a.ts', { folders: [], query: '**/*.test.ts' })).toBe(false)
  })
})

describe('classify', () => {
  it('recognises lockfiles at any depth, even inside test folders', () => {
    expect(classify('package-lock.json', [])).toBe('lockfile')
    expect(classify('tests/fixtures/poetry.lock', [])).toBe('lockfile')
    expect(classify('cloud-automation/deployment/.terraform.lock.hcl', [])).toBe('lockfile')
  })

  it('takes generated files from .gitattributes, honouring anchors and ignoring unset attributes', () => {
    const globs = generatedGlobs(
      ['# comment', 'openapi.json linguist-generated', '/dist/** linguist-generated=true', 'src/keep.ts -linguist-generated', 'docs/*.md linguist-generated=false'].join('\n'),
    )
    expect(classify('services/api/openapi.json', globs)).toBe('generated')
    expect(classify('dist/app.js', globs)).toBe('generated')
    expect(classify('pkg/dist/app.js', globs)).toBe('source')
    expect(classify('src/keep.ts', globs)).toBe('source')
    expect(classify('docs/a.md', globs)).toBe('docs')
  })

  it('recognises TypeScript and Python test conventions', () => {
    for (const path of ['src/a.test.ts', 'src/a.spec.tsx', 'src/__tests__/a.ts', 'tests/test_api.py', 'api/models_test.py'])
      expect(classify(path, [])).toBe('test')
    expect(classify('src/testing.ts', [])).toBe('source')
  })

  it('treats tool configuration such as vitest.config.ts as config, not source', () => {
    expect(classify('api/vitest.config.ts', [])).toBe('config')
    expect(classify('eslint.config.mjs', [])).toBe('config')
  })
})

describe('isReviewed', () => {
  it('pre-marks lockfiles and generated files but not source', () => {
    expect(isReviewed('package-lock.json', 'b1', 'lockfile', {})).toBe(true)
    expect(isReviewed('dist/a.js', 'b1', 'generated', {})).toBe(true)
    expect(isReviewed('src/a.ts', 'b1', 'source', {})).toBe(false)
  })

  it('keeps an unticked pre-mark while the file is unchanged', () => {
    expect(isReviewed('package-lock.json', 'b1', 'lockfile', mark({}, 'package-lock.json', 'b1', false))).toBe(false)
  })

  it('reopens a reviewed file when its content changes', () => {
    const marks = mark({}, 'src/a.ts', 'b1', true)
    expect(isReviewed('src/a.ts', 'b1', 'source', marks)).toBe(true)
    expect(isReviewed('src/a.ts', 'b2', 'source', marks)).toBe(false)
  })

  it('keeps marks on two versions of a file, as when reviewing commit by commit', () => {
    const marks = mark(mark({}, 'src/a.ts', 'b1', true), 'src/a.ts', 'b2', true)
    expect(isReviewed('src/a.ts', 'b1', 'source', marks)).toBe(true)
    expect(isReviewed('src/a.ts', 'b2', 'source', marks)).toBe(true)
  })
})
