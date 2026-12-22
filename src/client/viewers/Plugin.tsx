import { useEffect, useRef, useState } from 'react'
import type { MountedView, ViewContext, ViewModule } from '../../view'
import { api, get } from '../session'
import type { PluginViewInfo } from '.'

const modules = new Map<string, Promise<ViewModule>>()
function load(id: string): Promise<ViewModule> {
  let module = modules.get(id)
  if (!module) {
    module = import(/* @vite-ignore */ `/plugins/${encodeURIComponent(id)}.js`)
    modules.set(id, module)
    module.catch(() => modules.delete(id))
  }
  return module
}

type Given = Pick<ViewContext, 'path' | 'role' | 'partners' | 'files' | 'open'>

/** Mounts a plugin's view and hands it the context as it changes. */
export function PluginView({ view, context }: { view: PluginViewInfo; context: Given }) {
  const element = useRef<HTMLDivElement>(null)
  const mounted = useRef<MountedView>(undefined)
  const [error, setError] = useState<string>()
  const full: ViewContext = {
    ...context,
    options: view.options,
    fetch: (path, init) => fetch(api(`/api/plugins/${encodeURIComponent(view.plugin)}/${path}`), init),
    readFile: (path) => get<string>(`/api/file?path=${encodeURIComponent(path)}`, 'text'),
  }
  const latest = useRef(full)
  latest.current = full

  useEffect(() => {
    let live = true
    setError(undefined)
    load(view.id).then(
      (module) => {
        if (live && element.current) mounted.current = module.mount(element.current, latest.current)
      },
      (e: Error) => live && setError(`The ${view.title} view could not load: ${e.message}`),
    )
    return () => {
      live = false
      mounted.current?.unmount()
      mounted.current = undefined
    }
  }, [view.id, view.title])

  // Functions in the context are new each render; the view hears only of changes to what it shows.
  const shown = JSON.stringify([context.path, context.role, context.partners, context.files])
  useEffect(() => mounted.current?.update(latest.current), [shown])

  if (error) return <p className="status">{error}</p>
  return <div ref={element} className="plugin-view" />
}
