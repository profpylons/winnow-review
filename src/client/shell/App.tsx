import type { CodeViewHandle } from '@pierre/diffs/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { WORKTREE, type ChangeSet } from '../../core/changeset'
import type { Draft } from '../../core/feedback'
import { progress } from '../../core/progress'
import { isShown, matches, type ShowOnly } from '../../core/rules'
import { NAVIGATORS, TIMELINES, type Detail, type Focus, type NavData, type NavItem, type Range, type SequenceNavigator } from '../navigators'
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
  from: ChangeSet // what it narrows
}

const LOADING = ['Fetching the crop…', 'Reaping what was pushed…', 'Gathering the sheaves…', 'Bringing in the harvest…']

const inFocus = (focus: Focus, path: string) => path === focus.selected || focus.partners.some((p) => p.path === path)

// URL form: r=changed-sources:2-2
const parseRanges = (param: string): Record<string, Range> =>
  Object.fromEntries(param.split(',').filter(Boolean).map((p) => [p.split(':')[0], p.split(':')[1].split('-').map(Number) as Range]))

/**
 * The stack and commits rows, each narrowing the change set for the next and for every strategy. A pick names its first and
 * last items by id (a commit by 7 characters of its sha); no pick, or one no longer listed, takes the row's initial range.
 * Details come from a row that picks less than all of it, open where it picks one.
 */
function timelines(changeSet: ChangeSet, picks: Record<string, string[]>) {
  let cs = changeSet
  const rows: Placed[] = []
  const details: Detail[] = []
  const opening: string[] = []
  for (const navigator of TIMELINES) {
    const items = navigator.items(cs, {})
    if (!items.length) continue
    const [a, b] = picks[navigator.id].map((id) => items.findIndex((x) => x.id.slice(0, 7) === id))
    const range: Range = a >= 0 ? [a, Math.max(a, b ?? a)] : navigator.initial(cs)
    const narrowed = navigator.narrow(cs, range, {})
    if (range[1] - range[0] < items.length - 1) {
      details.push(...narrowed.details)
      if (range[0] === range[1]) opening.push(items[range[0]].id)
    }
    rows.push({ navigator, items, range, placement: 'timeline', from: cs })
    const at = (sha: string) => cs.commits.findIndex((c) => c.sha === sha)
    cs = { ...cs, ...narrowed.scope, commits: cs.commits.slice(at(narrowed.scope.base) + 1, at(narrowed.scope.head) + 1) }
  }
  return { cs, rows, details, opening }
}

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
  // The address names the pull request in view; `to` the last of a range of them.
  const [pulled, setPulled] = useState(() => /\/pull\/(\d+)/.exec(location.pathname)?.[1] ?? '')
  const [to, setTo] = useUrlState('to')
  const [commitPick, setCommitPick] = useUrlState('c')
  const [panelOpen, setPanelOpen] = useStoredState('panelOpen', true)
  const [panelWidth, setPanelWidth] = useStoredState('panelWidth', 260)
  const [timelineOpen, setTimelineOpen] = useStoredState('timelineOpen', true)
  const [diffStyle, setDiffStyle] = useStoredState<'unified' | 'split'>('diffStyle', 'unified')
  const viewer = useRef<CodeViewHandle<Meta, undefined>>(null)
  const [drafts, setDrafts, reloadDrafts] = useDrafts(changeSet?.key)
  const [panel, setPanel] = useState<PanelTab>()
  const [detailsHidden, setDetailsHidden] = useState(false)
  const [openDetails, setOpenDetails] = useState<Set<string>>(new Set())
  // Files opened or closed by hand, per content, in every strategy; otherwise a reviewed file is closed. Marking a file drops its choice.
  const [opened, setOpened] = useState(new Map<string, boolean>())
  const isOpen = useCallback((f: ReviewFile) => opened.get(`${f.path}:${f.blob}`) ?? !f.reviewed, [opened])
  const showFiles = (fs: ReviewFile[], open?: boolean) =>
    setOpened((m) => {
      const next = new Map(m)
      for (const f of fs) if (open === undefined) next.delete(`${f.path}:${f.blob}`)
      else next.set(`${f.path}:${f.blob}`, open)
      return next
    })

  const timeline = useMemo(() => changeSet && timelines(changeSet, { stack: [pulled, to], commits: commitPick.split('-') }), [changeSet, pulled, to, commitPick])
  const [inTimeline] = useFilesFor([timeline && { base: timeline.cs.base, head: timeline.cs.head }], changeSet, marks)
  const pairs = usePairs(changeSet)
  // Pairing lists keep the changed files the rows leave in.
  const kept = inTimeline?.map((f) => f.path).join('\n')
  const navData: NavData = useMemo(() => {
    if (!pairs || kept === undefined) return {}
    const paths = new Set(kept.split('\n'))
    return { pairs: { ...pairs, sources: pairs.sources.filter((p) => paths.has(p)), tests: pairs.tests.filter((p) => paths.has(p)) } }
  }, [pairs, kept])
  const strategies = useMemo(() => (changeSet ? strategiesFor(changeSet, navData) : []), [changeSet, navData])
  const strategy = strategies.find((s) => s.id === strategyId) ?? strategies[0] ?? { id: '', title: '', navigation: [], review: ['diff'] }
  const showOnly: ShowOnly = useMemo(() => ({ folders: folders ? folders.split(',') : [], query }), [folders, query])

  // A strategy's sequence navigators narrow what the rows leave; the tree then navigates within it.
  const { scope, details, placed, focus } = useMemo(() => {
    const ranges = parseRanges(rangeParam)
    const cs = timeline?.cs
    let scope: Scope | undefined = cs && { base: cs.base, head: cs.head }
    let focus: Focus | undefined
    const details = [...(timeline?.details ?? [])]
    const placed = [...(timeline?.rows ?? [])]
    for (const { navigator: id, placement = 'panel' } of strategy.navigation) {
      const navigator = NAVIGATORS[id]
      if (!cs || navigator.shape !== 'sequence') continue
      const items = navigator.items(cs, navData)
      if (!items.length) continue
      // A one-item list opens on the current file when it lists it, so strategies agree on what is in view.
      const listed = navigator.select === 'one' && current ? items.findIndex((item) => item.id === current) : -1
      const [from, to] = listed >= 0 ? [listed, listed] : (ranges[id] ?? navigator.initial(cs))
      const range: Range = [Math.min(from, items.length - 1), Math.min(to, items.length - 1)]
      const narrowed = navigator.narrow(cs, range, navData)
      scope = narrowed.scope
      focus = narrowed.focus ?? focus
      details.push(...narrowed.details)
      placed.push({ navigator, items, range, placement, from: cs })
    }
    return { scope, details, placed, focus }
  }, [timeline, strategy, rangeParam, navData, current])

  // The pull requests picked in a stack; the first is the one the address names.
  const stackRow = timeline?.rows.find((p) => p.navigator.id === 'stack')
  const pickedPRs = stackRow && changeSet?.stack?.slice(stackRow.range[0], stackRow.range[1] + 1)
  const title = pickedPRs ? `#${pickedPRs[0].number} ${pickedPRs[0].title}` : changeSet?.title
  useEffect(() => {
    if (title) document.title = `${title} · winnow-review`
  }, [title])

  // The file in view is shared by every strategy; a pairing list's first selection sets it when nothing has.
  useEffect(() => {
    if (focus?.selected && !current) setCurrent(focus.selected)
  }, [focus?.selected])

  const detailIds = details.map((d) => d.id).join()
  useEffect(() => setOpenDetails(new Set(timeline?.opening)), [detailIds])

  // Each sequence item's own scope, for the progress shown in its box.
  const itemNarrowed = useMemo(
    () => placed.flatMap((p) => p.items.map((_, i) => p.navigator.narrow(p.from, [i, i], navData))),
    [placed, navData],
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
    showFiles(marked)
    setMarks(marked, reviewed)
  }
  const filtered = showOnly.folders.length > 0 || showOnly.query !== ''
  const setRange = (id: string, range: Range) =>
    setRangeParam(Object.entries({ ...parseRanges(rangeParam), [id]: range }).map(([k, [a, b]]) => `${k}:${a}-${b}`).join(','))
  const pickPRs = (items: NavItem[], [i, j]: Range) => {
    history.replaceState(null, '', location.pathname.replace(/\/pull\/\d+/, `/pull/${items[i].id}`) + location.search)
    setPulled(items[i].id)
    setTo(j > i ? items[j].id : '')
    setCommitPick('')
  }
  const pickCommits = (items: NavItem[], [i, j]: Range) => {
    const id = (k: number) => items[k].id.slice(0, 7)
    setCommitPick(i === 0 && j === items.length - 1 ? '' : i === j ? id(i) : `${id(i)}-${id(j)}`)
  }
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
        if (p.navigator.id === 'stack') return pickPRs(p.items, r)
        if (p.navigator.id === 'commits') return pickCommits(p.items, r)
        setRange(p.navigator.id, r)
        if (p.navigator.select === 'one') setCurrent(p.items[r[0]].id)
      }}
      onToggleDetails={() => toggleDetails(p)}
    />
  )
  const onTimeline = placed.filter((p) => p.placement === 'timeline')
  const timelineName = onTimeline.map((p) => p.navigator.title.toLowerCase()).join(' and ')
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
        {onTimeline.length > 0 && (
          <button
            type="button"
            className="icon"
            aria-label={`${timelineOpen ? 'Collapse' : 'Expand'} ${timelineName}`}
            title={`${timelineOpen ? 'Collapse' : 'Expand'} ${timelineName}`}
            aria-expanded={timelineOpen}
            onClick={() => setTimelineOpen(!timelineOpen)}
          >
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
              <rect x="1.5" y="2.5" width="13" height="11" rx="2" />
              <path d="M1.5 6.5h13" />
            </svg>
          </button>
        )}
        <strong>winnow-review</strong>
        <Truncate text={title!} className="title muted">
          {changeSet.pullRequest?.url ? (
            <a href={pickedPRs?.[0].url ?? changeSet.pullRequest.url} target="_blank" rel="noreferrer" title="Open on GitHub">
              {title} ↗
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
      {timelineOpen && onTimeline.map(sequence)}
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
              isOpen={isOpen}
              onShow={(f, open) => showFiles([f], open)}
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
          prs={pickedPRs?.map((p) => p.number)}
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
