'use client'

import { useEffect, useRef, type ReactNode } from 'react'

/**
 * A day drawn horizontally: one row per place (a room, an SGA Space), with
 * what is on in it as blocks along a time track. Used by /meetings and SGA
 * Spaces, so both read the same way as Browse Rooms.
 *
 * Minutes throughout are minutes after midnight, Boston time.
 */

export type BlockTone = 'mine' | 'other' | 'changed' | 'cancelled' | 'blocked'

export interface DayBlock {
  key: string
  start: number
  end: number
  /** Inside the block when it fits, and in its tooltip unless `title` is set. */
  label: string
  /** The tooltip's name when the label is shortened. */
  title?: string
  /** A second line when there's room, e.g. the time. */
  sub?: string
  tone: BlockTone
  onClick?: () => void
}

export interface DayRowSpec {
  key: string
  label: string
  detail?: string | null
  blocks: DayBlock[]
}

const TONES: Record<BlockTone, string> = {
  mine: 'bg-brand/85 border-brand text-white hover:bg-brand',
  other: 'bg-card-hover border-line text-fg hover:border-fg-3',
  changed: 'bg-warning/20 border-warning text-fg hover:bg-warning/30',
  cancelled: 'bg-transparent border-dashed border-fg-3/60 text-fg-3 line-through hover:border-fg-3',
  blocked: 'bg-[repeating-linear-gradient(45deg,transparent,transparent_4px,rgba(148,163,184,0.15)_4px,rgba(148,163,184,0.15)_8px)] border-line text-fg-3',
}

export function formatMinute(minute: number): string {
  const h = Math.floor(minute / 60) % 24
  const m = minute % 60
  const suffix = h < 12 ? 'am' : 'pm'
  const h12 = h % 12 === 0 ? 12 : h % 12
  return m ? `${h12}:${String(m).padStart(2, '0')}${suffix}` : `${h12}${suffix}`
}

/** The label column on a narrow screen (w-28), which the track scrolls under. */
const LABEL_PX = 112

function hourLabel(hour: number): string {
  const h12 = hour % 12 === 0 ? 12 : hour % 12
  return `${h12}${hour < 12 ? 'a' : 'p'}`
}

export default function DayTimeline({
  rows,
  window: { start, end },
  nowMinute,
  onTrackClick,
  rowAction,
  empty,
  shade,
  minWidth = 'min-w-[600px]',
}: {
  rows: DayRowSpec[]
  window: { start: number; end: number }
  /** Draws the current-time line; null on any day but today. */
  nowMinute: number | null
  /** A click on empty track, at the minute clicked (rounded down to 15). */
  onTrackClick?: (rowKey: string, minute: number) => void
  /** Drawn at the end of a row, pinned to the right edge. */
  rowAction?: (row: DayRowSpec) => ReactNode
  empty?: ReactNode
  /** Time nothing new can start in (closed hours, the notice window), dimmed on every row. */
  shade?: { start: number; end: number }[]
  /** How wide the track is before it scrolls, as a literal Tailwind class. */
  minWidth?: string
}) {
  const span = end - start
  const pct = (minute: number) => (Math.min(Math.max(minute, start), end) - start) / span * 100
  const hours = Array.from({ length: span / 60 - 1 }, (_, i) => start / 60 + i + 1)

  // On a narrow screen the track scrolls: bring the first block into view.
  const scroller = useRef<HTMLDivElement>(null)
  const first = rows.length ? Math.min(...rows.flatMap(r => r.blocks.map(b => b.start))) : null
  useEffect(() => {
    const el = scroller.current
    if (!el || first === null || el.scrollWidth <= el.clientWidth) return
    const track = el.scrollWidth - LABEL_PX - 12
    el.scrollLeft = Math.max(0, (pct(first) / 100) * track - 24)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [first, start, end])

  if (rows.length === 0) return <>{empty ?? null}</>

  return (
    <div ref={scroller} className="overflow-x-auto rounded-xl border border-line bg-card">
      <div className={minWidth}>
        <div className="flex border-b border-line text-[11px] text-fg-3">
          <div className="w-28 sm:w-40 flex-shrink-0 sticky left-0 z-20 bg-card" />
          <div className="relative flex-1 h-6 mr-3">
            {hours.map(h => (
              <span key={h} className="absolute top-1.5 -translate-x-1/2" style={{ left: `${pct(h * 60)}%` }}>
                {hourLabel(h)}
              </span>
            ))}
          </div>
          {rowAction && <div className="w-24 flex-shrink-0" />}
        </div>

        {rows.map(row => (
          <div key={row.key} className="flex items-stretch border-b border-line/50 last:border-b-0">
            {/* Pinned left: in a narrow window the track scrolls under it. */}
            <div className="w-28 sm:w-40 flex-shrink-0 px-3 py-2 min-w-0 sticky left-0 z-20 bg-card flex flex-col justify-center">
              <p className="text-sm text-fg font-medium leading-tight truncate" title={row.label}>{row.label}</p>
              {row.detail && <p className="text-[11px] text-fg-3 leading-tight truncate">{row.detail}</p>}
            </div>
            <div
              className={`relative flex-1 h-11 my-1 mr-3 rounded bg-shell ${onTrackClick ? 'cursor-pointer' : ''}`}
              onClick={onTrackClick ? e => {
                if (e.target !== e.currentTarget) return
                const r = e.currentTarget.getBoundingClientRect()
                const minute = start + Math.floor(((e.clientX - r.left) / r.width) * span / 15) * 15
                onTrackClick(row.key, minute)
              } : undefined}
            >
              {hours.map(h => (
                <span key={h} className="absolute inset-y-0 w-px bg-line/40 pointer-events-none" style={{ left: `${pct(h * 60)}%` }} />
              ))}
              {shade?.filter(z => z.end > start && z.start < end).map(z => (
                <span
                  key={`${z.start}-${z.end}`}
                  className="absolute inset-y-0 bg-fg-3/10 pointer-events-none"
                  style={{ left: `${pct(z.start)}%`, width: `${pct(z.end) - pct(z.start)}%` }}
                />
              ))}
              {/* Under the blocks, so it never covers a name. */}
              {nowMinute !== null && nowMinute >= start && nowMinute <= end && (
                <span className="absolute -inset-y-1 w-0.5 bg-warning pointer-events-none" style={{ left: `${pct(nowMinute)}%` }} />
              )}
              {row.blocks
                .filter(b => b.end > start && b.start < end)
                .map(b => {
                  const tip = `${formatMinute(b.start)}–${formatMinute(b.end)} · ${b.title ?? b.label}`
                  const cls = `absolute inset-y-1 rounded-md border overflow-hidden text-left px-1.5 transition-colors ${TONES[b.tone]}`
                  const style = { left: `${pct(b.start)}%`, width: `${pct(b.end) - pct(b.start)}%` }
                  const body = (
                    <>
                      <span className="block truncate text-[11px] font-semibold leading-4 pt-0.5">{b.label}</span>
                      {b.sub && <span className="block truncate text-[10px] leading-3 opacity-80">{b.sub}</span>}
                    </>
                  )
                  return b.onClick ? (
                    <button key={b.key} type="button" title={tip} aria-label={tip} onClick={b.onClick} className={`${cls} focus:outline-none focus-visible:ring-2 focus-visible:ring-focus`} style={style}>
                      {body}
                    </button>
                  ) : (
                    <div key={b.key} title={tip} aria-label={tip} className={cls} style={style}>{body}</div>
                  )
                })}
            </div>
            {rowAction && (
              <div className="w-24 flex-shrink-0 pr-3 flex items-center justify-end">{rowAction(row)}</div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
