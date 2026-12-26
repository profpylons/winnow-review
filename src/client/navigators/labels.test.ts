import { describe, expect, it } from 'vitest'
import type { ChangeSet, StackPR } from '../../core/changeset'
import { shortLabels, TIMELINES } from '.'

describe('shortLabels', () => {
  it('keeps as many folders as it takes to tell files apart, and two where that is enough', () => {
    expect(shortLabels(['goto/api/src/app.ts', 'siren/api/src/app.ts', 'siren/api/src/openapi.ts'])).toEqual(['goto/api/src/app.ts', 'siren/api/src/app.ts', 'src/openapi.ts'])
  })
})

describe('commits row', () => {
  const sha = (n: number) => `${n}`.repeat(40)
  const commit = (n: number) => ({ sha: sha(n), subject: `c${n}`, body: '', author: '', date: '' })
  const pr = (number: number, base: number, head: number) => ({ number, base: sha(base), head: sha(head) }) as StackPR
  const stack = [pr(10, 0, 2), pr(11, 2, 3), pr(12, 3, 5)]
  const commits = TIMELINES.find((n) => n.id === 'commits')!
  const labels = (cs: Partial<ChangeSet>) => commits.items({ stack, generated: [], ...cs } as ChangeSet, {}).map((c) => c.detail.split(' · ')[0])

  it('labels each commit with the pull request it belongs to, also when only some pull requests are picked', () => {
    expect(labels({ commits: [1, 2, 3, 4, 5].map(commit) })).toEqual(['#10', '#10', '#11', '#12', '#12'])
    expect(labels({ commits: [4, 5].map(commit) })).toEqual(['#12', '#12'])
  })
})
