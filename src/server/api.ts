import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import { streamSSE } from 'hono/streaming'
import { WORKTREE, type ChangeSet, type Strategy } from '../core/changeset.js'
import type { Draft, Placement, Thread, Verdict } from '../core/feedback.js'
import type { Marks } from '../core/marks.js'
import type { DiffSource, ReviewHost } from '../plugin.js'
import { place, pullRequests, submit, threadsIn, Unplaced } from './feedback.js'
import type { Repo } from './git.js'

interface Options {
  repo: Repo
  source: DiffSource
  arg: string
  strategies: Strategy[]
  hosts: ReviewHost[]
  clientDir: string
}

// Revisions reach git as arguments, so only full shas and WORKTREE are accepted.
const isRev = (rev = ''): rev is string => /^[0-9a-f]{40,64}$/.test(rev) || rev === WORKTREE

/** A JSON file in .git/winnow holding one value per change set. */
function store<T>(file: string, fallback: T) {
  const all = async (): Promise<Record<string, T>> => JSON.parse(await readFile(file, 'utf8').catch(() => '{}'))
  return {
    get: async (key: string) => (await all())[key] ?? fallback,
    async put(key: string, value: T) {
      const next = { ...(await all()), [key]: value }
      await mkdir(dirname(file), { recursive: true })
      await writeFile(file, JSON.stringify(next))
    },
  }
}

export async function createApp({ repo, source, arg, strategies, hosts, clientDir }: Options) {
  let changeSet: ChangeSet = await source.load(arg, repo)
  const listeners = new Set<() => void>()
  source.watch?.(repo, () =>
    source.load(arg, repo).then(
      (next) => {
        changeSet = next
        listeners.forEach((notify) => notify())
      },
      (e) => console.error(`winnow-review: reload failed: ${e.message}`),
    ),
  )

  const dir = join(await repo.gitDir(), 'winnow')
  // Marks keep the head they were last saved against, so a later push can tell what changed since the review.
  const marks = store<{ marks: Marks; head?: string } | undefined>(join(dir, 'marks.json'), undefined)
  const earlierMarks = store<Marks>(join(dir, 'reviewed.json'), {})
  const drafts = store<Draft[]>(join(dir, 'drafts.json'), [])
  const host = () => hosts.find((h) => h.name === changeSet.pullRequest?.host)
  let threads: Promise<Thread[]> | undefined
  const allThreads = () => {
    const h = host()
    if (!h) return Promise.resolve([])
    const pr = changeSet.pullRequest!
    threads ??= Promise.all(
      pullRequests(changeSet).map(async ({ number }) => (await h.threads({ ...pr, number }, repo)).map((t) => ({ ...t, pr: number }))),
    ).then((all) => all.flat())
    threads.catch(() => (threads = undefined))
    return threads
  }

  return new Hono()
    .onError((e, c) => c.text((e as { stderr?: string }).stderr || e.message, 502))
    .get('/api/changeset', (c) => c.json({ ...changeSet, strategies, canSubmit: !!host() }))
    .get('/api/diff', async (c) => {
      const { base, head } = c.req.query()
      if (!isRev(base) || !isRev(head)) return c.text('base and head must be commit shas', 400)
      return c.text(await repo.diff(base, head))
    })
    .get('/api/marks', async (c) => c.json((await marks.get(changeSet.key)) ?? { marks: await earlierMarks.get(changeSet.key) }))
    .put('/api/marks', async (c) => (await marks.put(changeSet.key, { marks: await c.req.json<Marks>(), head: changeSet.head }), c.body(null, 204)))
    .get('/api/drafts', async (c) => c.json(await drafts.get(changeSet.key)))
    .put('/api/drafts', async (c) => (await drafts.put(changeSet.key, await c.req.json()), c.body(null, 204)))
    .get('/api/threads', async (c) => {
      const { base, head } = c.req.query()
      if (!isRev(base) || !isRev(head)) return c.text('base and head must be commit shas', 400)
      return c.json(await threadsIn(repo, changeSet, await allThreads(), base, head))
    })
    .get('/api/conversation', async (c) => {
      const h = host()
      const pr = changeSet.pullRequest
      const posts = async () =>
        h && pr
          ? (await Promise.all(pullRequests(changeSet).map(async ({ number }) => (await h.conversation({ ...pr, number }, repo)).map((p) => ({ ...p, pr: number }))))).flat()
          : []
      const [all, conversation] = await Promise.all([allThreads(), posts()])
      return c.json({ posts: conversation, outdated: all.filter((t) => t.outdated) })
    })
    .get('/api/placements', async (c) => {
      if (!host()) return c.json({})
      const open = (await drafts.get(changeSet.key)).filter((d) => d.kind === 'comment' && d.state === 'open' && d.anchor)
      const placed = await Promise.all(open.map(async (d) => [d.id, (await place(repo, changeSet, d.anchor!)) ?? null] as const))
      return c.json(Object.fromEntries(placed) as Record<string, Placement | null>)
    })
    .post('/api/submit', async (c) => {
      const h = host()
      if (!h) return c.text('This change set has no pull request to review', 400)
      const { verdict, body } = await c.req.json<{ verdict: Verdict; body: string }>()
      const current = await drafts.get(changeSet.key)
      try {
        const urls = await submit(repo, changeSet, h, current, verdict, body)
        await drafts.put(changeSet.key, current.map((d) => (urls[d.id] ? { ...d, state: 'submitted', url: urls[d.id] } : d)))
        threads = undefined
        return c.json({ urls: [...new Set(Object.values(urls))] })
      } catch (e) {
        if (e instanceof Unplaced) return c.json({ unplaced: e.ids }, 409)
        throw e
      }
    })
    .get('/api/events', (c) =>
      streamSSE(c, async (stream) => {
        const notify = () => void stream.writeSSE({ event: 'change', data: '' })
        listeners.add(notify)
        await new Promise<void>((done) => stream.onAbort(done))
        listeners.delete(notify)
      }),
    )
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
}
