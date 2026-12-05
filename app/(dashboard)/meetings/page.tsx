import { db } from '@/lib/db/data-api'
import { redirect } from 'next/navigation'
import { getAuthedUser } from '@/lib/auth'
import { PAST_DAYS, fetchMyRooms } from '@/lib/my-rooms-data'
import { addDays, flattenMyRooms, todayInAppZone, type MyRoomsResponse } from './shared'
import MeetingsClient from './meetings-client'

/**
 * Reads this user's bookings while rendering the document, flattens them, and
 * hands the finished rows to the client component as props.
 *
 * The page used to fetch /api/my-rooms from the browser on mount, which could not
 * start until the bundle had downloaded and hydrated and then cost a full
 * browser -> Vercel -> Postgres round trip. Here the same read is an in-process
 * call on a warm pooled connection, and its result ships inside the HTML.
 *
 * `today` is resolved here and passed down with the rows. Every date decision on
 * the render path -- which bookings are past, which fall in the "next N days"
 * window, which cell the calendar highlights -- keys off this one string, so the
 * server's markup and React's first client render agree by construction rather
 * than by both happening to read compatible clocks. See todayInAppZone().
 */
export default async function MyRoomsPage() {
  const supabase = db

  // The layout above already established there is a valid session; this is only
  // to get the user object fetchMyRooms needs. getClaims() verifies locally, so
  // it is not a second round trip to the auth server.
  const user = await getAuthedUser(supabase)
  if (!user) redirect('/?signed_out=1')

  const data = (await fetchMyRooms(supabase, user, { pastDays: PAST_DAYS })) as unknown as MyRoomsResponse
  const today = todayInAppZone()
  const pastSince = addDays(today, -PAST_DAYS)

  return (
    <MeetingsClient
      initialBookings={flattenMyRooms(data, today, { pastSince })}
      initialSenateTypePreferences={data.senateTypePreferences ?? {}}
      today={today}
      pastSince={pastSince}
    />
  )
}
