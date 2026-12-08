'use client'

import { type FlatBooking, bookingTitle, formatDate, formatTime, relativeDay, senateTypeBadgeColors, DEFAULT_SENATE_BADGE } from './shared'
import { statusPillClasses } from '@/lib/booking-status'

/** The status a meeting normally has. It gets no chip; anything else does. */
export const USUAL_STATUS = 'Reserved'

export function StatusChip({ status, className = '' }: { status: string; className?: string }) {
  if (status === USUAL_STATUS) return null
  return (
    <span className={`${className} flex-shrink-0 self-start sm:self-auto rounded-md px-1.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ${statusPillClasses[status] || 'bg-field text-fg-2'}`}>
      {status}
    </span>
  )
}

/** "Today" / "Tomorrow", else "Tue, Dec 15". */
export function dayLabel(date: string, today: string) {
  return relativeDay(date, today) ?? formatDate(date)
}

/**
 * One meeting in the /meetings list (issue #306), on one line.
 *
 * Most members have one meeting a week, so the list is mostly the same
 * meeting on different dates. Each row is a single line: the date, the time,
 * the meeting (left out when every row is the same one), the room, and a
 * status chip only when the status isn't the usual Reserved.
 */
export default function MeetingRow({
  booking: b,
  today,
  showTitle,
  onSelect,
  past = false,
}: {
  booking: FlatBooking
  today: string
  /** False when every row is the same meeting, named once above the list. */
  showTitle: boolean
  onSelect: (b: FlatBooking) => void
  past?: boolean
}) {
  const cancelled = b.status === 'Cancelled'
  const strike = cancelled ? 'line-through decoration-danger' : ''
  const changedRoom = b.status === 'Alternate Room' || b.status === 'Alternate Room and Time'
  const changedTime = b.status === 'Alternate Time' || b.status === 'Alternate Room and Time'

  return (
    <button
      type="button"
      onClick={() => onSelect(b)}
      className={`w-full text-left flex items-center gap-3 px-4 py-2.5 text-sm hover:bg-card-hover focus-visible:bg-card-hover focus:outline-none transition-colors ${past ? 'opacity-70' : ''}`}
    >
      {/* Date and time side by side, or stacked on a phone to leave the meeting room. */}
      <span className="w-[6.25rem] sm:w-auto flex-shrink-0 flex flex-col sm:flex-row sm:gap-3">
        <span className={`sm:w-[6.5rem] font-medium text-fg whitespace-nowrap ${strike}`}>{dayLabel(b.date, today)}</span>
        <span className={`sm:w-[4.5rem] text-xs sm:text-sm tabular-nums whitespace-nowrap ${changedTime ? 'text-warning font-medium' : 'text-fg-2'} ${strike}`}>
          {formatTime(b.meetingTime)}
        </span>
      </span>
      <span className="flex-1 min-w-0 flex flex-col sm:flex-row sm:items-center sm:gap-2">
        {showTitle && (
          <span className="text-fg truncate min-w-0" title={bookingTitle(b)}>{bookingTitle(b)}</span>
        )}
        <span
          className={`truncate min-w-0 ${showTitle ? 'text-xs sm:text-sm sm:max-w-[45%]' : ''} ${changedRoom ? 'text-warning font-medium' : 'text-fg-2'} ${strike}`}
          title={b.location}
        >
          {b.location}
        </span>
        {b.senateType && (
          <span className={`hidden sm:inline text-[11px] font-medium px-1.5 py-0.5 rounded-full flex-shrink-0 ${senateTypeBadgeColors[b.senateType] || DEFAULT_SENATE_BADGE}`}>
            {b.senateType}
          </span>
        )}
        {/* Under the room on a phone, where there's no width for it beside. */}
        <StatusChip status={b.status} className="sm:hidden mt-1" />
      </span>
      <StatusChip status={b.status} className="hidden sm:inline-block" />
    </button>
  )
}
