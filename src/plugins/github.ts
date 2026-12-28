import { execFile } from 'node:child_process'
import type { StackPR } from '../core/changeset.js'
import type { Post, Thread } from '../core/feedback.js'
import type { DiffSource, Plugin, Repo, ReviewHost } from '../plugin.js'
import { changeSet } from './git.js'

/** When GitHub refuses a request, `gh api` puts its message on stderr but the reasons only in the response on stdout. */
function refusal(out: string, err: string): string {
  try {
    const { errors } = JSON.parse(out) as { errors: (string | { message?: string })[] }
    return `${err.trim()}: ${errors.map((x) => (typeof x === 'string' ? x : (x.message ?? JSON.stringify(x)))).join('; ')}`
  } catch {
    return err
  }
}

function run(repo: Repo, args: string[], input?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile('gh', args, { cwd: repo.root, maxBuffer: 1 << 30 }, (e, out, err) => (e ? reject(Object.assign(e, { stderr: refusal(out, err) })) : resolve(out)))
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
  url: string
  author: { login: string }
}

interface OpenPR {
  number: number
  title: string
  html_url: string
  body_html?: string | null
  body_text?: string | null
  user: { login: string } | null
  head: { ref: string; sha: string; repo: { full_name: string } | null }
  base: { ref: string; sha: string }
}

/** The stack `n` belongs to, bottom first: open pull requests chained by base branch → head branch. Empty when alone. */
export function stackOf(open: OpenPR[], n: number, repo: string): OpenPR[] {
  const own = open.filter((p) => p.head.repo?.full_name === repo)
  const self = own.find((p) => p.number === n)
  if (!self) return []
  const stack = [self]
  for (let p = own.find((x) => x.head.ref === self.base.ref); p && !stack.includes(p); p = own.find((x) => x.head.ref === p!.base.ref)) stack.unshift(p)
  // Climb while exactly one pull request builds on the top; a fork in the stack has no single next step.
  for (let children = own.filter((x) => x.base.ref === self.head.ref); children.length === 1 && !stack.includes(children[0]); ) {
    stack.push(children[0])
    const top = children[0]
    children = own.filter((x) => x.base.ref === top.head.ref)
  }
  return stack.length > 1 ? stack : []
}

const pullRequest: DiffSource = {
  name: 'github',
  accepts: (arg) => /^#?\d+$/.test(arg),
  async load(arg, repo) {
    const n = +arg.replace('#', '')
    const [pr, { nameWithOwner }, me] = await Promise.all([
      gh<PullRequest>(repo, 'pr', 'view', `${n}`, '--json', 'title,baseRefName,baseRefOid,headRefOid,url,author'),
      gh<{ nameWithOwner: string }>(repo, 'repo', 'view', '--json', 'nameWithOwner'),
      gh<{ login: string }>(repo, 'api', 'user').then((u) => u.login, () => undefined), // tokens of apps have no user
    ])
    const isOwn = (login?: string) => !!me && login === me
    const stack = stackOf(await pages<OpenPR>(repo, `repos/${nameWithOwner}/pulls?state=open&per_page=100`), n, nameWithOwner)
    const heads = stack.length ? stack.map((p) => `pull/${p.number}/head`) : [`pull/${n}/head`]
    await repo.git('fetch', '--no-tags', '--quiet', await repo.remoteFor(nameWithOwner), ...heads, stack[0]?.base.ref ?? pr.baseRefName)
    const pullRequest = { host: 'github', repo: nameWithOwner, number: n, url: pr.url, own: isOwn(pr.author.login) }
    if (!stack.length) {
      // GitHub diffs a PR from the merge base, not from the base branch's tip.
      const base = await repo.mergeBase(pr.baseRefOid, pr.headRefOid)
      return { ...(await changeSet(repo, `pr-${n}`, `#${n} ${pr.title}`, base, pr.headRefOid)), pullRequest }
    }
    const members: StackPR[] = await Promise.all(
      stack.map(async (p) => ({
        number: p.number,
        title: p.title,
        branch: p.head.ref,
        base: await repo.mergeBase(p.base.sha, p.head.sha),
        head: p.head.sha,
        url: p.html_url,
        own: isOwn(p.user?.login),
        text: p.body_text ?? '',
        html: p.body_html ?? '',
      })),
    )
    const cs = await changeSet(repo, `stack-${stack[0].number}`, `#${n} ${pr.title}`, members[0].base, members.at(-1)!.head)
    return { ...cs, pullRequest, stack: members }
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
  render: (text, pr, repo) => run(repo, ['api', 'markdown', '--input', '-'], JSON.stringify({ text, mode: 'gfm', context: pr.repo })),
  emoji: (repo) => gh(repo, 'api', 'emojis'),
}

/** owner/repo for review addresses: gh's view of the clone's GitHub repository, else local/<folder>. */
export async function repoName(repo: Repo): Promise<string> {
  try {
    return (await gh<{ nameWithOwner: string }>(repo, 'repo', 'view', '--json', 'nameWithOwner')).nameWithOwner
  } catch {
    return `local/${repo.root.split('/').pop()}`
  }
}

export const github = (): Plugin => ({ name: 'github', sources: [pullRequest], hosts: [host] })
