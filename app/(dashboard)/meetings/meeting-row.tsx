'use client'

import { type FlatBooking, bookingTitle, formatTime, senateTypeBadgeColors, DEFAULT_SENATE_BADGE } from './shared'
import { STATUS_DEFINITIONS, statusPillClasses, statusTextClasses, type BookingStatus } from '@/lib/booking-status'

/**
 * One meeting in the /meetings list (issue #306).
 *
 * Leads with what a member needs to get there: when to arrive (the meeting's
 * start, not the reservation window, which is for setup and lives in the
 * detail panel), what it is, and where. The form type is gone from the face.
 *
 * Any status but Reserved carries its "what to do" line under the row, so a
 * member learns what Waitlisted or Alternate Room means where they meet it
 * rather than in a separate glossary.
 */
export default function MeetingRow({
  booking: b,
  onSelect,
  past = false,
}: {
  booking: FlatBooking
  onSelect: (b: FlatBooking) => void
  past?: boolean
}) {
  const cancelled = b.status === 'Cancelled'
  const definition = STATUS_DEFINITIONS[b.status as BookingStatus]
  const explain = !past && b.status !== 'Reserved' && definition
  const strike = cancelled ? 'line-through decoration-danger' : ''

  return (
    <button
      type="button"
      onClick={() => onSelect(b)}
      className={`w-full text-left flex gap-3 sm:gap-4 px-4 sm:px-5 py-3.5 hover:bg-card-hover focus-visible:bg-card-hover focus:outline-none transition-colors ${past ? 'opacity-70' : ''}`}
    >
      <div className={`w-[4.75rem] sm:w-20 flex-shrink-0 pt-0.5 text-sm font-semibold text-fg whitespace-nowrap ${strike}`}>
        {formatTime(b.meetingTime)}
      </div>

      <div className="flex-1 min-w-0">
        <div className="flex items-start justify-between gap-3">
          <p className="font-semibold text-fg truncate min-w-0" title={bookingTitle(b)}>{bookingTitle(b)}</p>
          <span className={`flex-shrink-0 rounded-md px-2 py-0.5 text-xs font-semibold ${statusPillClasses[b.status] || 'bg-field text-fg-2'}`}>
            {b.status}
          </span>
        </div>
        <div className="mt-0.5 flex items-center gap-2 min-w-0">
          <p className="text-sm text-fg-2 truncate min-w-0" title={`${b.scopeLabel} · ${b.location}`}>
            <span className={strike}>{b.location}</span>
            <span className="text-fg-3"> · </span>
            {b.scopeLabel}
          </p>
          {b.senateType && (
            <span className={`text-xs font-medium px-2 py-0.5 rounded-full flex-shrink-0 ${senateTypeBadgeColors[b.senateType] || DEFAULT_SENATE_BADGE}`}>
              {b.senateType}
            </span>
          )}
        </div>
        {explain && (
          <p className={`mt-1 text-xs ${statusTextClasses[b.status] || 'text-fg-2'}`}>{definition.action}</p>
        )}
      </div>
    </button>
  )
}
