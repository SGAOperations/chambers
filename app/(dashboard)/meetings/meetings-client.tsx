'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import BookingDetailModal from './booking-detail-modal'
import CalendarView from './calendar-view'
import CallForProgramsBanner from './call-for-programs-banner'
import MeetingRow, { StatusChip, dayLabel } from './meeting-row'
import { wantsSenateSession } from '@/lib/senate-types'
import {
  type FlatBooking,
  type MemberFilter,
  type MyRoomsResponse,
  MEMBER_FILTERS,
  bookingTitle,
  flattenMyRooms,
  formatTime,
} from './shared'

type ViewMode = 'list' | 'calendar'

/** How many upcoming meetings it takes before search and filters are worth showing. */
const TOOLS_FROM = 12

/** The meeting coming up next, with what a member needs to get there. */
function NextMeeting({ booking: b, today, onSelect }: { booking: FlatBooking; today: string; onSelect: (b: FlatBooking) => void }) {
  const cancelled = b.status === 'Cancelled'
  const strike = cancelled ? 'line-through decoration-danger' : ''
  return (
    <button
      type="button"
      onClick={() => onSelect(b)}
      className="w-full text-left rounded-xl border border-line bg-card hover:bg-card-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-focus px-4 sm:px-5 py-4 transition-colors"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-widest text-fg-3">Next meeting</p>
          <p className={`mt-1 text-lg font-semibold text-fg ${strike}`}>
            {dayLabel(b.date, today)}, {formatTime(b.meetingTime)}
          </p>
          <p className="text-sm text-fg-2 truncate">
            <span className="text-fg">{bookingTitle(b)}</span>
            <span className="text-fg-3"> · </span>
            <span className={strike}>{b.location}</span>
          </p>
        </div>
        <StatusChip status={b.status} />
      </div>
    </button>
  )
}

function MeetingList({
  rows, today, showTitle, past, onSelect,
}: {
  rows: FlatBooking[]
  today: string
  showTitle: boolean
  past?: boolean
  onSelect: (b: FlatBooking) => void
}) {
  return (
    <div className="divide-y divide-line border border-line rounded-xl overflow-hidden bg-card">
      {rows.map(b => <MeetingRow key={b.id} booking={b} today={today} showTitle={showTitle} onSelect={onSelect} past={past} />)}
    </div>
  )
}

/**
 * /meetings (issue #306): one chronological list of the meetings a member's
 * bodies have, grouped by day, with the last two weeks folded away underneath.
 *
 * Replaces My Rooms' two views of the same data -- the "Next N days" cards and
 * the All Bookings section below them -- and its default month calendar, which
 * was unusable on a phone. The calendar stays as an optional view.
 */
export default function MeetingsClient({
  initialBookings,
  initialSenateTypePreferences,
  today,
  pastSince,
}: {
  initialBookings: FlatBooking[]
  initialSenateTypePreferences: Record<string, boolean>
  today: string
  pastSince: string
}) {
  // Seeded from the server render rather than fetched on mount, so the first
  // paint is the real list instead of a skeleton that swaps out a frame later.
  const [all, setAll] = useState<FlatBooking[]>(initialBookings)
  // A refetch keeps the list on screen and says it is updating, rather than
  // blanking the page to a skeleton (issue #306).
  const [refreshing, setRefreshing] = useState(false)
  const [detailBooking, setDetailBooking] = useState<FlatBooking | null>(null)
  const [viewMode, setViewMode] = useState<ViewMode>('list')
  const [search, setSearch] = useState('')
  const [memberFilter, setMemberFilter] = useState<MemberFilter>('All')
  const [senateTypePreferences, setSenateTypePreferences] =
    useState<Record<string, boolean>>(initialSenateTypePreferences)
  // Memoised on `today` so the listener registered below is not re-bound on every
  // render, and so it can never capture a stale boundary.
  const fetchBookings = useCallback(async () => {
    setRefreshing(true)
    try {
      // /api/my-rooms resolves visibility and per-booking manage rights across the full scope, so
      // this needs no second round trip to auth + board_memberships.
      const res = await fetch('/api/my-rooms')
      if (!res.ok) return
      const data: MyRoomsResponse = await res.json()
      setSenateTypePreferences(data.senateTypePreferences || {})
      // Same `today` the server filtered against. A tab left open across midnight
      // keeps yesterday's boundary until the next navigation.
      setAll(flattenMyRooms(data, today, { pastSince }))
    } finally {
      setRefreshing(false)
    }
  }, [today, pastSince])

  useEffect(() => {
    // The Senate session-type preference lives in the Settings modal, which can
    // be opened over this page; refetch so a change there is reflected here.
    window.addEventListener('chambers:senate-prefs-updated', fetchBookings)
    return () => window.removeEventListener('chambers:senate-prefs-updated', fetchBookings)
  }, [fetchBookings])

  // Search and the Senate preference narrow everything; the status filter is
  // applied on top so its counts can say how many each choice would show.
  const searched = useMemo(() => {
    const q = search.trim().toLowerCase()
    return all.filter(b => {
      // The same rule the update emails and dashboard alerts apply, so what this
      // page hides and what Chambers stops sending you cannot drift apart (#92, #93).
      if (!wantsSenateSession(senateTypePreferences, b.bodyName, b.senateType)) return false
      if (q && !(b.location.toLowerCase().includes(q) || b.purpose.toLowerCase().includes(q) || b.scopeLabel.toLowerCase().includes(q) || b.bodyName.toLowerCase().includes(q))) return false
      return true
    })
  }, [all, search, senateTypePreferences])

  const upcomingSearched = useMemo(() => searched.filter(b => b.date >= today), [searched, today])
  const counts = useMemo(() => {
    const c = {} as Record<MemberFilter, number>
    for (const f of Object.keys(MEMBER_FILTERS) as MemberFilter[]) {
      c[f] = upcomingSearched.filter(b => MEMBER_FILTERS[f](b.status)).length
    }
    return c
  }, [upcomingSearched])

  const visible = useMemo(
    () => searched.filter(b => MEMBER_FILTERS[memberFilter](b.status)),
    [searched, memberFilter]
  )
  const upcoming = visible.filter(b => b.date >= today)
  // Most recent first: the meeting someone is looking for is usually last week's.
  const past = visible.filter(b => b.date < today).reverse()

  const filtersActive = search.trim() !== '' || memberFilter !== 'All'
  // Most members have one meeting a week; search and filters only earn their
  // space on a long list (issue #306). Kept while in use, so filtering down
  // below the threshold doesn't hide the controls being used.
  const showTools = filtersActive || all.filter(b => b.date >= today).length > TOOLS_FROM
  // With one meeting throughout, its name is said once rather than on every row.
  const titles = new Set(visible.map(bookingTitle))
  const oneMeeting = titles.size === 1
  const [next, ...later] = upcoming
  const detailIsPast = !!detailBooking && detailBooking.date < today

  return (
    <div className="space-y-6">
      <CallForProgramsBanner />

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex items-baseline gap-3">
          <h1 className="text-2xl font-bold text-fg">Meetings</h1>
          <span aria-live="polite" className="text-xs text-fg-3">{refreshing ? 'Updating…' : ''}</span>
        </div>
        <div role="group" aria-label="View" className="flex rounded-lg border border-line overflow-hidden text-sm">
          {(['list', 'calendar'] as ViewMode[]).map(mode => (
            <button
              key={mode}
              type="button"
              onClick={() => setViewMode(mode)}
              aria-pressed={viewMode === mode}
              className={`px-3 py-1.5 font-medium capitalize transition-colors ${
                viewMode === mode ? 'bg-card-hover text-fg' : 'bg-card text-fg-2 hover:text-fg'
              }`}
            >
              {mode}
            </button>
          ))}
        </div>
      </div>

      {showTools && (
        <div className="space-y-3">
          <input
            type="search"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search by room, purpose, or body…"
            aria-label="Search meetings"
            className="w-full px-3 py-2 rounded-lg bg-field border border-line text-sm text-fg placeholder:text-fg-3 focus:outline-none focus:border-focus"
          />
          <div role="group" aria-label="Show" className="flex flex-wrap items-center gap-2">
            {(Object.keys(MEMBER_FILTERS) as MemberFilter[]).map(f => (
              <button
                key={f}
                type="button"
                onClick={() => setMemberFilter(f)}
                aria-pressed={memberFilter === f}
                className={`px-3 py-1.5 rounded-full text-sm font-medium border transition-colors ${
                  memberFilter === f
                    ? 'bg-card-hover text-fg border-fg-3'
                    : 'bg-card text-fg-2 border-line hover:text-fg'
                }`}
              >
                {f} <span className="text-fg-3 tabular-nums">{counts[f]}</span>
              </button>
            ))}
            {filtersActive && (
              <button
                type="button"
                onClick={() => { setSearch(''); setMemberFilter('All') }}
                className="text-xs text-fg-2 hover:text-fg font-medium ml-1"
              >
                Clear
              </button>
            )}
          </div>
        </div>
      )}

      {all.length === 0 ? (
        <div className="rounded-xl border border-line bg-card px-5 py-8 text-center space-y-1">
          <p className="text-fg font-semibold">No meetings yet</p>
          <p className="text-sm text-fg-2">When your bodies book a room for this semester, it shows up here.</p>
        </div>
      ) : viewMode === 'calendar' ? (
        visible.length === 0
          ? <p className="text-fg-3 text-sm">No meetings match.</p>
          : <CalendarView bookings={visible} onSelect={setDetailBooking} today={today} />
      ) : (
        <div className="space-y-4">
          {!next ? (
            <p className="text-fg-3 text-sm">
              {filtersActive ? 'No upcoming meetings match.' : 'No upcoming meetings.'}
            </p>
          ) : (
            <>
              <NextMeeting booking={next} today={today} onSelect={setDetailBooking} />
              {later.length > 0 && (
                <section className="space-y-2">
                  <h2 className="text-sm font-semibold text-fg-2">Later</h2>
                  <MeetingList rows={later} today={today} showTitle={!oneMeeting} onSelect={setDetailBooking} />
                </section>
              )}
            </>
          )}

          {past.length > 0 && (
            <details className="group">
              <summary className="cursor-pointer select-none list-none inline-flex items-center gap-2 py-1 text-sm font-medium text-fg-2 hover:text-fg [&::-webkit-details-marker]:hidden">
                <svg aria-hidden viewBox="0 0 20 20" className="w-4 h-4 text-fg-3 transition-transform group-open:rotate-90" fill="currentColor">
                  <path d="M7.5 4.5 13 10l-5.5 5.5-1.4-1.4L10.2 10 6.1 5.9z" />
                </svg>
                Past two weeks <span className="text-fg-3 tabular-nums">{past.length}</span>
              </summary>
              <div className="mt-2">
                <MeetingList rows={past} today={today} showTitle={!oneMeeting} past onSelect={setDetailBooking} />
              </div>
            </details>
          )}
        </div>
      )}

      {detailBooking && (
        <BookingDetailModal
          booking={detailBooking}
          isLeadership={detailBooking.canManage}
          isPast={detailIsPast}
          siblings={all.filter(b => b.bookingId === detailBooking.bookingId && b.date >= today)}
          onClose={() => setDetailBooking(null)}
          onChanged={() => {
            setDetailBooking(null)
            fetchBookings()
          }}
        />
      )}
    </div>
  )
}
