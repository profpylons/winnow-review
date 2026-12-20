import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { DiffSource, Plugin, Repo } from '../plugin.js'
import { changeSet } from './git.js'

const exec = promisify(execFile)
const gh = async <T>(repo: Repo, ...args: string[]): Promise<T> => JSON.parse((await exec('gh', args, { cwd: repo.root })).stdout)

interface PullRequest {
  title: string
  baseRefName: string
  baseRefOid: string
  headRefOid: string
}

const pullRequest: DiffSource = {
  name: 'github',
  accepts: (arg) => /^#?\d+$/.test(arg),
  async load(arg, repo) {
    const n = arg.replace('#', '')
    const [pr, { nameWithOwner }] = await Promise.all([
      gh<PullRequest>(repo, 'pr', 'view', n, '--json', 'title,baseRefName,baseRefOid,headRefOid'),
      gh<{ nameWithOwner: string }>(repo, 'repo', 'view', '--json', 'nameWithOwner'),
    ])
    await repo.git('fetch', '--no-tags', '--quiet', await repo.remoteFor(nameWithOwner), `pull/${n}/head`, pr.baseRefName)
    // GitHub diffs a PR from the merge base, not from the base branch's tip.
    const base = await repo.mergeBase(pr.baseRefOid, pr.headRefOid)
    return changeSet(repo, `pr-${n}`, `#${n} ${pr.title}`, base, pr.headRefOid)
  },
}

export const github = (): Plugin => ({ name: 'github', sources: [pullRequest] })
