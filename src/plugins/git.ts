import { generatedGlobs } from '../core/classify.js'
import { WORKTREE, type ChangeSet } from '../core/changeset.js'
import type { DiffSource, Plugin, Repo } from '../plugin.js'

export async function changeSet(repo: Repo, key: string, title: string, base: string, head: string): Promise<ChangeSet> {
  const [commits, attributes] = await Promise.all([repo.commits(base, head), repo.read(head, '.gitattributes')])
  return { key, title, base, head, commits, generated: generatedGlobs(attributes) }
}

const worktree: DiffSource = {
  name: 'worktree',
  accepts: (arg) => arg === '',
  async load(_, repo) {
    const [branch, target] = await Promise.all([repo.git('branch', '--show-current'), repo.defaultBranch()])
    const name = branch.trim() || 'HEAD'
    return changeSet(repo, `worktree-${name}`, `${name} vs ${target}`, await repo.mergeBase('HEAD', target), WORKTREE)
  },
  watch: (repo, onChange) => repo.watch(onChange),
}

const range: DiffSource = {
  name: 'range',
  accepts: (arg) => arg.includes('..'),
  async load(arg, repo) {
    const threeDot = arg.includes('...')
    const [from, to] = arg.split(threeDot ? '...' : '..')
    const head = await repo.revParse(to || 'HEAD')
    const base = threeDot ? await repo.mergeBase(from || 'HEAD', head) : await repo.revParse(from || 'HEAD')
    return changeSet(repo, `range-${arg}`, arg, base, head)
  },
}

export const git = (): Plugin => ({ name: 'git', sources: [worktree, range] })
