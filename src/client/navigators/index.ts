import { WORKTREE, type ChangeSet } from '../../core/changeset'
import type { Scope } from '../session'

export interface NavItem {
  id: string
  label: string
  detail: string
  hasDetails?: boolean // a description beyond the label, shown in the Details area
}

export interface Detail {
  id: string // the NavItem it describes
  title: string
  ref: string
  body: string
  html?: string // GitHub-rendered body, shown when expanded
}

export type Range = [from: number, to: number]

export interface SequenceNavigator {
  id: string
  title: string
  shape: 'sequence'
  select: 'one' | 'range'
  initial(changeSet: ChangeSet): Range
  items(changeSet: ChangeSet): NavItem[]
  narrow(changeSet: ChangeSet, range: Range): { scope: Scope; details: Detail[] }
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
  initial: () => [0, 0],
  items: (cs) => cs.commits.map((c) => ({ id: c.sha, label: c.subject, detail: short(c.sha), hasDetails: !!c.body })),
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
  items: (cs) => (cs.stack ?? []).map((p) => ({ id: `${p.number}`, label: `#${p.number} ${p.title}`, detail: p.branch, hasDetails: !!p.text })),
  narrow: (cs, [from, to]) => ({
    scope: { base: cs.stack![from].base, head: cs.stack![to].head },
    details: cs.stack!.slice(from, to + 1).map((p) => ({ id: `${p.number}`, title: p.title, ref: `#${p.number}`, body: p.text, html: p.html })),
  }),
}

const files: TreeNavigator = { id: 'files', title: 'Files', shape: 'tree' }

export const NAVIGATORS: Record<string, Navigator> = { commits, stack, files }
