import { inDiff, lineMap } from '../core/anchor.js'
import type { ChangeSet } from '../core/changeset.js'
import type { Anchor, Draft, Placement, Thread, Verdict } from '../core/feedback.js'
import { suggestionBody } from '../core/suggestion.js'
import type { ReviewComment, ReviewHost } from '../plugin.js'
import type { Repo } from './git.js'

interface Range {
  number: number
  base: string
  head: string
}

/** The pull requests of a change set, bottom first: its stack, or the single pull request. */
export const pullRequests = (cs: ChangeSet): Range[] => cs.stack ?? (cs.pullRequest ? [{ number: cs.pullRequest.number, base: cs.base, head: cs.head }] : [])

/** Line mapping between revisions for one file, sharing diffs within a request. */
function mapper(repo: Repo, path: string) {
  const diffs = new Map<string, Promise<string>>()
  const diff = (from: string, to: string) => {
    const key = `${from}..${to}`
    if (!diffs.has(key)) diffs.set(key, repo.diff(from, to, path))
    return diffs.get(key)!
  }
  return {
    diff,
    async map(from: string, to: string, lines: [number, number]): Promise<[number, number] | undefined> {
      if (from === to) return lines
      const map = lineMap(await diff(from, to))
      const [s, e] = [map(lines[0]), map(lines[1])]
      return s === undefined || e === undefined ? undefined : [s, e]
    },
  }
}

async function commitsOf(repo: Repo, pr: Range): Promise<Set<string>> {
  return new Set((await repo.git('rev-list', `${pr.base}..${pr.head}`)).split('\n').filter(Boolean))
}

/**
 * Where a comment goes: the pull request that introduced its line (added lines) or removed it (removed lines),
 * and its lines in that pull request's own diff. Undefined when no pull request's diff holds the line.
 */
export async function place(repo: Repo, cs: ChangeSet, anchor: Anchor): Promise<Placement | undefined> {
  const prs = pullRequests(cs)
  const m = mapper(repo, anchor.path)
  const lines: [number, number] = [anchor.start, anchor.end]
  const contains = await Promise.all(prs.map((pr) => commitsOf(repo, pr)))
  const accept = async (k: number, at: [number, number]): Promise<Placement | undefined> => {
    const diff = await m.diff(prs[k].base, prs[k].head)
    // A range reaching into an earlier pull request's lines narrows to its last line.
    const [start, end] = inDiff(diff, anchor.side, at[0]) ? at : [at[1], at[1]]
    return inDiff(diff, anchor.side, end) ? { pr: prs[k].number, start, end } : undefined
  }

  if (anchor.side === 'additions') {
    const k = prs.findIndex((pr, i) => anchor.rev === pr.head || contains[i].has(anchor.rev))
    if (k < 0) return undefined
    let at = await m.map(anchor.rev, prs[k].head, lines)
    if (!at) return undefined
    // Walk back until a pull request's base lacks the line: that pull request added it.
    for (let j = k; j >= 0; j--) {
      const before = await m.map(prs[j].head, prs[j].base, at)
      if (!before) return accept(j, at)
      if (j === 0) break
      const previous = await m.map(prs[j].base, prs[j - 1].head, before)
      if (!previous) break
      at = previous
    }
    return accept(k, (await m.map(anchor.rev, prs[k].head, lines))!)
  }

  const k = prs.findIndex((pr, i) => anchor.rev === pr.base || (contains[i].has(anchor.rev) && anchor.rev !== pr.head))
  if (k < 0) return undefined
  let at = await m.map(anchor.rev, prs[k].base, lines)
  if (!at) return undefined
  // Walk forward until a pull request's diff drops the line: that pull request removed it.
  for (let j = k; j < prs.length; j++) {
    const after = await m.map(prs[j].base, prs[j].head, at)
    if (!after) return accept(j, at)
    if (j + 1 === prs.length) break
    const next = await m.map(prs[j].head, prs[j + 1].base, after)
    if (!next) break
    at = next
  }
  return undefined
}

const sameLines = (text: string, [start, end]: [number, number], lines: string[]) => JSON.stringify(text.split('\n').slice(start - 1, end)) === JSON.stringify(lines)

/** Where a draft goes; a suggestion only where its lines still read as when it was written. */
export async function placeDraft(repo: Repo, cs: ChangeSet, draft: Draft): Promise<Placement | undefined> {
  const at = draft.anchor && (await place(repo, cs, draft.anchor))
  if (!at || draft.kind !== 'suggestion') return at
  const head = pullRequests(cs).find((pr) => pr.number === at.pr)!.head
  return sameLines(await repo.read(head, draft.anchor!.path), [at.start, at.end], draft.original!) ? at : undefined
}

/** A patch applying open suggestions to the review's head, for `git apply`; those whose lines changed since are skipped. */
export async function suggestionsPatch(repo: Repo, cs: ChangeSet, drafts: Draft[]) {
  const open = drafts.filter((draft) => draft.kind === 'suggestion' && draft.state === 'open' && draft.anchor)
  const present = new Set(await repo.files(cs.head))
  const skipped = open.filter((draft) => !present.has(draft.anchor!.path)).map((draft) => draft.id)
  let patch = ''
  for (const path of new Set(open.map((draft) => draft.anchor!.path).filter((path) => present.has(path)))) {
    const before = await repo.read(cs.head, path)
    const lineMapper = mapper(repo, path)
    const edits: { draft: Draft; at: [number, number] }[] = []
    for (const draft of open.filter((draft) => draft.anchor!.path === path)) {
      const at = await lineMapper.map(draft.anchor!.rev, cs.head, [draft.anchor!.start, draft.anchor!.end])
      if (at && sameLines(before, at, draft.original!)) edits.push({ draft, at })
      else skipped.push(draft.id)
    }
    // Bottom first, so earlier line numbers stay put; one overlapping the edit below it is skipped.
    const lines = before.split('\n')
    let floor = Infinity
    for (const { draft, at } of edits.sort((lower, upper) => upper.at[0] - lower.at[0])) {
      if (at[1] >= floor) skipped.push(draft.id)
      else (lines.splice(at[0] - 1, at[1] - at[0] + 1, ...draft.replacement!), (floor = at[0]))
    }
    patch += await repo.patch(path, before, lines.join('\n'))
  }
  return { patch, skipped }
}

/** Threads re-counted for a view of base..head, such as one commit; threads whose lines are gone there are left out. */
export async function threadsIn(repo: Repo, cs: ChangeSet, threads: Thread[], base: string, head: string): Promise<Thread[]> {
  const prs = pullRequests(cs)
  const mappers = new Map<string, ReturnType<typeof mapper>>()
  const mapped = await Promise.all(
    threads
      .filter((t) => !t.outdated)
      .map(async (t) => {
        const pr = prs.find((p) => p.number === t.pr) ?? prs.at(-1)!
        const [from, to] = t.side === 'additions' ? [pr.head, head] : [pr.base, base]
        if (!mappers.has(t.path)) mappers.set(t.path, mapper(repo, t.path))
        const at = await mappers.get(t.path)!.map(from, to, [t.start, t.end])
        return at && { ...t, start: at[0], end: at[1] }
      }),
  )
  return mapped.filter((t) => t !== undefined)
}

export class Unplaced extends Error {
  constructor(readonly ids: string[]) {
    super('Some comments no longer exist in any pull request, or their suggested lines have changed')
  }
}

/**
 * Sends open comments as one review per pull request they land on; the summary, general comments and verdict go to
 * the pull request that was opened; suggestions go as GitHub suggestions. Agent instructions are never posted. Returns each submitted draft's review url.
 */
export async function submit(repo: Repo, cs: ChangeSet, host: ReviewHost, drafts: Draft[], verdict: Verdict, summary: string) {
  const open = drafts.filter((d) => d.kind !== 'agent' && d.state === 'open')
  const placed = await Promise.all(open.map(async (d) => ({ d, at: await placeDraft(repo, cs, d) })))
  const unplaced = placed.filter(({ d, at }) => d.anchor && !at).map(({ d }) => d.id)
  if (unplaced.length) throw new Unplaced(unplaced)

  const opened = cs.pullRequest!.number
  const body = [summary, ...open.filter((d) => !d.anchor).map((d) => d.body)].filter(Boolean).join('\n\n')
  const urls: Record<string, string> = {}
  for (const pr of pullRequests(cs)) {
    const comments: ReviewComment[] = placed.flatMap(({ d, at }) =>
      at?.pr === pr.number && d.anchor
        ? [{ path: d.anchor.path, side: d.anchor.side, start: at.start, end: at.end, body: d.kind === 'suggestion' ? suggestionBody(d.body, d.replacement!) : d.body }]
        : [],
    )
    const isOpened = pr.number === opened
    // GitHub refuses an empty comment-only review.
    if (!comments.length && !(isOpened && (body || verdict !== 'comment'))) continue
    const review = { commit: pr.head, body: isOpened ? body : '', verdict: isOpened ? verdict : ('comment' as const), comments }
    const { url } = await host.submit({ ...cs.pullRequest!, number: pr.number }, repo, review)
    for (const { d, at } of placed) if (at ? at.pr === pr.number : isOpened) urls[d.id] = url
  }
  return urls
}
