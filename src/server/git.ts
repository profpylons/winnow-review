import { execFile, spawn } from 'node:child_process'
import { watch } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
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

  /** A patch turning `before` into `after` at `path`, as `git apply` takes it. */
  async patch(path: string, before: string, after: string): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'winnow-patch-'))
    try {
      for (const [side, text] of [['a', before], ['b', after]]) {
        await mkdir(dirname(join(dir, side, path)), { recursive: true })
        await writeFile(join(dir, side, path), text)
      }
      return await exec('git', [...GIT, 'diff', '--no-index', '--no-ext-diff', '--no-prefix', '--', `a/${path}`, `b/${path}`], { cwd: dir, ...MAX }).then(
        (result) => result.stdout,
        (error) => (error.code === 1 ? (error.stdout as string) : Promise.reject(error)),
      )
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }

  async read(rev: string, path: string): Promise<string> {
    const text = rev === WORKTREE ? readFile(join(this.root, path), 'utf8') : this.git('show', `${rev}:${path}`)
    return text.catch(() => '')
  }

  /** Every file of the repository at `rev`; for the working tree, tracked and untracked but not ignored. */
  async files(rev: string): Promise<string[]> {
    const out = rev === WORKTREE ? await this.git('ls-files', '-z', '--cached', '--others', '--exclude-standard') : await this.git('ls-tree', '-r', '-z', '--name-only', rev)
    return [...new Set(out.split('\0').filter(Boolean))]
  }

  /** The files at `rev`, written into `dir`. */
  export(rev: string, dir: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const tar = spawn('tar', ['-x', '-C', dir], { stdio: ['pipe', 'ignore', 'ignore'] })
      const git = spawn('git', [...GIT, 'archive', rev], { cwd: this.root, stdio: ['ignore', 'pipe', 'ignore'] })
      git.stdout.pipe(tar.stdin)
      git.on('error', reject)
      tar.on('error', reject)
      tar.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`could not export ${rev}`))))
    })
  }

  async changedFiles(base: string, head: string): Promise<string[]> {
    const tracked = (await this.git('diff', '--name-only', '-z', base, ...(head === WORKTREE ? [] : [head]))).split('\0').filter(Boolean)
    if (head !== WORKTREE) return tracked
    return [...new Set([...tracked, ...(await this.git('ls-files', '-z', '--others', '--exclude-standard')).split('\0').filter(Boolean)])]
  }

  /** Texts of many files at `rev`, read through one `git cat-file --batch` rather than a process per file. */
  async readMany(rev: string, paths: string[]): Promise<Map<string, string>> {
    if (rev === WORKTREE) return new Map(await Promise.all(paths.map(async (p) => [p, await readFile(join(this.root, p), 'utf8').catch(() => '')] as const)))
    const out = await new Promise<Buffer>((resolve, reject) => {
      const child = execFile('git', [...GIT, 'cat-file', '--batch'], { cwd: this.root, maxBuffer: 1 << 30, encoding: 'buffer' }, (e, stdout) => (e ? reject(e) : resolve(stdout)))
      child.stdin!.end(paths.map((p) => `${rev}:${p}\n`).join(''))
    })
    const texts = new Map<string, string>()
    let at = 0
    for (const path of paths) {
      const eol = out.indexOf(10, at)
      const header = out.subarray(at, eol).toString()
      at = eol + 1
      if (header.endsWith(' missing')) continue
      const size = Number(header.split(' ')[2])
      texts.set(path, out.subarray(at, at + size).toString('utf8'))
      at += size + 1
    }
    return texts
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
