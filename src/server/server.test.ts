import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { parsePatchFiles } from '@pierre/diffs'
import { beforeAll, describe, expect, it } from 'vitest'
import { classify } from '../core/classify'
import { WORKTREE } from '../core/changeset'
import { createApp } from './api'
import { loadPlugins, sourceFor } from './config'
import { Repo } from './git'

beforeAll(() => {
  Object.assign(process.env, {
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.com',
  })
})

const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), 'winnow-')))
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
function write(root: string, files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
}
function commit(root: string, message: string, files: Record<string, string>) {
  write(root, files)
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', message)
  return git(root, 'rev-parse', 'HEAD')
}
function repoWithBranch() {
  const root = tmp()
  git(root, 'init', '-q', '-b', 'main')
  commit(root, 'base', { 'a.ts': 'a\n', '.gitignore': '*.log\n' })
  git(root, 'checkout', '-q', '-b', 'feature')
  commit(root, 'add b', { 'b.ts': 'b\n' })
  commit(root, 'mark generated', { '.gitattributes': 'openapi.json linguist-generated\n' })
  return root
}
const changedPaths = (patch: string) => parsePatchFiles(patch).flatMap((p) => p.files.map((f) => f.name)).sort()

async function load(root: string, arg: string) {
  const repo = await Repo.open(root)
  const source = sourceFor(await loadPlugins(repo.root), arg)!
  const changeSet = await source.load(arg, repo)
  return { repo, changeSet, paths: changedPaths(await repo.diff(changeSet.base, changeSet.head)) }
}

describe('working tree', () => {
  it('includes committed, modified and untracked files but not ignored ones', async () => {
    const root = repoWithBranch()
    write(root, { 'a.ts': 'a changed\n', 'c.ts': 'new\n', 'debug.log': 'noise\n' })
    const { paths } = await load(root, '')
    expect(paths).toEqual(['.gitattributes', 'a.ts', 'b.ts', 'c.ts'])
  })

  it('lists branch commits oldest first and uncommitted changes last', async () => {
    const root = repoWithBranch()
    write(root, { 'a.ts': 'a changed\n' })
    const { changeSet } = await load(root, '')
    expect(changeSet.commits.map((c) => c.subject)).toEqual(['add b', 'mark generated', 'Uncommitted changes'])
    expect(changeSet.commits.at(-1)?.sha).toBe(WORKTREE)
  })

  it('classifies files that .gitattributes marks as generated', async () => {
    const { changeSet } = await load(repoWithBranch(), '')
    expect(classify('api/openapi.json', changeSet.generated)).toBe('generated')
  })
})

describe('ref range', () => {
  it('diffs a three-dot range from the merge base, leaving out later work on the base branch', async () => {
    const root = repoWithBranch()
    git(root, 'checkout', '-q', 'main')
    commit(root, 'later on main', { 'later.ts': 'x\n' })
    const { changeSet, paths } = await load(root, 'main...feature')
    expect(paths).toEqual(['.gitattributes', 'b.ts'])
    expect(changeSet.commits.map((c) => c.subject)).toEqual(['add b', 'mark generated'])
  })
})

describe('GitHub pull request', () => {
  it('fetches the PR from the matching remote and diffs it from the merge base', async () => {
    const dir = tmp()
    const origin = join(dir, 'acme', 'shop.git')
    mkdirSync(origin, { recursive: true })
    git(origin, 'init', '-q', '--bare', '-b', 'main')
    const author = join(dir, 'author')
    git(dir, 'clone', '-q', origin, author)
    commit(author, 'base', { 'a.ts': 'a\n' })
    git(author, 'push', '-q', 'origin', 'HEAD:main')
    const reviewer = join(dir, 'reviewer')
    git(dir, 'clone', '-q', origin, reviewer)

    git(author, 'checkout', '-q', '-b', 'tax')
    const head = commit(author, 'add tax', { 'tax.ts': 'tax\n' })
    git(author, 'push', '-q', 'origin', 'HEAD:refs/pull/7/head')
    git(author, 'checkout', '-q', 'main')
    const base = commit(author, 'later on main', { 'later.ts': 'x\n' })
    git(author, 'push', '-q', 'origin', 'HEAD:main')

    const bin = join(dir, 'bin')
    mkdirSync(bin)
    const pr = JSON.stringify({ title: 'Add tax', baseRefName: 'main', baseRefOid: base, headRefOid: head })
    writeFileSync(join(bin, 'gh'), `#!/bin/sh\nif [ "$1" = pr ]; then echo '${pr}'; else echo '{"nameWithOwner":"acme/shop"}'; fi\n`)
    chmodSync(join(bin, 'gh'), 0o755)
    process.env.PATH = `${bin}:${process.env.PATH}`

    const { changeSet, paths } = await load(reviewer, '7')
    expect(changeSet.title).toBe('#7 Add tax')
    expect(changeSet.commits.map((c) => c.subject)).toEqual(['add tax'])
    expect(paths).toEqual(['tax.ts'])
  })
})

describe('config', () => {
  it('lets a plugin in winnow.config.js claim an argument while built-ins handle the rest', async () => {
    const root = tmp()
    git(root, 'init', '-q', '-b', 'main')
    write(root, {
      'winnow.config.js': "export default { plugins: [{ name: 'demo', sources: [{ name: 'demo', accepts: (a) => a === 'demo', load: async () => ({}) }] }] }\n",
    })
    const plugins = await loadPlugins(root)
    expect(sourceFor(plugins, 'demo')?.name).toBe('demo')
    expect(sourceFor(plugins, '12')?.name).toBe('github')
  })
})

describe('api', () => {
  async function app(root: string) {
    const repo = await Repo.open(root)
    const source = sourceFor(await loadPlugins(root), 'main...feature')!
    return createApp({ repo, source, arg: 'main...feature', strategies: [], clientDir: root })
  }

  it('keeps review marks across a restart', async () => {
    const root = repoWithBranch()
    const marks = { 'b.ts': { abc: true } }
    await (await app(root)).request('/api/marks', { method: 'PUT', body: JSON.stringify(marks) })
    expect(await (await (await app(root)).request('/api/marks')).json()).toEqual(marks)
  })

  it('refuses revisions that are not commit shas, so nothing reaches git as an option', async () => {
    const res = await (await app(repoWithBranch())).request('/api/diff?base=--output=/tmp/x&head=HEAD')
    expect(res.status).toBe(400)
  })
})
