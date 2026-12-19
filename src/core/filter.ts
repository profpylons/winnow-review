import picomatch from 'picomatch'

export interface Rule {
  glob: string
  include: boolean
}

const LOCKFILES = [
  'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb',
  'poetry.lock', 'uv.lock', 'Pipfile.lock', 'Cargo.lock', 'go.sum', 'Gemfile.lock', 'composer.lock',
]
export const DEFAULT_RULES: Rule[] = LOCKFILES.map((name) => ({ glob: `**/${name}`, include: false }))

const matchers = new Map<string, (path: string) => boolean>()
const matcher = (glob: string) => {
  let m = matchers.get(glob)
  if (!m) matchers.set(glob, (m = picomatch(glob, { dot: true })))
  return m
}

export function isVisible(path: string, rules: readonly Rule[]): boolean {
  for (let i = rules.length - 1; i >= 0; i--) if (matcher(rules[i].glob)(path)) return rules[i].include
  return true
}

// Paths such as app/[id]/page.tsx must match literally.
const escape = (path: string) => path.replace(/[\\*?[\]{}()!+@]/g, '\\$&')

export const fileGlob = escape
export const folderGlob = (dir: string) => `${escape(dir.replace(/\/$/, ''))}/**`

export const setRule = (rules: readonly Rule[], rule: Rule): Rule[] => [...dropRule(rules, rule.glob), rule]

export const dropRule = (rules: readonly Rule[], glob: string): Rule[] => rules.filter((r) => r.glob !== glob)

// A negated exclude, so excludes inside the folder still apply.
export const onlyFolder = (rules: readonly Rule[], dir: string): Rule[] => [
  ...rules.filter((r) => !r.glob.startsWith('!')),
  { glob: `!${folderGlob(dir)}`, include: false },
]

export function toggleFile(rules: readonly Rule[], path: string): Rule[] {
  const glob = fileGlob(path)
  const want = !isVisible(path, rules)
  const without = dropRule(rules, glob)
  return isVisible(path, without) === want ? without : [...without, { glob, include: want }]
}
