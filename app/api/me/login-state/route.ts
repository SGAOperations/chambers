import { NextResponse } from 'next/server'
import { getAuthedUser } from '@/lib/auth'
import { pool } from '@/lib/db/pool'

/**
 * Where a signed-in visitor to the landing page should be sent (issue #136).
 *
 * Identity only, hence plain getAuthedUser: nothing here depends on a role.
 * 401 when there is no session, which the landing page treats as "stay here".
 */
export async function GET() {
  const user = await getAuthedUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { rows } = await pool.query<{ has_completed_onboarding: boolean }>(
    'select has_completed_onboarding from public.users where id = $1',
    [user.id]
  )
  if (!rows[0]) return NextResponse.json({ error: 'Account not found' }, { status: 404 })

  return NextResponse.json({ has_completed_onboarding: rows[0].has_completed_onboarding })
}
