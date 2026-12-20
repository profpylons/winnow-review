import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parsePatchFiles } from '@pierre/diffs'
import { beforeAll, describe, expect, it } from 'vitest'
import { classify } from '../core/classify'
import { WORKTREE } from '../core/changeset'
import { createApp } from './api'
import { loadPlugins, sourceFor } from './config'
import { Repo } from './git'
import { commit, git, isolateGit, pullRequest, tmp, write } from './test-fixtures'

beforeAll(isolateGit)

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
    const { reviewer } = pullRequest({ 'a.ts': 'a\n' }, [{ 'tax.ts': 'tax\n' }])
    const { changeSet, paths } = await load(reviewer, '7')
    expect(changeSet.title).toBe('#7 Add tax')
    expect(changeSet.commits.map((c) => c.subject)).toEqual(['commit 1'])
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

describe('test pairing', () => {
  async function pairsFor(root: string, arg: string) {
    const repo = await Repo.open(root)
    const app = await createApp({ repo, plugins: await loadPlugins(root), arg, name: 'acme/shop', clientDir: root })
    return { app, pairs: await (await app.request('/api/pairs')).json() }
  }

  it("finds a changed source's existing tests, which the change did not touch", async () => {
    const root = tmp()
    git(root, 'init', '-q', '-b', 'main')
    commit(root, 'base', { 'src/tax.ts': 'export const tax = 1\n', 'test/tax.test.ts': "import { tax } from '../src/tax.js'\n", 'test/cart.test.ts': "import { tax } from '../src/tax'\n" })
    git(root, 'checkout', '-q', '-b', 'feature')
    commit(root, 'change tax', { 'src/tax.ts': 'export const tax = 2\n' })
    const { pairs } = await pairsFor(root, 'main...feature')
    expect(pairs.sources).toEqual(['src/tax.ts'])
    expect(pairs.pairs.filter((p: { source: string }) => p.source === 'src/tax.ts').map((p: { test: string }) => p.test).sort()).toEqual(['test/cart.test.ts', 'test/tax.test.ts'])
  })

  it('serves files of the review only', async () => {
    const root = repoWithBranch()
    const { app } = await pairsFor(root, 'main...feature')
    expect(await (await app.request('/api/file?path=b.ts')).text()).toBe('b\n')
    expect((await app.request('/api/file?path=../../etc/passwd')).status).toBe(404)
  })

  it('pairs a language added in winnow.config.js without changes to the core', async () => {
    const root = tmp()
    git(root, 'init', '-q', '-b', 'main')
    const go = [
      'export default { plugins: [{ name: "go", languages: [{',
      '  id: "go", matches: (p) => p.endsWith(".go"), isTest: (p) => p.endsWith("_test.go"),',
      '  sourceCandidates: (t) => [t.replace(/_test\\.go$/, ".go")], imports: () => [], resolve: () => undefined,',
      '}] }] }',
    ].join('\n')
    commit(root, 'base', { 'winnow.config.js': go, 'tax.go': 'package tax\n', 'tax_test.go': 'package tax\n' })
    git(root, 'checkout', '-q', '-b', 'feature')
    commit(root, 'change', { 'tax.go': 'package tax // v2\n' })
    const { pairs } = await pairsFor(root, 'main...feature')
    expect(pairs.pairs).toEqual([{ test: 'tax_test.go', source: 'tax.go', via: 'name' }])
  })
})

describe('api', () => {
  async function app(root: string) {
    const repo = await Repo.open(root)
    return createApp({ repo, plugins: await loadPlugins(root), arg: 'main...feature', name: 'acme/shop', clientDir: root })
  }

  it('keeps review marks across a restart', async () => {
    const root = repoWithBranch()
    const marks = { 'b.ts': { abc: true } }
    await (await app(root)).request('/api/marks', { method: 'PUT', body: JSON.stringify(marks) })
    const saved = await (await (await app(root)).request('/api/marks')).json()
    expect(saved.marks).toEqual(marks)
    expect(saved.head).toBe(git(root, 'rev-parse', 'feature'))
  })

  it('still reads marks saved before the reviewed head was kept', async () => {
    const root = repoWithBranch()
    mkdirSync(join(root, '.git', 'winnow'), { recursive: true })
    writeFileSync(join(root, '.git', 'winnow', 'reviewed.json'), JSON.stringify({ 'range-main...feature': { 'b.ts': { abc: true } } }))
    expect((await (await (await app(root)).request('/api/marks')).json()).marks).toEqual({ 'b.ts': { abc: true } })
  })

  it('refuses revisions that are not commit shas, so nothing reaches git as an option', async () => {
    const res = await (await app(repoWithBranch())).request('/api/diff?base=--output=/tmp/x&head=HEAD')
    expect(res.status).toBe(400)
  })
})
