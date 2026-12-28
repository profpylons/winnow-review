import {
  type CodeViewDiffItem,
  type CodeViewLineSelection,
  type CodeViewOptions,
  type DiffLineAnnotation,
  type FileDiffMetadata,
  type SelectedLineRange,
} from '@pierre/diffs'
import { Editor, type FileDiffEditCompleteEvent } from '@pierre/diffs/edit'
import { CodeView, EditProvider, type CodeViewHandle } from '@pierre/diffs/react'
import { useMemo, useRef, useState, type Ref } from 'react'
import type { Anchor, Draft, DraftKind, Side, Thread } from '../../core/feedback'
import { suggestionFrom } from '../../core/suggestion'
import { DraftCard, DraftForm, ThreadCard } from '../feedback/Cards'
import type { Detail, Focus } from '../navigators'
import { Truncate } from '../parts/Truncate'
import { get, type ReviewFile, type Scope } from '../session'

// One shape, not a union: CodeView's annotation type distributes over unions.
export interface Meta {
  thread?: Thread
  draft?: Draft
  form?: Anchor // a new draft, or `draft` being edited
}

export interface Feedback {
  drafts: Draft[]
  threads: Thread[]
  stacked: boolean
  save(draft: Draft): void
  remove(id: string): void
}

export interface ViewerProps {
  files: ReviewFile[]
  details: Detail[]
  openDetails: Set<string>
  onToggleDetail(id: string): void
  onCloseDetails(): void
  diffStyle: 'unified' | 'split'
  scope: Scope
  feedback: Feedback
  onMark(file: ReviewFile, reviewed: boolean, from: DOMRect): void
  isOpen(file: ReviewFile): boolean
  onShow(file: ReviewFile, open: boolean): void
  focus?: Focus
  onCurrent?(path: string): void // the file at the top of the view, as it scrolls
  ref: Ref<CodeViewHandle<Meta, undefined>>
}

// CodeView re-renders an item only when its version changes, so the version hashes what the item shows.
function hash(text: string): number {
  let h = 5381
  for (let i = 0; i < text.length; i++) h = (h * 33) ^ text.charCodeAt(i)
  return h >>> 0
}

function lineText(diff: FileDiffMetadata, side: Side, line: number): string | undefined {
  const text = side === 'additions' ? diff.additionLines : diff.deletionLines
  for (const h of diff.hunks) {
    const [start, count, index] = side === 'additions' ? [h.additionStart, h.additionCount, h.additionLineIndex] : [h.deletionStart, h.deletionCount, h.deletionLineIndex]
    if (line >= start && line < start + count) return text[index + line - start]?.replace(/\n$/, '')
  }
}

export function DiffViewer({ files, details, openDetails, onToggleDetail, onCloseDetails, diffStyle, scope, feedback, onMark, isOpen, onShow, onCurrent, ref }: ViewerProps) {
  const frame = useRef(0)
  const [selected, setSelected] = useState<CodeViewLineSelection | null>(null)
  const [pending, setPending] = useState<Anchor>()
  const [editing, setEditing] = useState<string>()
  // A suggestion edits the file in place: `editPath` holds it in edit mode; `body` is set once the form is saved.
  const [editPath, setEditPath] = useState<string>()
  const [notice, setNotice] = useState<string>()
  const suggesting = useRef<{ anchor: Anchor; draft?: Draft; body?: string }>(undefined)
  const heads = useRef(new Map<string, string>()) // each file as loaded at scope.head, before any edit
  const scopeRef = useRef(scope)
  scopeRef.current = scope
  const revFor = (side: Side) => (side === 'additions' ? scope.head : scope.base)

  const items = useMemo(
    () =>
      files.map((f): CodeViewDiffItem<Meta> => {
        const annotations: DiffLineAnnotation<Meta>[] = []
        for (const thread of feedback.threads) if (thread.path === f.path) annotations.push({ side: thread.side, lineNumber: thread.end, metadata: { thread } })
        for (const draft of feedback.drafts) {
          const a = draft.anchor
          // A draft shows only where its line numbers count: the revision it was written against.
          if (draft.state !== 'open' || !a || a.path !== f.path || a.rev !== revFor(a.side)) continue
          annotations.push({ side: a.side, lineNumber: a.end, metadata: draft.id === editing ? { form: a, draft } : { draft } })
        }
        if (pending?.path === f.path) annotations.push({ side: pending.side, lineNumber: pending.end, metadata: { form: pending } })
        return {
          id: f.path,
          type: 'diff',
          fileDiff: f.diff,
          annotations,
          collapsed: !isOpen(f),
          edit: editPath === f.path,
          version: hash(JSON.stringify([f.reviewed, isOpen(f), editPath === f.path, notice, annotations.map((a) => a.metadata)])),
        }
      }),
    [files, feedback.threads, feedback.drafts, pending, editing, scope.base, scope.head, editPath, notice, isOpen],
  )

  const startDraft = (range: SelectedLineRange, path: string) => {
    const side = range.endSide ?? range.side
    if (!side) return
    // A selection spanning both sides of a split diff anchors on its end line only.
    const sameSide = (range.side ?? side) === side
    const [start, end] = sameSide ? [Math.min(range.start, range.end), Math.max(range.start, range.end)] : [range.end, range.end]
    setEditing(undefined)
    setPending({ path, side, start, end, rev: revFor(side) })
  }
  const startDraftRef = useRef(startDraft)
  startDraftRef.current = startDraft
  const options = useMemo(
    (): CodeViewOptions<Meta, undefined> => ({
      diffStyle,
      stickyHeaders: true,
      enableLineSelection: true,
      enableGutterUtility: true,
      lineHoverHighlight: 'number',
      // Editing, and expanding unchanged lines, need both files whole.
      async loadDiffFiles(fileDiff) {
        const { base, head } = scopeRef.current
        const read = (rev: string, path: string, absent: boolean) =>
          absent ? Promise.resolve('') : get<string>(`/api/file?path=${encodeURIComponent(path)}&rev=${rev}`, 'text')
        const old = fileDiff.prevName ?? fileDiff.name
        const [before, after] = await Promise.all([read(base, old, fileDiff.type === 'new'), read(head, fileDiff.name, fileDiff.type === 'deleted')])
        heads.current.set(fileDiff.name, after)
        const newFile = { name: fileDiff.name, contents: after }
        return fileDiff.type === 'rename-pure' ? { oldFile: null, newFile } : { oldFile: { name: old, contents: before }, newFile }
      },
      onGutterUtilityClick(range, { item }) {
        if (item.type === 'diff') startDraftRef.current(range, item.id)
      },
    }),
    [diffStyle],
  )
  const byPath = useMemo(() => new Map(files.map((f) => [f.path, f])), [files])
  const endSuggesting = () => ((suggesting.current = undefined), setEditPath(undefined), setNotice(undefined))
  const close = () => (endSuggesting(), setPending(undefined), setEditing(undefined), setSelected(null))
  const onKind = (kind: DraftKind, anchor: Anchor, draft?: Draft) => {
    if (kind !== 'suggestion') return endSuggesting()
    suggesting.current = { anchor, draft }
    setEditPath(anchor.path)
  }
  // The edit becomes a draft and the file goes back as it was: suggestions never change the diff.
  const completeEdit = (event: FileDiffEditCompleteEvent<Meta, undefined>, path: string) => {
    const current = suggesting.current
    if (current?.body === undefined || !event.newFile) return
    const found = suggestionFrom(heads.current.get(path) ?? '', event.newFile.contents, current.anchor.start, current.anchor.end)
    if (!found) {
      current.body = undefined
      setNotice('Edit the code to suggest a change.')
      setEditPath(path)
      return
    }
    feedback.save({
      id: current.draft?.id ?? crypto.randomUUID(),
      kind: 'suggestion',
      anchor: { ...current.anchor, start: found.start, end: found.end },
      lineText: found.original[0],
      original: found.original,
      replacement: found.replacement,
      body: current.body,
      state: 'open',
    })
    close()
  }

  return (
    <EditProvider createEditor={(type, options, key) => new Editor(type, options, key)}>
    <CodeView<Meta>
      onItemEditComplete={(event, item) => {
        if (item.type === 'diff') completeEdit(event as FileDiffEditCompleteEvent<Meta, undefined>, item.id)
        return 'reject'
      }}
      ref={ref}
      items={items}
      options={options}
      style={{ height: '100%', overflowY: 'auto' }}
      selectedLines={selected}
      onSelectedLinesChange={setSelected}
      onScroll={(top, view) => {
        if (!onCurrent) return
        cancelAnimationFrame(frame.current)
        frame.current = requestAnimationFrame(() => {
          let at: string | undefined
          for (const f of files) {
            const y = view.getTopForItem(f.path)
            if (y === undefined) continue
            if (y > top + 48) break
            at = f.path
          }
          if (at) onCurrent(at)
        })
      }}
      renderCodeViewHeader={() =>
        details.length > 0 && <Details details={details} open={openDetails} onToggle={onToggleDetail} onClose={onCloseDetails} />
      }
      renderHeaderPrefix={(item) => {
        const f = byPath.get(item.id)
        return (
          f && (
            <button type="button" className="icon fold" aria-expanded={isOpen(f)} aria-label={`${isOpen(f) ? 'Close' : 'Open'} ${f.path}`} onClick={() => onShow(f, !isOpen(f))}>
              <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6">
                <path d="M4.5 2.5 8 6l-3.5 3.5" />
              </svg>
            </button>
          )
        )
      }}
      renderHeaderMetadata={(item) => {
        const f = byPath.get(item.id)
        return (
          f && (
            <label className="reviewed">
              <input type="checkbox" checked={f.reviewed} onChange={(e) => onMark(f, e.currentTarget.checked, e.currentTarget.getBoundingClientRect())} /> Reviewed
            </label>
          )
        )
      }}
      renderAnnotation={(annotation, _diff, item) => {
        const meta = annotation.metadata
        if (meta.thread) return <ThreadCard thread={meta.thread} showPr={feedback.stacked} />
        if (meta.form)
          return (
            <DraftForm
              anchor={meta.form}
              draft={meta.draft}
              notice={notice}
              onCancel={close}
              onKind={(kind) => onKind(kind, meta.form!, meta.draft)}
              onSave={(kind, body) => {
                if (kind === 'suggestion' && suggesting.current) {
                  suggesting.current.body = body
                  return setEditPath(undefined)
                }
                const diff = byPath.get(item.id)!.diff
                feedback.save(
                  meta.draft
                    ? { ...meta.draft, kind, body }
                    : { id: crypto.randomUUID(), kind, anchor: meta.form!, lineText: lineText(diff, meta.form!.side, meta.form!.start), body, state: 'open' },
                )
                close()
              }}
            />
          )
        const draft = meta.draft!
        return <DraftCard draft={draft} onEdit={() => (setPending(undefined), setEditing(draft.id))} onDelete={() => feedback.remove(draft.id)} />
      }}
    />
    </EditProvider>
  )
}

interface DetailsProps {
  details: Detail[]
  open: Set<string>
  onToggle(id: string): void
  onClose(): void
}

function Details({ details, open, onToggle, onClose }: DetailsProps) {
  return (
    <div className="details" aria-label="Details">
      <div className="details-bar">
        <span className="tag">Details</span>
        <button type="button" className="icon push" aria-label="Close details" onClick={onClose}>
          ✕
        </button>
      </div>
      {details.map((d) => (
        <section key={d.id} aria-label={d.title}>
          <div className="details-head">
            <button
              type="button"
              aria-expanded={open.has(d.id)}
              aria-label={`${open.has(d.id) ? 'Collapse' : 'Expand'} ${d.title}`}
              disabled={!d.body}
              title={d.body ? undefined : 'No description'}
              onClick={() => onToggle(d.id)}
            >
              {open.has(d.id) ? '▾' : '▸'}
            </button>
            <strong>{d.title}</strong>
            {d.url ? (
              <a className="code muted" href={d.url} target="_blank" rel="noreferrer">
                {d.ref}
              </a>
            ) : (
              <span className="code muted">{d.ref}</span>
            )}
            {!open.has(d.id) && d.body && <Truncate text={d.body.split('\n')[0]} className="muted" />}
          </div>
          {open.has(d.id) &&
            // html is GitHub's own rendering, sanitised by GitHub.
            (d.html ? <div className="details-body post-body" dangerouslySetInnerHTML={{ __html: d.html }} /> : <p className="details-body">{d.body}</p>)}
        </section>
      ))}
    </div>
  )
}
