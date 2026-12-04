'use client'

import { Fragment } from 'react'
import { formatScopeLabel, type BookingScope, type Division } from '@/lib/booking-scope'
import { joinStatus, resolveSplit, splitOf, statusCellHex, type MeetingStatus, type OpsStatus, type SplitStatus } from '@/lib/booking-status'

interface WeeklyOccurrence {
  id: string
  occurrence_date: string
  room_name: string | null
  start_time: string | null
  end_time: string | null
  /** Overrides the series meeting time for this date; null inherits (issue #126). */
  meeting_time: string | null
  meeting_status: MeetingStatus | null
  is_virtual: boolean | null
  ops_status: OpsStatus | null
  reservation_code: string | null
  senate_type: string | null
  /** Overrides the booking's purpose for this date; null inherits (issue #55). */
  purpose: string | null
  /** Overrides the booking's hidden flag; null inherits (issue #55). */
  hidden: boolean | null
  /** Marks this single occurrence as an event. Authoritative, not an override (issue #55). */
  is_event: boolean
}

interface WeeklyBooking {
  id: string
  body_id: string
  purpose: string
  is_event: boolean
  hidden: boolean
  bodies: { name: string } | null
  creator_role: string | null
  scope: BookingScope
  division: Division | null
  booking_bodies: { body_id: string; bodies: { name: string } | null }[] | null
  weekly_room_bookings: {
    id: string
    room_name: string
    start_date: string
    end_date: string
    start_time: string
    end_time: string
    meeting_time: string | null
    meeting_status: MeetingStatus | null
    is_virtual: boolean | null
    ops_status: OpsStatus | null
    reservation_code: string | null
    weekly_room_occurrences: WeeklyOccurrence[]
  }[] | null
}

interface WeeklyBookingGridProps {
  bookings: WeeklyBooking[]
  /**
   * Required, including for a view-only admin: a cell opens the edit form for
   * an admin who can write and the read-only details for one who cannot
   * (issues #217, #225). Which of the two is the caller's decision; the grid
   * only says which week was clicked.
   */
  onBookingClick: (booking: WeeklyBooking, occurrenceDate?: string) => void
}


const WEEKDAY_LABELS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

/** Monday-first weekday index (Mon = 0 … Sun = 6). */
function weekdayIndex(dateStr: string): number {
  return (new Date(dateStr + 'T00:00:00').getDay() + 6) % 7
}

function getMondayKey(dateStr: string): string {
  const d = new Date(dateStr + 'T00:00:00')
  const day = d.getDay()
  const diff = day === 0 ? -6 : 1 - day
  d.setDate(d.getDate() + diff)
  return d.toISOString().slice(0, 10)
}

function formatTime(time: string) {
  const [h, m] = time.split(':')
  const hour = parseInt(h)
  const ampm = hour >= 12 ? 'PM' : 'AM'
  const displayHour = hour % 12 || 12
  return `${displayHour}:${m} ${ampm}`
}

/**
 * A cell's colour is the one status the meeting and the room come to together
 * (joinStatus): an admin reads the grid for what needs doing, so a request
 * still waiting on Operational Affairs stays orange rather than turning into
 * the Cancelled the body's members see.
 */
function cellOf(split: SplitStatus): { label: string; hex: string } {
  const joined = joinStatus(split)
  const parts = [split.meetingStatus, split.isVirtual ? 'Online' : null, split.opsStatus && `Room ${split.opsStatus}`].filter(Boolean)
  return { label: parts.join(' · '), hex: (joined && statusCellHex[joined]) ?? '#1e3a5f' }
}

export default function WeeklyBookingGrid({ bookings, onBookingClick }: WeeklyBookingGridProps) {
  const active = bookings
    .filter(b => joinStatus(splitOf(b.weekly_room_bookings?.[0])) !== 'Cancelled')
    .sort((a, b) => {
      const wa = a.weekly_room_bookings?.[0]
      const wb = b.weekly_room_bookings?.[0]
      if (!wa || !wb) return 0
      const dayA = weekdayIndex(wa.start_date)
      const dayB = weekdayIndex(wb.start_date)
      if (dayA !== dayB) return dayA - dayB
      return wa.start_time.localeCompare(wb.start_time)
    })

  if (active.length === 0) return null

  const weekSet = new Set<string>()
  active.forEach(b => {
    b.weekly_room_bookings?.[0]?.weekly_room_occurrences?.forEach(o => {
      weekSet.add(getMondayKey(o.occurrence_date))
    })
  })
  const todayMonday = getMondayKey(new Date().toISOString().slice(0, 10))
  const weeks = Array.from(weekSet).sort().filter(wk => wk >= todayMonday)

  if (weeks.length === 0) return null

  return (
    <div className="border border-[#1e5080] rounded-xl p-4 bg-[#0f2a4a]">
      <p className="text-xs font-semibold text-[#93b8d8] mb-3 uppercase tracking-wide">Occurrence Overview</p>
      <div className="overflow-x-auto">
        <table className="border-separate border-spacing-1 text-xs">
          <thead>
            <tr>
              <th aria-hidden className="pb-0.5" />
              <th
                colSpan={weeks.length}
                className="text-left text-[10px] text-[#6a96bb] font-semibold uppercase tracking-wide pb-0.5"
              >
                Week of
              </th>
            </tr>
            <tr>
              <th className="text-left text-[#6a96bb] font-medium pr-4 pb-1 whitespace-nowrap">Booking</th>
              {weeks.map(wk => (
                <th key={wk} className="text-[#6a96bb] font-medium pb-1 min-w-[28px]">
                  {new Date(wk + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {active.map((b, i) => {
              const w = b.weekly_room_bookings![0]
              const code = w.reservation_code?.trim()
              const day = weekdayIndex(w.start_date)
              const prevBooking = i > 0 ? active[i - 1].weekly_room_bookings?.[0] : null
              const showDayHeader = !prevBooking || weekdayIndex(prevBooking.start_date) !== day
              const occMap = new Map<string, WeeklyOccurrence>()
              w.weekly_room_occurrences?.forEach(o => occMap.set(getMondayKey(o.occurrence_date), o))
              return (
                <Fragment key={b.id}>
                {showDayHeader && (
                  <tr>
                    <td
                      colSpan={weeks.length + 1}
                      className="pt-2.5 pb-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#6a96bb]"
                    >
                      {WEEKDAY_LABELS[day]}
                    </td>
                  </tr>
                )}
                <tr>
                  {/*
                    Named for who the booking is for, not the body that owns the
                    row: a divisional booking shows its division, and a multi-body
                    one its owner plus the others (issue #133).

                    The reservation code leads, because the forms we have to
                    cross-reference this grid against identify a booking by code
                    alone and never by name (issue #186). It is optional and often
                    absent, so the row falls back to starting with the name.
                  */}
                  <td className="pr-4 text-[#93b8d8] whitespace-nowrap py-0.5">
                    {code ? `${code} · ` : ''}
                    {formatScopeLabel(b, (b.booking_bodies ?? []).map(x => ({ id: x.body_id, name: x.bodies?.name ?? '' }))).short}
                    {' — '}{formatTime(w.start_time)}
                  </td>
                  {weeks.map(wk => {
                    const occ = occMap.get(wk)
                    if (!occ) return <td key={wk} />
                    const { label, hex } = cellOf(resolveSplit(occ, w))
                    return (
                      <td key={wk} className="py-0.5">
                        <button
                          onClick={() => onBookingClick(b, occ.occurrence_date)}
                          title={`${occ.occurrence_date}: ${label}`}
                          style={{ backgroundColor: hex }}
                          className="w-10 h-5 rounded hover:opacity-70 transition-opacity block"
                        />
                      </td>
                    )
                  })}
                </tr>
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
