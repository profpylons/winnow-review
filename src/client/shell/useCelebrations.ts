import { useEffect, useRef } from 'react'
import type { Progress, Tally } from '../../core/progress'
import { celebrate } from '../parts/motion'

const fmt = new Intl.NumberFormat()
const lines = (t: Pick<Tally, 'added' | 'removed'>) => `+${fmt.format(t.added)} −${fmt.format(t.removed)}`
const files = (n: number) => `${fmt.format(n)} ${n === 1 ? 'file' : 'files'}`

/** Toasts on opening a review, and confetti as counts reach zero during it. */
export function useCelebrations(
  p: Progress | undefined,
  whole: Progress | undefined,
  ready: boolean,
  key: string | undefined,
  scope: string | undefined,
  toast: (text: string) => void,
) {
  const before = useRef<{ p: Progress; scope?: string }>(undefined)
  const announced = useRef<string>(undefined)
  const started = useRef(Date.now())

  useEffect(() => {
    if (!p || !whole || !ready || !key) return
    // Moving to another range changes the counts without any progress, so it is not celebrated.
    const last = before.current
    const previous = last && last.scope === scope ? last.p : undefined
    before.current = { p, scope }

    if (announced.current !== key) {
      announced.current = key
      started.current = Date.now()
      const seen = `winnow:setAside:${key}`
      if (whole.setAside.files && !localStorage.getItem(seen)) {
        localStorage.setItem(seen, '1')
        toast(`Set aside for you: ${lines(whole.setAside)} lines of lockfiles and generated code (${files(whole.setAside.files)}) start reviewed. Untick a file to read it.`)
      }
      if (whole.reopened.files)
        toast(
          `${files(whole.reopened.files)} changed since your review: ${lines(whole.reopened)} lines to read again.` +
            (whole.kept.files ? ` ${files(whole.kept.files)} (${lines(whole.kept)}) still ${whole.kept.files === 1 ? 'counts' : 'count'} as reviewed.` : ''),
        )
      return
    }
    if (!previous) return

    if (previous.toRead.files > 0 && p.toRead.files === 0) {
      celebrate(document.getElementById('files-left'), true)
      const read = { added: p.total.added - p.setAside.added, removed: p.total.removed - p.setAside.removed }
      const minutes = Math.max(1, Math.round((Date.now() - started.current) / 60000))
      toast(`All ${files(p.total.files)} reviewed: ${lines(read)} lines read in ${minutes} min.`)
      return
    }
    if (previous.toRead.added > 0 && p.toRead.added === 0) celebrate(document.getElementById('lines-added'))
    if (previous.toRead.removed > 0 && p.toRead.removed === 0) celebrate(document.getElementById('lines-removed'))
  }, [p, whole, ready, key, scope, toast])
}
