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
  stack?: StackPR[] // bottom first, when the pull request is one of a stack
}

export interface PullRequestRef {
  host: string // the ReviewHost that serves it
  repo: string
  number: number
  url?: string // its page, linked from the header
}

export interface StackPR {
  number: number
  title: string
  branch: string
  base: string // merge base with its base branch: where the PR's own diff starts
  head: string
  url: string
  text: string // description, plain
  html: string // description, GitHub-rendered and sanitised
}

export interface Strategy {
  id: string
  title: string
  navigation: { navigator: string; placement?: 'panel' | 'timeline' }[] // primary first
  review: string[] // viewer ids, the first is the default
}
