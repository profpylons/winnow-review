import { useEffect, useRef } from 'react'
import type { Progress, Tally } from '../../core/progress'
import { celebrate } from '../parts/motion'

const fmt = new Intl.NumberFormat()
const lines = (t: Pick<Tally, 'added' | 'removed'>) => `+${fmt.format(t.added)} −${fmt.format(t.removed)}`
const files = (n: number) => `${fmt.format(n)} ${n === 1 ? 'file' : 'files'}`

/** Toasts on opening a review, and confetti as counts reach zero during it. */
export function useCelebrations(p: Progress | undefined, ready: boolean, key: string | undefined, toast: (text: string) => void) {
  const before = useRef<Progress>(undefined)
  const announced = useRef<string>(undefined)
  const started = useRef(Date.now())

  useEffect(() => {
    if (!p || !ready || !key) return
    const previous = before.current
    before.current = p

    if (announced.current !== key) {
      announced.current = key
      started.current = Date.now()
      const seen = `winnow:setAside:${key}`
      if (p.setAside.files && !localStorage.getItem(seen)) {
        localStorage.setItem(seen, '1')
        toast(`Set aside for you: ${lines(p.setAside)} lines of lockfiles and generated code (${files(p.setAside.files)}) start reviewed. Untick a file to read it.`)
      }
      if (p.reopened.files)
        toast(`${files(p.reopened.files)} changed since your review: ${lines(p.reopened)} lines to read again. ${files(p.kept.files)} (${lines(p.kept)}) still count as reviewed.`)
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
  }, [p, ready, key, toast])
}
