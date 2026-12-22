import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import type { FileGraphs, FunctionGraph } from '../../core/callgraph'
import type { ViewContext } from '../../view'
import { Board } from './Board'

const PUNS = ['Tossing your code to the wind…', 'Letting the chaff blow away…', 'Following the grain from tests to change…', 'Threshing the call graph…']

/** The wait for pyright: grain tossed from a winnowing basket falls back, chaff blows away. */
function Winnowing() {
  const [n, setN] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => setN((i) => i + 1), 3000)
    return () => clearInterval(timer)
  }, [])
  return (
    <div className="cg cg-wait">
      <div className="cg-basket" aria-hidden="true">
        {[0, 1, 2, 3, 4, 5, 6].map((i) => (
          <i key={i} className={i % 2 ? 'cg-chaff' : 'cg-grain'} style={{ '--i': i } as CSSProperties} />
        ))}
      </div>
      <p className="cg-pun" aria-hidden="true">
        {PUNS[n % PUNS.length]}
      </p>
      <p className="cg-muted" role="status">
        pyright is reading the repository and following each changed function.
      </p>
    </div>
  )
}

const fileOf = (g: FunctionGraph) => g.nodes.find((n) => n.id === g.id)?.path?.split('/').pop()

/** The changed functions of the file in view, or those a test file in view reaches, one board at a time. */
export function CallGraphView({ context }: { context: ViewContext }) {
  const { path, role } = context
  const fromTests = role === 'test'
  const [graphs, setGraphs] = useState<FileGraphs | string>()
  const [chosen, setChosen] = useState<string>()
  // Files read once per version of the review: its changed files change when it reloads.
  const reloaded = JSON.stringify(context.files)
  const code = useMemo(() => {
    const files = new Map<string, Promise<string[]>>()
    return (file: string, first: number, last: number) => {
      if (!files.has(file)) files.set(file, context.readFile(file).then((text) => text.split('\n')))
      return files.get(file)!.then((lines) => context.highlight(lines.slice(first - 1, last).join('\n'), file))
    }
  }, [reloaded])

  useEffect(() => {
    if (!path) return
    let live = true
    setGraphs(undefined)
    context
      .fetch(`graphs?${fromTests ? 'tests' : 'path'}=${encodeURIComponent(path)}`)
      .then(async (res) => (res.ok ? ((await res.json()) as FileGraphs) : await res.text()))
      .then((result) => live && setGraphs(result), (e: Error) => live && setGraphs(e.message))
    return () => void (live = false)
  }, [path, role, reloaded])

  if (!path) return <p className="cg-status">Pick a changed Python file.</p>
  if (graphs === undefined) return <Winnowing />
  if (typeof graphs === 'string') return <p className="cg-status">{graphs}</p>
  if (!graphs.functions.length) return <p className="cg-status">{fromTests ? 'No test in this file reaches a changed function.' : 'No changed function in this file.'}</p>
  const graph = graphs.functions.find((g) => g.id === chosen) ?? graphs.functions[0]

  return (
    <div className="cg">
      <div className="cg-bar">
        <span className="cg-muted">{fromTests ? 'Changed functions its tests reach' : 'Changed functions'}</span>
        {graphs.functions.map((g) => (
          <button key={g.id} type="button" className="cg-chip" aria-pressed={g === graph} onClick={() => setChosen(g.id)}>
            <span className="cg-code">{g.name}</span> {fromTests && <span className="cg-muted">{fileOf(g)}</span>} <span className={g.tests ? 'cg-muted' : 'cg-warn'}>{g.tests ? `${g.tests} test${g.tests === 1 ? '' : 's'}` : 'no tests'}</span>
          </button>
        ))}
      </div>
      <p className="cg-note">
        Found by reading the code, not running it: each test could reach the function on some branch. Pick a test to open it and light its route; hover one to
        preview. The highlighted text is the call itself; a ribbon's width is the tests taking that step; a dashed one goes through a base class method, which only
        some objects take. Click a card's name to unfold it.
      </p>
      <Board key={graph.id} graph={graph} added={graphs.added} code={code} open={context.open} fromTests={fromTests} />
    </div>
  )
}
