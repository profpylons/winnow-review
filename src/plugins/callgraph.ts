import type { FileGraphs } from '../core/callgraph.js'
import { WORKTREE } from '../core/changeset.js'
import type { Plugin, Repo } from '../plugin.js'
import { CallGraphs, changedLines } from './pyright.js'

// Built by vite.views.config.ts; the same file from src (run with tsx) and from dist.
const VIEW = new URL('../../dist/views/callgraph.js', import.meta.url)

const notFound = (message: string) => Object.assign(new Error(message), { status: 404 })

/** Call graphs of changed Python functions through pyright, shown by the Call graph view in Code → tests. */
export function callGraph({ depth = 6, callDepth = 2 } = {}): Plugin {
  const sessions = new Map<string, Promise<CallGraphs>>() // one pyright per revision
  const graphs = new Map<string, Promise<FileGraphs>>()

  // The working tree changes under pyright, so each new version of it gets a fresh one.
  const sessionAt = (repo: Repo, head: string, version: number) => {
    const key = head === WORKTREE ? `${head}@${version}` : head
    let session = sessions.get(key)
    if (!session) {
      if (head === WORKTREE)
        for (const [old, stale] of sessions)
          if (old.startsWith(`${WORKTREE}@`)) {
            void stale.then((g) => g.close(), () => {})
            sessions.delete(old)
          }
      session = CallGraphs.open(repo, head, { depth, callDepth })
      sessions.set(key, session)
      session.catch(() => sessions.delete(key))
    }
    return session
  }

  return {
    name: 'callgraph',
    views: [{ id: 'callgraph', title: 'Call graph', module: VIEW, strategies: ['code-to-tests'], files: '**/*.py' }],
    async handle({ path, query, repo, changeSet, version }) {
      if (path !== 'graphs') throw notFound(`No route ${path}`)
      const file = query.path ?? ''
      const { base, head } = changeSet
      const changed = await repo.changedFiles(base, head)
      if (!file.endsWith('.py') || !changed.includes(file)) throw notFound('Not a changed Python file of this review')
      const key = `${base}..${head}@${version}:${file}`
      let result = graphs.get(key)
      if (!result) {
        result = (async () => {
          const functions = await (await sessionAt(repo, head, version)).graphs(file, changedLines(await repo.diff(base, head, file)))
          const shown = new Set(functions.flatMap((g) => g.nodes.flatMap((n) => (n.path && changed.includes(n.path) ? [n.path] : []))))
          const added = await Promise.all([...shown].map(async (p) => [p, changedLines(await repo.diff(base, head, p), { removals: false })] as const))
          return { functions, added: Object.fromEntries(added) }
        })()
        graphs.set(key, result)
        result.catch(() => graphs.delete(key))
      }
      return result
    },
  }
}
