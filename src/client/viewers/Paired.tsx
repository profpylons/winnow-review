import type { CodeViewFileItem } from '@pierre/diffs'
import { CodeView } from '@pierre/diffs/react'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { shortLabels } from '../navigators'
import { reducedMotion } from '../parts/motion'
import { Splitter } from '../parts/Splitter'
import { Truncate } from '../parts/Truncate'
import { get, useStoredState } from '../session'
import { CallGraphs } from './CallGraph'
import { DiffViewer, type ViewerProps } from './Diff'

/** The focused file and its partners in columns of their own, overflowing to the right. */
export function PairedViewer(props: ViewerProps) {
  const { files, focus } = props
  const [widths, setWidths] = useStoredState<Record<number, number>>('columnWidths', {})
  const [existing, setExisting] = useStoredState('showExisting', true)
  const [shape, setShape] = useStoredState<'files' | 'graph'>('pairedShape', 'files')
  const scroller = useRef<HTMLDivElement>(null)
  const [view, setView] = useState<View>({ left: false, right: false, shown: [] })

  const byPath = new Map(files.map((f) => [f.path, f]))
  const other = focus?.role === 'source' ? 'test' : 'source'
  // Partners in this change come first; existing ones after, when shown.
  const partners = [...(focus?.partners ?? [])].sort((a, b) => Number(byPath.has(b.path)) - Number(byPath.has(a.path)))
  const columns = !focus?.selected
    ? []
    : [
        { path: focus.selected, tag: `Selected · ${focus.role}` },
        ...partners
          .filter((p) => existing || byPath.has(p.path))
          .map((p) => ({
            path: p.path,
            tag: `${byPath.has(p.path) ? 'Changed' : 'Existing'} ${other} · ${p.via === 'name' ? 'paired by name' : focus.role === 'source' ? 'imports it' : 'imported by it'}`,
          })),
      ]
  const key = columns.map((c) => c.path).join('\n')
  const labels = shortLabels(columns.map((c) => c.path))

  useEffect(() => {
    const el = scroller.current
    if (!el) return
    el.scrollLeft = 0
    const measure = () => setView((prev) => (JSON.stringify(prev) === JSON.stringify(viewOf(el)) ? prev : viewOf(el)))
    const resized = new ResizeObserver(measure)
    resized.observe(el)
    el.querySelectorAll('.column').forEach((c) => resized.observe(c))
    el.addEventListener('scroll', measure, { passive: true })
    return () => (resized.disconnect(), el.removeEventListener('scroll', measure))
  }, [key])

  if (!focus?.selected) return <p className="status">Pick a file in the navigator panel.</p>
  // Prototype: call graphs come from pyright, so Python sources only.
  const graph = shape === 'graph' && focus.role === 'source' && focus.selected.endsWith('.py')
  const reveal = (path: string) =>
    [...(scroller.current?.querySelectorAll('.column') ?? [])]
      .find((c) => c.getAttribute('aria-label') === path)
      ?.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' })

  return (
    <div className="paired">
      <div className="paired-bar">
        <span className="muted">
          {partners.length ? `${partners.length} paired ${other}${partners.length === 1 ? '' : 's'}` : `No ${other}s pair with this file`}
        </span>
        {focus.role === 'source' && focus.selected.endsWith('.py') && (
          <span className="segmented">
            <button type="button" aria-pressed={!graph} onClick={() => setShape('files')}>
              Files
            </button>
            <button type="button" aria-pressed={graph} onClick={() => setShape('graph')}>
              Call graph
            </button>
          </span>
        )}
        {!graph && (
          <label>
            <input type="checkbox" checked={existing} onChange={(e) => setExisting(e.currentTarget.checked)} /> Existing {other}s
          </label>
        )}
        {!graph && columns.length > 1 && (
          <nav className="column-tabs" aria-label="Columns">
            {columns.map((col, i) => (
              <button key={col.path} className={view.shown.includes(col.path) ? 'in-view' : ''} title={col.path} onClick={() => reveal(col.path)}>
                {labels[i]}
              </button>
            ))}
          </nav>
        )}
      </div>
      {graph ? (
        <CallGraphs path={focus.selected} />
      ) : (
        <div className="columns-frame" data-left={view.left || undefined} data-right={view.right || undefined}>
          <div className="columns" ref={scroller}>
            {columns.map((col, i) => {
              const width = widths[i] ?? 600
              const changed = byPath.get(col.path)
              return (
                <Fragment key={col.path}>
                  {/* The last column takes any spare width, so columns that fit leave no gap. */}
                  <section className="column" style={i === columns.length - 1 ? { flex: `1 0 ${width}px` } : { width }} aria-label={col.path}>
                    <div className="column-head">
                      <span className="tag">{col.tag}</span>
                      <Truncate text={col.path} className="code" />
                    </div>
                    <div className="column-body">
                      {changed ? <DiffViewer {...props} files={[changed]} details={[]} onCurrent={undefined} ref={i === 0 ? props.ref : null} /> : <ExistingFile path={col.path} />}
                    </div>
                  </section>
                  <Splitter label={`Resize ${col.path}`} value={width} min={320} max={1600} onChange={(w) => setWidths({ ...widths, [i]: w })} />
                </Fragment>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

interface View {
  left: boolean // columns hidden off each edge
  right: boolean
  shown: string[] // paths of columns at least half in view
}

function viewOf(el: HTMLElement): View {
  const box = el.getBoundingClientRect()
  const columns = [...el.querySelectorAll('.column')].map((c) => ({ path: c.getAttribute('aria-label')!, r: c.getBoundingClientRect() }))
  return {
    left: !!columns.length && columns[0].r.left < box.left - 1,
    right: !!columns.length && columns[columns.length - 1].r.right > box.right + 1,
    shown: columns.filter(({ r }) => Math.min(r.right, box.right) - Math.max(r.left, box.left) >= Math.min(r.width, box.width) / 2).map((c) => c.path),
  }
}

/** A file the change does not touch, in full. */
function ExistingFile({ path }: { path: string }) {
  const [text, setText] = useState<string>()
  useEffect(() => void get<string>(`/api/file?path=${encodeURIComponent(path)}`, 'text').then(setText), [path])
  const items = useMemo((): CodeViewFileItem[] => (text === undefined ? [] : [{ id: path, type: 'file', file: { name: path, contents: text } }]), [path, text])
  if (text === undefined) return <p className="status">Loading…</p>
  return <CodeView items={items} options={{ stickyHeaders: true }} style={{ height: '100%', overflowY: 'auto' }} />
}
