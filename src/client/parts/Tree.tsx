import type { FileDiffMetadata } from '@pierre/diffs'
import type { GitStatusEntry } from '@pierre/trees'
import { FileTree, useFileTree } from '@pierre/trees/react'
import { useEffect, useMemo, useRef } from 'react'
import { createPortal } from 'react-dom'
import { dropRule, folderGlob, isVisible, onlyFolder, setRule, toggleFile, type Rule } from '../../core/filter'

const STATUS = { new: 'added', deleted: 'deleted', 'rename-pure': 'renamed', 'rename-changed': 'renamed', change: 'modified' } as const

// Hidden files reuse the tree's dimmed `ignored` status.
const statusOf = (files: FileDiffMetadata[], rules: Rule[]): GitStatusEntry[] =>
  files.map((f) => ({ path: f.name, status: isVisible(f.name, rules) ? STATUS[f.type] : 'ignored' }))

interface Props {
  files: FileDiffMetadata[]
  rules: Rule[]
  onRulesChange(rules: Rule[]): void
  onOpen(path: string): void
}

export function Tree({ files, rules, onRulesChange, onOpen }: Props) {
  const fileNames = useMemo(() => new Set(files.map((f) => f.name)), [files])
  const onOpenRef = useRef(onOpen)
  onOpenRef.current = onOpen

  const { model } = useFileTree({
    paths: files.map((f) => f.name),
    gitStatus: statusOf(files, rules),
    initialExpansion: 'open',
    composition: { contextMenu: { triggerMode: 'both', buttonVisibility: 'when-needed' } },
    onSelectionChange: (paths) => {
      if (paths.length === 1 && fileNames.has(paths[0])) onOpenRef.current(paths[0])
    },
  })

  useEffect(() => model.setGitStatus(statusOf(files, rules)), [model, files, rules])

  const action = (label: string, next: Rule[], close: () => void) => (
    <button key={label} type="button" onClick={() => { onRulesChange(next); close() }}>
      {label}
    </button>
  )

  return (
    <FileTree
      model={model}
      style={{ height: '100%' }}
      renderContextMenu={(item, { anchorRect, close }) => {
        const dir = item.kind === 'directory'
        const glob = folderGlob(item.path)
        const folderHidden = rules.some((r) => r.glob === glob && !r.include)
        const hasOnly = rules.some((r) => r.glob.startsWith('!'))
        // Portalled: the rail clips overflow.
        return createPortal(
          <div className="menu" data-file-tree-context-menu-root="true" style={{ left: anchorRect.left, top: anchorRect.bottom }}>
            {dir
              ? action(folderHidden ? 'Show folder' : 'Hide folder', folderHidden ? dropRule(rules, glob) : setRule(rules, { glob, include: false }), close)
              : action(isVisible(item.path, rules) ? 'Hide file' : 'Show file', toggleFile(rules, item.path), close)}
            {dir && action('Only this folder', onlyFolder(rules, item.path), close)}
            {hasOnly && action('Show all folders', rules.filter((r) => !r.glob.startsWith('!')), close)}
          </div>,
          document.body,
        )
      }}
    />
  )
}
