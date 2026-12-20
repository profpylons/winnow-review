import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import { streamSSE } from 'hono/streaming'
import { WORKTREE, type ChangeSet, type Strategy } from '../core/changeset.js'
import type { Marks } from '../core/marks.js'
import type { DiffSource } from '../plugin.js'
import type { Repo } from './git.js'

interface Options {
  repo: Repo
  source: DiffSource
  arg: string
  strategies: Strategy[]
  clientDir: string
}

// Revisions reach git as arguments, so only full shas and WORKTREE are accepted.
const isRev = (rev = ''): rev is string => /^[0-9a-f]{40,64}$/.test(rev) || rev === WORKTREE

export async function createApp({ repo, source, arg, strategies, clientDir }: Options) {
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

  const marksFile = join(await repo.gitDir(), 'winnow', 'reviewed.json')
  const allMarks = async (): Promise<Record<string, Marks>> => JSON.parse(await readFile(marksFile, 'utf8').catch(() => '{}'))

  return new Hono()
    .onError((e, c) => c.text((e as { stderr?: string }).stderr || e.message, 502))
    .get('/api/changeset', (c) => c.json({ ...changeSet, strategies }))
    .get('/api/diff', async (c) => {
      const { base, head } = c.req.query()
      if (!isRev(base) || !isRev(head)) return c.text('base and head must be commit shas', 400)
      return c.text(await repo.diff(base, head))
    })
    .get('/api/marks', async (c) => c.json((await allMarks())[changeSet.key] ?? {}))
    .put('/api/marks', async (c) => {
      const all = await allMarks()
      all[changeSet.key] = await c.req.json<Marks>()
      await mkdir(dirname(marksFile), { recursive: true })
      await writeFile(marksFile, JSON.stringify(all))
      return c.body(null, 204)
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
