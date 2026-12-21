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

export interface GraphNode {
  id: string
  name: string
  path?: string // absent for a library
  line?: number
  kind: 'test' | 'step' | 'changed' | 'callee' | 'library'
}

export interface GraphEdge {
  from: string
  to: string
  tests: number // tests whose path takes this edge; 0 on the calls side
  override?: boolean // from a base class's method to the override: only some objects take it
}
