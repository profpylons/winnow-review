import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { WORKTREE, type ChangeSet } from '../core/changeset.js'
import type { Draft } from '../core/feedback.js'
import type { Marks } from '../core/marks.js'
import { pullRequests } from './feedback.js'

const read = async <T>(file: string): Promise<T | undefined> => JSON.parse(await readFile(file, 'utf8').catch(() => 'null')) ?? undefined

async function write(file: string, value: unknown) {
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, JSON.stringify(value))
}

function merge(into: Marks, from: Marks): Marks {
  const out = { ...into }
  for (const [path, blobs] of Object.entries(from)) out[path] = { ...out[path], ...blobs }
  return out
}

/** Drafts show in each review holding the commit they are anchored to; general feedback in reviews of its pull request; the rest where written. */
function shows(d: Draft, cs: ChangeSet) {
  const rev = d.anchor?.rev
  if (rev && rev !== WORKTREE) return rev === cs.base || rev === cs.head || cs.commits.some((c) => c.sha === rev)
  if (d.pr !== undefined) return pullRequests(cs).some((p) => p.number === d.pr)
  return d.review === cs.key
}

/**
 * Review marks and drafts, kept for the whole repository so that a review whose key changes (a pull request below it in a
 * stack merges) keeps them. Earlier versions kept them per review in `dir`; those are read until the first save.
 */
export function repoState(dir: string) {
  const marksFile = join(dir, 'state', 'marks.json')
  const draftsFile = join(dir, 'state', 'drafts.json')

  // heads: per review, the head its marks were last saved against, so a later push can tell what changed since the review.
  const allMarks = async (): Promise<{ marks: Marks; heads: Record<string, string> }> =>
    (await read(marksFile)) ??
    (async () => {
      const perReview = (await read<Record<string, { marks: Marks; head?: string }>>(join(dir, 'marks.json'))) ?? {}
      const first = (await read<Record<string, Marks>>(join(dir, 'reviewed.json'))) ?? {}
      return {
        marks: [...Object.values(first), ...Object.values(perReview).map((v) => v.marks)].reduce(merge, {}),
        heads: Object.fromEntries(Object.entries(perReview).flatMap(([key, v]) => (v.head ? [[key, v.head]] : []))),
      }
    })()

  const allDrafts = async (): Promise<Draft[]> =>
    (await read(draftsFile)) ??
    Object.entries((await read<Record<string, Draft[]>>(join(dir, 'drafts.json'))) ?? {}).flatMap(([review, drafts]) => drafts.map((d) => ({ review, ...d })))

  return {
    async marks(cs: ChangeSet) {
      const { marks, heads } = await allMarks()
      return { marks, head: heads[cs.key] }
    },
    // Unmarking saves false, so merging keeps marks saved meanwhile from other reviews and tabs.
    async saveMarks(cs: ChangeSet, marks: Marks) {
      const saved = await allMarks()
      await write(marksFile, { marks: merge(saved.marks, marks), heads: { ...saved.heads, [cs.key]: cs.head } })
    },
    drafts: async (cs: ChangeSet) => (await allDrafts()).filter((d) => shows(d, cs)),
    /** Replaces the drafts the review shows. */
    async saveDrafts(cs: ChangeSet, drafts: Draft[]) {
      const others = (await allDrafts()).filter((d) => !shows(d, cs))
      const placed = drafts.map((d) => ({ ...d, review: d.review ?? cs.key, pr: d.anchor ? undefined : (d.pr ?? cs.pullRequest?.number) }))
      await write(draftsFile, [...others, ...placed])
    },
  }
}
