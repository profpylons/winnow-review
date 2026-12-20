export const WORKTREE = 'WORKTREE'

export interface Commit {
  sha: string
  subject: string
  body: string
  author: string
  date: string
}

export interface ChangeSet {
  key: string // review marks and drafts are stored per change set
  title: string
  base: string
  head: string // a commit sha, or WORKTREE
  commits: Commit[] // oldest first
  generated: string[] // linguist-generated globs at head
  pullRequest?: PullRequestRef
}

export interface PullRequestRef {
  host: string // the ReviewHost that serves it
  repo: string
  number: number
}

export interface Strategy {
  id: string
  title: string
  navigation: { navigator: string; placement?: 'panel' | 'timeline' }[] // primary first
  review: string[] // viewer ids, the first is the default
}
