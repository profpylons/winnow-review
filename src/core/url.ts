// Review addresses follow GitHub's shapes, so a GitHub path can be pasted or edited in the address bar:
//   /                                   the working tree
//   /<owner>/<repo>/pull/<n>[/...]      pull request n (GitHub's /files, /commits suffixes are ignored)
//   /<owner>/<repo>/compare/<range>     a range, a..b or a...b
//   /<owner>/<repo>/review/<arg>        any other argument a diff source accepts

export class AddressError extends Error {}

/** The source argument an address names, for the repository `repo` this server reviews. */
export function argFor(pathname: string, repo: string): string {
  let path: string
  try {
    path = decodeURIComponent(pathname).replace(/\/+$/, '')
  } catch {
    throw new AddressError(`${pathname} is not a valid address.`)
  }
  if (path === '') return ''
  const m = /^\/([^/]+\/[^/]+)\/(pull|compare|review)\/(.+)$/.exec(path)
  if (!m) throw new AddressError(`${pathname} is not a review address. Use /, /${repo}/pull/<number> or /${repo}/compare/<base>...<head>.`)
  if (m[1].toLowerCase() !== repo.toLowerCase()) throw new AddressError(`This server reviews ${repo}, not ${m[1]}. Run winnow-review in a clone of ${m[1]}.`)
  if (m[2] === 'pull') {
    const n = /^(\d+)(\/.*)?$/.exec(m[3])
    if (!n) throw new AddressError(`${m[3]} is not a pull request number.`)
    return n[1]
  }
  return m[3]
}

/** The address of the review a source argument names. */
export function pathFor(arg: string, repo: string): string {
  if (arg === '') return '/'
  if (/^#?\d+$/.test(arg)) return `/${repo}/pull/${arg.replace('#', '')}`
  if (arg.includes('..')) return `/${repo}/compare/${arg}`
  return `/${repo}/review/${encodeURIComponent(arg)}`
}
