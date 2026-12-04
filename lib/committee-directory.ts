import { db } from '@/lib/db/data-api'
import { isCancelled, isDisplayed, publicStatus, splitOf, type MeetingStatus, type OpsStatus, type SplitStatus } from '@/lib/booking-status'
import { resolveMeetingTime } from '@/lib/meeting-time'
import type { CommitteeMeeting } from '@/lib/committee-display'

/**
 * Every active committee and its standing weekly meeting, for the public
 * landing page.
 *
 * A standing meeting is a weekly series that is not hidden, not filed for a
 * whole division (that reads as the division, not this committee: issue #218),
 * still has weeks to come, and is in a status the board draws. A committee with
 * none is still listed, so the directory says it exists and has no regular
 * slot rather than leaving it out.
 */

export interface StandingMeeting {
  /** 0 = Sunday, as Date.getUTCDay() numbers them. */
  weekday: number
  /** 'HH:MM:SS', Boston local: when people should arrive. */
  meetingTime: string
  roomName: string | null
  /** What a member is shown (publicStatus). */
  status: string
  split: SplitStatus
  /** 'YYYY-MM-DD'. Set when the series has not started yet. */
  startsOn: string | null
}

export interface DirectoryCommittee {
  id: string
  name: string
  division: string
  standing: StandingMeeting[]
  /** The first meeting not yet over, within the page's lookahead. */
  next: CommitteeMeeting | null
}

interface SeriesRow {
  start_date: string
  end_date: string
  start_time: string
  meeting_time: string | null
  room_name: string | null
  meeting_status: MeetingStatus | null
  is_virtual: boolean | null
  ops_status: OpsStatus | null
  bookings: {
    hidden: boolean
    scope: string
    body_id: string
  } | { hidden: boolean; scope: string; body_id: string }[] | null
}

function one<T>(v: T | T[] | null): T | null {
  return Array.isArray(v) ? v[0] ?? null : v
}

/** The weekday a 'YYYY-MM-DD' date falls on, without the runtime's timezone. */
export function weekdayOf(date: string): number {
  return new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10))).getUTCDay()
}

/**
 * The directory, with each committee's next meeting taken from `upcoming` (the
 * same rows the page's today list is drawn from, already past-filtered and in
 * date order). Matched on the board's body name, which is the committee's own
 * name for every booking that is not divisional.
 *
 * Throws when a read fails.
 */
export async function loadCommitteeDirectory(
  today: string,
  upcoming: CommitteeMeeting[]
): Promise<DirectoryCommittee[]> {
  const [bodiesResult, seriesResult] = await Promise.all([
    db
      .from('bodies')
      .select('id, name, division')
      .eq('body_type', 'Committee')
      .eq('is_active', true)
      .order('name', { ascending: true }),
    db
      .from('weekly_room_bookings')
      .select(
        'start_date, end_date, start_time, meeting_time, room_name, meeting_status, is_virtual, ops_status, ' +
          'bookings!inner(hidden, scope, body_id, bodies!inner(body_type, is_active))'
      )
      .gte('end_date', today)
      .eq('bookings.hidden', false)
      .neq('bookings.scope', 'divisional')
      .eq('bookings.bodies.body_type', 'Committee')
      .eq('bookings.bodies.is_active', true),
  ])
  if (bodiesResult.error) throw new Error(`committee directory: ${bodiesResult.error.message}`)
  if (seriesResult.error) throw new Error(`committee directory: ${seriesResult.error.message}`)

  const standingByBody = new Map<string, StandingMeeting[]>()
  for (const s of (seriesResult.data ?? []) as unknown as SeriesRow[]) {
    const booking = one(s.bookings)
    const split = splitOf(s)
    const status = publicStatus(split)
    if (!booking || !status || !isDisplayed(split) || isCancelled(split)) continue
    const list = standingByBody.get(booking.body_id) ?? []
    list.push({
      weekday: weekdayOf(s.start_date),
      meetingTime: resolveMeetingTime(s.meeting_time, null, s.start_time),
      roomName: s.room_name,
      status,
      split,
      startsOn: s.start_date > today ? s.start_date : null,
    })
    standingByBody.set(booking.body_id, list)
  }

  const nextByName = new Map<string, CommitteeMeeting>()
  for (const m of upcoming) if (!nextByName.has(m.bodyName)) nextByName.set(m.bodyName, m)

  return ((bodiesResult.data ?? []) as { id: string; name: string; division: string }[]).map(b => ({
    id: b.id,
    name: b.name,
    division: b.division,
    standing: (standingByBody.get(b.id) ?? []).sort(
      (x, y) => x.weekday - y.weekday || x.meetingTime.localeCompare(y.meetingTime)
    ),
    next: nextByName.get(b.name) ?? null,
  }))
}
