import { useEffect, useId, useRef, useState, type ComponentProps } from 'react'
import { get } from '../session'

type Emoji = [name: string, image: string]

let all: Promise<Emoji[]> | undefined
const emojis = () =>
  (all ??= get<Record<string, string>>('/api/emoji').then(Object.entries, () => {
    all = undefined
    return []
  }))

const MAX = 6

type Props = Omit<ComponentProps<'textarea'>, 'value' | 'onChange'> & { value: string; onValue(value: string): void }

/** A textarea that offers the review host's emoji after a colon, as GitHub's comment box does. */
export function EmojiTextarea({ value, onValue, onKeyDown, autoFocus, ...props }: Props) {
  const field = useRef<HTMLTextAreaElement>(null)
  const [options, setOptions] = useState<Emoji[]>([])
  const [active, setActive] = useState(0)
  const id = useId()
  // The native autoFocus scrolls the page to the field.
  useEffect(() => void (autoFocus && field.current?.focus({ preventScroll: true })), [])

  const offer = (text: string, caret: number) => {
    const query = /(?:^|\s):([\w+-]{2,})$/.exec(text.slice(0, caret))?.[1].toLowerCase()
    if (!query) return setOptions([])
    void emojis().then((list) => {
      const starts = list.filter(([name]) => name.startsWith(query))
      const contains = list.filter(([name]) => !name.startsWith(query) && name.includes(query))
      setOptions([...starts, ...contains].slice(0, MAX))
      setActive(0)
    })
  }

  const choose = ([name]: Emoji) => {
    const caret = field.current!.selectionStart
    const start = value.lastIndexOf(':', caret - 1)
    onValue(`${value.slice(0, start)}:${name}: ${value.slice(caret)}`)
    setOptions([])
    const after = start + name.length + 3
    requestAnimationFrame(() => field.current?.setSelectionRange(after, after))
  }

  return (
    <>
      <textarea
        {...props}
        ref={field}
        value={value}
        aria-autocomplete="list"
        aria-controls={options.length ? id : undefined}
        aria-activedescendant={options.length ? `${id}-${active}` : undefined}
        onChange={(e) => onValue(e.currentTarget.value)}
        onSelect={(e) => offer(e.currentTarget.value, e.currentTarget.selectionStart)}
        onBlur={() => setOptions([])}
        onKeyDown={(e) => {
          if (options.length) {
            const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
            if (step) {
              e.preventDefault()
              return setActive((active + step + options.length) % options.length)
            }
            if ((e.key === 'Enter' && !e.metaKey && !e.ctrlKey) || e.key === 'Tab') {
              e.preventDefault()
              return choose(options[active])
            }
            if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              return setOptions([])
            }
          }
          onKeyDown?.(e)
        }}
      />
      {options.length > 0 && (
        <span className="emoji-list" role="listbox" id={id}>
          {options.map((option, index) => (
            <span
              key={option[0]}
              id={`${id}-${index}`}
              role="option"
              aria-selected={index === active}
              onMouseDown={(e) => (e.preventDefault(), choose(option))}
            >
              <img src={option[1]} alt="" /> :{option[0]}:
            </span>
          ))}
        </span>
      )}
    </>
  )
}
