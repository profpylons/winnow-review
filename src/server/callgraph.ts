import { rmSync } from 'node:fs'
import { mkdtemp, readdir, readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { FunctionGraph, GraphEdge, GraphNode } from '../core/callgraph.js'
import { WORKTREE } from '../core/changeset.js'
import { python } from '../plugins/python.js'
import type { Repo } from './git.js'
import { startServer, type LanguageServer } from './lsp.js'

const LANGSERVER = createRequire(import.meta.url).resolve('pyright/langserver.index.js')
const DEPTH = 6 // steps from a changed function up towards tests
const CALL_DEPTH = 2 // levels of calls shown below it
const SCAN_TIMEOUT = 120_000
const FUNCTION = new Set([6, 9, 12]) // LSP symbol kinds: method, constructor, function
const CLASS = 5
const METHOD = 6

interface Position {
  line: number
  character: number
}
interface Range {
  start: Position
  end: Position
}
interface DocumentSymbol {
  name: string
  kind: number
  range: Range
  selectionRange: Range
  children?: DocumentSymbol[]
}
interface Symbol extends DocumentSymbol {
  uri: string
  parent?: Symbol
  children: Symbol[]
}
interface CallItem {
  name: string
  uri: string
  selectionRange: Range
}
type Located = { uri: string; range?: Range; targetUri?: string; targetSelectionRange?: Range }

// A path up from a changed function: `search` is what to find users of next; `path` runs from that user down to the function.
interface Step {
  search: Symbol
  path: Symbol[]
  overrides: Symbol[] // base methods on the path, each reached in place of the override below it
}

const key = (s: CallItem) => `${s.uri}#${s.selectionRange.start.line}:${s.name}`
const nameOf = (s: Symbol) => (s.parent?.kind === CLASS && s.kind !== CLASS ? `${s.parent.name}.${s.name}` : s.name)

function enclosing(symbols: Symbol[], line: number, found?: Symbol): Symbol | undefined {
  for (const s of symbols) if (s.range.start.line <= line && line <= s.range.end.line) found = enclosing(s.children, line, FUNCTION.has(s.kind) ? s : found)
  return found
}

function withUri(uri: string, symbols: DocumentSymbol[], parent?: Symbol): Symbol[] {
  return symbols.map((s) => {
    const symbol: Symbol = { ...s, uri, parent, children: [] }
    symbol.children = withUri(uri, s.children ?? [], symbol)
    return symbol
  })
}

/** Lines of the new side a diff adds or removes at: removed lines count where they were. */
export function changedLines(diff: string): number[] {
  const lines = new Set<number>()
  let next = 0
  for (const line of diff.split('\n')) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(line)
    if (hunk) next = Number(hunk[1])
    else if (!next || line.startsWith('\\')) continue
    else if (line.startsWith('+')) lines.add(next++)
    else if (line.startsWith('-')) lines.add(next)
    else next++
  }
  return [...lines]
}

// Installed libraries, so calls into them resolve: the developer's .venv, read but never run.
async function sitePackages(repoRoot: string): Promise<string[]> {
  const lib = join(repoRoot, '.venv', 'lib')
  return (await readdir(lib).catch(() => [])).filter((v) => v.startsWith('python')).map((v) => join(lib, v, 'site-packages'))
}

function library(uri: string): string | undefined {
  const path = decodeURIComponent(uri)
  if (/typeshed[^/]*\/stdlib\//.test(path)) return undefined // the standard library is everywhere, so it says little
  return /site-packages\/([^/]+)/.exec(path)?.[1] ?? /typeshed[^/]*\/stubs\/([^/]+)/.exec(path)?.[1]
}

const running = new Set<CallGraphs>()
process.once('exit', () => running.forEach((graphs) => graphs.close()))

/** Python call graphs through pyright, for one revision of the repository. */
export class CallGraphs {
  private symbols = new Map<string, Promise<Symbol[]>>()
  private texts = new Map<string, Promise<string>>()

  private constructor(
    private server: LanguageServer,
    private root: string,
    private exported: boolean,
  ) {}

  static async open(repo: Repo, head: string): Promise<CallGraphs> {
    const exported = head !== WORKTREE
    const root = exported ? await mkdtemp(join(tmpdir(), 'winnow-pyright-')) : repo.root
    if (exported) await repo.export(head, root)
    const settings: Record<string, object> = { python: { analysis: { autoSearchPaths: true, diagnosticMode: 'openFilesOnly', extraPaths: await sitePackages(repo.root) } } }
    let scanned = () => {}
    const scan = new Promise<void>((resolve) => (scanned = resolve))
    const server = startServer(process.execPath, [LANGSERVER, '--stdio'], {
      cwd: root,
      answer: (method, params) => (method === 'workspace/configuration' ? (params as { items: { section?: string }[] }).items.map((i) => settings[i.section ?? ''] ?? {}) : null),
      // Until pyright has found the workspace's files, references search only open ones and come back empty.
      log: (message) => /Found \d+ source files?|No source files found/.test(message) && scanned(),
    })
    const graphs = new CallGraphs(server, root, exported)
    running.add(graphs)
    const rootUri = pathToFileURL(root).href
    await server.request('initialize', {
      processId: process.pid,
      rootUri,
      workspaceFolders: [{ uri: rootUri, name: 'review' }],
      capabilities: { textDocument: { documentSymbol: { hierarchicalDocumentSymbolSupport: true }, callHierarchy: {}, references: {}, definition: {} }, workspace: { configuration: true } },
    })
    server.notify('initialized', {})
    await Promise.race([scan, new Promise((resolve) => setTimeout(resolve, SCAN_TIMEOUT).unref())])
    return graphs
  }

  close() {
    running.delete(this)
    this.server.stop()
    if (this.exported) rmSync(this.root, { recursive: true, force: true })
  }

  /** A graph for each function the lines fall in. */
  async graphs(path: string, lines: number[]): Promise<FunctionGraph[]> {
    const symbols = await this.symbolsOf(pathToFileURL(join(this.root, path)).href)
    const functions = new Map<string, Symbol>()
    for (const line of lines) {
      const fn = enclosing(symbols, line - 1)
      if (fn) functions.set(key(fn), fn)
    }
    const graphs: FunctionGraph[] = []
    for (const fn of functions.values()) graphs.push(await this.graph(fn))
    return graphs.sort((a, b) => a.line - b.line)
  }

  private rel = (uri: string) => (uri.startsWith(pathToFileURL(this.root).href) ? relative(this.root, fileURLToPath(uri)) : undefined)
  private idOf = (s: CallItem) => `${this.rel(s.uri)}:${s.selectionRange.start.line + 1}:${s.name}`
  private isTest = (s: Symbol) => python.isTest(this.rel(s.uri) ?? '') && /^test/.test(s.name)

  private async graph(fn: Symbol): Promise<FunctionGraph> {
    const nodes = new Map<string, GraphNode>()
    const edges = new Map<string, GraphEdge>()
    const node = (s: CallItem | Symbol, kind: GraphNode['kind']) => {
      const id = this.idOf(s)
      if (!nodes.has(id)) nodes.set(id, { id, name: 'children' in s ? nameOf(s) : s.name, path: this.rel(s.uri), line: s.selectionRange.start.line + 1, kind })
      return id
    }
    const edge = (from: string, to: string, tests: number, override = false) => {
      const e = edges.get(`${from}\n${to}`) ?? { from, to, tests: 0, ...(override ? { override } : {}) }
      e.tests += tests
      edges.set(`${from}\n${to}`, e)
    }

    const id = node(fn, 'changed')
    const { reached, open } = await this.walkUp(fn)
    for (const { path, overrides } of reached) {
      const ids = path.map((s, i) => (i === path.length - 1 ? id : node(s, i === 0 ? 'test' : 'step')))
      for (let i = 1; i < ids.length; i++) edge(ids[i - 1], ids[i], 1, overrides.includes(path[i - 1]))
    }
    for (const [from, to] of await this.walkDown(fn)) {
      const source = this.idOf(from) === id ? id : node(from, 'callee')
      if (typeof to === 'string') {
        nodes.set(`library:${to}`, { id: `library:${to}`, name: to, kind: 'library' })
        edge(source, `library:${to}`, 0)
      } else edge(source, node(to, 'callee'), 0)
    }
    return { id, name: nameOf(fn), line: fn.selectionRange.start.line + 1, tests: reached.length, nodes: [...nodes.values()], edges: [...edges.values()], open }
  }

  // Breadth first, so each test keeps its shortest path. Any use counts, not only calls: a method handed to a task group runs too.
  private async walkUp(fn: Symbol) {
    const reached = new Map<string, Step>()
    let frontier: Step[] = [{ search: fn, path: [fn], overrides: [] }]
    if (fn.name === '__init__' && fn.parent?.kind === CLASS) frontier.push({ search: fn.parent, path: [fn], overrides: [] })
    else if (fn.kind === METHOD && fn.parent?.kind === CLASS)
      for (const base of await this.overridden(fn.parent, fn.name, new Set())) frontier.push({ search: base, path: [base, fn], overrides: [base] })
    const seen = new Set(frontier.map((s) => key(s.search)))
    for (let depth = 0; depth < DEPTH && frontier.length; depth++) {
      const next: Step[] = []
      for (const step of frontier) {
        for (const user of await this.usersOf(step.search)) {
          const path = [user, ...step.path]
          if (this.isTest(user)) {
            if (!reached.has(key(user))) reached.set(key(user), { search: user, path, overrides: step.overrides })
            continue
          }
          if (seen.has(key(user))) continue
          seen.add(key(user))
          next.push({ search: user, path, overrides: step.overrides })
          // Constructing the class is how a constructor is used.
          if (user.name === '__init__' && user.parent?.kind === CLASS && !seen.has(key(user.parent))) {
            seen.add(key(user.parent))
            next.push({ search: user.parent, path, overrides: step.overrides })
          }
        }
      }
      frontier = next
    }
    return { reached: [...reached.values()], open: frontier.length > 0 }
  }

  // Functions that use `symbol`. Uses outside any function, such as imports, lead nowhere and are left out.
  private async usersOf(symbol: Symbol): Promise<Symbol[]> {
    const refs =
      (await this.server.request<Located[] | null>('textDocument/references', {
        textDocument: { uri: symbol.uri },
        position: symbol.selectionRange.start,
        context: { includeDeclaration: false },
      })) ?? []
    const users = new Map<string, Symbol>()
    for (const ref of refs) {
      if (!this.rel(ref.uri)) continue
      const user = enclosing(await this.symbolsOf(ref.uri), ref.range!.start.line)
      if (user && key(user) !== key(symbol)) users.set(key(user), user)
    }
    return [...users.values()]
  }

  // The methods named `method` in the classes `cls` derives from, nearest first.
  private async overridden(cls: Symbol, method: string, seen: Set<string>): Promise<Symbol[]> {
    if (seen.has(key(cls))) return []
    seen.add(key(cls))
    const found: Symbol[] = []
    for (const position of baseNames((await this.text(cls.uri)).split('\n'), cls.selectionRange.end)) {
      const defs = (await this.server.request<Located | Located[] | null>('textDocument/definition', { textDocument: { uri: cls.uri }, position })) ?? []
      for (const def of [defs].flat()) {
        const uri = def.targetUri ?? def.uri
        const line = (def.targetSelectionRange ?? def.range)?.start.line
        if (!uri || !this.rel(uri)) continue
        const base = (await this.symbolsOf(uri)).flatMap(function all(s): Symbol[] {
          return [s, ...s.children.flatMap(all)]
        }).find((s) => s.kind === CLASS && s.selectionRange.start.line === line)
        if (!base) continue
        const own = base.children.find((s) => s.name === method)
        if (own) found.push(own)
        found.push(...(await this.overridden(base, method, seen)))
      }
    }
    return found
  }

  // What `fn` calls, two levels down; calls leaving the repository end at their library.
  private async walkDown(fn: Symbol): Promise<[CallItem, CallItem | string][]> {
    const [item] = (await this.server.request<CallItem[] | null>('textDocument/prepareCallHierarchy', { textDocument: { uri: fn.uri }, position: fn.selectionRange.start })) ?? []
    const calls: [CallItem, CallItem | string][] = []
    if (!item) return calls
    const seen = new Set([key(item)])
    let frontier = [item]
    for (let depth = 0; depth < CALL_DEPTH; depth++) {
      const next: CallItem[] = []
      for (const from of frontier) {
        for (const { to } of (await this.server.request<{ to: CallItem }[] | null>('callHierarchy/outgoingCalls', { item: from })) ?? []) {
          if (!this.rel(to.uri)) {
            const name = library(to.uri)
            if (name) calls.push([from, name])
            continue
          }
          calls.push([from, to])
          if (!seen.has(key(to))) {
            seen.add(key(to))
            next.push(to)
          }
        }
      }
      frontier = next
    }
    return calls
  }

  private text(uri: string) {
    if (!this.texts.has(uri)) this.texts.set(uri, readFile(fileURLToPath(uri), 'utf8'))
    return this.texts.get(uri)!
  }

  private symbolsOf(uri: string) {
    if (!this.symbols.has(uri))
      this.symbols.set(
        uri,
        this.server.request<DocumentSymbol[] | null>('textDocument/documentSymbol', { textDocument: { uri } }).then((symbols) => withUri(uri, symbols ?? [])),
      )
    return this.symbols.get(uri)!
  }
}

// Where each base class is named after `class Name`: bases sit in the parentheses, before any keyword argument or subscript.
function baseNames(lines: string[], from: Position): Position[] {
  const found: Position[] = []
  let open = false
  let brackets = 0
  for (let line = from.line; line < lines.length; line++) {
    const text = lines[line]
    for (let c = line === from.line ? from.character : 0; c < text.length; c++) {
      const ch = text[c]
      if (!open) {
        if (ch === '(') open = true
        else if (ch === ':') return found
        continue
      }
      if (ch === ')' && !brackets) return found
      if (ch === '[') brackets++
      if (ch === ']') brackets--
      const name = !brackets && /^[A-Za-z_][\w.]*/.exec(text.slice(c))?.[0]
      if (name) {
        if (!/^\s*=/.test(text.slice(c + name.length))) found.push({ line, character: c + name.lastIndexOf('.') + 1 })
        c += name.length - 1
      }
    }
  }
  return found
}
