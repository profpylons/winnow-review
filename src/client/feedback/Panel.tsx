import { useEffect, useState } from 'react'
import { agentPrompt } from '../../core/agent'
import type { Draft, Placement, Post, Thread, Verdict } from '../../core/feedback'
import { api, get, type Loaded } from '../session'
import { EmojiTextarea } from '../parts/EmojiTextarea'
import { DraftBody, KIND_LABEL, lines, PostView, SuggestionDiff } from './Cards'

export type PanelTab = 'comments' | 'review'

interface Props {
  changeSet: Loaded
  prs?: number[] // in a stack, the pull requests picked; the first gets the review's message and verdict
  tab: PanelTab
  onTab(tab: PanelTab): void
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

export function FeedbackPanel({ changeSet, prs, tab: chosen, onTab, drafts, onDrafts, onSubmitted, onClose }: Props) {
  const pr = changeSet.canSubmit
  const tab = pr ? chosen : 'review'
  const [conversation, setConversation] = useState<{ posts: Post[]; outdated: Thread[] }>()
  const [placements, setPlacements] = useState<Record<string, Placement | null>>({})
  const [general, setGeneral] = useState('')
  const [chosenVerdict, setVerdict] = useState<Verdict>('comment')
  const [submitting, setSubmitting] = useState(false)
  const [status, setStatus] = useState<{ text: string; urls?: string[] }>()

  const stacked = !!changeSet.stack
  const opened = prs?.[0] ?? changeSet.pullRequest?.number
  const own = (changeSet.stack?.find((p) => p.number === opened) ?? changeSet.pullRequest)?.own
  const verdict = own ? 'comment' : chosenVerdict
  const picked = (pr?: number) => !prs || prs.includes(pr!)
  const open = drafts.filter((d) => d.state === 'open')
  const toPost = pr ? open.filter((d) => d.kind !== 'agent') : []
  const onLines = toPost.filter((d) => d.anchor)
  const suggestions = open.filter((d) => d.kind === 'suggestion')
  // On a pull request, general comments are the review's message, edited in one box.
  const messageDrafts = toPost.filter((d) => !d.anchor)
  const message = messageDrafts.map((d) => d.body).join('\n\n')
  const listed = open.filter((d) => !messageDrafts.includes(d))
  const forAgent = pr ? open.filter((d) => d.kind === 'agent') : open
  const unplaced = toPost.filter((d) => d.anchor && placements[d.id] === null)
  const draftKey = open.map((d) => `${d.id}:${d.anchor?.start}`).join()
  const reviews = new Set(toPost.flatMap((d) => (d.anchor ? (placements[d.id] ? [placements[d.id]!.pr] : []) : [opened!])))
  if (message.trim() || verdict !== 'comment') reviews.add(opened!)

  useEffect(() => {
    if (pr) get<Record<string, Placement | null>>('/api/placements').then(setPlacements)
  }, [pr, draftKey])
  useEffect(() => {
    if (tab === 'comments' && !conversation) get<{ posts: Post[]; outdated: Thread[] }>('/api/conversation').then(setConversation)
  }, [pr, tab, conversation])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const blocked = submitting
    ? 'Sending your review…'
    : unplaced.length
      ? 'Resolve the flagged comments first'
      : !toPost.length && verdict === 'comment'
        ? 'Nothing to submit yet: draft a comment or write a review message'
        : undefined

  const replace = (d: Draft) => onDrafts(drafts.map((x) => (x.id === d.id ? d : x)))
  const remove = (id: string) => onDrafts(drafts.filter((x) => x.id !== id))
  const setMessage = (text: string) =>
    onDrafts([
      ...drafts.filter((d) => !messageDrafts.includes(d)),
      ...(text ? [{ id: messageDrafts[0]?.id ?? crypto.randomUUID(), kind: 'comment' as const, body: text, state: 'open' as const }] : []),
    ])
  const addGeneral = () => {
    if (!general.trim()) return
    onDrafts([...drafts, { id: crypto.randomUUID(), kind: 'agent', body: general.trim(), state: 'open' }])
    setGeneral('')
  }
  const copy = async () => {
    await navigator.clipboard.writeText(agentPrompt(changeSet.title, changeSet.head, forAgent))
    setStatus({ text: `Copied ${forAgent.length} to the clipboard as a prompt: paste it into your AI coding session.` })
  }
  const copyPatch = async () => {
    const { patch, skipped } = await get<{ patch: string; skipped: string[] }>('/api/suggestions.patch')
    await navigator.clipboard.writeText(patch)
    const applied = suggestions.length - skipped.length
    setStatus({ text: `Copied a patch of ${applied} suggestion${applied === 1 ? '' : 's'}${skipped.length ? `; ${skipped.length} left out, their lines have changed` : ''}` })
  }
  const submit = async () => {
    setStatus({ text: 'Submitting…' })
    setSubmitting(true)
    const res = await fetch(api('/api/submit'), { method: 'POST', body: JSON.stringify({ verdict }) }).finally(() => setSubmitting(false))
    if (res.ok) {
      const { urls } = await res.json()
      setStatus({ text: urls.length === 1 ? 'Review submitted' : `${urls.length} reviews submitted`, urls })
      setConversation(undefined)
      onSubmitted()
    } else if (res.status === 409) {
      setPlacements(await get('/api/placements'))
      setStatus({ text: `Some comments can no longer be placed in ${stacked ? 'any pull request' : 'the PR'}. Resolve the flagged ones first.` })
    } else setStatus({ text: await res.text() })
  }

  return (
    <aside className="feedback-panel" aria-label="Conversation">
      <div className="panel-tabs">
        <div role="tablist">
          {pr && (
            <button type="button" role="tab" aria-selected={tab === 'comments'} onClick={() => onTab('comments')}>
              PR comments
            </button>
          )}
          <button type="button" role="tab" aria-selected={tab === 'review'} onClick={() => onTab('review')}>
            {pr ? 'Your review' : 'Notes'} · {open.length}
          </button>
        </div>
        <button type="button" className="icon push" aria-label="Close conversation panel" onClick={onClose}>
          ✕
        </button>
      </div>

      <div className="panel-body" role="tabpanel">
        {tab === 'comments' &&
          (conversation ? (
            <>
              {conversation.posts.filter((p) => picked(p.pr)).map((p) => (
                <PostView key={`${p.pr}:${p.id}`} post={p} showPr={stacked} />
              ))}
              {conversation.outdated.filter((t) => picked(t.pr)).map((t) => (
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
            <p className="muted">Loading comments…</p>
          ))}

        {tab === 'review' && (
          <>
            {listed.length === 0 && <p className="muted">Nothing yet. Use the + beside a line number to add feedback.</p>}
            {listed.map((d) => {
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
                  <DraftBody draft={d} />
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
            {!pr && (
              <>
                <label className="stack">
                  <span>General note</span>
                  <textarea rows={2} value={general} onChange={(e) => setGeneral(e.currentTarget.value)} />
                </label>
                <button type="button" disabled={!general.trim()} title={general.trim() ? undefined : 'Write a note first'} onClick={addGeneral}>
                  Add to notes
                </button>
              </>
            )}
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
              <span>Review message</span>
              <EmojiTextarea rows={3} value={message} placeholder="Sent with your verdict, at the top of your review" onValue={setMessage} />
            </label>
            <fieldset className="verdict">
              <legend className="visually-hidden">Verdict</legend>
              {VERDICTS.map(([v, label]) => {
                const refused = own && v !== 'comment' ? `GitHub doesn't let you ${label.toLowerCase()}${v === 'approve' ? '' : ' on'} your own pull request` : undefined
                return (
                  <label key={v} title={refused}>
                    <input type="radio" name="verdict" title={refused} disabled={!!refused} checked={verdict === v} onChange={() => setVerdict(v)} /> {label}
                  </label>
                )
              })}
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
          <button
            type="button"
            disabled={!forAgent.length}
            title={forAgent.length ? 'Agent instructions, with file and line references, as a prompt to paste into your AI coding session' : pr ? 'No agent instructions to copy yet' : 'No notes to copy yet'}
            onClick={() => void copy()}
          >
            Copy AI prompt to clipboard ({forAgent.length})
          </button>
          {!pr && suggestions.length > 0 && (
            <button type="button" onClick={() => void copyPatch()}>
              Copy patch of {suggestions.length}
            </button>
          )}
          {pr && (
            <button type="submit" className="primary" disabled={!!blocked} title={blocked}>
              {reviews.size > 1 ? `Submit ${reviews.size} reviews` : `Submit review · ${onLines.length} to #${[...reviews][0] ?? opened}`}
            </button>
          )}
        </div>
      </form>
    </aside>
  )
}
