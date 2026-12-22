import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Splitter } from '../../client/parts/Splitter'
import { useStoredState } from '../../client/session'
import type { FunctionGraph, GraphEdge, GraphNode, Span } from '../../core/callgraph'
import type { Token } from '../../view'

const PALETTE = ['#2f81f7', '#3fb950', '#d29922', '#db61a2', '#39c5cf', '#f0883e', '#a371f7', '#8b949e']
const WIDTHS: Record<string, number> = { tests: 472, libraries: 220 }

interface Props {
  graph: FunctionGraph
  added: Record<string, number[]>
  code(path: string, first: number, last: number): Promise<Token[][]>
  open(path: string): void
  fromTests?: boolean // read from the tests to the change, as Tests → code does; otherwise from the change to its tests
}

interface Column {
  depth: number
  files: [string, string[]][] // nodes grouped by file, in order
}

/** Columns by distance from the changed function, tests at one end and libraries at the other; each sorted towards what it joins. */
function layout(g: FunctionGraph, fromTests: boolean): { columns: Column[]; left: number; right: number } {
  const kind = new Map(g.nodes.map((n) => [n.id, n.kind]))
  const up = g.edges.filter((e) => e.tests > 0)
  const down = g.edges.filter((e) => e.tests === 0)
  const depth = new Map([[g.id, 0]])
  for (let d = 1, frontier = [g.id]; frontier.length; d++)
    frontier = up.filter((e) => frontier.includes(e.to) && !depth.has(e.from) && kind.get(e.from) !== 'test').map((e) => (depth.set(e.from, -d), e.from))
  const left = Math.min(0, ...depth.values()) - 1
  for (const n of g.nodes) if (n.kind === 'test') depth.set(n.id, left)
  for (let d = 1, frontier = [g.id]; frontier.length; d++)
    frontier = down.filter((e) => frontier.includes(e.from) && !depth.has(e.to) && kind.get(e.to) !== 'library').map((e) => (depth.set(e.to, d), e.to))
  const right = Math.max(0, ...depth.values()) + 1
  for (const n of g.nodes) if (n.kind === 'library') depth.set(n.id, right)

  const ids: string[][] = []
  for (let d = left; d <= right; d++) ids.push(g.nodes.filter((n) => depth.get(n.id) === d).map((n) => n.id))
  // Barycentre sweeps: each node towards the mean place of what it joins.
  const place = new Map<string, number>()
  const index = () => ids.forEach((col) => col.forEach((id, i) => place.set(id, (i + 0.5) / col.length)))
  const ends = (id: string, side: 'from' | 'to') => g.edges.filter((e) => e[side === 'from' ? 'to' : 'from'] === id).map((e) => e[side])
  const mean = (list: string[]) => (list.length ? list.reduce((sum, id) => sum + (place.get(id) ?? 0.5), 0) / list.length : 0.5)
  index()
  for (let sweep = 0; sweep < 4; sweep++) {
    for (let c = 1; c < ids.length; c++) (ids[c].sort((a, b) => mean(ends(a, 'from')) - mean(ends(b, 'from'))), index())
    for (let c = ids.length - 2; c >= 0; c--) (ids[c].sort((a, b) => mean(ends(a, 'to')) - mean(ends(b, 'to'))), index())
  }
  const path = (id: string) => g.nodes.find((n) => n.id === id)?.path ?? id
  const columns = ids.map((col, i) => {
    const files = new Map<string, string[]>()
    for (const id of col) files.set(path(id), [...(files.get(path(id)) ?? []), id])
    return { depth: left + i, files: [...files].sort((a, b) => mean(a[1]) - mean(b[1])) }
  })
  const shown = columns.filter((c) => c.files.length)
  return { columns: fromTests ? shown : shown.reverse(), left, right }
}

// Each test's way up to the function, one edge per step.
function testPaths(g: FunctionGraph): Map<string, GraphEdge[]> {
  const paths = new Map<string, GraphEdge[]>()
  for (const test of g.nodes.filter((n) => n.kind === 'test')) {
    const path: GraphEdge[] = []
    for (let at = test.id, e = g.edges.find((x) => x.from === at && x.tests > 0); e && path.length < 50; at = e.to, e = g.edges.find((x) => x.from === at && x.tests > 0))
      path.push(e)
    paths.set(test.id, path)
  }
  return paths
}

interface Ribbon {
  edge: GraphEdge
  d: string
}

const ribbon = (x1: number, y1: number, x2: number, y2: number, w: number) => {
  const m = (x1 + x2) / 2
  return `M${x1},${y1 - w / 2} C${m},${y1 - w / 2} ${m},${y2 - w / 2} ${x2},${y2 - w / 2} L${x2},${y2 + w / 2} C${m},${y2 + w / 2} ${m},${y1 + w / 2} ${x1},${y1 + w / 2} Z`
}
const widthOf = (e: GraphEdge) => (e.tests ? Math.min(16, 2 + 2 * e.tests) : 3)

export function Board({ graph: g, added, code, open, fromTests = false }: Props) {
  const byId = useMemo(() => new Map(g.nodes.map((n) => [n.id, n])), [g])
  const { columns, left, right } = useMemo(() => layout(g, fromTests), [g, fromTests])
  const paths = useMemo(() => testPaths(g), [g])
  const firstTest = columns.find((c) => c.depth === left)?.files[0]?.[1][0]
  const [selected, setSelected] = useState(firstTest)
  const [preview, setPreview] = useState<string>()
  const [unfolded, setUnfolded] = useState(() => new Set([g.id]))
  const [tokens, setTokens] = useState<Record<string, Token[][]>>({})
  const [widths, setWidths] = useStoredState<Record<string, number>>('callgraphWidths', {})
  const [ribbons, setRibbons] = useState<Ribbon[]>([])
  const board = useRef<HTMLDivElement>(null)
  const scroll = useRef<HTMLDivElement>(null)

  const colours = useMemo(() => {
    const map = new Map<string, string>()
    for (const c of columns) for (const [file, ids] of c.files) if (byId.get(ids[0])?.path && !map.has(file)) map.set(file, PALETTE[map.size % PALETTE.length])
    return map
  }, [columns, byId])

  useEffect(() => {
    let live = true
    for (const n of g.nodes) {
      const last = Math.max(n.end ?? n.line ?? 0, ...g.edges.flatMap((e) => (e.from === n.id && e.at ? [e.at.line] : [])))
      if (n.path && n.line) void code(n.path, n.line, last).then((lines) => live && setTokens((t) => ({ ...t, [n.id]: lines })))
    }
    return () => void (live = false)
  }, [g, code])

  useLayoutEffect(() => {
    if (fromTests) return
    const changed = board.current?.querySelector(`[data-node="${CSS.escape(g.id)}"]`)?.closest<HTMLElement>('.cg-column')
    if (changed && scroll.current) scroll.current.scrollLeft = changed.offsetLeft - 24
  }, [g, fromTests])

  // Ribbons join measured places, so they are drawn after layout and again whenever the board's size changes.
  useLayoutEffect(() => {
    const el = board.current
    if (!el) return
    const measure = () => {
      // A call far along its line would sit past the card's edge: scroll the card's code to it.
      for (const code of el.querySelectorAll<HTMLElement>('.cg-codebox')) {
        const call = code.querySelector<HTMLElement>('.cg-call')
        if (call && call.offsetLeft + call.offsetWidth > code.clientWidth) code.scrollLeft = call.offsetLeft - 60
      }
      const box = el.getBoundingClientRect()
      const find = (id: string) => el.querySelector<HTMLElement>(`[data-node="${CSS.escape(id)}"]`)
      const ends = g.edges.flatMap((edge) => {
        const from = find(edge.from)
        const to = find(edge.to)
        if (!from || !to) return []
        const source = from.classList.contains('cg-row') ? from : ((edge.at && from.querySelector(`.cg-ln[data-line="${edge.at.line}"]`)) || from.querySelector('.cg-def') || from)
        const target = (edge.call ? to.querySelector(`[data-call="${CSS.escape(edge.call)}"]`) : to.querySelector('.cg-def')) || to
        const s = source.getBoundingClientRect()
        const t = target.getBoundingClientRect()
        const f = from.getBoundingClientRect()
        const r = to.getBoundingClientRect()
        const [x1, x2] = fromTests ? [f.right, r.left] : [f.left, r.right]
        return [{ edge, source, target, x1: x1 - box.left, y1: s.top + s.height / 2 - box.top, x2: x2 - box.left, y2: t.top + t.height / 2 - box.top, w: widthOf(edge), o1: 0, o2: 0 }]
      })
      // Ribbons sharing an end stack side by side there, in the order of their other ends.
      const stack = (end: 'source' | 'target', other: 'y1' | 'y2', offset: 'o1' | 'o2') => {
        const groups = new Map<Element, typeof ends>()
        for (const r of ends) groups.set(r[end], [...(groups.get(r[end]) ?? []), r])
        for (const group of groups.values()) {
          group.sort((a, b) => a[other] - b[other])
          let at = -group.reduce((sum, r) => sum + r.w, 0) / 2
          for (const r of group) (r[offset] = at + r.w / 2), (at += r.w)
        }
      }
      stack('source', 'y2', 'o1')
      stack('target', 'y1', 'o2')
      setRibbons(ends.map((r) => ({ edge: r.edge, d: ribbon(r.x1, r.y1 + r.o1, r.x2, r.y2 + r.o2, r.w) })))
    }
    measure()
    const resized = new ResizeObserver(measure)
    resized.observe(el)
    return () => resized.disconnect()
  }, [g, selected, unfolded, tokens, fromTests])

  const active = preview ?? selected
  const route = new Set(active ? paths.get(active) : [])
  const onRoute = new Set(active ? [active, ...[...route].map((e) => e.to)] : [])
  const name = (id: string) => byId.get(id)?.name ?? id
  const toggle = (id: string) => setUnfolded((s) => new Set(s.has(id) ? [...s].filter((x) => x !== id) : [...s, id]))

  const head = (depth: number) =>
    depth === left ? 'Tests' : depth < 0 ? `${-depth} step${depth < -1 ? 's' : ''} up` : depth === 0 ? 'Changed' : depth === right ? 'Libraries' : 'Calls'
  const widthKey = (depth: number) => (depth === left ? 'tests' : depth === right ? 'libraries' : String(depth))

  return (
    <>
      {!g.tests && <p className="cg-warn cg-note">No test reaches {g.name}.</p>}
      <div className="cg-scroll" ref={scroll}>
        <div className={`cg-board ${active ? 'cg-lit' : ''}`} ref={board} onMouseLeave={() => setPreview(undefined)}>
          <svg className="cg-ribbons" aria-hidden="true">
            {ribbons.map(({ edge, d }) => (
              <path
                key={`${edge.from}\n${edge.to}\n${edge.at?.line}\n${edge.call}`}
                d={d}
                className={`${edge.tests ? 'cg-up' : edge.call ? 'cg-lib' : 'cg-down'} ${route.has(edge) || (!edge.tests && active) ? 'cg-route' : ''} ${edge.override ? 'cg-override' : ''}`}
              >
                <title>{`${name(edge.from)}${edge.at ? `, line ${edge.at.line}` : ''} → ${edge.call ?? name(edge.to)}${edge.tests ? ` · ${edge.tests} test${edge.tests === 1 ? '' : 's'}` : ''}${edge.override ? ' · override: only some objects take this step' : ''}`}</title>
              </path>
            ))}
          </svg>
          {columns.map((column) => {
            const key = widthKey(column.depth)
            const width = widths[key] ?? WIDTHS[key] ?? 432
            return (
              <Fragment key={column.depth}>
                <div className="cg-column" style={{ width }}>
                  <div className="cg-column-head">{head(column.depth)}</div>
                  {column.files.map(([file, ids]) =>
                    byId.get(ids[0])?.kind === 'library' ? (
                      ids.map((id) => <Library key={id} node={byId.get(id)!} calls={g.edges.filter((e) => e.to === id)} />)
                    ) : (
                      <div key={file} className="cg-file" style={{ ['--cg-file' as string]: colours.get(file) }}>
                        <div className="cg-file-name" title={file}>
                          {file}
                        </div>
                        {ids.map((id) => {
                          const node = byId.get(id)!
                          if (node.kind === 'test' && id !== selected)
                            return (
                              <button
                                key={id}
                                type="button"
                                className={`cg-row ${onRoute.has(id) ? 'cg-on' : ''}`}
                                data-node={id}
                                title={`${node.name} · ${node.path}:${node.line}`}
                                onClick={() => setSelected(id)}
                                onMouseEnter={() => setPreview(id)}
                                onMouseLeave={() => setPreview(undefined)}
                              >
                                <Name name={node.name} /> <span className="cg-muted">line {node.line}</span>
                              </button>
                            )
                          return (
                            <Card
                              key={id}
                              node={node}
                              full={unfolded.has(id) || id === selected}
                              tokens={tokens[id]}
                              added={new Set(node.path ? added[node.path] : [])}
                              anchors={g.edges.filter((e) => e.from === id && e.at).map((e) => e.at!)}
                              on={onRoute.has(id) || node.kind === 'callee'}
                              onToggle={() => toggle(id)}
                              onOpen={() => node.path && open(node.path)}
                            />
                          )
                        })}
                      </div>
                    ),
                  )}
                </div>
                <Splitter label={`Resize ${head(column.depth)}`} value={width} min={200} max={1600} onChange={(w) => setWidths({ ...widths, [key]: w })} />
              </Fragment>
            )
          })}
        </div>
      </div>
      {g.tests > 0 && (
        <details className="cg-paths">
          <summary>Paths, test by test</summary>
          <ul>
            {[...paths].map(([test, path]) => (
              <li key={test} className="cg-code">
                {[name(test), ...path.map((e) => `${e.override ? '⇢ ' : ''}${name(e.to)}`)].join(' → ')}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  )
}

// A method's own name first, then its class: tests in one class share the start of their full names.
function Name({ name }: { name: string }) {
  const dot = name.lastIndexOf('.')
  if (dot < 0) return <b className="cg-code">{name}</b>
  return (
    <>
      <b className="cg-code">{name.slice(dot + 1)}</b> <span className="cg-muted cg-code">{name.slice(0, dot)}</span>
    </>
  )
}

interface CardProps {
  node: GraphNode
  full: boolean
  tokens?: Token[][]
  added: Set<number>
  anchors: Span[]
  on: boolean
  onToggle(): void
  onOpen(): void
}

// A function, folded to its def and the lines that lead on unless shown in full.
function Card({ node, full, tokens, added, anchors, on, onToggle, onOpen }: CardProps) {
  const first = node.line ?? 1
  const last = node.end ?? first
  const anchorLines = new Set(anchors.map((a) => a.line))
  const shown = full ? Array.from({ length: last - first + 1 }, (_, i) => first + i) : [...new Set([first, ...[...anchorLines].sort((a, b) => a - b)])]
  const rows: ReactNode[] = []
  let previous = first - 1
  for (const n of shown) {
    if (n > previous + 1) rows.push(<Fold key={`fold-${n}`} count={n - previous - 1} />)
    rows.push(
      <Line key={n} n={n} tokens={tokens?.[n - first] ?? []} added={added.has(n)} sign={node.kind === 'changed'} def={n === first} spans={anchors.filter((a) => a.line === n)} />,
    )
    previous = n
  }
  if (last > previous) rows.push(<Fold key="fold-end" count={last - previous} />)
  return (
    <div className={`cg-card cg-${node.kind} ${on ? 'cg-on' : ''}`} data-node={node.id}>
      <div className="cg-card-head">
        <button type="button" className="cg-card-name" title={full ? 'Fold' : 'Unfold'} onClick={onToggle} aria-expanded={full}>
          <Name name={node.name} />
        </button>
        {node.kind === 'changed' && <span className="cg-changed-tag">changed</span>}
        <button type="button" className="cg-open" title={`Open ${node.path}`} onClick={onOpen}>
          {node.path}:{node.line} ↗
        </button>
      </div>
      <div className="cg-codebox cg-code">
        <div className="cg-lines">{tokens ? rows : <div className="cg-fold">Reading…</div>}</div>
      </div>
    </div>
  )
}

const Fold = ({ count }: { count: number }) => <div className="cg-fold">⋯ {count === 1 ? '1 line' : `${count} lines`}</div>

function Line({ n, tokens, added, sign, def, spans }: { n: number; tokens: Token[]; added: boolean; sign: boolean; def: boolean; spans: Span[] }) {
  // Tokens are cut where a call starts or ends, so each call is marked whole.
  const cuts = spans.flatMap((s) => [s.character, s.character + s.length])
  const pieces: (Token & { at: number })[] = []
  let at = 0
  for (const t of tokens) {
    const start = at
    for (const cut of [...cuts.filter((c) => c > start && c < start + t.text.length).sort((a, b) => a - b), start + t.text.length]) {
      pieces.push({ text: t.text.slice(at - start, cut - start), color: t.color, at })
      at = cut
    }
  }
  const paint = (p: Token, i: number) => (
    <span key={i} style={{ color: p.color }}>
      {p.text}
    </span>
  )
  const parts: ReactNode[] = []
  for (let i = 0; i < pieces.length; ) {
    const call = spans.find((s) => pieces[i].at >= s.character && pieces[i].at < s.character + s.length)
    if (!call) {
      parts.push(paint(pieces[i], i++))
      continue
    }
    const inside: ReactNode[] = []
    while (i < pieces.length && pieces[i].at < call.character + call.length) inside.push(paint(pieces[i], i++))
    parts.push(
      <mark key={`call-${call.character}`} className="cg-call">
        {inside}
      </mark>,
    )
  }
  return (
    <div className={`cg-ln ${added ? 'cg-add' : ''} ${spans.length ? 'cg-anchor' : ''} ${def ? 'cg-def' : ''}`} data-line={n}>
      <span className="cg-no">{n}</span>
      {sign && <span className="cg-sign">{added ? '+' : ' '}</span>}
      <span className="cg-tx">{parts}</span>
    </div>
  )
}

function Library({ node, calls }: { node: GraphNode; calls: GraphEdge[] }) {
  const counts = new Map<string, number>()
  for (const e of calls) if (e.call) counts.set(e.call, (counts.get(e.call) ?? 0) + 1)
  return (
    <div className="cg-card cg-library" data-node={node.id}>
      <div className="cg-card-head">
        <b className="cg-code cg-lib-name">{node.name}</b>
        <span className="cg-muted">library</span>
      </div>
      {[...counts].map(([call, count]) => (
        <div key={call} className="cg-port cg-code" data-call={call}>
          {call}
          <span className="cg-muted">{count}×</span>
        </div>
      ))}
    </div>
  )
}
