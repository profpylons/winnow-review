export type Side = 'additions' | 'deletions'

export interface Anchor {
  path: string
  side: Side
  start: number
  end: number
  rev: string // the revision whose file the line numbers count in: an item's head for additions, its base for deletions
}

export type DraftKind = 'comment' | 'agent' | 'suggestion'

export interface Draft {
  id: string
  kind: DraftKind
  anchor?: Anchor // absent: general feedback
  lineText?: string // the anchored line as written, for agent export and drift checks
  original?: string[] // suggestion: the lines it replaces, as written
  replacement?: string[] // suggestion: what replaces them
  body: string
  state: 'open' | 'submitted'
  url?: string
  review?: string // the change-set key it was written in
  pr?: number // general feedback: the pull request it was written for
}

export interface Post {
  id: string
  pr?: number // in a stack, the pull request it belongs to
  author: string
  date: string
  html: string // GitHub-rendered and sanitised
  url: string
  label?: string // a review's verdict, or "outdated"
}

export interface Thread {
  id: string
  pr?: number // in a stack, the pull request it belongs to
  path: string
  side: Side
  start: number
  end: number
  posts: Post[]
  outdated: boolean // the line no longer exists at the PR head
}

export type Verdict = 'comment' | 'approve' | 'request-changes'

export interface Placement {
  pr: number // the pull request the comment goes to
  start: number
  end: number
}
