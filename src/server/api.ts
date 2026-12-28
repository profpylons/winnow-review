import { readFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import { streamSSE } from 'hono/streaming'
import { revisionsOf, WORKTREE, type ChangeSet } from '../core/changeset.js'
import type { Draft, Placement, Thread, Verdict } from '../core/feedback.js'
import type { Marks } from '../core/marks.js'
import { classify } from '../core/classify.js'
import { pairTests, type Pairing } from '../core/pairing.js'
import { AddressError, argFor } from '../core/url.js'
import type { Plugin, View } from '../plugin.js'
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
  version: number // counts reloads that changed it, for plugins' caches
  listeners: Set<(event: 'change' | 'threads') => void>
  threads?: Promise<Thread[]>
  submitting?: Promise<unknown> // the last submit; the next waits for it, so no draft is posted twice
  files?: Promise<string[]> // every file at head
  pairs?: Promise<Pairs>
}

interface Pairs {
  pairs: Pairing[]
  sources: string[] // changed files a language reads as source
  tests: string[] // changed files a language reads as tests
}

const reloadFailed = (e: Error) => console.error(`winnow-review: reload failed: ${e.message}`)

const memberOf = (cs: ChangeSet, arg: string) => cs.stack?.find((p) => `${p.number}` === arg.replace('#', ''))

/** `cs` as opened at `arg`: the stack member an address names is the one in view, and gets the review's message and verdict. */
function openedAt(cs: ChangeSet, arg: string): ChangeSet {
  const p = memberOf(cs, arg)
  return p ? { ...cs, title: `#${p.number} ${p.title}`, pullRequest: { ...cs.pullRequest!, number: p.number, url: p.url, own: p.own } } : cs
}

// Revisions reach git as arguments, so only full shas and WORKTREE are accepted.
const isRev = (rev = ''): rev is string => /^[0-9a-f]{40,64}$/.test(rev) || rev === WORKTREE

export async function createApp({ repo, plugins, arg, name, clientDir }: Options) {
  const strategies = plugins.flatMap((p) => p.strategies ?? [])
  const hosts = plugins.flatMap((p) => p.hosts ?? [])
  const languages = plugins.flatMap((p) => p.languages ?? [])

  // Reviews load on their first visit and reload on later page loads and working-tree changes; a failed load is retried on the next visit.
  // The pull requests of a loaded stack share its review.
  const reviews = new Map<string, Promise<Review>>()
  const loaded = new Set<Review>()
  const open = (arg: string): Promise<Review> => {
    let review = reviews.get(arg)
    const shared = review ? undefined : [...loaded].find((r) => memberOf(r.changeSet, arg))
    if (shared) return Promise.resolve(shared)
    if (!review) {
      const source = sourceFor(plugins, arg)
      if (!source) return Promise.reject(new AddressError(`Nothing recognises "${arg}".`))
      review = source.load(arg, repo).then((changeSet) => {
        const r: Review = {
          changeSet,
          served: false,
          version: 0,
          listeners: new Set(),
          reload: () =>
            (r.reloading ??= source
              .load(arg, repo)
              .then((next) => {
                const same = next.base === r.changeSet.base && next.head === r.changeSet.head && next.head !== WORKTREE
                r.changeSet = next
                r.threads = undefined
                if (!same) {
                  r.files = r.pairs = undefined
                  r.version++
                }
                r.listeners.forEach((notify) => notify(same ? 'threads' : 'change'))
              })
              .finally(() => (r.reloading = undefined))),
        }
        source.watch?.(repo, () => r.reload().catch(reloadFailed))
        loaded.add(r)
        return r
      })
      review.catch(() => reviews.delete(arg))
      reviews.set(arg, review)
    }
    return review
  }
  // Not awaited: the page waits for it with an animation.
  open(arg).catch((e) => console.error(`winnow-review: ${e.stderr || e.message}`))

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
  // An earlier plugin's view replaces a later one's with the same id.
  const views = new Map<string, { plugin: string; view: View }>()
  for (const plugin of plugins) for (const view of plugin.views ?? []) if (!views.has(view.id)) views.set(view.id, { plugin: plugin.name, view })
  const viewList = [...views.values()].map(({ plugin, view: { id, title, strategies = [], files, options } }) => ({ id, title, plugin, strategies, files, options }))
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

  return new Hono<{ Variables: { review: Review; arg: string } }>()
    .onError((e, c) => c.text((e as { stderr?: string }).stderr || e.message, e instanceof AddressError ? 404 : 502))
    .use('/api/*', async (c, next) => {
      // The client sends its address; without one, the review the server was started for.
      const address = c.req.query('review')
      c.set('arg', address === undefined ? arg : argFor(address, name))
      c.set('review', await open(c.get('arg')))
      await next()
    })
    // A page load (`fresh`) gets what is loaded at once and reloads the review behind it; events bring the page pushes and comments made since.
    .get('/api/changeset', (c) => {
      const r = c.get('review')
      if (c.req.query('fresh') !== undefined && r.served) r.reload().catch(reloadFailed)
      r.served = true
      return c.json({ ...openedAt(r.changeSet, c.get('arg')), strategies, views: viewList, canSubmit: !!host(r) })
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
    .on(['GET', 'POST'], '/api/plugins/:name/*', async (c) => {
      const name = c.req.param('name')
      const plugin = plugins.find((p) => p.name === name && p.handle)
      if (!plugin) return c.text(`No plugin ${name} answers requests`, 404)
      const r = c.get('review')
      const { review: _, ...query } = c.req.query() as Record<string, string>
      const body = c.req.method === 'POST' ? await c.req.json().catch(() => undefined) : undefined
      try {
        const path = c.req.path.slice(`/api/plugins/${name}/`.length)
        return c.json((await plugin.handle!({ path, query, body, repo, changeSet: r.changeSet, version: r.version })) ?? null)
      } catch (e) {
        const status = (e as { status?: number }).status
        if (status) return c.text((e as Error).message, status as 404)
        throw e
      }
    })
    .get('/api/marks', async (c) => c.json(await state.marks(c.get('review').changeSet)))
    .put('/api/marks', async (c) => (await state.saveMarks(c.get('review').changeSet, await c.req.json<Marks>()), c.body(null, 204)))
    .get('/api/drafts', async (c) => c.json(await state.drafts(c.get('review').changeSet)))
    .put('/api/drafts', async (c) => (await state.saveDrafts(openedAt(c.get('review').changeSet, c.get('arg')), await c.req.json<Draft[]>()), c.body(null, 204)))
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
      const send = async () => {
        const current = await state.drafts(r.changeSet)
        const urls = await submit(repo, openedAt(r.changeSet, c.get('arg')), h, current, verdict)
        await state.saveDrafts(r.changeSet, current.map((d) => (urls[d.id] ? { ...d, state: 'submitted', url: urls[d.id] } : d)))
        r.threads = undefined
        r.listeners.forEach((notify) => notify('threads'))
        return [...new Set(Object.values(urls))]
      }
      const sent = (r.submitting ?? Promise.resolve()).then(send, send)
      r.submitting = sent
      try {
        return c.json({ urls: await sent })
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
    // A view's module, from wherever its plugin keeps it; a path is taken from the repository root, as config is.
    .get('/plugins/:file{[^/]+\\.js}', async (c) => {
      const found = views.get(c.req.param('file').slice(0, -3))
      if (!found) return c.text('No such view', 404)
      const { module } = found.view
      const file = module instanceof URL || module.startsWith('file:') ? fileURLToPath(module) : isAbsolute(module) ? module : join(repo.root, module)
      return c.body(await readFile(file, 'utf8'), 200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' })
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
