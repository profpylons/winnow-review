import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

export function isolateGit() {
  Object.assign(process.env, {
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.com',
  })
}

export const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), 'winnow-')))
export const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

export function write(root: string, files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
}

export function commit(root: string, message: string, files: Record<string, string>) {
  write(root, files)
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', message)
  return git(root, 'rev-parse', 'HEAD')
}

/**
 * PR #7 on acme/shop: `commits` pushed to refs/pull/7/head, then a later commit on main.
 * `reviewer` is a clone made before the PR existed. A fake `gh` on PATH answers PR queries,
 * serves `dir/comments.json` as the PR's review comments, and saves a posted review to `dir/review.json`.
 */
export function pullRequest(base: Record<string, string>, commits: Record<string, string>[]) {
  const dir = tmp()
  const origin = join(dir, 'acme', 'shop.git')
  mkdirSync(origin, { recursive: true })
  git(origin, 'init', '-q', '--bare', '-b', 'main')
  const author = join(dir, 'author')
  git(dir, 'clone', '-q', origin, author)
  commit(author, 'base', base)
  git(author, 'push', '-q', 'origin', 'HEAD:main')
  const reviewer = join(dir, 'reviewer')
  git(dir, 'clone', '-q', origin, reviewer)

  git(author, 'checkout', '-q', '-b', 'pr')
  const shas = commits.map((files, i) => commit(author, `commit ${i + 1}`, files))
  git(author, 'push', '-q', 'origin', 'HEAD:refs/pull/7/head')
  git(author, 'checkout', '-q', 'main')
  const mainTip = commit(author, 'later on main', { 'later.ts': 'x\n' })
  git(author, 'push', '-q', 'origin', 'HEAD:main')

  const bin = join(dir, 'bin')
  mkdirSync(bin)
  const pr = JSON.stringify({ title: 'Add tax', baseRefName: 'main', baseRefOid: mainTip, headRefOid: shas.at(-1) })
  writeFileSync(
    join(bin, 'gh'),
    `#!/bin/sh
case "$*" in
  "pr view"*) echo '${pr}' ;;
  "repo view"*) echo '{"nameWithOwner":"acme/shop"}' ;;
  *"--method POST"*) cat > "${dir}/review.json"; echo '{"html_url":"https://github.example/review/1"}' ;;
  *"/pulls/7/comments") cat "${dir}/comments.json" 2>/dev/null || echo '[[]]' ;;
  *) echo '[[]]' ;;
esac
`,
  )
  chmodSync(join(bin, 'gh'), 0o755)
  process.env.PATH = `${bin}:${process.env.PATH}`
  return { dir, reviewer, commits: shas }
}
