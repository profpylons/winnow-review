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

function origin() {
  const dir = tmp()
  const bare = join(dir, 'acme', 'shop.git')
  mkdirSync(bare, { recursive: true })
  git(bare, 'init', '-q', '--bare', '-b', 'main')
  const author = join(dir, 'author')
  git(dir, 'clone', '-q', bare, author)
  return { dir, author }
}

/**
 * A fake `gh` on PATH for acme/shop. It answers `pr view N` from dir/pr-N.json and the open pull request list from
 * dir/open.json, serves dir/comments-N.json as review comments, and saves a review posted to PR N in dir/review-N.json and a
 * markdown render request in dir/markdown.json. It refuses a review of PR N with dir/refusal-N.json, if there is one.
 * It is logged in as `me`, who opened every pull request but #2.
 */
function fakeGh(dir: string) {
  const bin = join(dir, 'bin')
  mkdirSync(bin)
  writeFileSync(
    join(bin, 'gh'),
    `#!/bin/sh
D="${dir}"
case "$*" in
  "pr view"*) cat "$D/pr-$3.json" ;;
  "api user") echo '{"login":"me"}' ;;
  "repo view"*) echo '{"nameWithOwner":"acme/shop"}' ;;
  *"--method POST"*) n=$(echo "$*" | sed -E 's#.*/pulls/([0-9]+)/reviews.*#\\1#')
    [ -f "$D/refusal-$n.json" ] && { cat "$D/refusal-$n.json"; echo 'gh: Unprocessable Entity (HTTP 422)' >&2; exit 1; }
    cat > "$D/review-$n.json"; echo "{\\"html_url\\":\\"https://github.example/pull/$n/review\\"}" ;;
  "api markdown"*) cat > "$D/markdown.json"; echo '<p>rendered</p>' ;;
  *"pulls?state=open"*) cat "$D/open.json" 2>/dev/null || echo '[[]]' ;;
  *"/comments") n=$(echo "$*" | sed -E 's#.*/pulls/([0-9]+)/comments#\\1#'); cat "$D/comments-$n.json" 2>/dev/null || echo '[[]]' ;;
  *) echo '[[]]' ;;
esac
`,
  )
  chmodSync(join(bin, 'gh'), 0o755)
  process.env.PATH = `${bin}:${process.env.PATH}`
}

/** PR #7 on acme/shop: `commits` on refs/pull/7/head, then a later commit on main; `reviewer` cloned before the PR. */
export function pullRequest(base: Record<string, string>, commits: Record<string, string>[]) {
  const { dir, author } = origin()
  commit(author, 'base', base)
  git(author, 'push', '-q', 'origin', 'HEAD:main')
  const reviewer = join(dir, 'reviewer')
  git(dir, 'clone', '-q', join(dir, 'acme', 'shop.git'), reviewer)

  git(author, 'checkout', '-q', '-b', 'pr')
  const shas = commits.map((files, i) => commit(author, `commit ${i + 1}`, files))
  git(author, 'push', '-q', 'origin', 'HEAD:refs/pull/7/head')
  git(author, 'checkout', '-q', 'main')
  const mainTip = commit(author, 'later on main', { 'later.ts': 'x\n' })
  git(author, 'push', '-q', 'origin', 'HEAD:main')

  writeFileSync(join(dir, 'pr-7.json'), JSON.stringify({ title: 'Add tax', baseRefName: 'main', baseRefOid: mainTip, headRefOid: shas.at(-1), author: { login: 'me' } }))
  fakeGh(dir)
  return { dir, reviewer, commits: shas }
}

/** A stack of PRs #1..#n on acme/shop, one commit each, each PR's branch based on the previous one's. */
export function stack(base: Record<string, string>, prs: Record<string, string>[]) {
  const { dir, author } = origin()
  const mainTip = commit(author, 'base', base)
  git(author, 'push', '-q', 'origin', 'HEAD:main')
  const reviewer = join(dir, 'reviewer')
  git(dir, 'clone', '-q', join(dir, 'acme', 'shop.git'), reviewer)

  const heads = prs.map((files, i) => {
    git(author, 'checkout', '-q', '-b', `pr${i + 1}`)
    const sha = commit(author, `PR ${i + 1}`, files)
    git(author, 'push', '-q', 'origin', `HEAD:refs/pull/${i + 1}/head`, `HEAD:pr${i + 1}`)
    return sha
  })
  const open = heads.map((sha, i) => ({
    number: i + 1,
    title: `PR ${i + 1}`,
    html_url: `https://github.example/pull/${i + 1}`,
    user: { login: i === 1 ? 'sam' : 'me' },
    body_html: `<p>About PR ${i + 1}</p>`,
    body_text: `About PR ${i + 1}`,
    head: { ref: `pr${i + 1}`, sha, repo: { full_name: 'acme/shop' } },
    base: { ref: i ? `pr${i}` : 'main', sha: i ? heads[i - 1] : mainTip },
  }))
  writeFileSync(join(dir, 'open.json'), JSON.stringify([open]))
  for (const p of open)
    writeFileSync(join(dir, `pr-${p.number}.json`), JSON.stringify({ title: p.title, baseRefName: p.base.ref, baseRefOid: p.base.sha, headRefOid: p.head.sha, author: p.user }))
  fakeGh(dir)
  return { dir, reviewer, heads, mainTip }
}
