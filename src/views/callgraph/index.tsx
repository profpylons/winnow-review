import { createRoot } from 'react-dom/client'
import type { ViewContext, ViewModule } from '../../view'
import { CallGraphView } from './CallGraphView'
import css from './callgraph.css?inline'

let styles = 0

export const mount: ViewModule['mount'] = (element, context) => {
  if (!styles++) document.head.append(Object.assign(document.createElement('style'), { id: 'cg-styles', textContent: css }))
  const root = createRoot(element)
  const render = (c: ViewContext) => root.render(<CallGraphView context={c} />)
  render(context)
  return {
    update: render,
    unmount() {
      root.unmount()
      if (!--styles) document.getElementById('cg-styles')?.remove()
    },
  }
}
