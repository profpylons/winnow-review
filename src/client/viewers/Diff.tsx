// DraftNote is adapted from pierrecomputer/pierre apps/diffshub DraftAnnotation.tsx (Apache-2.0, see NOTICE).

import {
  DEFAULT_THEMES,
  type CodeViewDiffItem,
  type CodeViewLineSelection,
  type CodeViewOptions,
  type DiffLineAnnotation,
  type SelectedLineRange,
} from '@pierre/diffs'
import {
  CodeView,
  WorkerPoolContextProvider,
  type CodeViewHandle,
  type WorkerInitializationRenderOptions,
} from '@pierre/diffs/react'
import DiffsWorker from '@pierre/diffs/worker/worker.js?worker'
import { useEffect, useMemo, useRef, useState, type Ref } from 'react'
import type { Detail } from '../navigators'
import { Truncate } from '../parts/Truncate'
import type { ReviewFile } from '../session'

export interface Note {
  key: number
  body: string
  draft: boolean
}
type Annotation = DiffLineAnnotation<Note> & { file: string }

const poolOptions = { workerFactory: () => new DiffsWorker() }
const highlighterOptions: WorkerInitializationRenderOptions = {
  theme: DEFAULT_THEMES,
  langs: ['typescript', 'tsx', 'javascript', 'jsx', 'python', 'json', 'yaml', 'css', 'markdown', 'sh'],
}

export interface ViewerProps {
  files: ReviewFile[]
  details: Detail[]
  diffStyle: 'unified' | 'split'
  onMark(file: ReviewFile, reviewed: boolean): void
  ref: Ref<CodeViewHandle<Note, undefined>>
}

export function DiffViewer(props: ViewerProps) {
  return (
    <WorkerPoolContextProvider poolOptions={poolOptions} highlighterOptions={highlighterOptions}>
      <Viewer {...props} />
    </WorkerPoolContextProvider>
  )
}

function Viewer({ files, details, diffStyle, onMark, ref }: ViewerProps) {
  const [notes, setNotes] = useState<Annotation[]>([])
  const [selected, setSelected] = useState<CodeViewLineSelection | null>(null)
  // An item re-renders only when its version changes, so bump it with its annotations.
  const versions = useRef(new Map<string, number>())
  const nextKey = useRef(0)

  const change = (touched: string[], next: (prev: Annotation[]) => Annotation[]) => {
    for (const f of touched) versions.current.set(f, (versions.current.get(f) ?? 0) + 1)
    setNotes(next)
    setSelected(null)
  }

  const addDraft = (range: SelectedLineRange, file: string) => {
    const side = range.endSide ?? range.side
    if (!side) return
    const drafts = notes.filter((n) => n.metadata.draft).map((n) => n.file)
    const draft: Annotation = { file, side, lineNumber: range.end, metadata: { key: nextKey.current++, body: '', draft: true } }
    change([...drafts, file], (prev) => [...prev.filter((n) => !n.metadata.draft), draft])
  }
  const remove = (a: Annotation) => change([a.file], (prev) => prev.filter((n) => n.metadata.key !== a.metadata.key))
  const save = (a: Annotation, body: string) =>
    change([a.file], (prev) => prev.map((n) => (n.metadata.key === a.metadata.key ? { ...n, metadata: { ...n.metadata, body, draft: false } } : n)))

  const items = useMemo(
    () =>
      files.map((f): CodeViewDiffItem<Note> => ({
        id: f.path,
        type: 'diff',
        fileDiff: f.diff,
        annotations: notes.filter((n) => n.file === f.path),
        collapsed: f.reviewed,
        version: (versions.current.get(f.path) ?? 0) * 2 + Number(f.reviewed),
      })),
    [files, notes],
  )

  const addDraftRef = useRef(addDraft)
  addDraftRef.current = addDraft
  const options = useMemo(
    (): CodeViewOptions<Note, undefined> => ({
      diffStyle,
      stickyHeaders: true,
      enableLineSelection: true,
      enableGutterUtility: true,
      lineHoverHighlight: 'number',
      onGutterUtilityClick(range, { item }) {
        if (item.type === 'diff') addDraftRef.current(range, item.id)
      },
    }),
    [diffStyle],
  )
  const byPath = useMemo(() => new Map(files.map((f) => [f.path, f])), [files])

  return (
    <CodeView<Note>
      ref={ref}
      items={items}
      options={options}
      style={{ height: '100%', overflowY: 'auto' }}
      selectedLines={selected}
      onSelectedLinesChange={setSelected}
      renderCodeViewHeader={() => details.length > 0 && <Details key={details.map((d) => d.ref).join()} details={details} />}
      renderHeaderMetadata={(item) => {
        const f = byPath.get(item.id)
        return (
          f && (
            <label className="reviewed">
              <input type="checkbox" checked={f.reviewed} onChange={(e) => onMark(f, e.currentTarget.checked)} /> Reviewed
            </label>
          )
        )
      }}
      renderAnnotation={(annotation, _diff, item) => {
        if (!('side' in annotation)) return null
        const a = { ...annotation, file: item.id }
        return a.metadata.draft ? (
          <DraftNote onCancel={() => remove(a)} onSave={(body) => save(a, body)} />
        ) : (
          <div className="note">
            {a.metadata.body}
            <div className="actions">
              <button type="button" onClick={() => remove(a)}>Delete</button>
            </div>
          </div>
        )
      }}
    />
  )
}

function Details({ details }: { details: Detail[] }) {
  const [open, setOpen] = useState(() => new Set(details.length === 1 ? [0] : []))
  return (
    <div className="details">
      {details.map((d, i) => (
        <section key={d.ref} aria-label={d.title}>
          <div className="details-head">
            <button
              type="button"
              aria-expanded={open.has(i)}
              aria-label={`${open.has(i) ? 'Collapse' : 'Expand'} ${d.title}`}
              disabled={!d.body}
              onClick={() => setOpen((s) => new Set(s.has(i) ? [...s].filter((x) => x !== i) : [...s, i]))}
            >
              {open.has(i) ? '▾' : '▸'}
            </button>
            <strong>{d.title}</strong>
            <span className="code muted">{d.ref}</span>
            {!open.has(i) && d.body && <Truncate text={d.body.split('\n')[0]} className="muted" />}
          </div>
          {open.has(i) && <p className="details-body">{d.body}</p>}
        </section>
      ))}
    </div>
  )
}

function DraftNote({ onCancel, onSave }: { onCancel(): void; onSave(body: string): void }) {
  const [body, setBody] = useState('')
  const textarea = useRef<HTMLTextAreaElement>(null)
  useEffect(() => textarea.current?.focus({ preventScroll: true }), [])
  const save = () => body.trim() && onSave(body.trim())

  return (
    <form className="note" onSubmit={(e) => { e.preventDefault(); save() }}>
      <textarea
        ref={textarea}
        rows={3}
        value={body}
        placeholder="Leave a note"
        onChange={(e) => setBody(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onCancel()
          if (e.key === 'Enter' && e.metaKey) save()
        }}
      />
      <div className="actions">
        <button type="button" onClick={onCancel}>Cancel</button>
        <button type="submit" disabled={!body.trim()}>Save</button>
      </div>
    </form>
  )
}
