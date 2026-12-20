#!/usr/bin/env node
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { serve } from '@hono/node-server'
import { createApp } from './server/api.js'
import { loadPlugins, sourceFor } from './server/config.js'
import { Repo } from './server/git.js'

const USAGE = `usage: winnow-review [<pr-number> | <base>..<head> | <base>...<head>] [--port n] [--no-open]
  no argument: the working tree against its merge base with the default branch`

const { values, positionals } = parseArgs({
  allowPositionals: true,
  allowNegative: true,
  options: {
    port: { type: 'string', default: '0' },
    open: { type: 'boolean', default: true },
  },
})

try {
  const arg = positionals[0] ?? ''
  const repo = await Repo.open(process.cwd())
  const plugins = await loadPlugins(repo.root)
  const source = sourceFor(plugins, arg)
  if (!source) throw new Error(`Nothing recognises "${arg}".\n${USAGE}`)
  const strategies = plugins.flatMap((p) => p.strategies ?? [])
  const clientDir = fileURLToPath(new URL('../dist/client', import.meta.url))
  const hosts = plugins.flatMap((p) => p.hosts ?? [])
  const app = await createApp({ repo, source, arg, strategies, hosts, clientDir })

  serve({ fetch: app.fetch, port: Number(values.port) }, ({ port }) => {
    const url = `http://localhost:${port}`
    console.log(`winnow-review: ${url}`)
    if (values.open) execFile(process.platform === 'darwin' ? 'open' : 'xdg-open', [url])
  })
} catch (e) {
  console.error(`winnow-review: ${(e as { stderr?: string }).stderr || (e as Error).message}`)
  process.exit(1)
}
