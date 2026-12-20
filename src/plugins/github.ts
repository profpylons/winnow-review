import { execFile } from 'node:child_process'
import type { Post, Thread } from '../core/feedback.js'
import type { DiffSource, Plugin, Repo, ReviewHost } from '../plugin.js'
import { changeSet } from './git.js'

function run(repo: Repo, args: string[], input?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile('gh', args, { cwd: repo.root, maxBuffer: 1 << 30 }, (e, out, err) => (e ? reject(Object.assign(e, { stderr: err })) : resolve(out)))
    if (input !== undefined) child.stdin!.end(input)
  })
}
const gh = async <T>(repo: Repo, ...args: string[]): Promise<T> => JSON.parse(await run(repo, args))
// full+json adds body_html: GitHub's own rendering, already sanitised.
const FULL = ['-H', 'Accept: application/vnd.github.full+json']
const pages = async <T>(repo: Repo, path: string): Promise<T[]> => (await gh<T[][]>(repo, 'api', ...FULL, '--paginate', '--slurp', path)).flat()

interface PullRequest {
  title: string
  baseRefName: string
  baseRefOid: string
  headRefOid: string
}

const pullRequest: DiffSource = {
  name: 'github',
  accepts: (arg) => /^#?\d+$/.test(arg),
  async load(arg, repo) {
    const n = arg.replace('#', '')
    const [pr, { nameWithOwner }] = await Promise.all([
      gh<PullRequest>(repo, 'pr', 'view', n, '--json', 'title,baseRefName,baseRefOid,headRefOid'),
      gh<{ nameWithOwner: string }>(repo, 'repo', 'view', '--json', 'nameWithOwner'),
    ])
    await repo.git('fetch', '--no-tags', '--quiet', await repo.remoteFor(nameWithOwner), `pull/${n}/head`, pr.baseRefName)
    // GitHub diffs a PR from the merge base, not from the base branch's tip.
    const base = await repo.mergeBase(pr.baseRefOid, pr.headRefOid)
    const cs = await changeSet(repo, `pr-${n}`, `#${n} ${pr.title}`, base, pr.headRefOid)
    return { ...cs, pullRequest: { host: 'github', repo: nameWithOwner, number: +n } }
  },
}

interface Item {
  id: number
  user: { login: string } | null
  created_at?: string
  submitted_at?: string
  body_html?: string | null
  html_url: string
}
interface LineComment extends Item {
  path: string
  side: 'LEFT' | 'RIGHT'
  line: number | null
  start_line: number | null
  original_line: number
  in_reply_to_id?: number
}
interface Review extends Item {
  state: string
}

const post = (c: Item, label?: string): Post => ({
  id: String(c.id),
  author: c.user?.login ?? 'ghost',
  date: c.submitted_at ?? c.created_at ?? '',
  html: c.body_html ?? '',
  url: c.html_url,
  label,
})
const VERDICTS: Record<string, string> = { APPROVED: 'approved', CHANGES_REQUESTED: 'requested changes', DISMISSED: 'dismissed' }
const EVENTS = { comment: 'COMMENT', approve: 'APPROVE', 'request-changes': 'REQUEST_CHANGES' } as const
const SIDES = { additions: 'RIGHT', deletions: 'LEFT' } as const

const host: ReviewHost = {
  name: 'github',
  async threads(pr, repo) {
    const comments = await pages<LineComment>(repo, `repos/${pr.repo}/pulls/${pr.number}/comments`)
    const threads = new Map<number, Thread>()
    for (const c of comments.filter((c) => !c.in_reply_to_id)) {
      const line = c.line ?? c.original_line
      threads.set(c.id, {
        id: String(c.id),
        path: c.path,
        side: c.side === 'LEFT' ? 'deletions' : 'additions',
        start: c.start_line ?? line,
        end: line,
        posts: [post(c)],
        outdated: c.line === null,
      })
    }
    for (const c of comments.filter((c) => c.in_reply_to_id)) threads.get(c.in_reply_to_id!)?.posts.push(post(c))
    return [...threads.values()]
  },
  async conversation(pr, repo) {
    const [description, comments, reviews] = await Promise.all([
      gh<Item>(repo, 'api', ...FULL, `repos/${pr.repo}/pulls/${pr.number}`),
      pages<Item>(repo, `repos/${pr.repo}/issues/${pr.number}/comments`),
      pages<Review>(repo, `repos/${pr.repo}/pulls/${pr.number}/reviews`),
    ])
    const verdicts = reviews.filter((r) => r.body_html || VERDICTS[r.state]).map((r) => post(r, VERDICTS[r.state]))
    return [post(description, 'description'), ...[...comments.map((c) => post(c)), ...verdicts].sort((a, b) => a.date.localeCompare(b.date))]
  },
  async submit(pr, repo, { commit, body, verdict, comments }) {
    const review = {
      commit_id: commit,
      body,
      event: EVENTS[verdict],
      comments: comments.map((c) => ({
        path: c.path,
        body: c.body,
        line: c.end,
        side: SIDES[c.side],
        ...(c.start < c.end ? { start_line: c.start, start_side: SIDES[c.side] } : {}),
      })),
    }
    const res = JSON.parse(await run(repo, ['api', '--method', 'POST', `repos/${pr.repo}/pulls/${pr.number}/reviews`, '--input', '-'], JSON.stringify(review)))
    return { url: res.html_url }
  },
}

export const github = (): Plugin => ({ name: 'github', sources: [pullRequest], hosts: [host] })
