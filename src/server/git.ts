import { execFile } from 'node:child_process'
import { watch } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { WORKTREE, type Commit } from '../core/changeset.js'

const exec = promisify(execFile)
// Pinned so a user's git config (noprefix, quoted paths, colour, external diff) cannot change what we parse.
const GIT = ['-c', 'core.quotePath=false', '-c', 'color.ui=false']
const DIFF = ['diff', '--no-ext-diff', '--full-index', '-M', '--src-prefix=a/', '--dst-prefix=b/']
const MAX = { maxBuffer: 1 << 30 }

export class Repo {
  private constructor(readonly root: string) {}

  static async open(cwd: string): Promise<Repo> {
    const { stdout } = await exec('git', ['rev-parse', '--show-toplevel'], { cwd })
    return new Repo(stdout.trim())
  }

  async git(...args: string[]): Promise<string> {
    return (await exec('git', [...GIT, ...args], { cwd: this.root, ...MAX })).stdout
  }

  async revParse(rev: string): Promise<string> {
    return (await this.git('rev-parse', '--verify', '--end-of-options', `${rev}^{commit}`)).trim()
  }

  async mergeBase(a: string, b: string): Promise<string> {
    return (await this.git('merge-base', '--end-of-options', a, b)).trim()
  }

  async defaultBranch(): Promise<string> {
    const origin = (await this.git('symbolic-ref', '--short', 'refs/remotes/origin/HEAD').catch(() => '')).trim()
    if (origin) return origin
    for (const branch of ['origin/main', 'origin/master', 'main', 'master'])
      if (await this.revParse(branch).catch(() => '')) return branch
    throw new Error('No default branch found; pass a range such as main..HEAD')
  }

  async remoteFor(nameWithOwner: string): Promise<string> {
    const url = new RegExp(`[:/]${nameWithOwner.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\.git)? \\(fetch\\)$`, 'i')
    const hit = (await this.git('remote', '-v')).split('\n').find((l) => url.test(l))
    if (!hit) throw new Error(`No git remote points at ${nameWithOwner}`)
    return hit.split('\t')[0]
  }

  async diff(base: string, head: string, path?: string): Promise<string> {
    if (path) return this.git(...DIFF, base, ...(head === WORKTREE ? [] : [head]), '--', path)
    if (head !== WORKTREE) return this.git(...DIFF, base, head)
    const untracked = (await this.git('ls-files', '--others', '--exclude-standard', '-z')).split('\0').filter(Boolean)
    const added = await Promise.all(
      untracked.map((path) =>
        // --no-index exits 1 when the files differ, which against /dev/null they always do.
        exec('git', [...GIT, ...DIFF, '--no-index', '--', '/dev/null', path], { cwd: this.root, ...MAX }).then(
          (r) => r.stdout,
          (e) => (e.code === 1 ? (e.stdout as string) : Promise.reject(e)),
        ),
      ),
    )
    return (await this.git(...DIFF, base)) + added.join('')
  }

  async read(rev: string, path: string): Promise<string> {
    const text = rev === WORKTREE ? readFile(join(this.root, path), 'utf8') : this.git('show', `${rev}:${path}`)
    return text.catch(() => '')
  }

  async commits(base: string, head: string): Promise<Commit[]> {
    const log = await this.git('log', '--reverse', '--first-parent', '--format=%H%x1f%s%x1f%b%x1f%an%x1f%aI%x1e', `${base}..${head === WORKTREE ? 'HEAD' : head}`)
    const commits = log
      .split('\x1e')
      .map((r) => r.trim())
      .filter(Boolean)
      .map((r) => {
        const [sha, subject, body, author, date] = r.split('\x1f')
        return { sha, subject, body: body.trim(), author, date }
      })
    if (head === WORKTREE && (await this.git('status', '--porcelain')).trim())
      commits.push({ sha: WORKTREE, subject: 'Uncommitted changes', body: '', author: '', date: '' })
    return commits
  }

  async gitDir(): Promise<string> {
    return resolve(this.root, (await this.git('rev-parse', '--git-common-dir')).trim())
  }

  watch(onChange: () => void): () => void {
    let timer: NodeJS.Timeout | undefined
    const watcher = watch(this.root, { recursive: true }, (_, file) => {
      // Inside .git only the index and HEAD signal a change to what is reviewed.
      if (file && /^\.git[\\/]/.test(file) && !/^\.git[\\/](index|HEAD)$/.test(file)) return
      clearTimeout(timer)
      timer = setTimeout(onChange, 300)
    })
    return () => watcher.close()
  }
}
