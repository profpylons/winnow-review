import { dirOf, joinPath, type Language } from '../core/pairing.js'

const TEST = /(^|\/)(test_[^/]+|[^/]+_test)\.py$/

export const python: Language = {
  id: 'python',
  matches: (path) => path.endsWith('.py'),
  isTest: (path) => TEST.test(path),
  isSupport: (path) => !TEST.test(path) && (/(^|\/)conftest\.py$/.test(path) || /(^|\/)tests?\//.test(path)),
  sourceCandidates(test) {
    const name = test.slice(test.lastIndexOf('/') + 1).replace(/^test_|_test(?=\.py$)/, '')
    const dir = dirOf(test)
    const parent = dirOf(dir)
    return [dir, parent].map((d) => (d ? `${d}/${name}` : name))
  },
  imports(text) {
    const specs = new Set<string>()
    for (const m of text.matchAll(/^\s*from\s+(\.*[\w.]*)\s+import\s+([\w, ()*]+)/gm)) {
      specs.add(m[1])
      // `from pkg import mod` may name a submodule rather than a value.
      for (const name of m[2].replace(/[()]/g, '').split(',')) if (name.trim() && name.trim() !== '*') specs.add(`${m[1]}${m[1].endsWith('.') ? '' : '.'}${name.trim().split(/\s+/)[0]}`)
    }
    for (const m of text.matchAll(/^\s*import\s+([\w.]+)/gm)) specs.add(m[1])
    return [...specs]
  },
  resolve(spec, from, files) {
    const dots = spec.match(/^\.*/)![0].length
    const parts = spec.slice(dots).split('.').filter(Boolean)
    const candidates = (base: string) => [`${base}.py`, `${base}/__init__.py`]
    if (dots) {
      let dir: string | undefined = dirOf(from)
      for (let i = 1; i < dots && dir !== undefined; i++) dir = joinPath(dir, '..')
      if (dir === undefined) return undefined
      return candidates(joinPath(dir, parts.join('/')) ?? '').find((p) => files.has(p))
    }
    if (!parts.length) return undefined
    // Absolute imports resolve against whichever source root holds the package: match on the path's tail.
    const tails = candidates(parts.join('/'))
    const hits = [...files].filter((f) => tails.some((t) => f === t || f.endsWith(`/${t}`)))
    return hits.sort((a, b) => a.length - b.length)[0]
  },
}
