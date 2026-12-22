import type { ChangeSet, PullRequestRef, Strategy } from './core/changeset.js'
import type { Post, Side, Thread, Verdict } from './core/feedback.js'
import type { Language } from './core/pairing.js'
import type { Repo } from './server/git.js'

export type { ChangeSet, Commit, PullRequestRef, Strategy } from './core/changeset.js'
export type { Post, Side, Thread, Verdict } from './core/feedback.js'
export type { Language, Pairing } from './core/pairing.js'
export { WORKTREE } from './core/changeset.js'
export type { Repo } from './server/git.js'
export { callGraph } from './plugins/callgraph.js'

export interface DiffSource {
  name: string
  accepts(arg: string): boolean
  load(arg: string, repo: Repo): Promise<ChangeSet>
  watch?(repo: Repo, onChange: () => void): () => void
}

export interface ReviewComment {
  path: string
  side: Side
  start: number
  end: number
  body: string
}

export interface ReviewHost {
  name: string
  threads(pr: PullRequestRef, repo: Repo): Promise<Thread[]> // lines counted at the PR head (additions) or base (deletions)
  conversation(pr: PullRequestRef, repo: Repo): Promise<Post[]>
  submit(pr: PullRequestRef, repo: Repo, review: { commit: string; body: string; verdict: Verdict; comments: ReviewComment[] }): Promise<{ url: string }>
  render?(text: string, pr: PullRequestRef, repo: Repo): Promise<string> // sanitised HTML, as the host will show the text
  emoji?(repo: Repo): Promise<Record<string, string>> // shortcode → image URL
}

/** A view for the review area: an ES module whose `mount` the page calls (see `winnow-review/view`). */
export interface View {
  id: string
  title: string
  module: string | URL // path or file: URL; one file, its imports bundled in
  strategies?: string[] // strategies to offer it in, after their own views
  files?: string // a glob: offered only while the file in view matches
  options?: unknown // the view's context.options
}

/** A request to a plugin's routes, /api/plugins/<name>/<path>, for the review the page shows. */
export interface PluginRequest {
  path: string
  query: Record<string, string>
  body?: unknown // a POST's JSON
  repo: Repo
  changeSet: ChangeSet
  version: number // changes whenever the review reloads with different content
}

export interface Plugin {
  name: string
  sources?: DiffSource[]
  hosts?: ReviewHost[]
  languages?: Language[]
  strategies?: Strategy[]
  views?: View[]
  handle?(request: PluginRequest): Promise<unknown> // sent as JSON; a thrown error's `status`, else 502
}
