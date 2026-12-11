import { NextResponse } from 'next/server'
import { db } from '@/lib/db/data-api'
import { pool } from '@/lib/db/pool'
import { checkRateLimit } from '@/lib/check-rate-limit'
import { getAuthedUserWithLiveRoles } from '@/lib/authorization'
import { canWriteAdmin } from '@/lib/admin-roles'
import { scopedBodyName } from '@/lib/booking-scope'
import { noticeHours, summarize, type StatMeeting, type StatRequest } from '@/lib/cancellation-stats'

interface MeetingRow {
  booking_id: string
  date: string
  time: string | null
  meeting_status: string | null
  is_virtual: boolean | null
  scope: string
  division: string | null
  body: string
}

interface RequestRow {
  booking_id: string
  created_at: Date
  occurrence_date: string | null
  scope: 'occurrence' | 'series'
  cancellation_type: 'Cancellation' | 'Virtual'
  bscope: string
  division: string | null
  body: string
}

/*
  Every room meeting of the semester's bookings, with its values resolved the
  way the app reads them: a weekly occurrence's own value, else its series'.
  A meeting with no meeting_status was never recorded (Unavailable, Missed,
  Repurposed) and is left out.
*/
const MEETINGS_SQL = `
  select b.id as booking_id, o.occurrence_date::text as date,
         coalesce(o.meeting_time, o.start_time, w.meeting_time, w.start_time)::text as time,
         coalesce(o.meeting_status, w.meeting_status) as meeting_status,
         coalesce(o.is_virtual, w.is_virtual) as is_virtual,
         b.scope, b.division, bo.name as body
    from public.weekly_room_occurrences o
    join public.weekly_room_bookings w on w.id = o.weekly_booking_id
    join public.bookings b on b.id = w.booking_id
    join public.bodies bo on bo.id = b.body_id
   where b.semester_id = $1 and coalesce(o.meeting_status, w.meeting_status) is not null
  union all
  select b.id, t.booking_date::text, coalesce(t.meeting_time, t.start_time)::text,
         t.meeting_status, t.is_virtual, b.scope, b.division, bo.name
    from public.one_time_room_bookings t
    join public.bookings b on b.id = t.booking_id
    join public.bodies bo on bo.id = b.body_id
   where b.semester_id = $1 and t.meeting_status is not null
`

/* Requests about the semester's room bookings that an admin didn't dismiss. */
const REQUESTS_SQL = `
  select r.booking_id, r.created_at, r.occurrence_date::text as occurrence_date, r.scope, r.cancellation_type,
         b.scope as bscope, b.division, bo.name as body
    from public.cancellation_requests r
    join public.bookings b on b.id = r.booking_id
    join public.bodies bo on bo.id = b.body_id
   where b.semester_id = $1 and b.type <> 'Tabling' and coalesce(r.status, 'Pending') <> 'Dismissed'
`

/**
 * GET ?semester=<id>: cancellation statistics for one semester, by body
 * (lib/cancellation-stats.ts). Without one, the active semester, else the
 * latest. Admins who may work the Cancellations tab only (#217).
 */
export async function GET(request: Request) {
  const user = await getAuthedUserWithLiveRoles(db)
  if (!user || !user.app_metadata?.is_admin) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if (!canWriteAdmin(user.app_metadata?.admin_role)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }
  const limited = await checkRateLimit(user.id)
  if (limited) return limited

  try {
    const { rows: semesters } = await pool.query<{ id: string; name: string; is_active: boolean }>(
      'select id, name, is_active from public.semesters order by is_active desc, created_at desc'
    )
    const asked = new URL(request.url).searchParams.get('semester')
    const semester = semesters.find(s => s.id === asked) ?? semesters[0]
    if (!semester) return NextResponse.json({ semesters: [], semesterId: null, overall: null, bodies: [] })

    const [{ rows: meetingRows }, { rows: requestRows }] = await Promise.all([
      pool.query<MeetingRow>(MEETINGS_SQL, [semester.id]),
      pool.query<RequestRow>(REQUESTS_SQL, [semester.id]),
    ])

    // A divisional booking counts toward its division, as it's shown everywhere else.
    const meetings: StatMeeting[] = meetingRows.map(m => ({
      body: scopedBodyName({ scope: m.scope as never, division: m.division as never }, m.body),
      date: m.date,
      cancelled: m.meeting_status === 'Cancelled',
      virtual: m.is_virtual === true,
    }))

    const startOf = new Map(meetingRows.map(m => [`${m.booking_id}|${m.date}`, m.time]))
    const requests: StatRequest[] = requestRows.map(r => {
      const time = r.scope === 'occurrence' && r.occurrence_date ? startOf.get(`${r.booking_id}|${r.occurrence_date}`) : null
      return {
        body: scopedBodyName({ scope: r.bscope as never, division: r.division as never }, r.body),
        type: r.cancellation_type,
        scope: r.scope,
        noticeHours: time && r.occurrence_date ? noticeHours(r.created_at.toISOString(), r.occurrence_date, time) : null,
      }
    })

    return NextResponse.json({
      semesters: semesters.map(s => ({ id: s.id, name: s.name, isActive: s.is_active })),
      semesterId: semester.id,
      ...summarize(meetings, requests),
    })
  } catch (e) {
    console.error('cancellation stats failed', e)
    return NextResponse.json({ error: 'Could not load the statistics.' }, { status: 500 })
  }
}
