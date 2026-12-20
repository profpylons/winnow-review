import type { ChangeSet, Strategy } from './core/changeset.js'
import type { Repo } from './server/git.js'

export type { ChangeSet, Commit, Strategy } from './core/changeset.js'
export { WORKTREE } from './core/changeset.js'
export type { Repo } from './server/git.js'

export interface DiffSource {
  name: string
  accepts(arg: string): boolean
  load(arg: string, repo: Repo): Promise<ChangeSet>
  watch?(repo: Repo, onChange: () => void): () => void
}

export interface Plugin {
  name: string
  sources?: DiffSource[]
  strategies?: Strategy[]
}
