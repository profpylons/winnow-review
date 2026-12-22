/** How tests reach a changed function, and what it calls: one Sankey. Static, so a path is one tests could take. */
export interface FunctionGraph {
  id: string // the changed function's node
  name: string
  line: number
  tests: number
  nodes: GraphNode[]
  edges: GraphEdge[]
  open: boolean // some paths went on past the depth searched
}

/** The graphs of a file's changed functions, and the lines the change adds in every file they show. */
export interface FileGraphs {
  functions: FunctionGraph[]
  added: Record<string, number[]>
}

export interface GraphNode {
  id: string
  name: string
  path?: string // absent for a library
  line?: number // the def
  end?: number // the function's last line
  kind: 'test' | 'step' | 'changed' | 'callee' | 'library'
}

export interface GraphEdge {
  from: string
  to: string
  tests: number // tests whose path takes this edge; 0 on the calls side
  at?: Span // where `from` calls or uses `to`; absent from a base method to its override
  call?: string // the library function called
  override?: boolean // from a base class's method to the override: only some objects take it
}

export interface Span {
  line: number
  character: number
  length: number
}
