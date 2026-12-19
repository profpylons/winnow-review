import { parsePatchFiles, type FileDiffMetadata } from '@pierre/diffs'
import type { CodeViewHandle } from '@pierre/diffs/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { DEFAULT_RULES, isVisible, type Rule } from '../../core/filter'
import { DiffPane, type Note } from '../parts/DiffPane'
import { Tree } from '../parts/Tree'

const lineCount = (f: FileDiffMetadata) => f.hunks.reduce((n, h) => n + h.additionLines + h.deletionLines, 0)
const fmt = new Intl.NumberFormat()

export function App() {
  const [files, setFiles] = useState<FileDiffMetadata[]>()
  const [error, setError] = useState<string>()
  const [rules, setRules] = useState<Rule[]>(DEFAULT_RULES)
  const viewer = useRef<CodeViewHandle<Note, undefined>>(null)

  useEffect(() => {
    fetch('/api/diff')
      .then(async (r) => (r.ok ? r.json() : Promise.reject(await r.text())))
      .then(({ ref, patch }) => setFiles(parsePatchFiles(patch, { cacheKeyPrefix: ref }).flatMap((p) => p.files)))
      .catch((e) => setError(String(e)))
  }, [])

  const visible = useMemo(() => files?.filter((f) => isVisible(f.name, rules)) ?? [], [files, rules])
  const lines = useMemo(() => {
    const total = files?.reduce((n, f) => n + lineCount(f), 0) ?? 0
    return { total, shown: visible.reduce((n, f) => n + lineCount(f), 0) }
  }, [files, visible])

  if (error) return <div className="status">Failed to load diff: {error}</div>
  if (!files) return <div className="status">Loading diff…</div>

  return (
    <div className="shell">
      <header>
        <strong>winnow-review</strong>
        <span className="counter">
          showing {fmt.format(lines.shown)} of {fmt.format(lines.total)} changed lines, {visible.length} of {files.length} files
        </span>
      </header>
      <aside className="rail">
        <Tree
          files={files}
          rules={rules}
          onRulesChange={setRules}
          onOpen={(path) => viewer.current?.scrollTo({ type: 'item', id: path, align: 'start' })}
        />
      </aside>
      <main className="centre">
        <DiffPane ref={viewer} files={visible} />
      </main>
    </div>
  )
}
