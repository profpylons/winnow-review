import confetti from 'canvas-confetti'

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** Flies a small chip with `text` from `from` to the element marked `data-hop-target`. */
export function hop(from: DOMRect, text: string) {
  const target = document.querySelector('[data-hop-target]')?.getBoundingClientRect()
  if (!target || reducedMotion()) return
  const chip = document.createElement('div')
  chip.className = 'hop'
  chip.textContent = text
  chip.setAttribute('aria-hidden', 'true')
  Object.assign(chip.style, { left: `${from.left}px`, top: `${from.top}px` })
  document.body.append(chip)
  const [dx, dy] = [target.left + target.width / 2 - from.left, target.top + target.height / 2 - from.top]
  chip
    .animate(
      [
        { transform: 'translate(0, 0) scale(1)', opacity: 1 },
        { transform: `translate(${dx * 0.5}px, ${dy * 0.5 - 60}px) scale(1.1)`, opacity: 1, offset: 0.5 },
        { transform: `translate(${dx}px, ${dy}px) scale(0.4)`, opacity: 0.2 },
      ],
      { duration: 650, easing: 'cubic-bezier(.3,.7,.4,1)' },
    )
    .finished.then(() => chip.remove())
}

/** Confetti bursting from `el`; `big` for finishing everything. */
export function celebrate(el: Element | null, big = false) {
  const r = el?.getBoundingClientRect()
  const origin = r ? { x: (r.left + r.width / 2) / innerWidth, y: (r.top + r.height / 2) / innerHeight } : { x: 0.5, y: 0.2 }
  void confetti({ origin, particleCount: big ? 220 : 60, spread: big ? 120 : 55, startVelocity: big ? 45 : 25, disableForReducedMotion: true, zIndex: 50 })
}
