import type { ComponentType } from 'react'
import { DiffViewer, type ViewerProps } from './Diff'
import { PairedViewer } from './Paired'

export interface Viewer {
  id: string
  title: string
  Component: ComponentType<ViewerProps>
}

export const VIEWERS: Record<string, Viewer> = {
  diff: { id: 'diff', title: 'Diff', Component: DiffViewer },
  paired: { id: 'paired', title: 'Paired', Component: PairedViewer },
}

/** A plugin's view, as the server describes it; its module is served at /plugins/<id>.js. */
export interface PluginViewInfo {
  id: string
  title: string
  plugin: string
  strategies: string[]
  files?: string
  options?: unknown
}
