import { WORKTREE } from './changeset.js'
import type { Draft } from './feedback.js'

/** A prompt an AI coding agent can act on. Lines count in the reviewed head unless another revision is named. */
export function agentPrompt(title: string, head: string, drafts: Draft[]): string {
  const items = drafts.map((d, i) => {
    const a = d.anchor
    const lines = a && (a.end > a.start ? `${a.start}-${a.end}` : `${a.start}`)
    const where = a ? `${a.path}:${lines}${a.side === 'deletions' ? ' (removed lines)' : ''}${a.rev !== head && a.rev !== WORKTREE ? ` at ${a.rev.slice(0, 7)}` : ''}` : 'General'
    const quote = d.lineText ? `\n   > ${d.lineText.trim()}` : ''
    return `${i + 1}. ${where}${quote}\n   ${d.body.replace(/\n/g, '\n   ')}`
  })
  return `Review notes for ${title}. Address each one:\n\n${items.join('\n\n')}\n`
}
