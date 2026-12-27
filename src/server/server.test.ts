import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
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

  it("serves a plugin's view and answers its routes for the review, replacing a built-in's view and routes", async () => {
    const root = tmp()
    git(root, 'init', '-q', '-b', 'main')
    const config = `export default { plugins: [{
      name: 'todos',
      views: [{ id: 'todos', title: 'TODOs', module: 'tools/todos-view.js', strategies: ['files'] }, { id: 'callgraph', title: 'Mine', module: 'tools/todos-view.js' }],
      async handle({ path, query, repo, changeSet }) {
        if (path !== 'list') throw Object.assign(new Error('No such route'), { status: 404 })
        return (await repo.read(changeSet.head, query.path)).split('\\n').filter((line) => line.includes('TODO'))
      },
    }, { name: 'callgraph', handle: async () => 'mine' }] }\n`
    commit(root, 'base', { 'a.ts': 'a\n', 'winnow.config.js': config, 'tools/todos-view.js': 'export function mount() {}\n' })
    git(root, 'checkout', '-q', '-b', 'feature')
    commit(root, 'todo', { 'a.ts': 'a\n// TODO tidy\n' })
    const server = await createApp({ repo: await Repo.open(root), plugins: await loadPlugins(root), arg: 'main...feature', name: 'acme/shop', clientDir: root })

    const { views } = await (await server.request('/api/changeset')).json()
    expect(views.filter((v: { plugin: string }) => v.plugin === 'todos').map((v: { id: string; title: string }) => `${v.id}: ${v.title}`)).toEqual(['todos: TODOs', 'callgraph: Mine'])
    const module = await server.request('/plugins/todos.js')
    expect(module.headers.get('content-type')).toMatch(/javascript/)
    expect(await module.text()).toBe('export function mount() {}\n')
    expect(await (await server.request('/api/plugins/todos/list?path=a.ts')).json()).toEqual(['// TODO tidy'])
    expect((await server.request('/api/plugins/todos/nope')).status).toBe(404)
    expect(await (await server.request('/api/plugins/callgraph/graphs')).json()).toBe('mine')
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

  it('serves the page while the review it was started for is still loading', async () => {
    const root = repoWithBranch()
    writeFileSync(join(root, 'index.html'), '<!doctype html><title>winnow-review</title>')
    const slow = { name: 'slow', sources: [{ name: 'slow', accepts: () => true, load: () => new Promise<never>(() => {}) }] }
    const server = await createApp({ repo: await Repo.open(root), plugins: [slow], arg: 'slow', name: 'acme/shop', clientDir: root })
    expect((await server.request('/')).status).toBe(200)
  })

  it('keeps review marks across a restart', async () => {
    const root = repoWithBranch()
    const marks = { 'b.ts': { abc: true } }
    await (await app(root)).request('/api/marks', { method: 'PUT', body: JSON.stringify(marks) })
    const saved = await (await (await app(root)).request('/api/marks')).json()
    expect(saved.marks).toEqual(marks)
    expect(saved.head).toBe(git(root, 'rev-parse', 'feature'))
  })

  it('still reads marks and drafts that earlier versions saved per review', async () => {
    const root = repoWithBranch()
    const dir = join(root, '.git', 'winnow')
    mkdirSync(dir, { recursive: true })
    const note = { id: 'n', kind: 'agent', body: 'Rename it', state: 'open' }
    writeFileSync(join(dir, 'reviewed.json'), JSON.stringify({ 'range-main...feature': { 'a.ts': { abc: true } } }))
    writeFileSync(join(dir, 'marks.json'), JSON.stringify({ 'range-main...feature': { marks: { 'b.ts': { def: true } }, head: 'h' } }))
    writeFileSync(join(dir, 'drafts.json'), JSON.stringify({ 'range-main...feature': [note] }))
    const server = await app(root)
    expect(await (await server.request('/api/marks')).json()).toEqual({ marks: { 'a.ts': { abc: true }, 'b.ts': { def: true } }, head: 'h' })
    expect((await (await server.request('/api/drafts')).json()).map((d: { id: string }) => d.id)).toEqual(['n'])
  })

  it('keeps marks and drafts across reviews of the same commits under another key, as when a stacked PR below merges', async () => {
    const root = repoWithBranch()
    const feature = git(root, 'rev-parse', 'feature')
    const server = await app(root)
    const other = `?review=${encodeURIComponent('/acme/shop/compare/main..feature')}`
    const onB = { id: 'c', kind: 'agent', anchor: { path: 'b.ts', side: 'additions', start: 1, end: 1, rev: feature }, body: 'Why b?', state: 'open' }
    const general = { id: 'g', kind: 'agent', body: 'Overall', state: 'open' }
    await server.request('/api/marks', { method: 'PUT', body: JSON.stringify({ 'b.ts': { abc: true } }) })
    await server.request('/api/drafts', { method: 'PUT', body: JSON.stringify([onB, general]) })
    const ids = async (query = '') => (await (await server.request(`/api/drafts${query}`)).json()).map((d: { id: string }) => d.id)

    expect((await (await server.request(`/api/marks${other}`)).json()).marks).toEqual({ 'b.ts': { abc: true } })
    expect(await ids(other)).toEqual(['c'])
    await server.request(`/api/drafts${other}`, { method: 'PUT', body: '[]' })
    expect(await ids()).toEqual(['g'])
  })

  it('keeps marks another review or tab saved meanwhile, while an unmark still counts', async () => {
    const server = await app(repoWithBranch())
    const other = `?review=${encodeURIComponent('/acme/shop/compare/main..feature')}`
    const save = (marks: unknown, query = '') => server.request(`/api/marks${query}`, { method: 'PUT', body: JSON.stringify(marks) })
    await save({ 'a.ts': { abc: true } })
    await save({ 'b.ts': { def: true } }, other)
    await save({ 'a.ts': { abc: false } }, other)
    expect((await (await server.request('/api/marks')).json()).marks).toEqual({ 'a.ts': { abc: false }, 'b.ts': { def: true } })
  })

  it('keeps the drafts of two reviews saved at the same moment', async () => {
    const server = await app(repoWithBranch())
    const other = `?review=${encodeURIComponent('/acme/shop/compare/main..feature')}`
    await server.request(`/api/drafts${other}`)
    const save = (id: string, query = '') => server.request(`/api/drafts${query}`, { method: 'PUT', body: JSON.stringify([{ id, kind: 'agent', body: id, state: 'open' }]) })
    await Promise.all([save('x'), save('y', other)])
    const ids = async (query = '') => (await (await server.request(`/api/drafts${query}`)).json()).map((d: { id: string }) => d.id)
    expect([await ids(), await ids(other)]).toEqual([['x'], ['y']])
  })

  it('serves a file of the review at its base too, but not at revisions outside the review', async () => {
    const root = repoWithBranch()
    const server = await app(root)
    const main = git(root, 'rev-parse', 'main')
    git(root, 'checkout', '-q', '-b', 'side', 'main')
    const unrelated = commit(root, 'elsewhere', { 'a.ts': 'z\n' })
    git(root, 'checkout', '-q', 'feature')
    expect(await (await server.request(`/api/file?path=a.ts&rev=${main}`)).text()).toBe('a\n')
    expect((await server.request(`/api/file?path=a.ts&rev=${unrelated}`)).status).toBe(404)
  })

  it('turns suggestions into a patch that git applies to the review head', async () => {
    const root = repoWithBranch()
    commit(root, 'more b', { 'b.ts': 'b\nc\nd\n' })
    const server = await app(root)
    const head = git(root, 'rev-parse', 'feature')
    const anchor = (start: number) => ({ path: 'b.ts', side: 'additions', start, end: start, rev: head })
    const drafts = [
      { id: 's1', kind: 'suggestion', anchor: anchor(1), body: '', state: 'open', original: ['b'], replacement: ['B'] },
      { id: 's3', kind: 'suggestion', anchor: anchor(3), body: '', state: 'open', original: ['d'], replacement: ['D', 'E'] },
      { id: 'stale', kind: 'suggestion', anchor: anchor(2), body: '', state: 'open', original: ['not c'], replacement: ['C'] },
    ]
    await server.request('/api/drafts', { method: 'PUT', body: JSON.stringify(drafts) })

    const { patch, skipped } = await (await server.request('/api/suggestions.patch')).json()
    expect(skipped).toEqual(['stale'])
    writeFileSync(join(root, 'suggested.patch'), patch)
    git(root, 'apply', 'suggested.patch')
    expect(readFileSync(join(root, 'b.ts'), 'utf8')).toBe('B\nc\nD\nE\n')
  })

  it('refuses revisions that are not commit shas, so nothing reaches git as an option', async () => {
    const res = await (await app(repoWithBranch())).request('/api/diff?base=--output=/tmp/x&head=HEAD')
    expect(res.status).toBe(400)
  })
})
