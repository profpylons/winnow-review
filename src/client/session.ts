import { parsePatchFiles, type FileDiffMetadata } from '@pierre/diffs'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ChangeSet, Strategy } from '../core/changeset'
import { classify, type FileClass } from '../core/classify'
import { isReviewed, mark, type Marks } from '../core/marks'

export interface Scope {
  base: string
  head: string
}

export interface ReviewFile {
  diff: FileDiffMetadata
  path: string
  blob: string
  cls: FileClass
  lines: number
  reviewed: boolean
}

export type Loaded = ChangeSet & { strategies: Strategy[]; version: number }

async function get<T>(url: string, as: 'json' | 'text' = 'json'): Promise<T> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(await res.text())
  return res[as]()
}

/** The change set, reloaded when the server reports that the working tree changed. */
export function useChangeSet(): [Loaded | undefined, string | undefined] {
  const [changeSet, setChangeSet] = useState<Loaded>()
  const [error, setError] = useState<string>()
  useEffect(() => {
    let version = 0
    const load = () =>
      get<ChangeSet & { strategies: Strategy[] }>('/api/changeset').then(
        (cs) => setChangeSet({ ...cs, version: version++ }),
        (e) => setError(e.message),
      )
    load()
    const events = new EventSource('/api/events')
    events.addEventListener('change', load)
    return () => events.close()
  }, [])
  return [changeSet, error]
}

const patches = new Map<string, Promise<FileDiffMetadata[]>>()
// A deleted file has no new blob, so its old one identifies the content that was reviewed.
const blobOf = (f: FileDiffMetadata) => (f.newObjectId && !/^0+$/.test(f.newObjectId) ? f.newObjectId : (f.prevObjectId ?? ''))
const lineCount = (f: FileDiffMetadata) => f.hunks.reduce((n, h) => n + h.additionLines + h.deletionLines, 0)

/** Files changed between scope.base and scope.head, cached per range and change set version. */
export function useFiles(scope: Scope | undefined, changeSet: Loaded | undefined, marks: Marks): ReviewFile[] | undefined {
  const [diffs, setDiffs] = useState<FileDiffMetadata[]>()
  const key = scope && changeSet && `${changeSet.version}:${scope.base}..${scope.head}`
  useEffect(() => {
    if (!key || !scope) return
    if (!patches.has(key))
      patches.set(key, get<string>(`/api/diff?base=${scope.base}&head=${scope.head}`, 'text').then((p) => parsePatchFiles(p, { cacheKeyPrefix: key }).flatMap((x) => x.files)))
    let live = true
    patches.get(key)!.then((d) => live && setDiffs(d))
    return () => {
      live = false
    }
  }, [key])
  return useMemo(
    () =>
      changeSet &&
      diffs?.map((diff) => {
        const cls = classify(diff.name, changeSet.generated)
        const blob = blobOf(diff)
        return { diff, path: diff.name, blob, cls, lines: lineCount(diff), reviewed: isReviewed(diff.name, blob, cls, marks) }
      }),
    [diffs, changeSet, marks],
  )
}

export function useMarks(key: string | undefined): [Marks, (files: ReviewFile[], reviewed: boolean) => void] {
  const [marks, setMarks] = useState<Marks>({})
  const latest = useRef(marks)
  useEffect(() => {
    if (key) get<Marks>('/api/marks').then((m) => setMarks((latest.current = m)))
  }, [key])
  const set = useCallback((files: ReviewFile[], reviewed: boolean) => {
    const next = files.reduce((m, f) => mark(m, f.path, f.blob, reviewed), latest.current)
    setMarks((latest.current = next))
    void fetch('/api/marks', { method: 'PUT', body: JSON.stringify(next) })
  }, [])
  return [marks, set]
}

export function useUrlState(name: string): [string, (value: string) => void] {
  const [value, setValue] = useState(() => new URLSearchParams(location.search).get(name) ?? '')
  const set = useCallback(
    (next: string) => {
      const params = new URLSearchParams(location.search)
      if (next) params.set(name, next)
      else params.delete(name)
      history.replaceState(null, '', `?${params}`)
      setValue(next)
    },
    [name],
  )
  return [value, set]
}

export function useStoredState<T>(name: string, initial: T): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => JSON.parse(localStorage.getItem(`winnow:${name}`) ?? 'null') ?? initial)
  const set = useCallback(
    (next: T) => {
      localStorage.setItem(`winnow:${name}`, JSON.stringify(next))
      setValue(next)
    },
    [name],
  )
  return [value, set]
}
