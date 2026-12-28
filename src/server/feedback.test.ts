import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import type { Draft } from '../core/feedback'
import { createApp } from './api'
import { loadPlugins } from './config'
import { Repo } from './git'
import { commit, git, isolateGit, pullRequest } from './test-fixtures'

beforeAll(isolateGit)

const ten = Array.from({ length: 10 }, (_, i) => `line ${i + 1}`).join('\n') + '\n'
const changed = ten.replace('line 5', 'line five')
const put = (body: unknown) => ({ method: 'PUT', body: JSON.stringify(body) })
const post = (body: unknown) => ({ method: 'POST', body: JSON.stringify(body) })

async function app(reviewer: string) {
  const repo = await Repo.open(reviewer)
  return createApp({ repo, plugins: await loadPlugins(repo.root), arg: '7', name: 'acme/shop', clientDir: reviewer })
}

const onLine5 = (rev: string, kind: Draft['kind'], body: string, id: string): Draft => ({
  id,
  kind,
  anchor: { path: 'a.ts', side: 'additions', start: 5, end: 5, rev },
  body,
  state: 'open',
})

describe('submitting a review', () => {
  it('posts one review, moving a comment made on an earlier commit to its line at the PR head', async () => {
    // Commit 1 changes line 5; commit 2 inserts three lines above it.
    const { dir, reviewer, commits } = pullRequest({ 'a.ts': ten }, [{ 'a.ts': changed }, { 'a.ts': `x\ny\nz\n${changed}` }])
    const server = await app(reviewer)
    const drafts: Draft[] = [
      onLine5(commits[0], 'comment', 'Spell it out?', 'c'),
      { id: 'g', kind: 'comment', body: 'LGTM\n\nOverall fine.', state: 'open' },
      onLine5(commits[0], 'agent', 'Add a test', 'a'),
    ]
    await server.request('/api/drafts', put(drafts))

    expect((await server.request('/api/submit', post({ verdict: 'approve' }))).status).toBe(200)
    const review = JSON.parse(readFileSync(join(dir, 'review-7.json'), 'utf8'))
    expect(review).toEqual({
      commit_id: commits[1],
      event: 'APPROVE',
      body: 'LGTM\n\nOverall fine.',
      comments: [{ path: 'a.ts', line: 8, side: 'RIGHT', body: 'Spell it out?' }],
    })
    const after: Draft[] = await (await server.request('/api/drafts')).json()
    expect(after.map((d) => [d.id, d.state])).toEqual([['c', 'submitted'], ['g', 'submitted'], ['a', 'open']])
  })

  it('posts each draft once when submitted twice in a row', async () => {
    const { reviewer, commits } = pullRequest({ 'a.ts': ten }, [{ 'a.ts': changed }])
    const server = await app(reviewer)
    await server.request('/api/drafts', put([onLine5(commits[0], 'comment', 'Spell it out?', 'c')]))

    const answers = await Promise.all([1, 2].map(() => server.request('/api/submit', post({ verdict: 'comment' }))))
    expect(await Promise.all(answers.map(async (r) => (await r.json()).urls.length))).toEqual([1, 0])
  })

  it('gives the reason when GitHub refuses the review, and keeps the drafts open', async () => {
    const { dir, reviewer, commits } = pullRequest({ 'a.ts': ten }, [{ 'a.ts': changed }])
    writeFileSync(join(dir, 'refusal-7.json'), JSON.stringify({ message: 'Unprocessable Entity', errors: ['Can not request changes on your own pull request'] }))
    const server = await app(reviewer)
    await server.request('/api/drafts', put([onLine5(commits[0], 'comment', 'Spell it out?', 'c')]))

    const res = await server.request('/api/submit', post({ verdict: 'request-changes' }))
    expect(res.ok).toBe(false)
    expect(await res.text()).toContain('Can not request changes on your own pull request')
    expect(await (await server.request('/api/drafts')).json()).toMatchObject([{ id: 'c', state: 'open' }])
  })

  it('posts a suggestion made on an earlier commit as a GitHub suggestion on its lines at the PR head', async () => {
    const { dir, reviewer, commits } = pullRequest({ 'a.ts': ten }, [{ 'a.ts': changed }, { 'a.ts': `x\ny\nz\n${changed}` }])
    const server = await app(reviewer)
    const suggestion = { ...onLine5(commits[0], 'suggestion', 'Digits?', 's'), original: ['line five'], replacement: ['line 5'] }
    await server.request('/api/drafts', put([suggestion]))

    expect((await server.request('/api/submit', post({ verdict: 'comment' }))).status).toBe(200)
    const review = JSON.parse(readFileSync(join(dir, 'review-7.json'), 'utf8'))
    expect(review.comments).toEqual([{ path: 'a.ts', line: 8, side: 'RIGHT', body: 'Digits?\n\n```suggestion\nline 5\n```' }])
  })

  it('holds back a suggestion whose lines a later commit changed', async () => {
    const { reviewer, commits } = pullRequest({ 'a.ts': ten }, [{ 'a.ts': changed }, { 'a.ts': changed.replace('line five', 'line FIVE') }])
    const server = await app(reviewer)
    await server.request('/api/drafts', put([{ ...onLine5(commits[0], 'suggestion', '', 's'), original: ['line five'], replacement: ['line 5'] }]))

    expect(await (await server.request('/api/placements')).json()).toEqual({ s: null })
    expect((await server.request('/api/submit', post({ verdict: 'comment' }))).status).toBe(409)
  })

  it('posts nothing while a comment sits on a line a later commit removed', async () => {
    const { dir, reviewer, commits } = pullRequest({ 'a.ts': ten }, [{ 'a.ts': changed }, { 'a.ts': changed.replace('line five\n', '') }])
    const server = await app(reviewer)
    await server.request('/api/drafts', put([onLine5(commits[0], 'comment', 'Spell it out?', 'c')]))

    const res = await server.request('/api/submit', post({ verdict: 'comment' }))
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ unplaced: ['c'] })
    expect(existsSync(join(dir, 'review-7.json'))).toBe(false)
  })
})

describe('threads', () => {
  it('shows a thread from the PR head on its line in an earlier commit', async () => {
    const { dir, reviewer, commits } = pullRequest({ 'a.ts': ten }, [{ 'a.ts': changed }, { 'a.ts': `x\ny\nz\n${changed}` }])
    const comment = { id: 1, path: 'a.ts', side: 'RIGHT', line: 8, start_line: null, original_line: 8, body_html: '<p>Why?</p>', user: { login: 'maria' }, created_at: '2026-12-01T00:00:00Z', html_url: 'u' }
    writeFileSync(join(dir, 'comments-7.json'), JSON.stringify([[comment]]))
    const server = await app(reviewer)
    const { base } = await (await server.request('/api/changeset')).json()

    const threads = await (await server.request(`/api/threads?base=${base}&head=${commits[0]}`)).json()
    expect(threads.map((t: { start: number; end: number }) => [t.start, t.end])).toEqual([[5, 5]])
  })

  it('answers a page load at once, then tells the page about comments and pushes made on GitHub since the last one', async () => {
    const { dir, reviewer, commits } = pullRequest({ 'a.ts': ten }, [{ 'a.ts': changed }])
    const server = await app(reviewer)
    const changeSet = async (query = '') => (await server.request(`/api/changeset${query}`)).json()
    const threadsAt = async ({ base, head }: { base: string; head: string }) => (await server.request(`/api/threads?base=${base}&head=${head}`)).json()
    expect(await threadsAt(await changeSet('?fresh'))).toEqual([])

    const author = join(dir, 'author')
    git(author, 'checkout', '-q', commits[0])
    const pushed = commit(author, 'commit 2', { 'b.ts': 'b\n' })
    git(author, 'push', '-q', 'origin', 'HEAD:refs/pull/7/head')
    const pr = JSON.parse(readFileSync(join(dir, 'pr-7.json'), 'utf8'))
    writeFileSync(join(dir, 'pr-7.json'), JSON.stringify({ ...pr, headRefOid: pushed }))
    const comment = { id: 1, path: 'a.ts', side: 'RIGHT', line: 5, start_line: null, original_line: 5, body_html: '<p>Why?</p>', user: { login: 'maria' }, created_at: '2026-12-01T00:00:00Z', html_url: 'u' }
    writeFileSync(join(dir, 'comments-7.json'), JSON.stringify([[comment]]))

    const events = (await server.request('/api/events')).body!.pipeThrough(new TextDecoderStream()).getReader()
    expect((await changeSet('?fresh')).head).toBe(commits[0])
    expect((await events.read()).value).toContain('event: change')
    const reloaded = await changeSet()
    expect(reloaded.head).toBe(pushed)
    expect(await threadsAt(reloaded)).toHaveLength(1)
    await events.cancel()
  })
})

describe('draft previews', () => {
  it('renders drafts through GitHub on a pull request, and keeps the notes of a local review on this machine', async () => {
    const { dir, reviewer } = pullRequest({ 'a.ts': ten }, [{ 'a.ts': changed }])
    const server = await app(reviewer)
    const render = async (query = '') => (await server.request(`/api/render${query}`, post({ text: 'Nice :+1:' }))).json()
    expect(await render(`?review=${encodeURIComponent('/')}`)).toEqual({})
    expect(existsSync(join(dir, 'markdown.json'))).toBe(false)
    expect(await render()).toEqual({ html: '<p>rendered</p>\n' })
    expect(JSON.parse(readFileSync(join(dir, 'markdown.json'), 'utf8'))).toEqual({ text: 'Nice :+1:', mode: 'gfm', context: 'acme/shop' })
  })
})
