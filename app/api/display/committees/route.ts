import { NextResponse } from 'next/server'
// todayInAppZone is imported from My Rooms' shared module rather than
// @/lib/app-zone because that is the one path that resolves both before and
// after PR #189, which moves the function to lib/ but keeps a re-export here.
import { todayInAppZone } from '@/app/(dashboard)/meetings/shared'
import { addDays, loadCommitteeMeetings } from '@/lib/committee-meetings'

/**
 * The day's committee meetings, for the corridor display (issue #187).
 *
 * Gated on DISPLAY_KEY like the SGA Spaces kiosk, since this is served to a
 * screen with no session behind it. The reads are lib/committee-meetings.ts,
 * shared with the public landing page.
 */

/**
 * How many days past today the lookahead reaches.
 *
 * Long enough to carry the screen over a holiday or the gap between terms;
 * short enough that a quiet fortnight does not mean shipping a term of rows to
 * a display that draws one at a time. Past this the board admits it has nothing.
 */
const LOOKAHEAD_DAYS = 14

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const key = searchParams.get('key')

  if (!key || key !== process.env.DISPLAY_KEY) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // The display sends its own date so "today" matches the clock on the screen.
  // The fallback is Boston's date, not the server's: this runs in UTC on Vercel,
  // where today is already tomorrow after 8 PM Eastern (issues #87, #177).
  const date = searchParams.get('date') || todayInAppZone()

  // Not just today. Once today is spent the screen rolls forward to the next day
  // that has anything, so the window has to be wide enough to carry it across a
  // quiet stretch -- a reading week, the end of a term -- without going blank.
  const through = addDays(date, LOOKAHEAD_DAYS)

  try {
    const meetings = await loadCommitteeMeetings(date, through)
    return NextResponse.json({ date, through, meetings })
  } catch (e) {
    console.error('committee display query failed:', e instanceof Error ? e.message : e)
    return NextResponse.json({ error: 'Could not load meetings' }, { status: 500 })
  }
}
