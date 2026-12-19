// DraftNote is adapted from pierrecomputer/pierre apps/diffshub DraftAnnotation.tsx (Apache-2.0, see NOTICE).

import {
  DEFAULT_THEMES,
  type CodeViewDiffItem,
  type CodeViewLineSelection,
  type CodeViewOptions,
  type DiffLineAnnotation,
  type FileDiffMetadata,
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

interface Props {
  files: FileDiffMetadata[]
  ref: Ref<CodeViewHandle<Note, undefined>>
}

export function DiffPane(props: Props) {
  return (
    <WorkerPoolContextProvider poolOptions={poolOptions} highlighterOptions={highlighterOptions}>
      <Viewer {...props} />
    </WorkerPoolContextProvider>
  )
}

function Viewer({ files, ref }: Props) {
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
      files.map((fileDiff): CodeViewDiffItem<Note> => ({
        id: fileDiff.name,
        type: 'diff',
        fileDiff,
        annotations: notes.filter((n) => n.file === fileDiff.name),
        version: versions.current.get(fileDiff.name) ?? 0,
      })),
    [files, notes],
  )

  const addDraftRef = useRef(addDraft)
  addDraftRef.current = addDraft
  const options = useMemo(
    (): CodeViewOptions<Note, undefined> => ({
      diffStyle: 'unified',
      stickyHeaders: true,
      enableLineSelection: true,
      enableGutterUtility: true,
      lineHoverHighlight: 'number',
      onGutterUtilityClick(range, { item }) {
        if (item.type === 'diff') addDraftRef.current(range, item.id)
      },
    }),
    [],
  )

  return (
    <CodeView<Note>
      ref={ref}
      items={items}
      options={options}
      style={{ height: '100%', overflowY: 'auto' }}
      selectedLines={selected}
      onSelectedLinesChange={setSelected}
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
