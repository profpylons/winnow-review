import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import type { Draft } from '../core/feedback'
import { createApp } from './api'
import { loadPlugins, sourceFor } from './config'
import { Repo } from './git'
import { isolateGit, pullRequest } from './test-fixtures'

beforeAll(isolateGit)

const ten = Array.from({ length: 10 }, (_, i) => `line ${i + 1}`).join('\n') + '\n'
const changed = ten.replace('line 5', 'line five')
const put = (body: unknown) => ({ method: 'PUT', body: JSON.stringify(body) })
const post = (body: unknown) => ({ method: 'POST', body: JSON.stringify(body) })

async function app(reviewer: string) {
  const repo = await Repo.open(reviewer)
  const plugins = await loadPlugins(repo.root)
  const hosts = plugins.flatMap((p) => p.hosts ?? [])
  return createApp({ repo, source: sourceFor(plugins, '7')!, arg: '7', strategies: [], hosts, clientDir: reviewer })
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
      { id: 'g', kind: 'comment', body: 'Overall fine.', state: 'open' },
      onLine5(commits[0], 'agent', 'Add a test', 'a'),
    ]
    await server.request('/api/drafts', put(drafts))

    expect((await server.request('/api/submit', post({ verdict: 'approve', body: 'LGTM' }))).status).toBe(200)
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

  it('posts nothing while a comment sits on a line a later commit removed', async () => {
    const { dir, reviewer, commits } = pullRequest({ 'a.ts': ten }, [{ 'a.ts': changed }, { 'a.ts': changed.replace('line five\n', '') }])
    const server = await app(reviewer)
    await server.request('/api/drafts', put([onLine5(commits[0], 'comment', 'Spell it out?', 'c')]))

    const res = await server.request('/api/submit', post({ verdict: 'comment', body: '' }))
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
})
