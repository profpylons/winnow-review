// DraftForm is adapted from pierrecomputer/pierre apps/diffshub DraftAnnotation.tsx (Apache-2.0, see NOTICE).

import { useEffect, useState } from 'react'
import type { Anchor, Draft, DraftKind, Post, Thread } from '../../core/feedback'
import { EmojiTextarea } from '../parts/EmojiTextarea'
import { render } from '../session'

export const KIND_LABEL: Record<DraftKind, string> = { comment: 'Comment', agent: 'Agent instruction', suggestion: 'Suggestion' }

export const lines = (a: Anchor) => (a.end > a.start ? `lines ${a.start}–${a.end}` : `line ${a.start}`)

interface FormProps {
  anchor?: Anchor
  draft?: Draft
  notice?: string
  onCancel(): void
  onKind?(kind: DraftKind): void
  onSave(kind: DraftKind, body: string): void
}

export function DraftForm({ anchor, draft, notice, onCancel, onKind, onSave }: FormProps) {
  const [kind, setKind] = useState<DraftKind>(draft?.kind ?? 'comment')
  const [body, setBody] = useState(draft?.body ?? '')
  // A suggestion's note is optional: the edit is the content.
  const ready = kind === 'suggestion' || !!body.trim()
  const save = () => ready && onSave(kind, body.trim())
  const kinds: DraftKind[] = anchor?.side === 'additions' ? ['comment', 'agent', 'suggestion'] : ['comment', 'agent']

  return (
    <form
      className="card form"
      onSubmit={(e) => {
        e.preventDefault()
        save()
      }}
    >
      <div className="card-head segmented-row" role="group" aria-label="Kind of feedback">
        {kinds.map((option) => (
          <button key={option} type="button" aria-pressed={kind === option} onClick={() => (setKind(option), onKind?.(option))}>
            {KIND_LABEL[option]}
          </button>
        ))}
        {anchor && <span className="muted push">{lines(anchor)}</span>}
      </div>
      <label>
        <span className="visually-hidden">{KIND_LABEL[kind]}</span>
        <EmojiTextarea
          autoFocus
          rows={3}
          value={body}
          placeholder={kind === 'agent' ? 'What should an AI agent change here? Not posted: copy it to your AI session from Conversation.' : kind === 'suggestion' ? 'Edit the code above; a note is optional' : 'Leave a comment'}
          onValue={setBody}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onCancel()
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save()
          }}
        />
      </label>
      {notice && <p className="notice">{notice}</p>}
      <div className="actions">
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="primary" disabled={!ready} title={ready ? undefined : `Write the ${KIND_LABEL[kind].toLowerCase()} first`}>
          {draft ? 'Save' : 'Add to review'}
        </button>
      </div>
    </form>
  )
}

export function SuggestionDiff({ draft }: { draft: Draft }) {
  return (
    <pre className="suggestion" aria-label="Suggested change">
      {draft.original?.map((line, index) => (
        <div key={`-${index}`} className="del">
          {line || ' '}
        </div>
      ))}
      {draft.replacement?.map((line, index) => (
        <div key={`+${index}`} className="add">
          {line || ' '}
        </div>
      ))}
    </pre>
  )
}

export function DraftCard({ draft, onEdit, onDelete }: { draft: Draft; onEdit(): void; onDelete(): void }) {
  return (
    <div className={`card draft ${draft.kind}`}>
      <div className="card-head">
        <span className="tag">{KIND_LABEL[draft.kind]} · draft</span>
        <span className="push" />
        <button type="button" onClick={onEdit}>
          Edit
        </button>
        <button type="button" onClick={onDelete}>
          Delete
        </button>
      </div>
      <DraftBody draft={draft} />
      {draft.kind === 'suggestion' && <SuggestionDiff draft={draft} />}
    </div>
  )
}

/** A draft's text, as GitHub will show it once posted. Agent instructions are never posted, so never sent to render. */
export function DraftBody({ draft }: { draft: Draft }) {
  const [rendered, setRendered] = useState<{ text: string; html: string }>()
  useEffect(() => {
    if (draft.kind === 'agent' || !draft.body) return
    let current = true
    void render(draft.body).then((html) => current && html && setRendered({ text: draft.body, html }))
    return () => void (current = false)
  }, [draft.kind, draft.body])
  if (!draft.body) return null
  if (rendered?.text === draft.body) return <div className="card-body post-body" dangerouslySetInnerHTML={{ __html: rendered.html }} />
  return <p className="card-body">{draft.body}</p>
}

export function PostView({ post, showPr }: { post: Post; showPr?: boolean }) {
  return (
    <article className="post">
      <div className="post-head">
        <strong>{post.author}</strong>
        {showPr && post.pr && <span className="tag">#{post.pr}</span>}
        {post.label && <span className="tag">{post.label}</span>}
        <a className="muted" href={post.url} target="_blank" rel="noreferrer">
          {new Date(post.date).toLocaleString()}
        </a>
      </div>
      {/* body_html is GitHub's own rendering, sanitised by GitHub. */}
      <div className="post-body" dangerouslySetInnerHTML={{ __html: post.html }} />
    </article>
  )
}

export function ThreadCard({ thread, showPr }: { thread: Thread; showPr?: boolean }) {
  return (
    <div className="card thread">
      {thread.posts.map((p, i) => (
        <PostView key={p.id} post={{ ...p, pr: i === 0 ? thread.pr : undefined }} showPr={showPr} />
      ))}
    </div>
  )
}
