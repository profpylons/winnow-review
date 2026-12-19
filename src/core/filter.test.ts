import { describe, expect, it } from 'vitest'
import { DEFAULT_RULES, dropRule, fileGlob, folderGlob, isVisible, onlyFolder, setRule, toggleFile } from './filter'

describe('isVisible', () => {
  it('hides lockfiles by default at any depth', () => {
    expect(isVisible('package-lock.json', DEFAULT_RULES)).toBe(false)
    expect(isVisible('apps/api/poetry.lock', DEFAULT_RULES)).toBe(false)
    expect(isVisible('src/index.ts', DEFAULT_RULES)).toBe(true)
  })

  it('lets the last matching rule win', () => {
    const rules = [
      { glob: 'src/**', include: false },
      { glob: 'src/keep/**', include: true },
    ]
    expect(isVisible('src/a.ts', rules)).toBe(false)
    expect(isVisible('src/keep/a.ts', rules)).toBe(true)
    expect(isVisible('lib/a.ts', rules)).toBe(true)
  })

  it('matches dotfiles', () => {
    expect(isVisible('.github/ci.yml', [{ glob: '.github/**', include: false }])).toBe(false)
  })
})

describe('folder rules', () => {
  it('shows a folder again after it was hidden twice', () => {
    const hide = { glob: folderGlob('src/gen/'), include: false }
    const hidden = setRule(setRule(DEFAULT_RULES, hide), hide)
    expect(isVisible('src/gen/a.ts', hidden)).toBe(false)
    expect(isVisible('src/gen/a.ts', dropRule(hidden, hide.glob))).toBe(true)
  })

  it('shows only one folder, keeping earlier excludes inside it', () => {
    const rules = onlyFolder([...DEFAULT_RULES, { glob: 'web/legacy/**', include: false }], 'web')
    expect(isVisible('web/app.ts', rules)).toBe(true)
    expect(isVisible('api/app.py', rules)).toBe(false)
    expect(isVisible('web/package-lock.json', rules)).toBe(false)
    expect(isVisible('web/legacy/a.ts', rules)).toBe(false)
  })

  it('replaces an earlier only-folder rule', () => {
    const rules = onlyFolder(onlyFolder([], 'web'), 'api')
    expect(isVisible('api/app.py', rules)).toBe(true)
    expect(isVisible('web/app.ts', rules)).toBe(false)
  })
})

describe('toggleFile', () => {
  it('shows a lockfile hidden by default, then hides it again', () => {
    const shown = toggleFile(DEFAULT_RULES, 'api/package-lock.json')
    expect(isVisible('api/package-lock.json', shown)).toBe(true)
    expect(isVisible('web/package-lock.json', shown)).toBe(false)
    expect(isVisible('api/package-lock.json', toggleFile(shown, 'api/package-lock.json'))).toBe(false)
  })

  it('hides and re-shows an ordinary file', () => {
    const hidden = toggleFile([], 'src/a.ts')
    expect(isVisible('src/a.ts', hidden)).toBe(false)
    expect(isVisible('src/a.ts', toggleFile(hidden, 'src/a.ts'))).toBe(true)
  })

  it('shows one file inside a hidden folder', () => {
    const rules = toggleFile([{ glob: folderGlob('src'), include: false }], 'src/a.ts')
    expect(isVisible('src/a.ts', rules)).toBe(true)
    expect(isVisible('src/b.ts', rules)).toBe(false)
  })
})

describe('globs from paths', () => {
  it('match paths with glob characters literally', () => {
    expect(isVisible('app/[id]/page.tsx', [{ glob: fileGlob('app/[id]/page.tsx'), include: false }])).toBe(false)
    expect(isVisible('app/i/page.tsx', [{ glob: fileGlob('app/[id]/page.tsx'), include: false }])).toBe(true)
    expect(isVisible('app/(auth)/x.ts', [{ glob: folderGlob('app/(auth)'), include: false }])).toBe(false)
  })
})
