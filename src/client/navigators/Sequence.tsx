import type { CSSProperties } from 'react'
import type { NavItem, Range, SequenceNavigator } from '.'
import { Truncate } from '../parts/Truncate'

interface Props {
  navigator: SequenceNavigator
  items: NavItem[]
  range: Range
  placement: 'panel' | 'timeline'
  onSelect(range: Range): void
  onToggleDetails(): void
  progress?: ({ added: number; removed: number; done: boolean } | undefined)[]
}

export function Sequence({ navigator, items, range: [from, to], placement, onSelect, onToggleDetails, progress }: Props) {
  const ranged = navigator.select === 'range'
  const pick = (i: number, extend: boolean) => onSelect(ranged && extend ? [Math.min(from, i), Math.max(to, i)] : [i, i])
  const only = (i: number) => from === i && to === i
  // Clicking the one selected item again shows or hides its details instead of reselecting it.
  const click = (i: number, extend: boolean) => (!extend && only(i) ? onToggleDetails() : pick(i, extend))
  const [back, forward] = placement === 'timeline' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown']

  return (
    <nav
      className={`sequence ${placement}`}
      aria-label={navigator.title}
      onKeyDown={(e) => {
        const step = e.key === back ? -1 : e.key === forward ? 1 : 0
        if (!step) return
        e.preventDefault()
        const i = Math.min(items.length - 1, Math.max(0, (step < 0 ? from : to) + step))
        pick(i, e.shiftKey)
      }}
    >
      <span className="sequence-title">
        <strong>{navigator.title}</strong> {from === to ? from + 1 : `${from + 1}–${to + 1}`} of {items.length}
        {ranged && to - from < items.length - 1 && (
          <button type="button" className="all" onClick={() => onSelect([0, items.length - 1])}>
            All
          </button>
        )}
      </span>
      <ol>
        {items.map((item, i) => {
          const selected = i >= from && i <= to
          return (
            <li
              key={item.id}
              className={`${selected ? 'selected' : ''} ${i === from ? 'start' : ''} ${i === to ? 'end' : ''} ${item.tint ? 'tinted' : ''}`}
              style={item.tint ? ({ '--tint': item.tint } as CSSProperties) : undefined}
            >
              <button
                type="button"
                aria-current={selected}
                tabIndex={i === from ? 0 : -1}
                title={item.hover ?? (only(i) && item.hasDetails ? 'Click again to show or hide details' : undefined)}
                onClick={(e) => click(i, e.shiftKey)}
              >
                <Truncate text={item.label} className="label" />
                <span className="detail-row">
                  <span className={`detail ${item.warn ? 'warn' : ''}`}>{item.detail}</span>
                  <ItemProgress p={progress?.[i]} />
                </span>
              </button>
            </li>
          )
        })}
      </ol>
    </nav>
  )
}

function ItemProgress({ p }: { p?: { added: number; removed: number; done: boolean } }) {
  if (!p) return null
  if (p.done)
    return (
      <span className="item-progress done" title="Everything here reviewed">
        ✓
      </span>
    )
  return (
    <span className="item-progress" title="Lines still to read here">
      <span className="added">+{p.added}</span> <span className="removed">−{p.removed}</span>
    </span>
  )
}
