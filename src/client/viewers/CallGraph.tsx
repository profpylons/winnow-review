import { useEffect, useMemo, useState } from 'react'
import type { FunctionGraph, GraphEdge, GraphNode } from '../../core/callgraph'
import { Truncate } from '../parts/Truncate'
import { get } from '../session'

const TESTS = 280 // px for the tests column
const COLUMN = 170 // px from one column to the next
const UNIT = 6 // px of flow per test
const GAP = 34 // px between nodes, room for a label above each
const TOP = 26

/** Per changed function of a Python file: the tests that could reach it and what it calls, as a Sankey. */
export function CallGraphs({ path }: { path: string }) {
  const [graphs, setGraphs] = useState<FunctionGraph[] | string>()
  useEffect(() => {
    setGraphs(undefined)
    get<FunctionGraph[]>(`/api/callgraph?path=${encodeURIComponent(path)}`).then(setGraphs, (e: Error) => setGraphs(e.message))
  }, [path])
  if (graphs === undefined) return <p className="status">Reading the repository with pyright…</p>
  if (typeof graphs === 'string') return <p className="status">{graphs}</p>
  if (!graphs.length) return <p className="status">No changed function in this file.</p>
  return (
    <div className="callgraphs">
      <p className="muted">
        Found by reading the code, not by running it: each test could reach the function on some branch. A dashed step goes through a base class method, which only some
        objects take. Hover a name to follow its paths.
      </p>
      {graphs.map((g) => (
        <Sankey key={g.id} graph={g} />
      ))}
    </div>
  )
}

interface Box {
  node: GraphNode
  x: number
  y: number
  height: number
}

function layout(g: FunctionGraph) {
  const kind = new Map(g.nodes.map((n) => [n.id, n.kind]))
  const up = g.edges.filter((e) => e.tests > 0)
  const down = g.edges.filter((e) => e.tests === 0)
  const column = new Map([[g.id, 0]])
  // Steps up sit at their distance from the function; tests line up on the left.
  for (let d = 1, frontier = [g.id]; frontier.length; d++) {
    frontier = up.filter((e) => frontier.includes(e.to) && !column.has(e.from)).map((e) => (column.set(e.from, -d), e.from))
  }
  const left = Math.min(0, ...column.values())
  for (const n of g.nodes) if (n.kind === 'test') column.set(n.id, left)
  for (let d = 1, frontier = [g.id]; frontier.length; d++) {
    frontier = down.filter((e) => frontier.includes(e.from) && !column.has(e.to) && kind.get(e.to) !== 'library').map((e) => (column.set(e.to, d), e.to))
  }
  const right = Math.max(0, ...column.values()) + 1
  for (const n of g.nodes) if (n.kind === 'library') column.set(n.id, right)

  const weight = (n: GraphNode) =>
    n.kind === 'test' ? 1 : n.kind === 'changed' ? Math.max(1, g.tests) : n.kind === 'step' ? up.filter((e) => e.from === n.id).reduce((sum, e) => sum + e.tests, 0) : 1
  const boxes = new Map<string, Box>()
  let height = 0
  const columns = [...new Set(column.values())].sort((a, b) => a - b)
  for (const c of columns) {
    let y = TOP
    const members = g.nodes.filter((n) => column.get(n.id) === c).sort((a, b) => weight(b) - weight(a) || a.name.localeCompare(b.name))
    for (const node of members) {
      const h = Math.max(8, weight(node) * UNIT)
      boxes.set(node.id, { node, x: c === left ? 4 : TESTS + (c - left - 1) * COLUMN, y, height: h })
      y += h + GAP
    }
    height = Math.max(height, y)
  }
  return { boxes, width: TESTS + (right - left) * COLUMN, height }
}

// Each test's flows: from the test along its one way up to the function.
function testPaths(g: FunctionGraph) {
  const paths = new Map<string, GraphEdge[]>()
  for (const test of g.nodes.filter((n) => n.kind === 'test')) {
    const path: GraphEdge[] = []
    for (let at = test.id, e = g.edges.find((x) => x.from === at && x.tests > 0); e && path.length < 20; at = e.to, e = g.edges.find((x) => x.from === at && x.tests > 0)) path.push(e)
    paths.set(test.id, path)
  }
  return paths
}

// A method's own name first, then its class: tests in one class share the start of their full names.
function Name({ name }: { name: string }) {
  const dot = name.lastIndexOf('.')
  if (dot < 0) return name
  return (
    <>
      {name.slice(dot + 1)}
      <span className="muted"> · {name.slice(0, dot)}</span>
    </>
  )
}

function Sankey({ graph: g }: { graph: FunctionGraph }) {
  const { boxes, width, height } = useMemo(() => layout(g), [g])
  const paths = useMemo(() => testPaths(g), [g])
  const [hovered, setHovered] = useState<string>()
  const names = new Map(g.nodes.map((n) => [n.id, n.name]))

  const lit = useMemo(() => {
    if (!hovered) return undefined
    const edges = new Set<GraphEdge>()
    for (const path of paths.values()) if (path.some((e) => e.from === hovered || e.to === hovered)) path.forEach((e) => edges.add(e))
    for (const e of g.edges) if (e.tests === 0 && (e.from === hovered || e.to === hovered)) edges.add(e)
    return edges
  }, [hovered, paths, g])

  const used = new Map<string, { in: number; out: number }>()
  const flows = [...g.edges]
    .sort((a, b) => boxes.get(a.from)!.y - boxes.get(b.from)!.y || boxes.get(a.to)!.y - boxes.get(b.to)!.y)
    .map((e) => {
      const a = boxes.get(e.from)!
      const b = boxes.get(e.to)!
      const w = e.tests ? e.tests * UNIT : 2
      const ua = used.get(e.from) ?? { in: 0, out: 0 }
      const ub = used.get(e.to) ?? { in: 0, out: 0 }
      used.set(e.from, ua)
      used.set(e.to, ub)
      const y1 = a.y + Math.min(ua.out, a.height - w) + w / 2
      const y2 = b.y + Math.min(ub.in, b.height - w) + w / 2
      ua.out += w
      ub.in += w
      const x1 = a.x + 10
      const x2 = b.x
      const mid = (x1 + x2) / 2
      return (
        <path
          key={`${e.from}\n${e.to}`}
          className={`flow ${e.tests ? 'up' : 'down'} ${boxes.get(e.to)!.node.kind === 'library' ? 'library' : ''} ${lit ? (lit.has(e) ? 'lit' : 'dim') : ''}`}
          d={`M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2},${y2}`}
          strokeWidth={w}
          strokeDasharray={e.override ? '6 4' : undefined}
        >
          <title>{`${names.get(e.from)} → ${names.get(e.to)}${e.tests ? ` · ${e.tests} test${e.tests === 1 ? '' : 's'}` : ''}${e.override ? ' · override: only some objects take this step' : ''}`}</title>
        </path>
      )
    })

  return (
    <section className="sankey" aria-label={`Call graph of ${g.name}`}>
      <h3>
        <span className="code">{g.name}</span> <span className="muted">line {g.line}</span>{' '}
        {g.tests ? (
          <span className="muted">
            · {g.tests} test{g.tests === 1 ? '' : 's'} could reach it{g.open ? ', and paths went on past 6 steps' : ''}
          </span>
        ) : (
          <span className="warn">· no test reaches it</span>
        )}
      </h3>
      <div className="sankey-scroll">
        <div className="sankey-canvas" style={{ width, height }} onMouseLeave={() => setHovered(undefined)}>
          <svg width={width} height={height} aria-hidden="true">
            {flows}
            {[...boxes.values()].map((b) => (
              <rect key={b.node.id} className={`bar ${b.node.kind}`} x={b.x} y={b.y} width={10} height={b.height} rx={2} onMouseEnter={() => setHovered(b.node.id)}>
                <title>{b.node.path ? `${b.node.name} · ${b.node.path}:${b.node.line}` : `${b.node.name} (library)`}</title>
              </rect>
            ))}
          </svg>
          {[...boxes.values()].map((b) => (
            <span
              key={b.node.id}
              className={`sankey-label ${b.node.kind}`}
              style={{ left: b.x, top: b.y - 18, width: (b.node.kind === 'test' ? TESTS : COLUMN) - 20 }}
              onMouseEnter={() => setHovered(b.node.id)}
            >
              <Truncate text={b.node.name}>
                <Name name={b.node.name} />
              </Truncate>
            </span>
          ))}
        </div>
      </div>
      {g.tests > 0 && (
        <details>
          <summary>Paths, test by test</summary>
          <ul className="sankey-paths">
            {[...paths].map(([test, path]) => (
              <li key={test} className="code">
                {[names.get(test), ...path.map((e) => `${e.override ? '⇢ ' : ''}${names.get(e.to)}`)].join(' → ')}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}
