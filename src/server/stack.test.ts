import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import type { Draft } from '../core/feedback'
import { stackOf } from '../plugins/github'
import { createApp } from './api'
import { loadPlugins } from './config'
import { Repo } from './git'
import { isolateGit, stack } from './test-fixtures'

beforeAll(isolateGit)

const lines = (xs: string[]) => xs.join('\n') + '\n'
const base = Array.from({ length: 10 }, (_, i) => `line ${i + 1}`)
const pr1 = [...base.slice(0, 2), 'one', ...base.slice(2)] // "one" is line 3
const pr2 = pr1.map((l) => (l === 'line 7' ? 'seven' : l)) // "seven" is line 8
const pr3 = pr2.filter((l) => l !== 'line 9') // removes line 10 of PR 3's base

async function open(n: number) {
  const fixture = stack({ 'a.ts': lines(base) }, [{ 'a.ts': lines(pr1) }, { 'a.ts': lines(pr2) }, { 'a.ts': lines(pr3) }])
  const repo = await Repo.open(fixture.reviewer)
  const clientDir = join(fixture.dir, 'client')
  mkdirSync(clientDir)
  writeFileSync(join(clientDir, 'index.html'), '<!doctype html><title>winnow-review</title>')
  const app = await createApp({ repo, plugins: await loadPlugins(repo.root), arg: `${n}`, name: 'acme/shop', clientDir })
  return { ...fixture, app }
}
const review = (dir: string, n: number) => JSON.parse(readFileSync(join(dir, `review-${n}.json`), 'utf8'))

describe('stacks', () => {
  it('finds the whole stack from its middle pull request, bottom first', async () => {
    const { app, heads, mainTip } = await open(2)
    const cs = await (await app.request('/api/changeset')).json()
    expect(cs.stack.map((p: { number: number }) => p.number)).toEqual([1, 2, 3])
    expect([cs.base, cs.head]).toEqual([mainTip, heads[2]])
  })

  it('sends each comment to the pull request that added or removed its line, with the verdict on the one opened', async () => {
    const { app, dir, heads, mainTip } = await open(2)
    const at = (side: 'additions' | 'deletions', line: number, rev: string, id: string): Draft => ({
      id,
      kind: 'comment',
      anchor: { path: 'a.ts', side, start: line, end: line, rev },
      body: `about ${id}`,
      state: 'open',
    })
    // Written in the whole-stack view: added lines count at the top head, removed lines at the stack's base.
    const drafts = [at('additions', 3, heads[2], 'one'), at('additions', 8, heads[2], 'seven'), at('deletions', 9, mainTip, 'nine')]
    await app.request('/api/drafts', { method: 'PUT', body: JSON.stringify([...drafts, { id: 'g', kind: 'comment', body: 'Nice\n\nOverall fine.', state: 'open' }]) })

    expect((await app.request('/api/submit', { method: 'POST', body: JSON.stringify({ verdict: 'approve' }) })).status).toBe(200)
    expect(review(dir, 1)).toMatchObject({ commit_id: heads[0], event: 'COMMENT', body: '', comments: [{ line: 3, side: 'RIGHT', body: 'about one' }] })
    expect(review(dir, 2)).toMatchObject({ commit_id: heads[1], event: 'APPROVE', body: 'Nice\n\nOverall fine.', comments: [{ line: 8, side: 'RIGHT', body: 'about seven' }] })
    expect(review(dir, 3)).toMatchObject({ commit_id: heads[2], event: 'COMMENT', comments: [{ line: 10, side: 'LEFT', body: 'about nine' }] })
  })

  it('shows a thread from a lower pull request in a view of a higher one', async () => {
    const { app, dir, heads } = await open(2)
    const comment = { id: 1, path: 'a.ts', side: 'RIGHT', line: 4, start_line: null, original_line: 4, body_html: '<p>Why?</p>', user: { login: 'maria' }, created_at: '2026-12-01T00:00:00Z', html_url: 'u' }
    writeFileSync(join(dir, 'comments-1.json'), JSON.stringify([[comment]]))
    const threads = await (await app.request(`/api/threads?base=${heads[1]}&head=${heads[2]}`)).json()
    expect(threads.map((t: { pr: number; start: number }) => [t.pr, t.start])).toEqual([[1, 4]])
  })
})

describe('review addresses', () => {
  it('opens another review named by the address, beside the one the server started with', async () => {
    const { app } = await open(2)
    const other = await (await app.request('/api/changeset?review=/acme/shop/pull/3')).json()
    const started = await (await app.request('/api/changeset')).json()
    expect([other.title, started.title]).toEqual(['#3 PR 3', '#2 PR 2'])
  })

  it('opens another pull request of a loaded stack without loading it again, and sends the verdict to it', async () => {
    const { app, dir } = await open(2)
    await app.request('/api/changeset')
    rmSync(join(dir, 'pr-3.json'))
    const at3 = (path: string, init?: RequestInit) => app.request(`${path}?review=/acme/shop/pull/3`, init)
    await at3('/api/drafts', { method: 'PUT', body: JSON.stringify([{ id: 'g', kind: 'comment', body: 'Good', state: 'open' }]) })
    expect((await at3('/api/submit', { method: 'POST', body: JSON.stringify({ verdict: 'approve' }) })).status).toBe(200)
    expect(review(dir, 3)).toMatchObject({ event: 'APPROVE', body: 'Good' })
  })

  it('says whether the pull request in view is your own, where GitHub takes no verdict', async () => {
    const { app } = await open(1)
    const own = async (n: number) => (await (await app.request(`/api/changeset?review=/acme/shop/pull/${n}`)).json()).pullRequest.own
    expect([await own(1), await own(2), await own(3)]).toEqual([true, false, true])
  })

  it('refuses an address for another repository with a message saying so', async () => {
    const { app } = await open(2)
    const res = await app.request('/api/changeset?review=/other/repo/pull/3')
    expect(res.status).toBe(404)
    expect(await res.text()).toMatch(/reviews acme\/shop, not other\/repo/)
  })

  it('serves the client at any review address, so it can be typed into the address bar', async () => {
    const { app } = await open(2)
    const res = await app.request('/acme/shop/pull/3/files')
    expect(res.status).toBe(200)
    expect(await res.text()).toContain('<title>winnow-review</title>')
  })
})

describe('stackOf', () => {
  const pr = (number: number, head: string, base: string) => ({
    number,
    title: '',
    html_url: '',
    head: { ref: head, sha: head, repo: { full_name: 'acme/shop' } },
    base: { ref: base, sha: base },
  })

  it('stops climbing where two pull requests build on the same branch', () => {
    const open = [pr(1, 'a', 'main'), pr(2, 'b', 'a'), pr(3, 'c', 'b'), pr(4, 'd', 'b')]
    expect(stackOf(open, 1, 'acme/shop').map((p) => p.number)).toEqual([1, 2])
  })

  it('leaves out pull requests from forks, whose branch names can collide', () => {
    const fork = { ...pr(2, 'b', 'a'), head: { ref: 'b', sha: 'b', repo: { full_name: 'someone/shop' } } }
    expect(stackOf([pr(1, 'a', 'main'), fork], 1, 'acme/shop')).toEqual([])
  })
})
