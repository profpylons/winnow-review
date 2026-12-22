import type { Strategy } from '../core/changeset'
import { NAVIGATORS, type NavData } from './navigators'
import type { Loaded } from './session'
import { VIEWERS } from './viewers'

const BUILT_IN: Strategy[] = [
  { id: 'files', title: 'Files', navigation: [{ navigator: 'files' }], review: ['diff'] },
  { id: 'commits', title: 'Commits', navigation: [{ navigator: 'commits', placement: 'timeline' }, { navigator: 'files' }], review: ['diff'] },
  { id: 'stack', title: 'Stack', navigation: [{ navigator: 'stack', placement: 'timeline' }, { navigator: 'files' }], review: ['diff'] },
  { id: 'code-to-tests', title: 'Code → tests', navigation: [{ navigator: 'changed-sources', placement: 'panel' }, { navigator: 'files' }], review: ['paired'] },
  { id: 'tests-to-code', title: 'Tests → code', navigation: [{ navigator: 'changed-tests', placement: 'panel' }, { navigator: 'files' }], review: ['paired'] },
]

// A config strategy replaces a built-in of the same id, and plugin views join the strategies they name. Left out: views
// this build lacks, a strategy left with none or naming a navigator it lacks, and one whose sequence has nothing to step through here.
export function strategiesFor(cs: Loaded, data: NavData): Strategy[] {
  const known = new Set([...Object.keys(VIEWERS), ...cs.views.map((v) => v.id)])
  const byId = new Map([...BUILT_IN, ...cs.strategies].map((s) => [s.id, s]))
  return [...byId.values()]
    .map((s) => ({ ...s, review: [...new Set([...s.review, ...cs.views.filter((v) => v.strategies.includes(s.id)).map((v) => v.id)])].filter((v) => known.has(v)) }))
    .filter(
      (s) =>
        s.review.length > 0 &&
        s.navigation.every(({ navigator: id }) => {
          const n = NAVIGATORS[id]
          return n && (n.shape !== 'sequence' || n.items(cs, data).length > 0)
        }),
    )
}
