import type { CodeViewHandle } from '@pierre/diffs/react'
import { useMemo, useRef, useState } from 'react'
import type { Draft } from '../../core/feedback'
import { isShown, type ShowOnly } from '../../core/rules'
import { NAVIGATORS, type Detail, type NavItem, type Range, type SequenceNavigator } from '../navigators'
import { Sequence } from '../navigators/Sequence'
import { Tree } from '../navigators/Tree'
import { Splitter } from '../parts/Splitter'
import { Truncate } from '../parts/Truncate'
import { FeedbackPanel } from '../feedback/Panel'
import { useChangeSet, useDrafts, useFiles, useMarks, useStoredState, useThreads, useUrlState, type Scope } from '../session'
import { strategiesFor } from '../strategies'
import type { Feedback, Meta } from '../viewers/Diff'
import { VIEWERS } from '../viewers'

const fmt = new Intl.NumberFormat()

interface Placed {
  navigator: SequenceNavigator
  items: NavItem[]
  range: Range
  placement: 'panel' | 'timeline'
}

// URL form: r=commits:0-2,stack:1-3
const parseRanges = (param: string): Record<string, Range> =>
  Object.fromEntries(param.split(',').filter(Boolean).map((p) => [p.split(':')[0], p.split(':')[1].split('-').map(Number) as Range]))

export function App() {
  const [changeSet, error] = useChangeSet()
  const [marks, setMarks] = useMarks(changeSet?.key)
  const [strategyId, setStrategyId] = useUrlState('s')
  const [rangeParam, setRangeParam] = useUrlState('r')
  const [folders, setFolders] = useUrlState('only')
  const [query, setQuery] = useUrlState('q')
  const [panelOpen, setPanelOpen] = useStoredState('panelOpen', true)
  const [panelWidth, setPanelWidth] = useStoredState('panelWidth', 260)
  const [diffStyle, setDiffStyle] = useStoredState<'unified' | 'split'>('diffStyle', 'unified')
  const viewer = useRef<CodeViewHandle<Meta, undefined>>(null)
  const [drafts, setDrafts, reloadDrafts] = useDrafts(changeSet?.key)
  const [threadsVersion, setThreadsVersion] = useState(0)
  const [panel, setPanel] = useState(false)

  const strategies = useMemo(() => strategiesFor(changeSet?.strategies ?? []), [changeSet?.strategies])
  const strategy = strategies.find((s) => s.id === strategyId) ?? strategies[0]
  const showOnly: ShowOnly = useMemo(() => ({ folders: folders ? folders.split(',') : [], query }), [folders, query])

  // Sequence navigators narrow the scope in order; the tree then navigates within it.
  const { scope, details, placed } = useMemo(() => {
    const ranges = parseRanges(rangeParam)
    let scope: Scope | undefined = changeSet && { base: changeSet.base, head: changeSet.head }
    const details: Detail[] = []
    const placed: Placed[] = []
    for (const { navigator: id, placement = 'panel' } of strategy.navigation) {
      const navigator = NAVIGATORS[id]
      if (!changeSet || navigator.shape !== 'sequence') continue
      const items = navigator.items(changeSet)
      if (!items.length) continue
      const [from, to] = ranges[id] ?? navigator.initial(items)
      const range: Range = [Math.min(from, items.length - 1), Math.min(to, items.length - 1)]
      const narrowed = navigator.narrow(changeSet, range)
      scope = narrowed.scope
      details.push(...narrowed.details)
      placed.push({ navigator, items, range, placement })
    }
    return { scope, details, placed }
  }, [changeSet, strategy, rangeParam])

  const allFiles = useFiles(changeSet && { base: changeSet.base, head: changeSet.head }, changeSet, marks)
  const files = useFiles(scope, changeSet, marks)
  const shown = useMemo(() => files?.filter((f) => isShown(f.path, showOnly)) ?? [], [files, showOnly])
  const shownPaths = useMemo(() => new Set(shown.map((f) => f.path)), [shown])
  const threads = useThreads(scope, !!changeSet?.canSubmit, threadsVersion)
  const feedback: Feedback = useMemo(
    () => ({
      drafts,
      threads,
      save: (d: Draft) => setDrafts(drafts.some((x) => x.id === d.id) ? drafts.map((x) => (x.id === d.id ? d : x)) : [...drafts, d]),
      remove: (id: string) => setDrafts(drafts.filter((x) => x.id !== id)),
    }),
    [drafts, threads, setDrafts],
  )

  if (error) return <div className="status">Could not load the change set: {error}</div>
  if (!changeSet || !files || !allFiles || !scope) return <div className="status">Loading…</div>

  const toReview = allFiles.filter((f) => !f.reviewed)
  const linesToReview = toReview.reduce((n, f) => n + f.lines, 0)
  const filtered = showOnly.folders.length > 0 || showOnly.query !== ''
  const setRange = (id: string, range: Range) =>
    setRangeParam(Object.entries({ ...parseRanges(rangeParam), [id]: range }).map(([k, [a, b]]) => `${k}:${a}-${b}`).join(','))
  const sequence = ({ navigator, items, range, placement }: Placed) => (
    <Sequence key={navigator.id} navigator={navigator} items={items} range={range} placement={placement} onSelect={(r) => setRange(navigator.id, r)} />
  )
  const Viewer = VIEWERS[strategy.review[0]].Component

  return (
    <div className="shell">
      <header>
        <button
          type="button"
          className="icon"
          aria-label={panelOpen ? 'Collapse navigator panel' : 'Expand navigator panel'}
          aria-expanded={panelOpen}
          onClick={() => setPanelOpen(!panelOpen)}
        >
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
            <rect x="1.5" y="2.5" width="13" height="11" rx="2" />
            <path d="M6 2.5v11" />
          </svg>
        </button>
        <strong>winnow-review</strong>
        <Truncate text={changeSet.title} className="title muted" />
        <nav className="segmented" aria-label="Strategy">
          {strategies.map((s) => (
            <button key={s.id} type="button" aria-pressed={s.id === strategy.id} onClick={() => setStrategyId(s.id)}>
              {s.title}
            </button>
          ))}
        </nav>
        <span className="stats">
          <span>
            <strong>{fmt.format(linesToReview)}</strong> lines to review
          </span>
          <span>
            <strong>{allFiles.length - toReview.length}</strong>/{allFiles.length} reviewed
          </span>
          <span>
            <strong>{drafts.filter((d) => d.state === 'open').length}</strong> open
          </span>
          {changeSet.canSubmit && (
            <span>
              <strong>{drafts.filter((d) => d.state === 'submitted').length}</strong> submitted
            </span>
          )}
        </span>
        <button type="button" aria-pressed={panel} onClick={() => setPanel(!panel)}>
          Feedback
        </button>
      </header>
      {placed.filter((p) => p.placement === 'timeline').map(sequence)}
      <div className="body">
        {panelOpen && (
          <>
            <aside className="panel" style={{ width: panelWidth }} aria-label="Navigator panel">
              {placed.filter((p) => p.placement === 'panel').map(sequence)}
              <label className="filter">
                <span className="visually-hidden">Show only files matching</span>
                <input type="search" placeholder="Show only files matching…" value={query} onChange={(e) => setQuery(e.currentTarget.value)} />
              </label>
              <Tree
                files={files}
                shown={shownPaths}
                showOnly={showOnly}
                onShowOnly={(s) => (setFolders(s.folders.join(',')), setQuery(s.query))}
                onMark={setMarks}
                onOpen={(path) => viewer.current?.scrollTo({ type: 'item', id: path, align: 'start' })}
              />
            </aside>
            <Splitter label="Resize navigator panel" value={panelWidth} min={180} max={640} onChange={setPanelWidth} />
          </>
        )}
        <main className="review">
          <div className="review-bar">
            {filtered && (
              <span className="showing-only">
                Showing only <span className="code">{[...showOnly.folders, showOnly.query].filter(Boolean).join(', ')}</span>
                <span className="muted">
                  {files.length - shown.length} {files.length - shown.length === 1 ? 'file' : 'files'} not shown, still counted as to review
                </span>
                <button type="button" onClick={() => (setFolders(''), setQuery(''))}>
                  Show all
                </button>
              </span>
            )}
            {details.length > 0 && (
              <button type="button" onClick={() => viewer.current?.scrollTo({ type: 'position', position: 0 })}>
                Details
              </button>
            )}
            <span className="segmented">
              <button type="button" aria-pressed={diffStyle === 'unified'} onClick={() => setDiffStyle('unified')}>
                Inline
              </button>
              <button type="button" aria-pressed={diffStyle === 'split'} onClick={() => setDiffStyle('split')}>
                Side by side
              </button>
            </span>
          </div>
          <Viewer
            ref={viewer}
            files={shown}
            details={details}
            diffStyle={diffStyle}
            scope={scope}
            feedback={feedback}
            onMark={(f, reviewed) => setMarks([f], reviewed)}
          />
        </main>
      </div>
      {panel && (
        <FeedbackPanel
          changeSet={changeSet}
          drafts={drafts}
          onDrafts={setDrafts}
          onSubmitted={() => (reloadDrafts(), setThreadsVersion((v) => v + 1))}
          onClose={() => setPanel(false)}
        />
      )}
    </div>
  )
}
