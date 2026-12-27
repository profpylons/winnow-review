import { WORKTREE, type ChangeSet } from '../../core/changeset'
import type { Pairing } from '../../core/pairing'
import { PALETTE } from '../parts/palette'
import type { Scope } from '../session'

export interface NavItem {
  id: string
  label: string
  detail: string
  hasDetails?: boolean // a description beyond the label, shown in the Details area
  hover?: string // full text when the label is shortened
  warn?: boolean // the detail flags a gap, such as a source without tests
  tint?: string // a colour it shares with related items, as a commit with its pull request
}

export interface Pairs {
  pairs: Pairing[]
  sources: string[] // changed files read as source
  tests: string[] // changed files read as tests
}

export interface NavData {
  pairs?: Pairs
}

/** A file to look at with its partners, which the paired viewer shows side by side. */
export interface Focus {
  selected: string
  role: 'source' | 'test'
  partners: { path: string; via: Pairing['via'] }[]
}

export interface Detail {
  id: string // the NavItem it describes
  title: string
  ref: string
  body: string
  html?: string // GitHub-rendered body, shown when expanded
  url?: string // where `ref` links to
}

export type Range = [from: number, to: number]

export interface SequenceNavigator {
  id: string
  title: string
  shape: 'sequence'
  select: 'one' | 'range'
  initial(changeSet: ChangeSet): Range
  items(changeSet: ChangeSet, data: NavData): NavItem[]
  narrow(changeSet: ChangeSet, range: Range, data: NavData): { scope: Scope; details: Detail[]; focus?: Focus }
}

export interface TreeNavigator {
  id: string
  title: string
  shape: 'tree'
}

export type Navigator = SequenceNavigator | TreeNavigator

const short = (sha: string) => (sha === WORKTREE ? 'not committed' : sha.slice(0, 7))

const commits: SequenceNavigator = {
  id: 'commits',
  title: 'Commits',
  shape: 'sequence',
  select: 'range',
  initial: (cs) => [0, cs.commits.length - 1],
  items: (cs) => {
    // Commits run oldest first, so each belongs to the first pull request whose head is at or after it.
    const heads = (cs.stack ?? []).map((p, i) => ({ p, i, at: cs.commits.findIndex((c) => c.sha === p.head) }))
    return cs.commits.map((c, k) => {
      const pr = heads.find((h) => h.at >= k)
      return { id: c.sha, label: c.subject, detail: `${pr ? `#${pr.p.number} · ` : ''}${short(c.sha)}`, hasDetails: !!c.body, tint: PALETTE[(pr?.i ?? 0) % PALETTE.length] }
    })
  },
  narrow: (cs, [from, to]) => ({
    scope: { base: from === 0 ? cs.base : cs.commits[from - 1].sha, head: cs.commits[to].sha },
    details: cs.commits.slice(from, to + 1).map((c) => ({ id: c.sha, title: c.subject, ref: short(c.sha), body: c.body })),
  }),
}

const stack: SequenceNavigator = {
  id: 'stack',
  title: 'Stack',
  shape: 'sequence',
  select: 'range',
  // Opening a pull request in a stack starts on that pull request alone.
  initial: (cs) => {
    const i = cs.stack?.findIndex((p) => p.number === cs.pullRequest?.number) ?? 0
    return [Math.max(0, i), Math.max(0, i)]
  },
  items: (cs) =>
    (cs.stack ?? []).map((p, i) => ({ id: `${p.number}`, label: `#${p.number} ${p.title}`, detail: p.branch, hasDetails: !!p.text, tint: PALETTE[i % PALETTE.length] })),
  narrow: (cs, [from, to]) => ({
    scope: { base: cs.stack![from].base, head: cs.stack![to].head },
    details: cs.stack!.slice(from, to + 1).map((p) => ({ id: `${p.number}`, title: p.title, ref: `#${p.number}`, body: p.text, html: p.html, url: p.url })),
  }),
}

/** Each path's shortest tail, from two segments up, that no other path in the list shares. */
export function shortLabels(paths: string[]): string[] {
  const tail = (p: string, n: number) => p.split('/').slice(-n).join('/')
  return paths.map((p) => {
    let n = 2
    while (n < p.split('/').length && paths.some((q) => q !== p && tail(q, n) === tail(p, n))) n++
    return tail(p, n)
  })
}
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** Changed files of one role, each focused with the files it pairs with. */
function paired(id: string, title: string, role: Focus['role']): SequenceNavigator {
  const [mine, theirs] = role === 'source' ? (['source', 'test'] as const) : (['test', 'source'] as const)
  const list = (data: NavData) => (role === 'source' ? data.pairs?.sources : data.pairs?.tests) ?? []
  const partners = (data: NavData, path: string) => (data.pairs?.pairs ?? []).filter((p) => p[mine] === path).map((p) => ({ path: p[theirs], via: p.via }))
  return {
    id,
    title,
    shape: 'sequence',
    select: 'one',
    initial: () => [0, 0],
    items: (_, data) => {
      const labels = shortLabels(list(data))
      return list(data).map((path, i) => {
        const n = partners(data, path).length
        return { id: path, label: labels[i], hover: path, detail: n ? count(n, theirs, `${theirs}s`) : `no ${theirs}s`, warn: !n }
      })
    },
    narrow: (cs, [i], data) => ({
      scope: { base: cs.base, head: cs.head },
      details: [],
      focus: { selected: list(data)[i], role, partners: partners(data, list(data)[i]) },
    }),
  }
}

const files: TreeNavigator = { id: 'files', title: 'Files', shape: 'tree' }

/** Rows above every strategy, each narrowing the change set for the next and for the strategy: the stack, then its commits. */
export const TIMELINES = [stack, commits]

export const NAVIGATORS: Record<string, Navigator> = {
  'changed-sources': paired('changed-sources', 'Changed sources', 'source'),
  'changed-tests': paired('changed-tests', 'Changed tests', 'test'),
  files,
}
