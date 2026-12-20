export interface Language {
  id: string
  matches(path: string): boolean
  isTest(path: string): boolean
  /** Test infrastructure, such as a helper beside the tests: its imports count as the importing test's own. */
  isSupport?(path: string): boolean
  /** Source paths a test may be named after, such as rules.ts for rules.test.ts; the existing ones pair. */
  sourceCandidates(testPath: string): string[]
  /** Module specifiers a file imports. */
  imports(text: string): string[]
  /** The repository file a specifier names, if it is one. */
  resolve(spec: string, from: string, files: Set<string>): string | undefined
}

export interface Pairing {
  test: string
  source: string
  via: 'name' | 'import'
}

/** Pairs every test in `files` with the sources it is named after or imports; `read` gives a test file's text. */
export function pairTests(languages: Language[], files: string[], read: (path: string) => string | undefined): Pairing[] {
  const all = new Set(files)
  const pairs = new Map<string, Pairing>()
  for (const test of files) {
    const lang = languages.find((l) => l.matches(test) && l.isTest(test))
    if (!lang) continue
    const support = (p: string) => !!lang.isSupport?.(p)
    const isSource = (p: string | undefined): p is string => !!p && p !== test && all.has(p) && !lang.isTest(p) && !support(p)
    for (const source of lang.sourceCandidates(test).filter(isSource)) pairs.set(`${test}\n${source}`, { test, source, via: 'name' })
    // Imports through support files count as the test's own; `seen` stops import cycles.
    const seen = new Set([test])
    for (const from of seen)
      for (const spec of lang.imports(read(from) ?? '')) {
        const target = lang.resolve(spec, from, all)
        if (target && support(target)) seen.add(target)
        else if (isSource(target) && !pairs.has(`${test}\n${target}`)) pairs.set(`${test}\n${target}`, { test, source: target, via: 'import' })
      }
  }
  return [...pairs.values()]
}

/** Normalises a/b/../c to a/c; undefined if it climbs above the root. */
export function joinPath(dir: string, rel: string): string | undefined {
  const parts: string[] = dir ? dir.split('/') : []
  for (const seg of rel.split('/')) {
    if (seg === '' || seg === '.') continue
    if (seg === '..') {
      if (!parts.length) return undefined
      parts.pop()
    } else parts.push(seg)
  }
  return parts.join('/')
}

export const dirOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')))
