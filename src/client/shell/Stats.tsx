import type { Progress } from '../../core/progress'
import { Count } from '../parts/Count'

interface Props {
  progress: Progress
  drafts: number
  posted: number
  pullRequest: boolean
}

export function Stats({ progress: p, drafts, posted, pullRequest }: Props) {
  return (
    <div className="tiles">
      <div className="tile" data-hop-target>
        <span className="caption">Lines to read</span>
        <span className="value">
          <span id="lines-added">
            <Count value={p.toRead.added} prefix="+" className="added" />
          </span>{' '}
          <span id="lines-removed">
            <Count value={p.toRead.removed} prefix="−" className="removed" />
          </span>
        </span>
      </div>
      <div className="tile" id="files-left">
        <span className="caption">Files to review</span>
        <span className="value">
          <Count value={p.toRead.files} /> <span className="muted">/ {p.total.files}</span>
        </span>
      </div>
      <div className="tile">
        <span className="caption">{pullRequest ? 'Comments' : 'Notes'}</span>
        <span className="value">
          <Count value={drafts} /> <span className="muted">{pullRequest ? 'drafts' : 'open'}</span>
          {pullRequest && (
            <>
              {' · '}
              <Count value={posted} /> <span className="muted">posted</span>
            </>
          )}
        </span>
      </div>
    </div>
  )
}
