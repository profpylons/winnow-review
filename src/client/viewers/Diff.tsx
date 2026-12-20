import {
  type CodeViewDiffItem,
  type CodeViewLineSelection,
  type CodeViewOptions,
  type DiffLineAnnotation,
  type FileDiffMetadata,
  type SelectedLineRange,
} from '@pierre/diffs'
import { CodeView, type CodeViewHandle } from '@pierre/diffs/react'
import { useMemo, useRef, useState, type Ref } from 'react'
import type { Anchor, Draft, Side, Thread } from '../../core/feedback'
import { DraftCard, DraftForm, ThreadCard } from '../feedback/Cards'
import type { Detail, Focus } from '../navigators'
import { Truncate } from '../parts/Truncate'
import type { ReviewFile, Scope } from '../session'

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

export function DiffViewer({ files, details, openDetails, onToggleDetail, onCloseDetails, diffStyle, scope, feedback, onMark, onCurrent, ref }: ViewerProps) {
  const frame = useRef(0)
  const [selected, setSelected] = useState<CodeViewLineSelection | null>(null)
  const [pending, setPending] = useState<Anchor>()
  const [editing, setEditing] = useState<string>()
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
          collapsed: f.reviewed,
          version: hash(JSON.stringify([f.reviewed, annotations.map((a) => a.metadata)])),
        }
      }),
    [files, feedback.threads, feedback.drafts, pending, editing, scope.base, scope.head],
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
      onGutterUtilityClick(range, { item }) {
        if (item.type === 'diff') startDraftRef.current(range, item.id)
      },
    }),
    [diffStyle],
  )
  const byPath = useMemo(() => new Map(files.map((f) => [f.path, f])), [files])
  const close = () => (setPending(undefined), setEditing(undefined), setSelected(null))

  return (
    <CodeView<Meta>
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
              onCancel={close}
              onSave={(kind, body) => {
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
