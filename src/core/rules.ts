import picomatch from 'picomatch'

const matchers = new Map<string, (path: string) => boolean>()
export function matches(glob: string, path: string): boolean {
  let m = matchers.get(glob)
  if (!m) matchers.set(glob, (m = picomatch(glob, { dot: true })))
  return m(path)
}

// Paths such as app/[id]/page.tsx must match literally.
const escape = (path: string) => path.replace(/[\\*?[\]{}()!+@]/g, '\\$&')
export const folderGlob = (dir: string) => `${escape(dir.replace(/\/$/, ''))}/**`

export interface ShowOnly {
  folders: string[]
  query: string
}
export const SHOW_ALL: ShowOnly = { folders: [], query: '' }

export function isShown(path: string, { folders, query }: ShowOnly): boolean {
  if (folders.length && !folders.some((dir) => matches(folderGlob(dir), path))) return false
  if (!query) return true
  // Plain text matches as a substring, so typing a name works without glob syntax.
  return picomatch.scan(query).isGlob ? matches(query, path) : path.toLowerCase().includes(query.toLowerCase())
}
