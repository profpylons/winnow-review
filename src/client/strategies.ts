import type { Strategy } from '../core/changeset'
import { NAVIGATORS } from './navigators'
import { VIEWERS } from './viewers'

const BUILT_IN: Strategy[] = [
  { id: 'files', title: 'Files', navigation: [{ navigator: 'files' }], review: ['diff'] },
  { id: 'commits', title: 'Commits', navigation: [{ navigator: 'commits', placement: 'timeline' }, { navigator: 'files' }], review: ['diff'] },
]

// A strategy from config that names a piece this build lacks is left out rather than half-rendered.
export const strategiesFor = (fromConfig: Strategy[]): Strategy[] =>
  [...BUILT_IN, ...fromConfig].filter(
    (s) => s.navigation.every((n) => n.navigator in NAVIGATORS) && s.review.length > 0 && s.review.every((v) => v in VIEWERS),
  )
