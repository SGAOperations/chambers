'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { todayInAppZone } from '@/lib/app-zone'

interface DateFieldProps {
  value: string // YYYY-MM-DD
  onChange: (value: string) => void
  min?: string
  max?: string
  /** Accepted for compatibility; required-ness is validated by the form. */
  required?: boolean
  /** Labels the control for screen readers when no <label> is tied to it. */
  'aria-label'?: string
  id?: string
}

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']

function pad(n: number) {
  return String(n).padStart(2, '0')
}

function keyOf(y: number, m: number, d: number) {
  return `${y}-${pad(m + 1)}-${pad(d)}`
}

function parse(value: string): { y: number; m: number; d: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return null
  return { y: Number(match[1]), m: Number(match[2]) - 1, d: Number(match[3]) }
}

function addDays(key: string, days: number): string {
  const p = parse(key)!
  const dt = new Date(Date.UTC(p.y, p.m, p.d + days))
  return dt.toISOString().slice(0, 10)
}

function addMonths(key: string, months: number): string {
  const p = parse(key)!
  const last = new Date(Date.UTC(p.y, p.m + months + 1, 0)).getUTCDate()
  const dt = new Date(Date.UTC(p.y, p.m + months, Math.min(p.d, last)))
  return dt.toISOString().slice(0, 10)
}

function formatDisplay(value: string): string | null {
  const p = parse(value)
  if (!p) return null
  return new Date(Date.UTC(p.y, p.m, p.d)).toLocaleDateString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
  })
}

function monthLabel(y: number, m: number) {
  return new Date(Date.UTC(y, m, 1)).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
}

/**
 * A date field with Chambers' own calendar (issue #307).
 *
 * It replaces a native <input type="date"> drawn invisibly under our own text,
 * a workaround for mobile engines that centred the value and lost the
 * placeholder (issue #24). The native picker also could not be styled, showed
 * a light calendar on a dark page on some platforms, and offered no sign of
 * which days were out of range.
 *
 * The calendar opens in a portal, positioned against the field, so a scrolling
 * modal cannot clip it. Keyboard: arrows move a day or a week, Page Up/Down a
 * month, Home/End the week, Enter picks, Escape closes.
 */
export default function DateField({ value, onChange, min, max, id, 'aria-label': ariaLabel }: DateFieldProps) {
  const display = formatDisplay(value)
  const [open, setOpen] = useState(false)
  const [today] = useState(() => todayInAppZone())
  // The day keyboard focus sits on while open; it decides which month shows.
  const [cursor, setCursor] = useState<string>(() => value || min || today)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const popRef = useRef<HTMLDivElement>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null)

  const outOfRange = useCallback(
    (key: string) => (!!min && key < min) || (!!max && key > max),
    [min, max]
  )

  const openPicker = () => {
    const start = value || (min && today < min ? min : today)
    setCursor(start)
    setOpen(true)
  }

  const close = useCallback((refocus = true) => {
    setOpen(false)
    if (refocus) buttonRef.current?.focus()
  }, [])

  const pick = (key: string) => {
    if (outOfRange(key)) return
    onChange(key)
    close()
  }

  // Position under the field, or above it when there is no room below.
  useLayoutEffect(() => {
    if (!open) return
    const place = () => {
      const r = buttonRef.current?.getBoundingClientRect()
      if (!r) return
      const width = 300
      const height = popRef.current?.offsetHeight ?? 340
      const below = r.bottom + 6 + height <= window.innerHeight
      const top = below ? r.bottom + 6 : Math.max(8, r.top - 6 - height)
      const left = Math.min(Math.max(8, r.left), window.innerWidth - width - 8)
      setPos({ top, left, width })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open])

  // Close on a click outside the field and the calendar.
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node
      if (popRef.current?.contains(t) || buttonRef.current?.contains(t)) return
      close(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open, close])

  // Keep keyboard focus on the cursor day.
  useEffect(() => {
    if (!open) return
    const el = gridRef.current?.querySelector<HTMLButtonElement>(`[data-day="${cursor}"]`)
    el?.focus({ preventScroll: true })
  }, [open, cursor, pos])

  const onGridKey = (e: React.KeyboardEvent) => {
    const p = parse(cursor)!
    const weekday = new Date(Date.UTC(p.y, p.m, p.d)).getUTCDay()
    const moves: Record<string, () => string> = {
      ArrowLeft: () => addDays(cursor, -1),
      ArrowRight: () => addDays(cursor, 1),
      ArrowUp: () => addDays(cursor, -7),
      ArrowDown: () => addDays(cursor, 7),
      PageUp: () => addMonths(cursor, -1),
      PageDown: () => addMonths(cursor, 1),
      Home: () => addDays(cursor, -weekday),
      End: () => addDays(cursor, 6 - weekday),
    }
    if (moves[e.key]) {
      e.preventDefault()
      setCursor(moves[e.key]())
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      pick(cursor)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      close()
    } else if (e.key === 'Tab') {
      close(false)
    }
  }

  const cp = parse(cursor) ?? parse(today)!
  const first = new Date(Date.UTC(cp.y, cp.m, 1)).getUTCDay()
  const daysInMonth = new Date(Date.UTC(cp.y, cp.m + 1, 0)).getUTCDate()
  const cells: (string | null)[] = [
    ...Array.from({ length: first }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => keyOf(cp.y, cp.m, i + 1)),
  ]
  while (cells.length % 7) cells.push(null)

  const prevMonthLast = addDays(keyOf(cp.y, cp.m, 1), -1)
  const nextMonthFirst = addDays(keyOf(cp.y, cp.m, daysInMonth), 1)
  const canPrev = !min || prevMonthLast >= min
  const canNext = !max || nextMonthFirst <= max

  return (
    <>
      <button
        ref={buttonRef}
        id={id}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={ariaLabel ? `${ariaLabel}${display ? `, ${display}` : ''}` : undefined}
        onClick={() => (open ? close(false) : openPicker())}
        onKeyDown={e => { if (e.key === 'ArrowDown' && !open) { e.preventDefault(); openPicker() } }}
        className="w-full h-[42px] flex items-center justify-between gap-2 pl-3 pr-2.5 bg-surface border border-line rounded-lg text-left focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand transition"
      >
        <span className={`text-sm truncate ${display ? 'text-fg' : 'text-fg-3'}`}>{display ?? 'Select a date'}</span>
        <svg aria-hidden width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0 text-fg-2">
          <rect x="3" y="4" width="18" height="18" rx="2" />
          <line x1="16" y1="2" x2="16" y2="6" />
          <line x1="8" y1="2" x2="8" y2="6" />
          <line x1="3" y1="10" x2="21" y2="10" />
        </svg>
      </button>

      {open && createPortal(
        <div
          ref={popRef}
          role="dialog"
          aria-label="Choose a date"
          style={{ position: 'fixed', top: pos?.top ?? -9999, left: pos?.left ?? -9999, width: pos?.width ?? 288 }}
          className="z-[60] rounded-xl border border-line bg-card shadow-2xl p-3"
        >
          <div className="flex items-center justify-between mb-2">
            <button
              type="button"
              onClick={() => setCursor(addMonths(cursor, -1))}
              disabled={!canPrev}
              aria-label="Previous month"
              className="w-8 h-8 rounded-lg text-fg-2 hover:text-fg hover:bg-card-hover disabled:opacity-30 disabled:hover:bg-transparent"
            >
              ‹
            </button>
            <p aria-live="polite" className="text-sm font-semibold text-fg">{monthLabel(cp.y, cp.m)}</p>
            <button
              type="button"
              onClick={() => setCursor(addMonths(cursor, 1))}
              disabled={!canNext}
              aria-label="Next month"
              className="w-8 h-8 rounded-lg text-fg-2 hover:text-fg hover:bg-card-hover disabled:opacity-30 disabled:hover:bg-transparent"
            >
              ›
            </button>
          </div>

          <div className="grid grid-cols-7 mb-1">
            {WEEKDAYS.map(w => (
              <span key={w} className="text-center text-[11px] font-medium text-fg-3 py-1">{w}</span>
            ))}
          </div>

          <div ref={gridRef} role="group" aria-label="Days" onKeyDown={onGridKey} className="grid grid-cols-7 gap-0.5">
            {cells.map((key, i) => {
              if (!key) return <span key={`e${i}`} />
              const disabled = outOfRange(key)
              const selected = key === value
              const isToday = key === today
              return (
                <button
                  key={key}
                  type="button"
                  data-day={key}
                  tabIndex={key === cursor ? 0 : -1}
                  aria-pressed={selected}
                  aria-disabled={disabled || undefined}
                  aria-current={isToday ? 'date' : undefined}
                  onClick={() => pick(key)}
                  className={`h-9 rounded-lg text-sm tabular-nums transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-focus ${
                    selected
                      ? 'bg-focus text-white font-semibold'
                      : disabled
                        ? 'text-fg-3/40 cursor-not-allowed'
                        : `text-fg hover:bg-card-hover ${isToday ? 'ring-1 ring-inset ring-fg-3' : ''}`
                  }`}
                >
                  {Number(key.slice(8))}
                </button>
              )
            })}
          </div>

          {!outOfRange(today) && value !== today && (
            <div className="mt-2 pt-2 border-t border-line flex justify-end">
              <button type="button" onClick={() => pick(today)} className="text-xs font-medium text-fg-2 hover:text-fg">
                Today
              </button>
            </div>
          )}
        </div>,
        document.body
      )}
    </>
  )
}
