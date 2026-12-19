#!/usr/bin/env node
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { serve } from '@hono/node-server'
import { createApp } from './server/api.js'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  allowNegative: true,
  options: {
    port: { type: 'string', default: '0' },
    open: { type: 'boolean', default: true },
  },
})

const [pr] = positionals
if (!pr || !/^\d+$/.test(pr)) {
  console.error('usage: winnow-review <pr-number> [--port n] [--no-open]')
  process.exit(1)
}

const clientDir = fileURLToPath(new URL('../dist/client', import.meta.url))
serve({ fetch: createApp(pr, clientDir).fetch, port: Number(values.port) }, ({ port }) => {
  const url = `http://localhost:${port}`
  console.log(`winnow-review: ${url}`)
  if (values.open) execFile(process.platform === 'darwin' ? 'open' : 'xdg-open', [url])
})
