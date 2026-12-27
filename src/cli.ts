#!/usr/bin/env node
import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { serve } from '@hono/node-server'
import { createApp } from './server/api.js'
import { loadPlugins, sourceFor } from './server/config.js'
import { Repo } from './server/git.js'
import { pathFor } from './core/url.js'
import { repoName } from './plugins/github.js'

const USAGE = `usage: winnow-review [<pr-number> | <base>..<head> | <base>...<head>] [options]
  no argument     this branch, uncommitted and untracked files included, against its merge base with the default branch
  <pr-number>     a pull request of the repository this clone points at
  <base>..<head>  a range from base; with ..., from the merge base

  --port <n>      port to serve on (default 9797)
  --no-open       print the address without opening a browser
  -h, --help      show this help`

// Ctrl-C and kill end with an ordinary exit, so exit handlers (pyright's temp folder) run.
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => process.exit(130))

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    allowNegative: true,
    options: {
      port: { type: 'string', default: '9797' },
      open: { type: 'boolean', default: true },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help) {
    console.log(USAGE)
    process.exit(0)
  }
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  console.log(`winnow-review ${version}`)
  const arg = positionals[0] ?? ''
  const repo = await Repo.open(process.cwd())
  const [plugins, name] = await Promise.all([loadPlugins(repo.root), repoName(repo)])
  if (!sourceFor(plugins, arg)) throw new Error(`Nothing recognises "${arg}".\n${USAGE}`)
  const clientDir = fileURLToPath(new URL('../dist/client', import.meta.url))
  const app = await createApp({ repo, plugins, arg, name, clientDir })

  serve({ fetch: app.fetch, port: Number(values.port) }, ({ port }) => {
    const url = `http://localhost:${port}${pathFor(arg, name)}`
    console.log(`winnow-review: ${url}`)
    if (values.open) execFile(process.platform === 'darwin' ? 'open' : 'xdg-open', [url])
  }).on('error', (e: NodeJS.ErrnoException) => {
    console.error(`winnow-review: ${e.code === 'EADDRINUSE' ? `port ${values.port} is in use, perhaps by another winnow-review. Pick another with --port <n>.` : e.message}`)
    process.exit(1)
  })
} catch (e) {
  console.error(`winnow-review: ${(e as { stderr?: string }).stderr || (e as Error).message}`)
  if ((e as { code?: string }).code?.startsWith('ERR_PARSE_ARGS')) console.error(USAGE)
  process.exit(1)
}
