'use client'

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { formatTime12, parseTimeInput, timeOptions } from '@/lib/time-input'

interface TimeFieldProps {
  value: string // 'HH:MM', 24-hour
  onChange: (value: string) => void
  /** Minutes between the times offered. Typing can still give any minute. */
  interval?: 5 | 15 | 30
  id?: string
  'aria-label'?: string
}

/**
 * One control for a time (issue #307), in place of hour, minute and AM/PM
 * pickers side by side. Type it ("530p", "17:30") or choose from the list,
 * which opens scrolled to the current time.
 */
export default function TimeField({ value, onChange, interval = 15, id, 'aria-label': ariaLabel }: TimeFieldProps) {
  const listId = useId()
  const options = useMemo(() => timeOptions(interval), [interval])
  const [text, setText] = useState(() => (value ? formatTime12(value) : ''))
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState<number>(-1)
  const [invalid, setInvalid] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null)

  // Follow the value when it changes from outside, but not mid-edit.
  const editing = useRef(false)
  useEffect(() => {
    if (!editing.current) setText(value ? formatTime12(value) : '')
  }, [value])

  const nearestIndex = (v: string) => {
    if (!v) return options.indexOf('17:00')
    const exact = options.indexOf(v)
    if (exact >= 0) return exact
    const [h, m] = v.split(':').map(Number)
    return Math.min(options.length - 1, Math.floor((h * 60 + m) / interval))
  }

  const openList = () => {
    setActive(nearestIndex(parseTimeInput(text) ?? value))
    setOpen(true)
  }

  const commit = (v: string | null) => {
    editing.current = false
    if (v) {
      setInvalid(false)
      setText(formatTime12(v))
      if (v !== value) onChange(v)
    } else if (text.trim()) {
      setInvalid(true)
    } else {
      setText(value ? formatTime12(value) : '')
    }
    setOpen(false)
  }

  useLayoutEffect(() => {
    if (!open) return
    const place = () => {
      const r = inputRef.current?.getBoundingClientRect()
      if (!r) return
      const height = Math.min(240, listRef.current?.scrollHeight ?? 240)
      const below = r.bottom + 4 + height <= window.innerHeight
      setPos({ top: below ? r.bottom + 4 : Math.max(8, r.top - 4 - height), left: r.left, width: r.width })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open])

  // Keep the active option in view.
  useEffect(() => {
    if (!open || active < 0) return
    const el = listRef.current?.children[active] as HTMLElement | undefined
    el?.scrollIntoView({ block: 'nearest' })
  }, [open, active, pos])

  // On open, put the current time in the middle of the list.
  useEffect(() => {
    if (!open || !pos) return
    const el = listRef.current?.children[active] as HTMLElement | undefined
    if (el && listRef.current) listRef.current.scrollTop = el.offsetTop - listRef.current.clientHeight / 2 + el.offsetHeight / 2
    // Only when it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, !!pos])

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!open) return openList()
      setActive(i => Math.max(0, Math.min(options.length - 1, (i < 0 ? 0 : i) + (e.key === 'ArrowDown' ? 1 : -1))))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const typed = parseTimeInput(text)
      const chosen = open && active >= 0 && (!editing.current || !typed) ? options[active] : typed
      commit(chosen)
    } else if (e.key === 'Escape' && open) {
      e.preventDefault()
      e.stopPropagation()
      editing.current = false
      setText(value ? formatTime12(value) : '')
      setOpen(false)
    }
  }

  return (
    <>
      <div className="relative">
        <input
          ref={inputRef}
          id={id}
          type="text"
          inputMode="text"
          autoComplete="off"
          role="combobox"
          aria-label={ariaLabel}
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-invalid={invalid || undefined}
          aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
          placeholder="e.g. 5:30 PM"
          value={text}
          onFocus={openList}
          onClick={() => { if (!open) openList() }}
          onChange={e => {
            editing.current = true
            setInvalid(false)
            setText(e.target.value)
            const parsed = parseTimeInput(e.target.value)
            if (parsed) setActive(nearestIndex(parsed))
            if (!open) setOpen(true)
          }}
          onBlur={() => commit(parseTimeInput(text))}
          onKeyDown={onKeyDown}
          className={`w-full h-[42px] bg-surface border rounded-lg pl-3 pr-9 text-sm text-fg placeholder:text-fg-3 focus:outline-none focus:ring-2 focus:ring-brand/30 transition ${
            invalid ? 'border-danger focus:border-danger' : 'border-line focus:border-brand'
          }`}
        />
        <svg aria-hidden width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="absolute right-3 top-1/2 -translate-y-1/2 text-fg-2 pointer-events-none">
          <circle cx="12" cy="12" r="9" />
          <polyline points="12 7 12 12 15 14" />
        </svg>
      </div>
      {invalid && <p className="text-xs text-danger mt-1">Try a time like 5:30 PM.</p>}

      {open && createPortal(
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          style={{ position: 'fixed', top: pos?.top ?? -9999, left: pos?.left ?? -9999, width: pos?.width ?? 160 }}
          className="z-[60] max-h-60 overflow-y-auto rounded-xl border border-line bg-card shadow-2xl py-1"
        >
          {options.map((o, i) => (
            <li
              key={o}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={o === value}
              // mousedown, not click, so the pick lands before the input's blur.
              onMouseDown={e => { e.preventDefault(); commit(o) }}
              onMouseEnter={() => setActive(i)}
              className={`px-3 py-1.5 text-sm cursor-pointer tabular-nums ${
                i === active ? 'bg-card-hover text-fg' : o === value ? 'text-fg' : 'text-fg-2'
              } ${o === value ? 'font-semibold' : ''}`}
            >
              {formatTime12(o)}
            </li>
          ))}
        </ul>,
        document.body
      )}
    </>
  )
}
