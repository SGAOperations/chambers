import { NextResponse } from 'next/server'
import { getAuthedUser } from '@/lib/auth'
import { pool } from '@/lib/db/pool'

/**
 * What the onboarding wizard needs to start (issue #136): the caller's name so
 * far. Bodies come from SGA positions (#151), so there is no body step.
 *
 * Identity only, hence plain getAuthedUser: nothing here depends on a role.
 *
 *   401  no session           -> back to the landing page
 *   409  already onboarded    -> on to My Rooms
 */
export async function GET() {
  const user = await getAuthedUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { rows } = await pool.query<{ full_name: string | null; has_completed_onboarding: boolean }>(
    'select full_name, has_completed_onboarding from public.users where id = $1',
    [user.id]
  )
  const profile = rows[0]
  if (!profile) return NextResponse.json({ error: 'Account not found' }, { status: 404 })
  if (profile.has_completed_onboarding) {
    return NextResponse.json({ error: 'Onboarding already completed' }, { status: 409 })
  }

  return NextResponse.json({ full_name: profile.full_name ?? '' })
}
