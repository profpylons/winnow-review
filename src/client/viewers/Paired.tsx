import type { CodeViewFileItem } from '@pierre/diffs'
import { CodeView } from '@pierre/diffs/react'
import { Fragment, useEffect, useMemo, useState } from 'react'
import { Splitter } from '../parts/Splitter'
import { Truncate } from '../parts/Truncate'
import { get, useStoredState } from '../session'
import { DiffViewer, type ViewerProps } from './Diff'

/** The focused file and its partners in columns of their own, overflowing to the right. */
export function PairedViewer(props: ViewerProps) {
  const { files, focus } = props
  const [widths, setWidths] = useStoredState<Record<number, number>>('columnWidths', {})
  const [existing, setExisting] = useStoredState('showExisting', true)
  if (!focus?.selected) return <p className="status">Pick a file in the navigator panel.</p>

  const byPath = new Map(files.map((f) => [f.path, f]))
  const other = focus.role === 'source' ? 'test' : 'source'
  // Partners in this change come first; existing ones after, when shown.
  const partners = [...focus.partners].sort((a, b) => Number(byPath.has(b.path)) - Number(byPath.has(a.path)))
  const columns = [
    { path: focus.selected, tag: `Selected · ${focus.role}` },
    ...partners
      .filter((p) => existing || byPath.has(p.path))
      .map((p) => ({
        path: p.path,
        tag: `${byPath.has(p.path) ? 'Changed' : 'Existing'} ${other} · ${p.via === 'name' ? 'paired by name' : focus.role === 'source' ? 'imports it' : 'imported by it'}`,
      })),
  ]

  return (
    <div className="paired">
      <div className="paired-bar">
        <span className="muted">
          {partners.length ? `${partners.length} paired ${other}${partners.length === 1 ? '' : 's'}` : `No ${other}s pair with this file`}
        </span>
        <label>
          <input type="checkbox" checked={existing} onChange={(e) => setExisting(e.currentTarget.checked)} /> Existing {other}s
        </label>
      </div>
      <div className="columns">
        {columns.map((col, i) => {
          const width = widths[i] ?? 600
          const changed = byPath.get(col.path)
          return (
            <Fragment key={col.path}>
              <section className="column" style={{ width }} aria-label={col.path}>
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
  )
}

/** A file the change does not touch, in full. */
function ExistingFile({ path }: { path: string }) {
  const [text, setText] = useState<string>()
  useEffect(() => void get<string>(`/api/file?path=${encodeURIComponent(path)}`, 'text').then(setText), [path])
  const items = useMemo((): CodeViewFileItem[] => (text === undefined ? [] : [{ id: path, type: 'file', file: { name: path, contents: text } }]), [path, text])
  if (text === undefined) return <p className="status">Loading…</p>
  return <CodeView items={items} options={{ stickyHeaders: true }} style={{ height: '100%', overflowY: 'auto' }} />
}
