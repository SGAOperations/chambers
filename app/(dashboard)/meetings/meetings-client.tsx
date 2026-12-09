'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import BookingDetailModal from './booking-detail-modal'
import CalendarView from './calendar-view'
import CallForProgramsBanner from './call-for-programs-banner'
import DateField from '@/app/_components/date-field'
import DayTimeline, { formatMinute, type DayBlock, type DayRowSpec } from '@/app/_components/day-timeline'
import { wantsSenateSession } from '@/lib/senate-types'
import { statusPillClasses } from '@/lib/booking-status'
import { bostonWallClockNow } from '@/lib/boston-time'
import type { CommitteeMeeting } from '@/lib/committee-display'
import { busyWindow, dayWindow, layoutDay, toMinute, type DayMeeting } from '@/lib/meetings-day'
import {
  type FlatBooking,
  type MyRoomsResponse,
  addDays,
  flattenMyRooms,
  formatDate,
  formatLongDate,
  formatTime,
  relativeDay,
} from './shared'

type ViewMode = 'day' | 'calendar'

/** The status a meeting normally has. Anything else is said on the block. */
const USUAL_STATUS = 'Reserved'

function StatusChip({ status }: { status: string }) {
  if (status === USUAL_STATUS) return null
  return (
    <span className={`flex-shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ${statusPillClasses[status] || 'bg-field text-fg-2'}`}>
      {status}
    </span>
  )
}

/** Someone else's meeting, in the shape the detail panel reads. */
function asFlat(m: CommitteeMeeting): FlatBooking {
  return {
    id: m.id,
    bookingId: m.id,
    bodyId: '',
    type: 'One-Time Room',
    bodyName: m.bodyName,
    purpose: m.purpose?.trim() || m.bodyName,
    location: m.roomName ?? 'Online',
    date: m.date,
    startTime: m.startTime,
    endTime: m.endTime,
    meetingTime: m.meetingTime,
    status: m.status,
    split: m.split,
    reservationCode: null,
    senateType: null,
    canManage: false,
    scopeKey: m.bodyName,
    scopeLabel: m.bodyName,
    scopeFull: [m.bodyName],
  }
}

const dayMeeting = (b: FlatBooking, mine: boolean): DayMeeting => ({
  id: b.id,
  // Named by body: on a day of everyone's meetings "Weekly Meeting" says nothing.
  title: b.bodyName,
  bodyName: b.bodyName,
  room: b.location,
  meetingTime: b.meetingTime,
  endTime: b.endTime,
  status: b.status,
  purpose: b.purpose && b.purpose !== b.bodyName ? b.purpose : null,
  mine,
})

const stepBtn = 'h-[42px] w-10 rounded-lg border border-line text-fg hover:bg-card-hover transition-colors'

/**
 * /meetings (issue #306): one day of SGA meetings, by room, along a time
 * track, the way Browse Rooms draws the Registrar's rooms. The member's own
 * bodies' meetings are marked and come first; their next one is linked above.
 *
 * Most members have one meeting a week, so a list of only their own meetings
 * was mostly empty space. The day shows what else SGA has on around it. The
 * month calendar of their own meetings stays as the other view.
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
  const [all, setAll] = useState<FlatBooking[]>(initialBookings)
  const [detailBooking, setDetailBooking] = useState<FlatBooking | null>(null)
  const [viewMode, setViewMode] = useState<ViewMode>('day')
  const [date, setDate] = useState(today)
  const [senateTypePreferences, setSenateTypePreferences] =
    useState<Record<string, boolean>>(initialSenateTypePreferences)

  const fetchBookings = useCallback(async () => {
    const res = await fetch('/api/my-rooms')
    if (!res.ok) return
    const data: MyRoomsResponse = await res.json()
    setSenateTypePreferences(data.senateTypePreferences || {})
    setAll(flattenMyRooms(data, today, { pastSince }))
  }, [today, pastSince])

  useEffect(() => {
    // The Senate session-type preference lives in the Settings modal, which can
    // be opened over this page; refetch so a change there is reflected here.
    window.addEventListener('chambers:senate-prefs-updated', fetchBookings)
    return () => window.removeEventListener('chambers:senate-prefs-updated', fetchBookings)
  }, [fetchBookings])

  // Everyone's committee meetings and events on the day shown.
  const [day, setDay] = useState<{ date: string; meetings: CommitteeMeeting[] } | null>(null)
  // The day that last failed to load, so moving to another day clears it.
  const [failedDate, setFailedDate] = useState<string | null>(null)
  const [reload, setReload] = useState(0)
  useEffect(() => {
    let cancelled = false
    fetch(`/api/meetings/day?date=${date}`)
      .then(res => (res.ok ? res.json() : Promise.reject()))
      .then(data => { if (!cancelled) { setDay({ date, meetings: data.meetings ?? [] }); setFailedDate(null) } })
      .catch(() => { if (!cancelled) setFailedDate(date) })
    return () => { cancelled = true }
  }, [date, reload])

  // The member's own meetings, as the Senate preference leaves them.
  const mine = useMemo(
    () => all.filter(b => wantsSenateSession(senateTypePreferences, b.bodyName, b.senateType)),
    [all, senateTypePreferences]
  )
  // Their bodies by name, to mark a meeting of theirs on a day outside the
  // range /api/my-rooms covers.
  const myBodies = useMemo(() => new Set(all.flatMap(b => [b.bodyName, ...b.scopeFull])), [all])

  const myIds = useMemo(() => new Set(all.map(b => b.id)), [all])

  const flatById = useMemo(() => {
    const map = new Map<string, FlatBooking>()
    for (const m of day?.date === date ? day.meetings : []) map.set(m.id, asFlat(m))
    for (const b of mine) if (b.date === date) map.set(b.id, b)
    return map
  }, [day, date, mine])

  const layout = useMemo(() => {
    const ownToday = mine.filter(b => b.date === date).map(b => dayMeeting(b, true))
    const everyone = (day?.date === date ? day.meetings : []).map(m => dayMeeting(asFlat(m), myBodies.has(m.bodyName)))
    return layoutDay(ownToday, everyone)
  }, [mine, day, date, myBodies])

  const drawn = useMemo(() => layout.rows.flatMap(r => r.meetings), [layout])
  const span = useMemo(() => dayWindow([...drawn, ...layout.online]), [drawn, layout])
  // The day is wider than the screen; open it on the member's own meeting, else
  // where most of the day's meetings are, not on one at lunchtime.
  const focusMinute = useMemo(() => {
    const own = drawn.find(m => m.mine && m.status !== 'Cancelled')
    if (own) return toMinute(own.meetingTime)
    return busyWindow(drawn, span)?.start ?? null
  }, [drawn, span])

  const toBlock = (m: DayMeeting): DayBlock => ({
    key: m.id,
    start: toMinute(m.meetingTime),
    end: Math.max(toMinute(m.endTime), toMinute(m.meetingTime) + 15),
    // Most bodies are "Committee on …"; the rest of the name is what tells them apart.
    label: m.title.replace(/^Committee on /, ''),
    title: m.title,
    sub: `${formatMinute(toMinute(m.meetingTime))}–${formatMinute(toMinute(m.endTime))}`,
    detail: [m.status !== USUAL_STATUS ? m.status : null, m.purpose].filter(Boolean).join(' · ') || undefined,
    tone: m.status === 'Cancelled' ? 'cancelled' : m.mine ? 'mine' : 'other',
    onClick: () => { const f = flatById.get(m.id); if (f) setDetailBooking(f) },
  })

  const rows: DayRowSpec[] = layout.rows.map(r => ({
    key: r.room,
    label: r.room,
    detail: r.meetings.some(m => m.mine) ? 'Your meeting' : null,
    blocks: r.meetings.map(toBlock),
  }))

  const [clockMinute, setClockMinute] = useState<number | null>(null)
  useEffect(() => {
    const tick = () => { const n = bostonWallClockNow(); setClockMinute(n.getHours() * 60 + n.getMinutes()) }
    tick()
    const id = setInterval(tick, 60_000)
    return () => clearInterval(id)
  }, [])
  const nowMinute = date === today ? clockMinute : null

  const next = useMemo(() => mine.find(b => b.date >= today && b.status !== 'Cancelled') ?? null, [mine, today])
  const dayError = failedDate === date
  const loading = day?.date !== date && !dayError
  const rel = relativeDay(date, today)

  return (
    <div className="space-y-5">
      <CallForProgramsBanner />

      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-2xl font-bold text-fg">Meetings</h1>
        <div role="group" aria-label="View" className="flex rounded-lg border border-line overflow-hidden text-sm">
          {([['day', 'Day'], ['calendar', 'My calendar']] as [ViewMode, string][]).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              onClick={() => setViewMode(mode)}
              aria-pressed={viewMode === mode}
              className={`px-3 py-1.5 font-medium transition-colors ${
                viewMode === mode ? 'bg-card-hover text-fg' : 'bg-card text-fg-2 hover:text-fg'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {next && (
        <button
          type="button"
          onClick={() => { setDate(next.date); setViewMode('day'); setDetailBooking(next) }}
          className="w-full text-left flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-brand/50 bg-card hover:bg-card-hover px-4 py-3 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-focus"
        >
          <span className="text-xs font-semibold uppercase tracking-widest text-fg-3">Your next meeting</span>
          <span className="text-sm font-semibold text-fg">
            {relativeDay(next.date, today) ?? formatDate(next.date)}, {formatTime(next.meetingTime)}
          </span>
          <span className="text-sm text-fg-2 min-w-0 truncate">{next.bodyName} · {next.location}</span>
          <StatusChip status={next.status} />
        </button>
      )}

      {viewMode === 'calendar' ? (
        mine.length === 0
          ? <p className="text-fg-3 text-sm">No meetings yet.</p>
          : <CalendarView bookings={mine} onSelect={setDetailBooking} today={today} />
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" aria-label="Previous day" onClick={() => setDate(addDays(date, -1))} className={stepBtn}>‹</button>
            <div className="w-48"><DateField value={date} onChange={v => v && setDate(v)} aria-label="Day" /></div>
            <button type="button" aria-label="Next day" onClick={() => setDate(addDays(date, 1))} className={stepBtn}>›</button>
            {date !== today && (
              <button type="button" onClick={() => setDate(today)} className="h-[42px] px-3 rounded-lg border border-line text-sm text-fg hover:bg-card-hover">
                Today
              </button>
            )}
            <span className="ml-auto flex items-center gap-3 text-xs text-fg-2">
              <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm bg-brand/85 border border-brand" />Your bodies</span>
              <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm bg-card-hover border border-line" />Other SGA</span>
            </span>
          </div>

          <h2 className="text-sm font-semibold text-fg-2">
            {rel && <span className="text-fg">{rel} · </span>}{formatLongDate(date)}
          </h2>

          {dayError ? (
            <div className="rounded-xl border border-line bg-card px-4 py-3 text-sm text-fg-2">
              Couldn&apos;t load this day.{' '}
              <button type="button" onClick={() => { setFailedDate(null); setReload(n => n + 1) }} className="underline underline-offset-2 hover:text-fg">Try again</button>
            </div>
          ) : (
            <div className={loading ? 'opacity-60 transition-opacity' : ''}>
              <DayTimeline
                rows={rows}
                window={span}
                nowMinute={nowMinute}
                focusMinute={focusMinute}
                empty={
                  loading ? <div className="h-32 rounded-xl border border-line bg-card animate-pulse" /> : layout.online.length === 0 && (
                    <div className="rounded-xl border border-dashed border-line px-4 py-8 text-center text-sm text-fg-2">
                      No SGA meetings on this day.
                    </div>
                  )
                }
              />
            </div>
          )}

          {layout.online.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-sm font-semibold text-fg-2">Online</h3>
              <div className="divide-y divide-line border border-line rounded-xl overflow-hidden bg-card">
                {layout.online.map(m => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => { const f = flatById.get(m.id); if (f) setDetailBooking(f) }}
                    className="w-full text-left flex items-center gap-3 px-4 py-2.5 text-sm hover:bg-card-hover"
                  >
                    <span className="w-[4.5rem] flex-shrink-0 tabular-nums text-fg-2">{formatTime(m.meetingTime)}</span>
                    <span className={`flex-1 min-w-0 truncate ${m.mine ? 'text-fg font-medium' : 'text-fg-2'}`}>{m.title}</span>
                    <StatusChip status={m.status} />
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {detailBooking && (
        <BookingDetailModal
          booking={detailBooking}
          isLeadership={detailBooking.canManage}
          isPast={detailBooking.date < today}
          siblings={all.filter(b => b.bookingId === detailBooking.bookingId && b.date >= today)}
          othersMeeting={!myIds.has(detailBooking.id)}
          onClose={() => setDetailBooking(null)}
          onChanged={() => {
            setDetailBooking(null)
            fetchBookings()
            setReload(n => n + 1)
          }}
        />
      )}
    </div>
  )
}
