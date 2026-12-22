import type { CodeViewHandle } from '@pierre/diffs/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { WORKTREE } from '../../core/changeset'
import type { Draft } from '../../core/feedback'
import { progress } from '../../core/progress'
import { isShown, matches, type ShowOnly } from '../../core/rules'
import { NAVIGATORS, type Detail, type Focus, type NavData, type NavItem, type Range, type SequenceNavigator } from '../navigators'
import { Sequence } from '../navigators/Sequence'
import { Tree } from '../navigators/Tree'
import { hop } from '../parts/motion'
import { Splitter } from '../parts/Splitter'
import { Toasts, useToasts } from '../parts/Toasts'
import { Truncate } from '../parts/Truncate'
import { Winnowing } from '../parts/Winnowing'
import { FeedbackPanel, type PanelTab } from '../feedback/Panel'
import { useChangeSet, useDrafts, useFilesFor, useMarks, usePairs, useStoredState, useThreads, useUrlState, type ReviewFile, type Scope } from '../session'
import { strategiesFor } from '../strategies'
import type { Feedback, Meta } from '../viewers/Diff'
import { VIEWERS } from '../viewers'
import { PluginView } from '../viewers/Plugin'
import { WorkerPool } from '../viewers/WorkerPool'
import { ChangeMap } from './ChangeMap'
import { Stats } from './Stats'
import { useCelebrations } from './useCelebrations'

interface Placed {
  navigator: SequenceNavigator
  items: NavItem[]
  range: Range
  placement: 'panel' | 'timeline'
}

const LOADING = ['Fetching the crop…', 'Reaping what was pushed…', 'Gathering the sheaves…', 'Bringing in the harvest…']

const inFocus = (focus: Focus, path: string) => path === focus.selected || focus.partners.some((p) => p.path === path)

// URL form: r=commits:0-2,stack:1-3
const parseRanges = (param: string): Record<string, Range> =>
  Object.fromEntries(param.split(',').filter(Boolean).map((p) => [p.split(':')[0], p.split(':')[1].split('-').map(Number) as Range]))

export function App() {
  const [changeSet, error, threadsVersion] = useChangeSet()
  const [marks, setMarks, marksLoaded, reviewedHead] = useMarks(changeSet?.key)
  const [toasts, toast, dismiss] = useToasts()
  const [strategyId, setStrategyId] = useUrlState('s')
  const [rangeParam, setRangeParam] = useUrlState('r')
  const [folders, setFolders] = useUrlState('only')
  const [query, setQuery] = useUrlState('q')
  const [current, setCurrent] = useUrlState('f')
  const [viewParam, setViewParam] = useUrlState('v')
  const [panelOpen, setPanelOpen] = useStoredState('panelOpen', true)
  const [panelWidth, setPanelWidth] = useStoredState('panelWidth', 260)
  const [diffStyle, setDiffStyle] = useStoredState<'unified' | 'split'>('diffStyle', 'unified')
  const viewer = useRef<CodeViewHandle<Meta, undefined>>(null)
  const [drafts, setDrafts, reloadDrafts] = useDrafts(changeSet?.key)
  const [panel, setPanel] = useState<PanelTab>()
  const [detailsHidden, setDetailsHidden] = useState(false)
  const [openDetails, setOpenDetails] = useState<Set<string>>(new Set())

  const pairs = usePairs(changeSet)
  const navData: NavData = useMemo(() => ({ pairs }), [pairs])
  const strategies = useMemo(() => (changeSet ? strategiesFor(changeSet, navData) : []), [changeSet, navData])
  const strategy =
    strategies.find((s) => s.id === strategyId) ?? strategies.find((s) => s.id === 'stack') ?? strategies[0] ?? { id: '', title: '', navigation: [], review: ['diff'] }
  const showOnly: ShowOnly = useMemo(() => ({ folders: folders ? folders.split(',') : [], query }), [folders, query])

  // Sequence navigators narrow the scope in order; the tree then navigates within it.
  const { scope, details, placed, focus } = useMemo(() => {
    const ranges = parseRanges(rangeParam)
    let scope: Scope | undefined = changeSet && { base: changeSet.base, head: changeSet.head }
    let focus: Focus | undefined
    const details: Detail[] = []
    const placed: Placed[] = []
    for (const { navigator: id, placement = 'panel' } of strategy.navigation) {
      const navigator = NAVIGATORS[id]
      if (!changeSet || navigator.shape !== 'sequence') continue
      const items = navigator.items(changeSet, navData)
      if (!items.length) continue
      // A one-item list opens on the current file when it lists it, so strategies agree on what is in view.
      const listed = navigator.select === 'one' && current ? items.findIndex((item) => item.id === current) : -1
      const [from, to] = listed >= 0 ? [listed, listed] : (ranges[id] ?? navigator.initial(changeSet))
      const range: Range = [Math.min(from, items.length - 1), Math.min(to, items.length - 1)]
      const narrowed = navigator.narrow(changeSet, range, navData)
      scope = narrowed.scope
      focus = narrowed.focus ?? focus
      details.push(...narrowed.details)
      placed.push({ navigator, items, range, placement })
    }
    return { scope, details, placed, focus }
  }, [changeSet, strategy, rangeParam, navData, current])

  useEffect(() => {
    if (changeSet) document.title = `${changeSet.title} · winnow-review`
  }, [changeSet?.title])

  // The file in view is shared by every strategy; a pairing list's first selection sets it when nothing has.
  useEffect(() => {
    if (focus?.selected && !current) setCurrent(focus.selected)
  }, [focus?.selected])

  // A single selection opens its description; a range starts collapsed.
  const detailIds = details.map((d) => d.id).join()
  useEffect(() => setOpenDetails(new Set(details.length === 1 ? [details[0].id] : [])), [detailIds])

  // Each sequence item's own scope, for the progress shown in its box.
  const itemNarrowed = useMemo(
    () => (changeSet ? placed.flatMap((p) => p.items.map((_, i) => p.navigator.narrow(changeSet, [i, i], navData))) : []),
    [placed, changeSet, navData],
  )
  const itemScopes = useMemo(() => itemNarrowed.map((n) => n.scope), [itemNarrowed])
  // What changed since the head the marks were last saved against; the working tree has no such head.
  const sinceReview = changeSet && reviewedHead && reviewedHead !== changeSet.head && changeSet.head !== WORKTREE ? { base: reviewedHead, head: changeSet.head } : undefined
  const [allFiles, files, changedFiles, ...itemFiles] = useFilesFor(
    [changeSet && { base: changeSet.base, head: changeSet.head }, scope, sinceReview, ...itemScopes],
    changeSet,
    marks,
  )
  const changed = useMemo(
    () => (changeSet?.head === WORKTREE ? undefined : new Set(sinceReview ? (changedFiles ?? []).map((f) => f.path) : [])),
    [changedFiles, sinceReview?.base, changeSet?.head],
  )
  const itemProgress = useMemo(() => {
    let i = 0
    return Object.fromEntries(
      placed.map((p) => [
        p.navigator.id,
        p.items.map(() => {
          const { focus } = itemNarrowed[i]
          const f = itemFiles[i++]
          if (!f) return undefined
          const { toRead, total } = progress(focus ? f.filter((x) => inFocus(focus, x.path)) : f, marks)
          return { ...toRead, done: total.files > 0 && toRead.files === 0 }
        }),
      ]),
    )
  }, [placed, itemFiles, itemNarrowed, marks])
  // Once a strategy's files are in, bring the current file into view.
  useEffect(() => {
    if (!current) return
    let frame = requestAnimationFrame(() => (frame = requestAnimationFrame(() => viewer.current?.scrollTo({ type: 'item', id: current, align: 'start' }))))
    return () => cancelAnimationFrame(frame)
  }, [strategy.id, !!files])
  const shown = useMemo(() => files?.filter((f) => isShown(f.path, showOnly)) ?? [], [files, showOnly])
  const shownPaths = useMemo(() => new Set(shown.map((f) => f.path)), [shown])
  const threads = useThreads(scope, !!changeSet?.canSubmit, threadsVersion)
  // The header and change map count the selection: a range, or a focused file with its partners in the change.
  const selected = useMemo(() => (focus ? files?.filter((f) => inFocus(focus, f.path)) : files), [files, focus])
  const progressNow = useMemo(() => selected && progress(selected, marks), [selected, marks])
  const progressAll = useMemo(() => allFiles && (!sinceReview || changedFiles) ? progress(allFiles, marks, changed) : undefined, [allFiles, marks, changed, sinceReview, changedFiles])
  useCelebrations(progressNow, progressAll, marksLoaded, changeSet?.key, scope && `${scope.base}..${scope.head}:${focus?.selected ?? ''}`, toast)
  const openDrafts = drafts.filter((d) => d.state === 'open').length
  const feedback: Feedback = useMemo(
    () => ({
      drafts,
      threads,
      stacked: !!changeSet?.stack,
      save: (d: Draft) => setDrafts(drafts.some((x) => x.id === d.id) ? drafts.map((x) => (x.id === d.id ? d : x)) : [...drafts, d]),
      remove: (id: string) => setDrafts(drafts.filter((x) => x.id !== id)),
    }),
    [drafts, threads, setDrafts, changeSet?.stack],
  )

  if (error) return <div className="status">Could not load the change set: {error}</div>
  if (!changeSet || !files || !selected || !allFiles || !scope || !progressNow)
    return <Winnowing puns={LOADING} status="Loading the review: the change, its commits and any comments." />

  const markFiles = (marked: ReviewFile[], reviewed: boolean, from?: DOMRect) => {
    const open = marked.filter((f) => f.reviewed !== reviewed)
    if (reviewed && from && open.length)
      hop(from, `+${open.reduce((n, f) => n + f.added, 0)} −${open.reduce((n, f) => n + f.removed, 0)}`)
    setMarks(marked, reviewed)
  }
  const filtered = showOnly.folders.length > 0 || showOnly.query !== ''
  const setRange = (id: string, range: Range) =>
    setRangeParam(Object.entries({ ...parseRanges(rangeParam), [id]: range }).map(([k, [a, b]]) => `${k}:${a}-${b}`).join(','))
  const toggleDetails = ({ items, range: [from] }: Placed) => {
    setDetailsHidden(!detailsHidden)
    if (!detailsHidden) return
    setOpenDetails((open) => new Set([...open, items[from].id]))
    requestAnimationFrame(() => viewer.current?.scrollTo({ type: 'position', position: 0 }))
  }
  const open = (path: string) => {
    setCurrent(path)
    // In a pairing strategy, a listed file becomes the selection; otherwise the review area scrolls to it.
    for (const p of placed) {
      const i = p.navigator.select === 'one' ? p.items.findIndex((item) => item.id === path) : -1
      if (i >= 0) return setRange(p.navigator.id, [i, i])
    }
    viewer.current?.scrollTo({ type: 'item', id: path, align: 'start' })
  }
  const sequence = (p: Placed) => (
    <Sequence
      key={p.navigator.id}
      navigator={p.navigator}
      items={p.items}
      range={p.range}
      progress={itemProgress[p.navigator.id]}
      placement={p.placement}
      onSelect={(r) => {
        setRange(p.navigator.id, r)
        if (p.navigator.select === 'one') setCurrent(p.items[r[0]].id)
      }}
      onToggleDetails={() => toggleDetails(p)}
    />
  )
  // A plugin's view is offered only while the file in view matches its glob; the first view offered is the default.
  const inView = focus?.selected ?? current
  const pluginView = (id: string) => changeSet.views.find((v) => v.id === id)
  const offered = strategy.review.filter((id) => {
    const glob = pluginView(id)?.files
    return !glob || (!!inView && matches(glob, inView))
  })
  const active = offered.includes(viewParam) ? viewParam : offered[0]
  const Viewer = VIEWERS[active]?.Component

  return (
    <WorkerPool>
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
        <Truncate text={changeSet.title} className="title muted">
          {changeSet.pullRequest?.url ? (
            <a href={changeSet.pullRequest.url} target="_blank" rel="noreferrer" title="Open on GitHub">
              {changeSet.title} ↗
            </a>
          ) : undefined}
        </Truncate>
        <nav className="segmented" aria-label="Strategy">
          {strategies.map((s) => (
            <button key={s.id} type="button" aria-pressed={s.id === strategy.id} onClick={() => setStrategyId(s.id)}>
              {s.title}
            </button>
          ))}
        </nav>
        <Stats
          progress={progressNow}
          drafts={openDrafts}
          posted={drafts.filter((d) => d.state === 'submitted').length}
          pullRequest={changeSet.canSubmit}
          onOpenFeedback={() => setPanel('review')}
        />
        <button type="button" className={openDrafts && !panel ? 'primary' : undefined} aria-pressed={!!panel} onClick={() => setPanel(panel ? undefined : openDrafts ? 'review' : 'comments')}>
          Conversation{openDrafts ? ` · ${openDrafts}` : ''}
        </button>
      </header>
      <ChangeMap files={selected} onOpen={open} />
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
                onMark={markFiles}
                onOpen={open}
                current={focus?.selected ?? current}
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
            {offered.length > 1 && (
              <span className="segmented" role="group" aria-label="View">
                {offered.map((id) => (
                  <button key={id} type="button" aria-pressed={id === active} onClick={() => setViewParam(id === offered[0] ? '' : id)}>
                    {VIEWERS[id]?.title ?? pluginView(id)!.title}
                  </button>
                ))}
              </span>
            )}
            {Viewer && (
              <span className="segmented">
                <button type="button" aria-pressed={diffStyle === 'unified'} onClick={() => setDiffStyle('unified')}>
                  Inline
                </button>
                <button type="button" aria-pressed={diffStyle === 'split'} onClick={() => setDiffStyle('split')}>
                  Side by side
                </button>
              </span>
            )}
          </div>
          {Viewer ? (
            <Viewer
              focus={focus}
              onCurrent={(path) => path !== current && setCurrent(path)}
              ref={viewer}
              files={shown}
              details={detailsHidden ? [] : details}
              openDetails={openDetails}
              onToggleDetail={(id) => setOpenDetails((open) => new Set(open.has(id) ? [...open].filter((x) => x !== id) : [...open, id]))}
              onCloseDetails={() => setDetailsHidden(true)}
              diffStyle={diffStyle}
              scope={scope}
              feedback={feedback}
              onMark={(f, reviewed, from) => markFiles([f], reviewed, from)}
            />
          ) : (
            <PluginView
              view={pluginView(active)!}
              context={{
                path: inView || undefined,
                role: focus?.role,
                partners: focus?.partners ?? [],
                files: shown.map((f) => ({ path: f.path, added: f.added, removed: f.removed, reviewed: f.reviewed })),
                open,
              }}
            />
          )}
        </main>
      </div>
      <Toasts toasts={toasts} onDismiss={dismiss} />
      {panel && (
        <FeedbackPanel
          changeSet={changeSet}
          tab={panel}
          onTab={setPanel}
          drafts={drafts}
          onDrafts={setDrafts}
          onSubmitted={reloadDrafts}
          onClose={() => setPanel(undefined)}
        />
      )}
    </div>
    </WorkerPool>
  )
}
