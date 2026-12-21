import { join } from 'node:path'
import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import { streamSSE } from 'hono/streaming'
import { revisionsOf, WORKTREE, type ChangeSet } from '../core/changeset.js'
import type { FunctionGraph } from '../core/callgraph.js'
import type { Draft, Placement, Thread, Verdict } from '../core/feedback.js'
import type { Marks } from '../core/marks.js'
import { classify } from '../core/classify.js'
import { pairTests, type Pairing } from '../core/pairing.js'
import { AddressError, argFor } from '../core/url.js'
import type { Plugin } from '../plugin.js'
import { CallGraphs, changedLines } from './callgraph.js'
import { sourceFor } from './config.js'
import { placeDraft, pullRequests, submit, suggestionsPatch, threadsIn, Unplaced } from './feedback.js'
import type { Repo } from './git.js'
import { repoState } from './state.js'

interface Options {
  repo: Repo
  plugins: Plugin[]
  arg: string // the review the server was started for
  name: string // owner/repo, as review addresses spell it
  clientDir: string
}

interface Review {
  changeSet: ChangeSet
  reload(): Promise<void>
  reloading?: Promise<void>
  served: boolean // a page has loaded it since it was last loaded
  listeners: Set<(event: 'change' | 'threads') => void>
  threads?: Promise<Thread[]>
  files?: Promise<string[]> // every file at head
  pairs?: Promise<Pairs>
  callGraphs?: Map<string, Promise<FunctionGraph[]>> // by changed file
}

interface Pairs {
  pairs: Pairing[]
  sources: string[] // changed files a language reads as source
  tests: string[] // changed files a language reads as tests
}

const reloadFailed = (e: Error) => console.error(`winnow-review: reload failed: ${e.message}`)

// Revisions reach git as arguments, so only full shas and WORKTREE are accepted.
const isRev = (rev = ''): rev is string => /^[0-9a-f]{40,64}$/.test(rev) || rev === WORKTREE

export async function createApp({ repo, plugins, arg, name, clientDir }: Options) {
  const strategies = plugins.flatMap((p) => p.strategies ?? [])
  const hosts = plugins.flatMap((p) => p.hosts ?? [])
  const languages = plugins.flatMap((p) => p.languages ?? [])

  // Reviews load on their first visit and reload on later page loads and working-tree changes; a failed load is retried on the next visit.
  const reviews = new Map<string, Promise<Review>>()
  const open = (arg: string): Promise<Review> => {
    let review = reviews.get(arg)
    if (!review) {
      const source = sourceFor(plugins, arg)
      if (!source) return Promise.reject(new AddressError(`Nothing recognises "${arg}".`))
      review = source.load(arg, repo).then((changeSet) => {
        const r: Review = {
          changeSet,
          served: false,
          listeners: new Set(),
          reload: () =>
            (r.reloading ??= source
              .load(arg, repo)
              .then((next) => {
                const same = next.base === r.changeSet.base && next.head === r.changeSet.head && next.head !== WORKTREE
                r.changeSet = next
                r.threads = undefined
                if (!same) r.files = r.pairs = r.callGraphs = undefined
                // The working tree moved under pyright, which reads it in place.
                if (next.head === WORKTREE) {
                  void callGraphs.get(WORKTREE)?.then((g) => g.close(), () => {})
                  callGraphs.delete(WORKTREE)
                }
                r.listeners.forEach((notify) => notify(same ? 'threads' : 'change'))
              })
              .finally(() => (r.reloading = undefined))),
        }
        source.watch?.(repo, () => r.reload().catch(reloadFailed))
        return r
      })
      review.catch(() => reviews.delete(arg))
      reviews.set(arg, review)
    }
    return review
  }
  await open(arg)

  const state = repoState(join(await repo.gitDir(), 'winnow'))
  const host = (r: Review) => hosts.find((h) => h.name === r.changeSet.pullRequest?.host)
  const allThreads = (r: Review) => {
    const h = host(r)
    if (!h) return Promise.resolve([])
    const pr = r.changeSet.pullRequest!
    r.threads ??= Promise.all(
      pullRequests(r.changeSet).map(async ({ number }) => (await h.threads({ ...pr, number }, repo)).map((t) => ({ ...t, pr: number }))),
    ).then((all) => all.flat())
    r.threads.catch(() => (r.threads = undefined))
    return r.threads
  }
  // One pyright per revision, started on the first call graph asked for.
  const callGraphs = new Map<string, Promise<CallGraphs>>()
  const callGraphsAt = (head: string) => {
    let graphs = callGraphs.get(head)
    if (!graphs) {
      graphs = CallGraphs.open(repo, head)
      callGraphs.set(head, graphs)
      graphs.catch(() => callGraphs.delete(head))
    }
    return graphs
  }
  // Hosts are slow to ask, and their answers here do not change while the server runs.
  const rendered = new Map<string, Promise<string>>()
  let emoji: Promise<Record<string, string>> | undefined
  const filesOf = (r: Review) => (r.files ??= repo.files(r.changeSet.head))
  // Pairs cover every test at head, so a changed file's existing tests are found too.
  const pairsOf = (r: Review) =>
    (r.pairs ??= (async () => {
      const { base, head } = r.changeSet
      const [files, changed] = await Promise.all([filesOf(r), repo.changedFiles(base, head)])
      const language = (p: string) => languages.find((l) => l.matches(p))
      const present = new Set(files)
      const text = await repo.readMany(head, files.filter((p) => language(p)?.isTest(p) || language(p)?.isSupport?.(p)))
      return {
        pairs: pairTests(languages, files, (p) => text.get(p)),
        // Tooling and test helpers are not sources that need tests.
        sources: changed.filter((p) => present.has(p) && language(p) && !language(p)!.isTest(p) && !language(p)!.isSupport?.(p) && classify(p, r.changeSet.generated) === 'source'),
        tests: changed.filter((p) => present.has(p) && language(p)?.isTest(p)),
      }
    })())
  const index = serveStatic({ root: clientDir, path: 'index.html', onFound: (_, c) => c.header('Cache-Control', 'no-cache') })

  return new Hono<{ Variables: { review: Review } }>()
    .onError((e, c) => c.text((e as { stderr?: string }).stderr || e.message, e instanceof AddressError ? 404 : 502))
    .use('/api/*', async (c, next) => {
      // The client sends its address; without one, the review the server was started for.
      const address = c.req.query('review')
      c.set('review', await open(address === undefined ? arg : argFor(address, name)))
      await next()
    })
    // A page load (`fresh`) gets what is loaded at once and reloads the review behind it; events bring the page pushes and comments made since.
    .get('/api/changeset', (c) => {
      const r = c.get('review')
      if (c.req.query('fresh') !== undefined && r.served) r.reload().catch(reloadFailed)
      r.served = true
      return c.json({ ...r.changeSet, strategies, canSubmit: !!host(r) })
    })
    .get('/api/diff', async (c) => {
      const { base, head } = c.req.query()
      if (!isRev(base) || !isRev(head)) return c.text('base and head must be commit shas', 400)
      return c.text(await repo.diff(base, head))
    })
    .get('/api/pairs', async (c) => c.json(await pairsOf(c.get('review'))))
    .get('/api/file', async (c) => {
      const r = c.get('review')
      const { path, rev = r.changeSet.head } = c.req.query()
      // Only files of the review at its own revisions: a path or revision from the client never reaches git or the filesystem unchecked.
      const files = rev === r.changeSet.head ? filesOf(r) : revisionsOf(r.changeSet).has(rev) ? repo.files(rev) : Promise.resolve([])
      if (!path || !(await files).includes(path)) return c.text('Not a file of this review', 404)
      return c.text((await repo.readMany(rev, [path])).get(path) ?? '')
    })
    .get('/api/callgraph', async (c) => {
      const r = c.get('review')
      const path = c.req.query('path') ?? ''
      const { base, head } = r.changeSet
      if (!path.endsWith('.py') || !(await repo.changedFiles(base, head)).includes(path)) return c.text('Not a changed Python file of this review', 404)
      r.callGraphs ??= new Map()
      let graphs = r.callGraphs.get(path)
      if (!graphs) {
        graphs = (async () => (await callGraphsAt(head)).graphs(path, changedLines(await repo.diff(base, head, path))))()
        r.callGraphs.set(path, graphs)
        graphs.catch(() => r.callGraphs?.delete(path))
      }
      return c.json(await graphs)
    })
    .get('/api/marks', async (c) => c.json(await state.marks(c.get('review').changeSet)))
    .put('/api/marks', async (c) => (await state.saveMarks(c.get('review').changeSet, await c.req.json<Marks>()), c.body(null, 204)))
    .get('/api/drafts', async (c) => c.json(await state.drafts(c.get('review').changeSet)))
    .put('/api/drafts', async (c) => (await state.saveDrafts(c.get('review').changeSet, await c.req.json<Draft[]>()), c.body(null, 204)))
    .get('/api/threads', async (c) => {
      const r = c.get('review')
      const { base, head } = c.req.query()
      if (!isRev(base) || !isRev(head)) return c.text('base and head must be commit shas', 400)
      return c.json(await threadsIn(repo, r.changeSet, await allThreads(r), base, head))
    })
    .get('/api/conversation', async (c) => {
      const r = c.get('review')
      const h = host(r)
      const pr = r.changeSet.pullRequest
      const posts = async () =>
        h && pr
          ? (await Promise.all(pullRequests(r.changeSet).map(async ({ number }) => (await h.conversation({ ...pr, number }, repo)).map((p) => ({ ...p, pr: number }))))).flat()
          : []
      const [all, conversation] = await Promise.all([allThreads(r), posts()])
      return c.json({ posts: conversation, outdated: all.filter((t) => t.outdated) })
    })
    .get('/api/placements', async (c) => {
      const r = c.get('review')
      if (!host(r)) return c.json({})
      const open = (await state.drafts(r.changeSet)).filter((d) => d.kind !== 'agent' && d.state === 'open' && d.anchor)
      const placed = await Promise.all(open.map(async (d) => [d.id, (await placeDraft(repo, r.changeSet, d)) ?? null] as const))
      return c.json(Object.fromEntries(placed) as Record<string, Placement | null>)
    })
    // Without a host, drafts stay plain text and never leave the machine.
    .post('/api/render', async (c) => {
      const r = c.get('review')
      const h = host(r)
      if (!h?.render) return c.json({})
      const { text } = await c.req.json<{ text: string }>()
      let html = rendered.get(text)
      if (!html) {
        html = h.render(text, r.changeSet.pullRequest!, repo)
        rendered.set(text, html)
        html.catch(() => rendered.delete(text))
      }
      return c.json({ html: await html })
    })
    .get('/api/emoji', async (c) => {
      const h = host(c.get('review'))
      if (!h?.emoji) return c.json({})
      emoji ??= h.emoji(repo)
      emoji.catch(() => (emoji = undefined))
      return c.json(await emoji)
    })
    .get('/api/suggestions.patch', async (c) => {
      const r = c.get('review')
      return c.json(await suggestionsPatch(repo, r.changeSet, await state.drafts(r.changeSet)))
    })
    .post('/api/submit', async (c) => {
      const r = c.get('review')
      const h = host(r)
      if (!h) return c.text('This change set has no pull request to review', 400)
      const { verdict } = await c.req.json<{ verdict: Verdict }>()
      const current = await state.drafts(r.changeSet)
      try {
        const urls = await submit(repo, r.changeSet, h, current, verdict)
        await state.saveDrafts(r.changeSet, current.map((d) => (urls[d.id] ? { ...d, state: 'submitted', url: urls[d.id] } : d)))
        r.threads = undefined
        r.listeners.forEach((notify) => notify('threads'))
        return c.json({ urls: [...new Set(Object.values(urls))] })
      } catch (e) {
        if (e instanceof Unplaced) return c.json({ unplaced: e.ids }, 409)
        throw e
      }
    })
    .get('/api/events', (c) => {
      const r = c.get('review')
      return streamSSE(c, async (stream) => {
        const notify = (event: string) => void stream.writeSSE({ event, data: '' })
        r.listeners.add(notify)
        await new Promise<void>((done) => stream.onAbort(done))
        r.listeners.delete(notify)
      })
    })
    .use(
      '/*',
      serveStatic({
        root: clientDir,
        // Assets are content-hashed; only index.html must not go stale across builds.
        onFound: (path, c) => {
          if (path.endsWith('.html')) c.header('Cache-Control', 'no-cache')
        },
      }),
    )
    // Every other path is a review address, which the client reads.
    .get('*', index)
}
