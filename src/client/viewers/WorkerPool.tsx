import { DEFAULT_THEMES } from '@pierre/diffs'
import { WorkerPoolContextProvider, type WorkerInitializationRenderOptions } from '@pierre/diffs/react'
import DiffsWorker from '@pierre/diffs/worker/worker.js?worker'
import type { ReactNode } from 'react'

const poolOptions = { workerFactory: () => new DiffsWorker() }
const highlighterOptions: WorkerInitializationRenderOptions = {
  theme: DEFAULT_THEMES,
  langs: ['typescript', 'tsx', 'javascript', 'jsx', 'python', 'json', 'yaml', 'css', 'markdown', 'sh'],
}

/** One highlighting pool for every code view on the page. */
export function WorkerPool({ children }: { children: ReactNode }) {
  return (
    <WorkerPoolContextProvider poolOptions={poolOptions} highlighterOptions={highlighterOptions}>
      {children}
    </WorkerPoolContextProvider>
  )
}
