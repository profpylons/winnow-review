import type { GitStatusEntry } from '@pierre/trees'
import { FileTree, useFileTree } from '@pierre/trees/react'
import { useEffect, useMemo, useRef } from 'react'
import { createPortal } from 'react-dom'
import type { ShowOnly } from '../../core/rules'
import type { ReviewFile } from '../session'

const STATUS = { new: 'added', deleted: 'deleted', 'rename-pure': 'renamed', 'rename-changed': 'renamed', change: 'modified' } as const

interface Props {
  files: ReviewFile[]
  shown: Set<string>
  showOnly: ShowOnly
  onShowOnly(showOnly: ShowOnly): void
  onMark(files: ReviewFile[], reviewed: boolean, from: DOMRect): void
  onOpen(path: string): void
  current?: string // the file in view, highlighted here
}

// Files that are not shown reuse the tree's dimmed `ignored` status.
const statusOf = (files: ReviewFile[], shown: Set<string>): GitStatusEntry[] =>
  files.map((f) => ({ path: f.path, status: shown.has(f.path) ? STATUS[f.diff.type] : 'ignored' }))

export function Tree({ files, shown, showOnly, onShowOnly, onMark, onOpen, current }: Props) {
  const paths = useMemo(() => files.map((f) => f.path), [files])
  const latest = useRef({ files, onOpen, highlighting: false })
  latest.current = { ...latest.current, files, onOpen }

  // Read through a ref: the tree keeps the callbacks it was created with.
  const reviewedRow = (path: string, kind: 'directory' | 'file') => {
    const { files } = latest.current
    const dir = `${path.replace(/\/$/, '')}/`
    const inside = kind === 'directory' ? files.filter((f) => f.path.startsWith(dir)) : files.filter((f) => f.path === path)
    return inside.length > 0 && inside.every((f) => f.reviewed)
  }

  const { model } = useFileTree({
    paths,
    gitStatus: statusOf(files, shown),
    initialExpansion: 'open',
    // Keep the diff's order, so the tree and the review area list files in the same sequence.
    sort: () => 0,
    composition: { contextMenu: { triggerMode: 'both', buttonVisibility: 'when-needed' } },
    // flex: none, or a long name squeezes the tick to zero width.
    unsafeCSS: `
      [data-item-section="decoration"] { flex: none; color: var(--muted); font-size: 11px; font-weight: 400; }
      [data-reviewed] [data-item-section="content"] { color: var(--muted); }
      [data-reviewed] [data-item-section="content"] > :not([data-item-section="decoration"]) { text-decoration: line-through; }`,
    getRowAttributes: (row) => (reviewedRow(row.path, row.kind) ? { 'data-reviewed': '' } : null),
    renderRowDecoration: ({ item }) =>
      reviewedRow(item.path, item.kind) ? { text: '✓', title: item.kind === 'directory' ? 'Everything inside reviewed' : 'Reviewed' } : null,
    onSelectionChange: (selected) => {
      // Highlighting the current file selects it too; only a reader's own selection opens a file.
      if (latest.current.highlighting) return
      if (selected.length === 1 && latest.current.files.some((f) => f.path === selected[0])) latest.current.onOpen(selected[0])
    },
  })

  const pathKey = paths.join('\n')
  useEffect(() => model.resetPaths(paths), [model, pathKey])
  useEffect(() => {
    if (!current || !paths.includes(current)) return
    latest.current.highlighting = true
    for (const p of model.getSelectedPaths()) if (p !== current) model.getItem(p)?.deselect()
    if (!model.getItem(current)?.isSelected()) model.getItem(current)?.select()
    latest.current.highlighting = false
    model.scrollToPath(current)
  }, [model, current, pathKey])
  useEffect(() => {
    model.setGitStatus(statusOf(files, shown))
    // setGitStatus skips unchanged statuses; setComposition always repaints, picking up changed ✓ decorations.
    model.setComposition(model.getComposition())
  }, [model, files, shown])

  const menuItem = (label: string, run: () => void, close: () => void) => (
    <button key={label} type="button" onClick={() => (run(), close())}>
      {label}
    </button>
  )

  return (
    <div
      className="tree"
      // The tree middle-truncates long names without hover text, so rows get their full path here.
      onPointerOver={(e) => {
        const row = e.nativeEvent.composedPath().find((n): n is Element => n instanceof Element && n.hasAttribute('data-item-path'))
        if (row && !row.hasAttribute('title')) row.setAttribute('title', row.getAttribute('data-item-path')!)
      }}
    >
      <FileTree
        model={model}
        style={{ height: '100%' }}
        renderContextMenu={(item, { anchorRect, close }) => {
          const dir = item.path.replace(/\/$/, '')
          const inside = item.kind === 'directory' ? files.filter((f) => f.path.startsWith(`${dir}/`)) : files.filter((f) => f.path === item.path)
          const allReviewed = inside.every((f) => f.reviewed)
          const noun = item.kind === 'directory' ? 'folder' : 'file'
          const filtered = showOnly.folders.length > 0 || showOnly.query !== ''
          // Portalled: the navigator panel clips overflow.
          return createPortal(
            <div className="menu" data-file-tree-context-menu-root="true" style={{ left: anchorRect.left, top: anchorRect.bottom }}>
              {menuItem(allReviewed ? `Mark ${noun} not reviewed` : `Mark ${noun} reviewed`, () => onMark(inside, !allReviewed, new DOMRect(anchorRect.left, anchorRect.top, anchorRect.width, anchorRect.height)), close)}
              {item.kind === 'directory' && menuItem('Show only this folder', () => onShowOnly({ ...showOnly, folders: [dir] }), close)}
              {filtered && menuItem('Show all', () => onShowOnly({ folders: [], query: '' }), close)}
            </div>,
            document.body,
          )
        }}
      />
    </div>
  )
}
