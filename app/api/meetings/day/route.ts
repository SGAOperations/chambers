import { NextResponse } from 'next/server'
import { getAuthedUser } from '@/lib/auth'
import { loadCommitteeMeetings } from '@/lib/committee-meetings'

/**
 * One day's committee meetings and events, for the /meetings day view (issue
 * #306): the same set the public landing page and the corridor display show.
 * The member's own bodies' meetings come from /api/my-rooms; the page merges
 * the two (lib/meetings-day.ts).
 */
export async function GET(request: Request) {
  const user = await getAuthedUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const date = new URL(request.url).searchParams.get('date') ?? ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return NextResponse.json({ error: 'date must be YYYY-MM-DD' }, { status: 400 })
  }

  try {
    const meetings = await loadCommitteeMeetings(date, date)
    return NextResponse.json({ date, meetings })
  } catch (e) {
    console.error('meetings day query failed:', e instanceof Error ? e.message : e)
    return NextResponse.json({ error: 'Could not load meetings' }, { status: 500 })
  }
}
