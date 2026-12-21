import { useEffect, useState } from 'react'
import { agentPrompt } from '../../core/agent'
import type { Draft, Placement, Post, Thread, Verdict } from '../../core/feedback'
import { api, get, type Loaded } from '../session'
import { KIND_LABEL, lines, PostView, SuggestionDiff } from './Cards'

interface Props {
  changeSet: Loaded
  drafts: Draft[]
  onDrafts(next: Draft[]): void
  onSubmitted(): void
  onClose(): void
}

const VERDICTS: [Verdict, string][] = [
  ['comment', 'Comment'],
  ['approve', 'Approve'],
  ['request-changes', 'Request changes'],
]

export function FeedbackPanel({ changeSet, drafts, onDrafts, onSubmitted, onClose }: Props) {
  const pr = changeSet.canSubmit
  const [tab, setTab] = useState<'conversation' | 'batch'>('batch')
  const [conversation, setConversation] = useState<{ posts: Post[]; outdated: Thread[] }>()
  const [placements, setPlacements] = useState<Record<string, Placement | null>>({})
  const [general, setGeneral] = useState('')
  const [summary, setSummary] = useState('')
  const [verdict, setVerdict] = useState<Verdict>('comment')
  const [status, setStatus] = useState<{ text: string; urls?: string[] }>()

  const stacked = !!changeSet.stack
  const opened = changeSet.pullRequest?.number
  const open = drafts.filter((d) => d.state === 'open')
  const toPost = pr ? open.filter((d) => d.kind !== 'agent') : []
  const suggestions = open.filter((d) => d.kind === 'suggestion')
  const forAgent = pr ? open.filter((d) => d.kind === 'agent') : open
  const unplaced = toPost.filter((d) => d.anchor && placements[d.id] === null)
  const draftKey = open.map((d) => `${d.id}:${d.anchor?.start}`).join()
  const reviews = new Set(toPost.flatMap((d) => (d.anchor ? (placements[d.id] ? [placements[d.id]!.pr] : []) : [opened!])))
  if (summary.trim() || verdict !== 'comment') reviews.add(opened!)

  useEffect(() => {
    if (pr) get<Record<string, Placement | null>>('/api/placements').then(setPlacements)
  }, [pr, draftKey])
  useEffect(() => {
    if (pr && tab === 'conversation' && !conversation) get<{ posts: Post[]; outdated: Thread[] }>('/api/conversation').then(setConversation)
  }, [pr, tab, conversation])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const replace = (d: Draft) => onDrafts(drafts.map((x) => (x.id === d.id ? d : x)))
  const remove = (id: string) => onDrafts(drafts.filter((x) => x.id !== id))
  const addGeneral = () => {
    if (!general.trim()) return
    onDrafts([...drafts, { id: crypto.randomUUID(), kind: pr ? 'comment' : 'agent', body: general.trim(), state: 'open' }])
    setGeneral('')
  }
  const copy = async () => {
    await navigator.clipboard.writeText(agentPrompt(changeSet.title, changeSet.head, forAgent))
    setStatus({ text: `Copied ${forAgent.length} for an AI agent` })
  }
  const copyPatch = async () => {
    const { patch, skipped } = await get<{ patch: string; skipped: string[] }>('/api/suggestions.patch')
    await navigator.clipboard.writeText(patch)
    const applied = suggestions.length - skipped.length
    setStatus({ text: `Copied a patch of ${applied} suggestion${applied === 1 ? '' : 's'}${skipped.length ? `; ${skipped.length} left out, their lines have changed` : ''}` })
  }
  const submit = async () => {
    setStatus({ text: 'Submitting…' })
    const res = await fetch(api('/api/submit'), { method: 'POST', body: JSON.stringify({ verdict, body: summary }) })
    if (res.ok) {
      const { urls } = await res.json()
      setSummary('')
      setStatus({ text: urls.length === 1 ? 'Review submitted' : `${urls.length} reviews submitted`, urls })
      setConversation(undefined)
      onSubmitted()
    } else if (res.status === 409) {
      setPlacements(await get('/api/placements'))
      setStatus({ text: `Some comments can no longer be placed in ${stacked ? 'any pull request' : 'the PR'}. Resolve the flagged ones first.` })
    } else setStatus({ text: await res.text() })
  }

  return (
    <aside className="feedback-panel" aria-label="Feedback">
      <div className="panel-tabs">
        {pr && (
          <button type="button" aria-pressed={tab === 'conversation'} onClick={() => setTab('conversation')}>
            Conversation
          </button>
        )}
        <button type="button" aria-pressed={tab === 'batch'} onClick={() => setTab('batch')}>
          {pr ? 'Batch' : 'Notes'} · {open.length}
        </button>
        <button type="button" className="icon push" aria-label="Close feedback panel" onClick={onClose}>
          ✕
        </button>
      </div>

      <div className="panel-body">
        {tab === 'conversation' &&
          (conversation ? (
            <>
              {conversation.posts.map((p) => (
                <PostView key={`${p.pr}:${p.id}`} post={p} showPr={stacked} />
              ))}
              {conversation.outdated.map((t) => (
                <div key={t.id} className="card thread">
                  <span className="tag">
                    Outdated · {t.path}:{t.end}
                  </span>
                  {t.posts.map((p) => (
                    <PostView key={p.id} post={p} />
                  ))}
                </div>
              ))}
            </>
          ) : (
            <p className="muted">Loading conversation…</p>
          ))}

        {tab === 'batch' && (
          <>
            {open.length === 0 && <p className="muted">Nothing yet. Use the + beside a line number to add feedback.</p>}
            {open.map((d) => {
              const at = placements[d.id]
              const flagged = pr && d.kind !== 'agent' && d.anchor && at === null
              const posted = pr && d.kind !== 'agent'
              return (
                <div key={d.id} className={`card batch-item ${flagged ? 'flagged' : ''}`}>
                  <span className="tag">
                    {pr ? `${KIND_LABEL[d.kind]} · ${posted ? 'to GitHub' : 'not posted'}` : 'Note'}
                    {flagged && ` · can't be placed in ${stacked ? 'any pull request' : 'the PR'}`}
                  </span>
                  {d.anchor && (
                    <span className="code muted">
                      {d.anchor.path} {lines(d.anchor)}
                      {at && stacked && ` → #${at.pr} line ${at.end}`}
                      {at && !stacked && (at.start !== d.anchor.start || at.end !== d.anchor.end) && ` → line ${at.end} at PR head`}
                    </span>
                  )}
                  {d.body && <p className="card-body">{d.body}</p>}
                  {d.kind === 'suggestion' && <SuggestionDiff draft={d} />}
                  <div className="actions">
                    {flagged && d.kind === 'comment' && (
                      <button type="button" onClick={() => replace({ ...d, anchor: undefined, body: `${d.anchor!.path} ${lines(d.anchor!)}: ${d.body}` })}>
                        Post as general comment
                      </button>
                    )}
                    <button type="button" onClick={() => remove(d.id)}>
                      {flagged ? 'Discard' : 'Delete'}
                    </button>
                  </div>
                </div>
              )
            })}
            <label className="stack">
              <span>{pr ? 'General comment' : 'General note'}</span>
              <textarea rows={2} value={general} onChange={(e) => setGeneral(e.currentTarget.value)} />
            </label>
            <button type="button" disabled={!general.trim()} onClick={addGeneral}>
              Add to {pr ? 'batch' : 'notes'}
            </button>
          </>
        )}
      </div>

      <form
        className="panel-foot"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        {pr && (
          <>
            <label className="stack">
              <span>Summary</span>
              <textarea rows={2} value={summary} onChange={(e) => setSummary(e.currentTarget.value)} />
            </label>
            <fieldset className="verdict">
              <legend className="visually-hidden">Verdict</legend>
              {VERDICTS.map(([v, label]) => (
                <label key={v}>
                  <input type="radio" name="verdict" checked={verdict === v} onChange={() => setVerdict(v)} /> {label}
                </label>
              ))}
            </fieldset>
          </>
        )}
        {status && (
          <p role="status" className="muted">
            {status.text}
            {status.urls?.map((url) => (
              <span key={url}>
                {' '}
                <a href={url} target="_blank" rel="noreferrer">
                  {status.urls!.length === 1 ? 'Open on GitHub' : (/\/pull\/(\d+)/.exec(url)?.[0].replace('/pull/', '#') ?? 'Open')}
                </a>
              </span>
            ))}
          </p>
        )}
        <div className="actions">
          <button type="button" disabled={!forAgent.length} onClick={() => void copy()}>
            Copy {forAgent.length} for AI agent
          </button>
          {!pr && suggestions.length > 0 && (
            <button type="button" onClick={() => void copyPatch()}>
              Copy patch of {suggestions.length}
            </button>
          )}
          {pr && (
            <button type="submit" className="primary" disabled={unplaced.length > 0 || (!toPost.length && !summary.trim())}>
              {reviews.size > 1 ? `Submit ${reviews.size} reviews` : `Submit review · ${toPost.length} to #${[...reviews][0] ?? opened}`}
            </button>
          )}
        </div>
      </form>
    </aside>
  )
}
