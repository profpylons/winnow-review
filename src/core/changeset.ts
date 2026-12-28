export const WORKTREE = 'WORKTREE'

export interface Commit {
  sha: string
  subject: string
  body: string
  author: string
  date: string
}

export interface ChangeSet {
  key: string // names the review: the head last reviewed and notes on uncommitted lines are kept per key
  title: string
  base: string
  head: string // a commit sha, or WORKTREE
  commits: Commit[] // oldest first
  generated: string[] // linguist-generated globs at head
  pullRequest?: PullRequestRef
  stack?: StackPR[] // bottom first, when the pull request is one of a stack
}

/** The revisions a review's views and drafts may name: its base, head and commits. */
export const revisionsOf = (cs: ChangeSet) => new Set([cs.base, cs.head, ...cs.commits.map((c) => c.sha)])

export interface PullRequestRef {
  host: string // the ReviewHost that serves it
  repo: string
  number: number
  url?: string // its page, linked from the header
  own?: boolean // opened by whoever is reviewing; GitHub takes no verdict on it, only comments
}

export interface StackPR {
  number: number
  title: string
  branch: string
  base: string // merge base with its base branch: where the PR's own diff starts
  head: string
  url: string
  own?: boolean
  text: string // description, plain
  html: string // description, GitHub-rendered and sanitised
}

export interface Strategy {
  id: string
  title: string
  navigation: { navigator: string; placement?: 'panel' | 'timeline' }[] // primary first
  review: string[] // viewer ids, the first is the default
}
