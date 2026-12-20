import type { ReviewFile } from '../session'

interface Props {
  files: ReviewFile[]
  onOpen(path: string): void
}

/**
 * One segment per file in navigation order, green once reviewed. Widths follow the square root of changed lines,
 * so large patches stand out without one file swallowing the bar; set-aside files are not work and stay thin.
 */
export function ChangeMap({ files, onOpen }: Props) {
  const total = files.reduce((n, f) => n + f.added + f.removed, 0)
  const read = files.filter((f) => f.reviewed).reduce((n, f) => n + f.added + f.removed, 0)
  return (
    <nav className="change-map" aria-label={`Change map: ${Math.round((read / Math.max(1, total)) * 100)}% of changed lines read`}>
      {files.map((f) => (
        <button
          key={f.path}
          type="button"
          tabIndex={-1}
          className={f.reviewed ? 'done' : ''}
          style={{ flexGrow: f.setAside ? 0 : Math.sqrt(f.added + f.removed) || 1 }}
          title={`${f.path}  +${f.added} −${f.removed}${f.reviewed ? '  · reviewed' : ''}`}
          aria-label={f.path}
          onClick={() => onOpen(f.path)}
        />
      ))}
    </nav>
  )
}
