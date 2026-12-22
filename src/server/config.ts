import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { DiffSource, Plugin } from '../plugin.js'
import { callGraph } from '../plugins/callgraph.js'
import { git } from '../plugins/git.js'
import { github } from '../plugins/github.js'
import { python } from '../plugins/python.js'
import { typescript } from '../plugins/typescript.js'

export async function loadPlugins(root: string): Promise<Plugin[]> {
  const file = join(root, 'winnow.config.js')
  const config: { plugins?: Plugin[] } = existsSync(file) ? (await import(pathToFileURL(file).href)).default : {}
  // Config plugins come first so their sources can claim an argument before the built-ins.
  return [...(config.plugins ?? []), github(), git(), { name: 'languages', languages: [typescript, python] }, callGraph()]
}

export const sourceFor = (plugins: Plugin[], arg: string): DiffSource | undefined =>
  plugins.flatMap((p) => p.sources ?? []).find((s) => s.accepts(arg))
