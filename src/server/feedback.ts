import { inDiff, lineMap } from '../core/anchor.js'
import type { ChangeSet } from '../core/changeset.js'
import type { Anchor, Draft, Placement, Thread, Verdict } from '../core/feedback.js'
import type { ReviewComment, ReviewHost } from '../plugin.js'
import type { Repo } from './git.js'

/** Lines of `anchor` in the PR's own diff, where GitHub accepts them; undefined when they no longer exist there. */
export async function place(repo: Repo, cs: ChangeSet, anchor: Anchor): Promise<Placement | undefined> {
  const target = anchor.side === 'additions' ? cs.head : cs.base
  let { start, end } = anchor
  if (anchor.rev !== target) {
    const map = lineMap(await repo.diff(anchor.rev, target, anchor.path))
    const [s, e] = [map(start), map(end)]
    if (s === undefined || e === undefined) return undefined
    ;[start, end] = [s, e]
  }
  const pr = await repo.diff(cs.base, cs.head, anchor.path)
  return inDiff(pr, anchor.side, start) && inDiff(pr, anchor.side, end) ? { start, end } : undefined
}

/** Threads re-counted for a view of base..head, such as one commit; threads whose lines are gone there are left out. */
export async function threadsIn(repo: Repo, cs: ChangeSet, threads: Thread[], base: string, head: string): Promise<Thread[]> {
  const maps = new Map<string, Promise<(line: number) => number | undefined>>()
  const mapped = await Promise.all(
    threads
      .filter((t) => !t.outdated)
      .map(async (t) => {
        const [from, to] = t.side === 'additions' ? [cs.head, head] : [cs.base, base]
        if (from === to) return t
        const key = `${t.path}:${from}:${to}`
        if (!maps.has(key)) maps.set(key, repo.diff(from, to, t.path).then(lineMap))
        const map = await maps.get(key)!
        const [start, end] = [map(t.start), map(t.end)]
        return start === undefined || end === undefined ? undefined : { ...t, start, end }
      }),
  )
  return mapped.filter((t) => t !== undefined)
}

export class Unplaced extends Error {
  constructor(readonly ids: string[]) {
    super('Some comments no longer exist at the PR head')
  }
}

/** Sends open comments as one review; agent instructions are never posted. Returns the ids it submitted. */
export async function submit(repo: Repo, cs: ChangeSet, host: ReviewHost, drafts: Draft[], verdict: Verdict, summary: string) {
  const open = drafts.filter((d) => d.kind === 'comment' && d.state === 'open')
  const placed = await Promise.all(open.map(async (d) => ({ d, at: d.anchor && (await place(repo, cs, d.anchor)) })))
  const unplaced = placed.filter(({ d, at }) => d.anchor && !at).map(({ d }) => d.id)
  if (unplaced.length) throw new Unplaced(unplaced)

  const comments: ReviewComment[] = placed.flatMap(({ d, at }) => (at && d.anchor ? [{ path: d.anchor.path, side: d.anchor.side, ...at, body: d.body }] : []))
  const general = open.filter((d) => !d.anchor).map((d) => d.body)
  const body = [summary, ...general].filter(Boolean).join('\n\n')
  const { url } = await host.submit(cs.pullRequest!, repo, { commit: cs.head, body, verdict, comments })
  return { url, ids: open.map((d) => d.id) }
}
