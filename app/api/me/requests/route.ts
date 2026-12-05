import { db } from '@/lib/db/data-api'
import { NextResponse } from 'next/server'
import { checkRateLimit } from '@/lib/check-rate-limit'
import { getAuthedUser } from '@/lib/auth'

const adminSupabase = db

/**
 * The signed-in user's requests, every type, newest first, for "My requests"
 * on Request a Booking. A fulfilled request carries the booking it became
 * (bookings.request_id), so the page can show what was asked for against what
 * was granted (issue #307).
 */
export async function GET() {
  const supabase = db

  const user = await getAuthedUser(supabase)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const rateLimitRes = await checkRateLimit(user.id)
  if (rateLimitRes) return rateLimitRes

  const { data: requests, error } = await adminSupabase
    .from('room_requests')
    .select(`
      id, type, purpose, capacity, status, notes, created_at, body_id, scope, division,
      bodies(name),
      room_request_details(room_name, start_date, start_time, end_time, end_date),
      tabling_request_sessions(session_date, start_time, end_time, location, tables),
      user_alerts(denial_reason),
      room_request_bodies(body_id, bodies(name)),
      bookings(id,
        one_time_room_bookings(room_name, booking_date, start_time, end_time, meeting_time, meeting_status, is_virtual, ops_status),
        weekly_room_bookings(room_name, start_date, end_date, start_time, end_time, meeting_time, meeting_status, is_virtual, ops_status),
        tabling_bookings(tabling_sessions(location, session_date, start_time, end_time, meeting_time, meeting_status, is_virtual, ops_status))
      )
    `)
    .eq('requested_by', user.id)
    .order('created_at', { ascending: false })

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  return NextResponse.json({ requests: requests || [] })
}
