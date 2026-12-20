// DraftForm is adapted from pierrecomputer/pierre apps/diffshub DraftAnnotation.tsx (Apache-2.0, see NOTICE).

import { useEffect, useRef, useState } from 'react'
import type { Anchor, Draft, DraftKind, Post, Thread } from '../../core/feedback'

export const KIND_LABEL: Record<DraftKind, string> = { comment: 'Comment', agent: 'Agent instruction' }

export const lines = (a: Anchor) => (a.end > a.start ? `lines ${a.start}–${a.end}` : `line ${a.start}`)

interface FormProps {
  anchor?: Anchor
  draft?: Draft
  onCancel(): void
  onSave(kind: DraftKind, body: string): void
}

export function DraftForm({ anchor, draft, onCancel, onSave }: FormProps) {
  const [kind, setKind] = useState<DraftKind>(draft?.kind ?? 'comment')
  const [body, setBody] = useState(draft?.body ?? '')
  const textarea = useRef<HTMLTextAreaElement>(null)
  useEffect(() => textarea.current?.focus({ preventScroll: true }), [])
  const save = () => body.trim() && onSave(kind, body.trim())

  return (
    <form
      className="card form"
      onSubmit={(e) => {
        e.preventDefault()
        save()
      }}
    >
      <div className="card-head segmented-row" role="group" aria-label="Kind of feedback">
        {(['comment', 'agent'] as const).map((k) => (
          <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}>
            {KIND_LABEL[k]}
          </button>
        ))}
        {anchor && <span className="muted push">{lines(anchor)}</span>}
      </div>
      <label>
        <span className="visually-hidden">{KIND_LABEL[kind]}</span>
        <textarea
          ref={textarea}
          rows={3}
          value={body}
          placeholder={kind === 'agent' ? 'What should an agent change here?' : 'Leave a comment'}
          onChange={(e) => setBody(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onCancel()
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save()
          }}
        />
      </label>
      <div className="actions">
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="primary" disabled={!body.trim()}>
          {draft ? 'Save' : 'Add to batch'}
        </button>
      </div>
    </form>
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
      <p className="card-body">{draft.body}</p>
    </div>
  )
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
