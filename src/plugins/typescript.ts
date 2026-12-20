import { dirOf, joinPath, type Language } from '../core/pairing.js'

const EXT = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']
const TEST = /\.(test|spec)(\.[cm]?[jt]sx?)$/

export const typescript: Language = {
  id: 'typescript',
  matches: (path) => /\.[cm]?[jt]sx?$/.test(path),
  isTest: (path) => TEST.test(path) || /(^|\/)__tests__\//.test(path),
  isSupport: (path) => /(^|\/)(tests?|__tests__|fixtures|mocks)\//.test(path) && !TEST.test(path),
  sourceCandidates(test) {
    const stem = test.replace(TEST, '').replace(/\.[cm]?[jt]sx?$/, '')
    const stems = [stem, stem.replace(/(^|\/)__tests__\//, '$1')]
    // Tests kept in a parallel tree: api/test/x/a.test.ts names api/src/x/a.ts.
    const mirrored = stem.replace(/(^|\/)(tests?|__tests__)\//, '$1src/')
    if (mirrored !== stem) stems.push(mirrored)
    return stems.flatMap((s) => EXT.map((e) => s + e))
  },
  imports(text) {
    const specs = new Set<string>()
    for (const m of text.matchAll(/(?:\bfrom\s+|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+)(['"])([^'"\n]+)\1/gm)) specs.add(m[2])
    return [...specs]
  },
  resolve(spec, from, files) {
    if (!spec.startsWith('.')) return undefined
    const base = joinPath(dirOf(from), spec)
    if (base === undefined) return undefined
    // NodeNext imports name the emitted .js file; the source is the .ts beside it.
    const stem = base.replace(/\.[cm]?jsx?$/, '')
    return [base, ...EXT.map((e) => stem + e), ...EXT.map((e) => `${base}/index${e}`)].find((p) => files.has(p))
  },
}
