import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { Hono } from 'hono'
import { serveStatic } from '@hono/node-server/serve-static'

const run = promisify(execFile)

export function createApp(pr: string, clientDir: string) {
  // gh resolves the repo from cwd or GH_REPO.
  const patch = run('gh', ['pr', 'diff', pr], { maxBuffer: 512 * 1024 * 1024 }).then((r) => r.stdout)
  patch.catch(() => {})

  return new Hono()
    .get('/api/diff', async (c) => {
      try {
        return c.json({ ref: `pr-${pr}`, patch: await patch })
      } catch (e) {
        return c.text((e as { stderr?: string }).stderr || String(e), 502)
      }
    })
    .use('/*', serveStatic({
      root: clientDir,
      // Assets are content-hashed; only index.html must not go stale across builds.
      onFound: (path, c) => { if (path.endsWith('.html')) c.header('Cache-Control', 'no-cache') },
    }))
}
