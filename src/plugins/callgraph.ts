import type { FileGraphs, FunctionGraph } from '../core/callgraph.js'
import { WORKTREE } from '../core/changeset.js'
import type { Plugin, Repo } from '../plugin.js'
import { CallGraphs, changedLines } from './pyright.js'
import { python } from './python.js'

// Built by vite.views.config.ts; the same file from src (run with tsx) and from dist.
const VIEW = new URL('../../dist/views/callgraph.js', import.meta.url)

const notFound = (message: string) => Object.assign(new Error(message), { status: 404 })

/** `g` cut to the routes from the tests in `file`. Each step has one way on towards the change, so each test one route. */
function testedFrom(g: FunctionGraph, file: string): FunctionGraph {
  const on = new Map(g.edges.filter((e) => e.tests).map((e) => [e.from, { ...e, tests: 0 }]))
  const tests = g.nodes.filter((n) => n.kind === 'test' && n.path === file)
  for (const t of tests) for (let e = on.get(t.id); e; e = on.get(e.to)) e.tests++
  const edges = g.edges.flatMap((e) => (!e.tests ? [e] : on.get(e.from)!.tests ? [on.get(e.from)!] : []))
  const kept = new Set([g.id, ...edges.flatMap((e) => [e.from, e.to])])
  return { ...g, tests: tests.length, nodes: g.nodes.filter((n) => kept.has(n.id)), edges }
}

/** Call graphs of changed Python functions through pyright, shown by the Call graph view in Code → tests and Tests → code. */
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
    views: [{ id: 'callgraph', title: 'Call graph', module: VIEW, strategies: ['code-to-tests', 'tests-to-code'], files: '**/*.py' }],
    async handle({ path, query, repo, changeSet, version }) {
      if (path !== 'graphs') throw notFound(`No route ${path}`)
      const { base, head } = changeSet
      const changed = await repo.changedFiles(base, head)
      const graphsOf = (file: string) => {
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
      }

      if (query.tests !== undefined) {
        const file = query.tests
        if (!python.isTest(file) || !changed.includes(file)) throw notFound('Not a changed Python test file of this review')
        const all = await Promise.all(changed.filter((f) => f.endsWith('.py') && !python.isTest(f)).map(graphsOf))
        return {
          functions: all.flatMap((r) => r.functions.map((g) => testedFrom(g, file)).filter((g) => g.tests)),
          added: Object.assign({}, ...all.map((r) => r.added)),
        }
      }
      const file = query.path ?? ''
      if (!file.endsWith('.py') || !changed.includes(file)) throw notFound('Not a changed Python file of this review')
      return graphsOf(file)
    },
  }
}
