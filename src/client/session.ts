import { parsePatchFiles, type FileDiffMetadata } from '@pierre/diffs'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ChangeSet, Strategy } from '../core/changeset'
import { classify, type FileClass } from '../core/classify'
import type { Draft, Thread } from '../core/feedback'
import { isReviewed, mark, type Marks } from '../core/marks'
import type { Pairs } from './navigators'
import type { PluginViewInfo } from './viewers'

export interface Scope {
  base: string
  head: string
}

export interface ReviewFile {
  diff: FileDiffMetadata
  path: string
  blob: string
  cls: FileClass
  added: number
  removed: number
  reviewed: boolean
  setAside: boolean // reviewed only by a pre-mark
}

export type Loaded = ChangeSet & { strategies: Strategy[]; views: PluginViewInfo[]; canSubmit: boolean; version: number }

/** An API url for the review this page's address names. */
export const api = (path: string) => `${path}${path.includes('?') ? '&' : '?'}review=${encodeURIComponent(location.pathname)}`

async function get<T>(url: string, as: 'json' | 'text' = 'json'): Promise<T> {
  const res = await fetch(api(url))
  if (!res.ok) throw new Error(await res.text())
  return res[as]()
}

/** The change set, reloaded when the server reports a change, and a count of reports that threads may have changed. */
export function useChangeSet(): [Loaded | undefined, string | undefined, number] {
  const [changeSet, setChangeSet] = useState<Loaded>()
  const [error, setError] = useState<string>()
  const [threadsVersion, setThreadsVersion] = useState(0)
  useEffect(() => {
    let version = 0
    const load = (query = '') =>
      get<Omit<Loaded, 'version'>>(`/api/changeset${query}`).then(
        (cs) => setChangeSet({ ...cs, version: version++ }),
        (e) => setError(e.message),
      )
    load('?fresh')
    const events = new EventSource(api('/api/events'))
    events.addEventListener('change', () => load())
    events.addEventListener('threads', () => setThreadsVersion((v) => v + 1))
    return () => events.close()
  }, [])
  return [changeSet, error, threadsVersion]
}

const patches = new Map<string, Promise<FileDiffMetadata[]>>()
// A deleted file has no new blob, so its old one identifies the content that was reviewed.
const blobOf = (f: FileDiffMetadata) => (f.newObjectId && !/^0+$/.test(f.newObjectId) ? f.newObjectId : (f.prevObjectId ?? ''))

function load(scope: Scope, key: string): Promise<FileDiffMetadata[]> {
  if (!patches.has(key))
    patches.set(key, get<string>(`/api/diff?base=${scope.base}&head=${scope.head}`, 'text').then((p) => parsePatchFiles(p, { cacheKeyPrefix: key }).flatMap((x) => x.files)))
  return patches.get(key)!
}

function reviewFiles(diffs: FileDiffMetadata[], changeSet: Loaded, marks: Marks): ReviewFile[] {
  return diffs.map((diff) => {
    const cls = classify(diff.name, changeSet.generated)
    const blob = blobOf(diff)
    const added = diff.hunks.reduce((n, h) => n + h.additionLines, 0)
    const removed = diff.hunks.reduce((n, h) => n + h.deletionLines, 0)
    const reviewed = isReviewed(diff.name, blob, cls, marks)
    return { diff, path: diff.name, blob, cls, added, removed, reviewed, setAside: reviewed && marks[diff.name]?.[blob] === undefined }
  })
}

/** Files changed in each scope, cached per range and change set version; undefined until loaded. */
export function useFilesFor(scopes: (Scope | undefined)[], changeSet: Loaded | undefined, marks: Marks): (ReviewFile[] | undefined)[] {
  const [diffs, setDiffs] = useState<Record<string, FileDiffMetadata[]>>({})
  const keys = scopes.map((s) => s && changeSet && `${changeSet.version}:${s.base}..${s.head}`)
  const joined = keys.join('|')
  useEffect(() => {
    let live = true
    scopes.forEach((s, i) => {
      const key = keys[i]
      if (s && key && !diffs[key]) load(s, key).then((d) => live && setDiffs((all) => ({ ...all, [key]: d })))
    })
    return () => {
      live = false
    }
  }, [joined])
  return useMemo(() => keys.map((k) => (k && changeSet && diffs[k] ? reviewFiles(diffs[k], changeSet, marks) : undefined)), [joined, diffs, changeSet, marks])
}

/** Marks, a setter, whether they have loaded, and the head they were last saved against. */
export function useMarks(key: string | undefined): [Marks, (files: ReviewFile[], reviewed: boolean) => void, boolean, string | undefined] {
  const [marks, setMarks] = useState<Marks>({})
  const [loaded, setLoaded] = useState(false)
  const [head, setHead] = useState<string>()
  const latest = useRef(marks)
  useEffect(() => {
    if (key) get<{ marks: Marks; head?: string }>('/api/marks').then((m) => (setMarks((latest.current = m.marks)), setHead(m.head), setLoaded(true)))
  }, [key])
  const set = useCallback((files: ReviewFile[], reviewed: boolean) => {
    const next = files.reduce((m, f) => mark(m, f.path, f.blob, reviewed), latest.current)
    setMarks((latest.current = next))
    void fetch(api('/api/marks'), { method: 'PUT', body: JSON.stringify(next) })
  }, [])
  return [marks, set, loaded, head]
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

export function useDrafts(key: string | undefined): [Draft[], (next: Draft[]) => void, () => void] {
  const [drafts, setDrafts] = useState<Draft[]>([])
  const reload = useCallback(() => void get<Draft[]>('/api/drafts').then(setDrafts), [])
  useEffect(() => {
    if (key) reload()
  }, [key, reload])
  const set = useCallback((next: Draft[]) => {
    setDrafts(next)
    void fetch(api('/api/drafts'), { method: 'PUT', body: JSON.stringify(next) })
  }, [])
  return [drafts, set, reload]
}

/** GitHub threads counted for the lines of base..head; a new `version` refetches them. */
export function useThreads(scope: Scope | undefined, enabled: boolean, version: number): Thread[] {
  const [threads, setThreads] = useState<Thread[]>([])
  useEffect(() => {
    if (!scope || !enabled) return setThreads([])
    let live = true
    get<Thread[]>(`/api/threads?base=${scope.base}&head=${scope.head}`).then((t) => live && setThreads(t), () => live && setThreads([]))
    return () => {
      live = false
    }
  }, [scope?.base, scope?.head, enabled, version])
  return threads
}

/** Test and source pairs for the review; undefined until loaded. */
export function usePairs(changeSet: Loaded | undefined): Pairs | undefined {
  const [pairs, setPairs] = useState<Pairs>()
  useEffect(() => {
    if (changeSet) get<Pairs>('/api/pairs').then(setPairs, () => setPairs({ pairs: [], sources: [], tests: [] }))
  }, [changeSet?.version, changeSet?.key])
  return pairs
}

const rendered = new Map<string, Promise<string | undefined>>()
/** Markdown as the review host will show it; undefined without a host. */
export function render(text: string) {
  let html = rendered.get(text)
  if (!html) {
    html = fetch(api('/api/render'), { method: 'POST', body: JSON.stringify({ text }) })
      .then((res) => (res.ok ? res.json() : {}))
      .then((res: { html?: string }) => res.html)
    rendered.set(text, html)
  }
  return html
}

export { get }
