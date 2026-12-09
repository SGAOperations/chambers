'use client'

import { useState, useEffect, useCallback, useMemo } from 'react'
import SpaceBookingModal from './space-booking-modal'
import SpaceBookingDetails from './space-booking-details'
import { Skeleton } from '@/app/_components/skeleton'
import { useIdentity } from '../identity-context'
import { canWriteAdmin } from '@/lib/admin-roles'
import { IEMS_BLACKOUT_SPACE_NAME } from '@/lib/iems-blackouts'
import { BlackoutsPanel } from '../bookings/sga-spaces-tab'
import DateField from '@/app/_components/date-field'
import DayTimeline, { formatMinute, type DayRowSpec } from '@/app/_components/day-timeline'
import { DAY_END, OPEN_MINUTE, earliestStart, freeSpaceIds, layoutSpacesDay, minuteToIso, slotAt } from '@/lib/spaces-day'
import { addDays, formatLongDate, relativeDay } from '../meetings/shared'

interface Space {
  id: string
  name: string
  capacity: number
}

interface Booking {
  id: string
  space_id: string
  creator_id: string
  title: string
  start_time: string
  end_time: string
  attendee_ids: string[]
  external_attendees?: string[] | null
  creator_name: string | null
  /** The recurring series this booking is one week of (issue #112). */
  series_id: string | null
  /** That series' cadence, 'weekly' or 'biweekly' (issue #173). Null on a one-off. */
  series_frequency?: string | null
}

interface Blackout {
  id: string
  space_id: string | null
  start_time: string
  end_time: string
}

interface ModalSlot {
  /** The space whose row was clicked. */
  spaceId: string
  start: string
  end: string
  /** Spaces free for the whole selection. */
  freeSpaceIds: string[]
}

interface EditBooking {
  id: string
  spaceId: string
  creatorId: string
  title: string
  start: string
  end: string
  attendees: { id: string; full_name: string; email: string }[]
  externalAttendees: string[]
  seriesId: string | null
}

// Shown on first load, before the spaces are fetched.
function SGASpacesSkeleton() {
  return (
    <div className="space-y-5 animate-pulse">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <h1 className="text-2xl font-bold text-fg">SGA Spaces</h1>
        <Skeleton className="h-9 w-48 border border-line" />
      </div>
      <Skeleton className="h-[42px] w-72" />
      <Skeleton className="h-48 w-full border border-line rounded-xl" />
    </div>
  )
}

/** The wall clock, written as UTC the way space times are ('2 PM' is T14:00Z). */
function wallClockNow(): Date {
  const now = new Date()
  return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), now.getMinutes(), now.getSeconds()))
}

/** The track spans the bookable day: 7am to midnight. */
const SPAN = { start: OPEN_MINUTE, end: DAY_END }

const stepBtn = 'h-[42px] w-10 rounded-lg border border-line text-fg hover:bg-card-hover transition-colors disabled:opacity-30 disabled:cursor-not-allowed'

export default function SGASpacesPage() {
  const [spaces, setSpaces] = useState<Space[]>([])
  const [spacesLoading, setSpacesLoading] = useState(true)
  const [spacesError, setSpacesError] = useState(false)
  const [bookings, setBookings] = useState<Booking[]>([])
  const [blackouts, setBlackouts] = useState<Blackout[]>([])
  // The day shown, by the member's own clock, as the old week view went by.
  const [now, setNow] = useState(wallClockNow)
  useEffect(() => {
    const id = setInterval(() => setNow(wallClockNow()), 60_000)
    return () => clearInterval(id)
  }, [])
  const today = now.toISOString().slice(0, 10)
  const [date, setDate] = useState(today)
  const [remainingHours, setRemainingHours] = useState<number | null>(null)
  const [limitHours, setLimitHours] = useState<number>(18)
  const [minHoursAdvance, setMinHoursAdvance] = useState<number>(24)
  const [semesterEndDate, setSemesterEndDate] = useState<string | null>(null)
  // From the shell, which resolved them from the users row on the server.
  const { userId: currentUserId, isAdmin, isLeadership, isIEMS, adminRole } = useIdentity()
  const [modalSlot, setModalSlot] = useState<ModalSlot | null>(null)
  const [editBooking, setEditBooking] = useState<EditBooking | null>(null)
  // Someone else's booking, opened read-only (issue #142).
  const [viewBooking, setViewBooking] = useState<Booking | null>(null)
  const [calendarLoading, setCalendarLoading] = useState(false)

  // A view-only admin books nothing (#217) -- being an admin stops being the
  // thing that grants it, though Leadership still does.
  const canBook = (isAdmin && canWriteAdmin(adminRole)) || isLeadership

  // IEMS may black out the Conference Room for SGA events (issue #227). Offered
  // here because this page is the one IEMS already has -- Bookings, where admins
  // manage blackouts, is not theirs. A writing admin is not offered it: they
  // already manage every blackout from Bookings, without the one-room limit.
  // Shown only once the room is found, since the panel is useless without it.
  const iemsBlackoutSpace = isIEMS && !(isAdmin && canWriteAdmin(adminRole))
    ? spaces.find(s => s.name === IEMS_BLACKOUT_SPACE_NAME)
    : undefined
  const [showBlackouts, setShowBlackouts] = useState(false)

  // Handled explicitly rather than via getJson: on this page an empty list is a
  // meaningful answer ("no rooms configured"), so quietly substituting one for a
  // failed request would tell the user something untrue.
  //
  // Issue #53: /api/spaces returned a transient 401, r.json() resolved happily
  // with { error: 'Unauthorized' }, that object went into `spaces`, and the page
  // died on the next spaces.find(). The response shape is now checked before it
  // is trusted, so a bad response can only ever produce an error state.
  const loadSpaces = useCallback(async () => {
    setSpacesLoading(true)
    setSpacesError(false)
    try {
      const res = await fetch('/api/spaces')
      if (!res.ok) throw new Error(`/api/spaces responded ${res.status}`)

      const data: unknown = await res.json()
      if (!Array.isArray(data)) throw new Error('/api/spaces did not return a list')

      setSpaces(data as Space[])
    } catch (err) {
      console.error('Failed to load spaces:', err)
      setSpaces([])
      setSpacesError(true)
    } finally {
      setSpacesLoading(false)
    }
  }, [])

  useEffect(() => {
    loadSpaces()
  }, [loadSpaces])

  // Remaining hours only change when the user books or cancels -- not when the
  // calendar week changes. Keying this off `bookings` refetched it on every week
  // navigation and fired it twice on mount (once with the initial empty array).
  const fetchRemainingHours = useCallback(async () => {
    const res = await fetch('/api/spaces/remaining-hours')
    if (!res.ok) return
    const data = await res.json()
    setRemainingHours(data.remaining)
    setLimitHours(data.limit)
    if (data.min_hours_advance != null) setMinHoursAdvance(data.min_hours_advance)
    setSemesterEndDate(data.semester_end_date ?? null)
  }, [])

  useEffect(() => {
    fetchRemainingHours()
  }, [fetchRemainingHours])

  // Every space's bookings and blackouts for the one day shown.
  const fetchCalendarData = useCallback(async () => {
    setCalendarLoading(true)
    try {
      const res = await fetch(`/api/spaces/bookings?space_id=all&week_start=${minuteToIso(date, 0)}&week_end=${minuteToIso(date, DAY_END)}`)
      if (res.ok) {
        const data = await res.json()
        setBookings(data.bookings ?? [])
        setBlackouts(data.blackouts ?? [])
      }
    } finally {
      setCalendarLoading(false)
    }
  }, [date])

  useEffect(() => {
    fetchCalendarData()
  }, [fetchCalendarData])

  const handleBookingClick = useCallback(async (booking: Booking) => {
    const space = spaces.find(s => s.id === booking.space_id)
    if (!space) return
    let attendees: { id: string; full_name: string; email: string }[] = []
    if (booking.attendee_ids.length > 0) {
      const res = await fetch(`/api/users/by-ids?ids=${booking.attendee_ids.join(',')}`)
      if (res.ok) attendees = await res.json()
    }
    setEditBooking({
      id: booking.id,
      spaceId: booking.space_id,
      creatorId: booking.creator_id,
      title: booking.title,
      start: booking.start_time,
      end: booking.end_time,
      attendees,
      externalAttendees: booking.external_attendees ?? [],
      seriesId: booking.series_id ?? null,
    })
  }, [spaces])

  const rows = useMemo(() => layoutSpacesDay(date, spaces, bookings, blackouts), [date, spaces, bookings, blackouts])
  // Before this, nothing new can start: 7am, or the notice window on the next day or so.
  const earliest = earliestStart(date, new Date(now.getTime() + minHoursAdvance * 3_600_000).toISOString())
  const shade = earliest > OPEN_MINUTE ? [{ start: OPEN_MINUTE, end: earliest }] : []

  const timelineRows: DayRowSpec[] = rows.map(r => ({
    key: r.space.id,
    label: r.space.name,
    detail: `Capacity ${r.space.capacity}`,
    blocks: [
      ...r.blackouts.map(bl => ({ key: `bl-${bl.id}`, start: bl.start, end: bl.end, label: 'Blackout', tone: 'blocked' as const })),
      ...r.bookings.map(({ booking: b, start, end }) => {
        const own = !!currentUserId && b.creator_id === currentUserId
        return {
          key: b.id,
          start,
          end,
          label: b.title,
          sub: `${formatMinute(start)}–${formatMinute(end)}`,
          detail: own ? 'You' : b.creator_name ?? undefined,
          tone: own ? 'mine' as const : 'other' as const,
          // Your own opens to edit; anyone else's opens to read (issue #142).
          onClick: own ? () => handleBookingClick(b) : () => setViewBooking(b),
        }
      }),
    ],
  }))

  const bookAt = (spaceId: string, minute: number) => {
    const row = rows.find(r => r.space.id === spaceId)
    const slot = row && slotAt(row, minute, earliest)
    if (!slot) return
    setModalSlot({ spaceId, start: minuteToIso(date, slot.start), end: minuteToIso(date, slot.end), freeSpaceIds: freeSpaceIds(rows, slot) })
  }

  const modalSpace = modalSlot ? spaces.find(s => s.id === modalSlot.spaceId) : undefined
  const rel = relativeDay(date, today)
  const isToday = date === today

  if (spacesLoading) {
    return <SGASpacesSkeleton />
  }

  // Distinct from "no rooms configured", which renders the normal empty calendar
  // below. The failure that prompted this was transient and a reload cleared it,
  // so the useful thing to offer is another attempt.
  if (spacesError) {
    return (
      <div className="space-y-5">
        <h1 className="text-2xl font-bold text-fg">SGA Spaces</h1>
        <div className="border border-line rounded-xl bg-card p-6 max-w-md">
          <p className="text-fg font-medium mb-1">Couldn&apos;t load the spaces</p>
          <p className="text-sm text-fg-2 mb-4">
            Something went wrong reaching the server. This is usually temporary.
          </p>
          <button
            onClick={loadSpaces}
            className="py-2 px-4 bg-brand hover:bg-[#a50d26] text-white text-sm font-medium rounded-lg transition-colors"
          >
            Try again
          </button>
        </div>
      </div>
    )
  }

  return (
    <>
      {/*
        h-full so the calendar below can fill to the bottom of the page rather
        than stopping at a fixed height (issue #70). <main> in dashboard-shell is
        a flex-1 child of a `flex h-screen` row, so its content box is a definite
        height and h-full here resolves against it.

        gap-5 rather than space-y-5: the calendar is a flex child now, and
        space-y's margins are harder to reason about against flex-1 sizing.
      */}
      <div className="flex flex-col gap-5 h-full min-h-0">
        <div className="flex items-center justify-between flex-wrap gap-3 flex-shrink-0">
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="text-2xl font-bold text-fg">SGA Spaces</h1>
            {iemsBlackoutSpace && (
              <button
                onClick={() => setShowBlackouts(true)}
                className="py-2 px-4 border border-line text-fg-2 hover:text-fg hover:border-fg-2 text-sm font-medium rounded-lg transition-colors"
              >
                {IEMS_BLACKOUT_SPACE_NAME} blackouts
              </button>
            )}
          </div>
          {canBook && (remainingHours !== null ? (
            <div className="flex items-center gap-3 flex-wrap justify-end">
              <div className="flex items-center gap-2 bg-surface border border-line rounded-lg px-4 py-2">
                <span className="text-sm text-fg-2">This week:</span>
                <span className={`text-sm font-semibold ${remainingHours <= 2 ? 'text-warning' : 'text-fg'}`}>
                  {remainingHours.toFixed(1)} / {limitHours} hrs remaining
                </span>
              </div>
              {minHoursAdvance > 0 && (
                <div className="flex items-center gap-2 bg-surface border border-line rounded-lg px-4 py-2">
                  <span className="text-sm text-fg-2">{minHoursAdvance}h advance notice required</span>
                </div>
              )}
            </div>
          ) : (
            <Skeleton className="h-9 w-48 border border-line animate-pulse" />
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button type="button" aria-label="Previous day" disabled={date <= today} onClick={() => setDate(addDays(date, -1))} className={stepBtn}>‹</button>
          <div className="w-48"><DateField value={date} min={today} onChange={v => v && setDate(v)} aria-label="Day" /></div>
          <button type="button" aria-label="Next day" onClick={() => setDate(addDays(date, 1))} className={stepBtn}>›</button>
          {!isToday && (
            <button type="button" onClick={() => setDate(today)} className="h-[42px] px-3 rounded-lg border border-line text-sm text-fg hover:bg-card-hover">
              Today
            </button>
          )}
          <span className="ml-auto flex items-center gap-3 text-xs text-fg-2">
            <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm bg-brand/85 border border-brand" />Yours</span>
            <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm bg-card-hover border border-line" />Booked</span>
          </span>
        </div>

        <h2 className="text-sm font-semibold text-fg-2">
          {rel && <span className="text-fg">{rel} · </span>}{formatLongDate(date)}
        </h2>

        <div className={calendarLoading ? 'opacity-60 transition-opacity' : ''}>
          <DayTimeline
            rows={timelineRows}
            window={SPAN}
            nowMinute={isToday ? now.getUTCHours() * 60 + now.getUTCMinutes() : null}
            shade={shade}
            // Today opens where booking is still possible; another day, on its first booking.
            focusMinute={isToday ? earliest : null}
            onTrackClick={canBook ? bookAt : undefined}
            empty={<p className="text-fg-3 text-sm">No spaces have been set up.</p>}
          />
        </div>

        {/* Create booking modal */}
        {canBook && modalSlot && modalSpace && (
          <SpaceBookingModal
            spaceId={modalSpace.id}
            spaceName={modalSpace.name}
            busySpaceIds={spaces.filter(s => !modalSlot.freeSpaceIds.includes(s.id)).map(s => s.id)}
            initialStart={modalSlot.start}
            initialEnd={modalSlot.end}
            onClose={() => setModalSlot(null)}
            onSuccess={() => {
              setModalSlot(null)
              fetchCalendarData()
              fetchRemainingHours()
            }}
            spaces={spaces}
            semesterEndDate={semesterEndDate}
          />
        )}

        {/* IEMS's Conference Room blackouts (issue #227) */}
        {iemsBlackoutSpace && showBlackouts && (
          <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4" onClick={() => setShowBlackouts(false)}>
            <div className="bg-shell border border-line rounded-xl shadow-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
              <div className="flex items-center justify-between p-5 border-b border-line">
                <div>
                  <h3 className="text-base font-semibold text-fg">{IEMS_BLACKOUT_SPACE_NAME} Blackouts</h3>
                  <p className="text-xs text-fg-2 mt-0.5">
                    A blackout cancels any booking it overlaps, and everyone on it is emailed.
                  </p>
                </div>
                <button onClick={() => setShowBlackouts(false)} className="text-fg-2 hover:text-fg transition-colors" aria-label="Close">
                  <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                </button>
              </div>
              <div className="p-5">
                {/* The calendar behind refetches on every change: a new blackout
                    may have cancelled bookings it is still showing. */}
                <BlackoutsPanel spaces={spaces} onlySpace={iemsBlackoutSpace} onChange={fetchCalendarData} />
              </div>
            </div>
          </div>
        )}

        {/* Read-only view of someone else's booking (issue #142) */}
        {viewBooking && (
          <SpaceBookingDetails
            booking={viewBooking}
            spaceName={spaces.find(s => s.id === viewBooking.space_id)?.name ?? 'SGA Space'}
            onClose={() => setViewBooking(null)}
          />
        )}

        {/* Edit booking modal */}
        {editBooking && (
          <SpaceBookingModal
            spaceId={editBooking.spaceId}
            spaceName={spaces.find(s => s.id === editBooking.spaceId)?.name ?? 'SGA Space'}
            initialStart={editBooking.start}
            initialEnd={editBooking.end}
            editBookingId={editBooking.id}
            initialTitle={editBooking.title}
            initialAttendees={editBooking.attendees}
            initialExternalAttendees={editBooking.externalAttendees}
            spaces={spaces}
            minHoursAdvance={minHoursAdvance}
            onClose={() => setEditBooking(null)}
            onSuccess={() => {
              setEditBooking(null)
              fetchCalendarData()
              fetchRemainingHours()
            }}
            onCancelBooking={editBooking.creatorId === currentUserId ? async () => {
              const res = await fetch(`/api/spaces/bookings/${editBooking.id}`, { method: 'DELETE' })
              if (!res.ok) {
                const data = await res.json()
                throw new Error(data.error ?? 'Failed to cancel booking.')
              }
              setEditBooking(null)
              fetchCalendarData()
              fetchRemainingHours()
            } : undefined}
            seriesId={editBooking.seriesId}
            onCancelSeries={editBooking.creatorId === currentUserId && editBooking.seriesId ? async () => {
              const res = await fetch(`/api/spaces/series/${editBooking.seriesId}`, { method: 'DELETE' })
              if (!res.ok) {
                const data = await res.json()
                throw new Error(data.error ?? 'Failed to cancel the recurring booking.')
              }
              setEditBooking(null)
              fetchCalendarData()
              fetchRemainingHours()
            } : undefined}
            semesterEndDate={semesterEndDate}
          />
        )}
      </div>
    </>
  )
}
