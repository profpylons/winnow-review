import type { ChangeSet, Strategy } from '../core/changeset'
import { NAVIGATORS } from './navigators'
import { VIEWERS } from './viewers'

const BUILT_IN: Strategy[] = [
  { id: 'files', title: 'Files', navigation: [{ navigator: 'files' }], review: ['diff'] },
  { id: 'commits', title: 'Commits', navigation: [{ navigator: 'commits', placement: 'timeline' }, { navigator: 'files' }], review: ['diff'] },
  { id: 'stack', title: 'Stack', navigation: [{ navigator: 'stack', placement: 'timeline' }, { navigator: 'files' }], review: ['diff'] },
]

// Left out: a strategy naming a piece this build lacks, and one whose sequence has nothing to step through here.
export const strategiesFor = (cs: ChangeSet, fromConfig: Strategy[]): Strategy[] =>
  [...BUILT_IN, ...fromConfig].filter(
    (s) =>
      s.navigation.every(({ navigator: id }) => {
        const n = NAVIGATORS[id]
        return n && (n.shape !== 'sequence' || n.items(cs).length > 0)
      }) &&
      s.review.length > 0 &&
      s.review.every((v) => v in VIEWERS),
  )
