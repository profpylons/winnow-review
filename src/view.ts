/** What a plugin view's module exports. */
export interface ViewModule {
  mount(element: HTMLElement, context: ViewContext): MountedView
}

export interface MountedView {
  update(context: ViewContext): void
  unmount(): void
}

export interface ViewContext {
  path?: string // the file in view
  role?: 'source' | 'test' // in Code → tests and Tests → code
  partners: { path: string; via: string }[]
  files: { path: string; added: number; removed: number; reviewed: boolean }[] // the changed files in scope
  options: unknown
  fetch(path: string, init?: RequestInit): Promise<Response> // the plugin's routes, for this review
  readFile(path: string): Promise<string> // a file of the review, at its head
  highlight(code: string, path: string): Promise<Token[][]> // one list per line, coloured as the page colours that file type
  open(path: string): void // makes a file the one in view
}

export interface Token {
  text: string
  color?: string // follows the page's light or dark scheme
}
