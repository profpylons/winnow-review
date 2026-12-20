import type { ComponentType } from 'react'
import { DiffViewer, type ViewerProps } from './Diff'

export interface Viewer {
  id: string
  title: string
  Component: ComponentType<ViewerProps>
}

export const VIEWERS: Record<string, Viewer> = {
  diff: { id: 'diff', title: 'Diff', Component: DiffViewer },
}
