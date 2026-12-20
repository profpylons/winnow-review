import { matches } from './rules.js'

export type FileClass = 'lockfile' | 'generated' | 'test' | 'docs' | 'config' | 'source'

const LOCKFILES = new Set([
  'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb',
  'poetry.lock', 'uv.lock', 'Pipfile.lock', 'Cargo.lock', 'go.sum', 'Gemfile.lock', 'composer.lock', '.terraform.lock.hcl',
])
const KNOWN_GENERATED = [
  '**/*.min.js', '**/*.min.css', '**/*.map', '**/*.pb.go', '**/*_pb2.py', '**/*.generated.*', '**/__snapshots__/**', '**/*.snap',
]

export function generatedGlobs(gitattributes: string): string[] {
  return gitattributes.split('\n').flatMap((line) => {
    const [pattern, ...attrs] = line.trim().split(/\s+/)
    if (!pattern || pattern.startsWith('#') || !attrs.some((a) => a === 'linguist-generated' || a === 'linguist-generated=true')) return []
    // gitattributes: a pattern without a slash matches at any depth; a leading slash anchors to the root.
    return [pattern.startsWith('/') ? pattern.slice(1) : pattern.includes('/') ? pattern : `**/${pattern}`]
  })
}

export function classify(path: string, generated: readonly string[]): FileClass {
  if (LOCKFILES.has(path.slice(path.lastIndexOf('/') + 1))) return 'lockfile'
  if ([...KNOWN_GENERATED, ...generated].some((g) => matches(g, path))) return 'generated'
  if (/(^|\/)(__tests__|tests?)\/|\.(test|spec)\.[cm]?[jt]sx?$|(^|\/)test_[^/]*\.py$|_test\.(py|go)$/.test(path)) return 'test'
  if (/\.(md|mdx|rst|adoc)$/i.test(path) || /(^|\/)docs?\//.test(path)) return 'docs'
  if (/\.(json|jsonc|ya?ml|toml|ini|cfg|conf)$|(^|\/)(Dockerfile|Makefile)$|(^|\/)\.[^/]+$|\.config\.[cm]?[jt]s$/.test(path)) return 'config'
  return 'source'
}
