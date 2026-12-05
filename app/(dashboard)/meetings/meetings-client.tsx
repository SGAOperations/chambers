'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import CancelModal from './cancel-modal'
import RevisionModal from './revision-modal'
import BookingDetailModal from './booking-detail-modal'
import CalendarView from './calendar-view'
import CallForProgramsBanner from './call-for-programs-banner'
import MeetingRow from './meeting-row'
import { wantsSenateSession } from '@/lib/senate-types'
import {
  type FlatBooking,
  type MemberFilter,
  type MyRoomsResponse,
  MEMBER_FILTERS,
  flattenMyRooms,
  formatLongDate,
  relativeDay,
} from './shared'

type ViewMode = 'list' | 'calendar'

/** Rows grouped under one heading per day, in the order given. */
function groupByDay(rows: FlatBooking[]): [string, FlatBooking[]][] {
  const days = new Map<string, FlatBooking[]>()
  for (const b of rows) {
    if (!days.has(b.date)) days.set(b.date, [])
    days.get(b.date)!.push(b)
  }
  return Array.from(days.entries())
}

function DayGroup({
  date, rows, today, past, onSelect,
}: {
  date: string
  rows: FlatBooking[]
  today: string
  past?: boolean
  onSelect: (b: FlatBooking) => void
}) {
  const rel = relativeDay(date, today)
  return (
    <section aria-label={formatLongDate(date)} className="space-y-2">
      <h3 className="flex items-baseline gap-2 text-sm">
        {rel && <span className={`font-semibold ${rel === 'Today' ? 'text-fg' : 'text-fg-2'}`}>{rel}</span>}
        <span className={rel ? 'text-fg-3' : 'font-semibold text-fg-2'}>{formatLongDate(date)}</span>
      </h3>
      <div className="divide-y divide-line border border-line rounded-xl overflow-hidden bg-card">
        {rows.map(b => <MeetingRow key={b.id} booking={b} onSelect={onSelect} past={past} />)}
      </div>
    </section>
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
  const [cancellingBooking, setCancellingBooking] = useState<{
    id: string
    type: 'One-Time Room' | 'Weekly Room' | 'Tabling'
    bodyName: string
    purpose: string
    location: string
    date: string
    occurrenceId?: string
    sessionCount?: number
  } | null>(null)
  const [revisingBooking, setRevisingBooking] = useState<{
    id: string
    type: 'One-Time Room' | 'Weekly Room' | 'Tabling'
    bodyName: string
    purpose: string
    location: string
  } | null>(null)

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

      {all.length > 0 && (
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
        <div className="space-y-6">
          {upcoming.length === 0 ? (
            <p className="text-fg-3 text-sm">
              {filtersActive ? 'No upcoming meetings match.' : 'Nothing coming up.'}
            </p>
          ) : (
            groupByDay(upcoming).map(([date, rows]) => (
              <DayGroup key={date} date={date} rows={rows} today={today} onSelect={setDetailBooking} />
            ))
          )}

          {past.length > 0 && (
            <details className="group">
              <summary className="cursor-pointer select-none list-none inline-flex items-center gap-2 py-1 text-sm font-medium text-fg-2 hover:text-fg [&::-webkit-details-marker]:hidden">
                <svg aria-hidden viewBox="0 0 20 20" className="w-4 h-4 text-fg-3 transition-transform group-open:rotate-90" fill="currentColor">
                  <path d="M7.5 4.5 13 10l-5.5 5.5-1.4-1.4L10.2 10 6.1 5.9z" />
                </svg>
                Past two weeks <span className="text-fg-3 tabular-nums">{past.length}</span>
              </summary>
              <div className="mt-4 space-y-6">
                {groupByDay(past).map(([date, rows]) => (
                  <DayGroup key={date} date={date} rows={rows} today={today} past onSelect={setDetailBooking} />
                ))}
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
          onClose={() => setDetailBooking(null)}
          onCancelClick={() => {
            const sessionCount = all.filter(b => b.bookingId === detailBooking.bookingId && b.date >= today).length
            setCancellingBooking({
              id: detailBooking.bookingId,
              type: detailBooking.type,
              bodyName: detailBooking.bodyName,
              purpose: detailBooking.purpose,
              location: detailBooking.location,
              date: detailBooking.date,
              occurrenceId: detailBooking.id,
              sessionCount,
            })
            setDetailBooking(null)
          }}
          onRevisionClick={() => {
            setRevisingBooking({
              id: detailBooking.bookingId,
              type: detailBooking.type,
              bodyName: detailBooking.bodyName,
              purpose: detailBooking.purpose,
              location: detailBooking.location,
            })
            setDetailBooking(null)
          }}
        />
      )}
      {cancellingBooking && (
        <CancelModal
          booking={cancellingBooking}
          onClose={() => setCancellingBooking(null)}
          onSuccess={() => {
            setCancellingBooking(null)
            fetchBookings()
          }}
        />
      )}
      {revisingBooking && (
        <RevisionModal
          booking={revisingBooking}
          onClose={() => setRevisingBooking(null)}
          onSuccess={() => setRevisingBooking(null)}
        />
      )}
    </div>
  )
}
