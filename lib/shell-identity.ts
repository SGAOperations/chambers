import { pool } from '@/lib/db/pool'
import { adminRoleFromPositions, iemsRoleFromPositions } from '@/lib/permissions'
import { resolveSgauthUser } from '@/lib/sgauth'

/**
 * The per-user facts the dashboard shell needs, resolved on the server during the
 * document request instead of by the browser after hydration.
 *
 * This used to run client-side: DashboardLayout and AuthGuard each called
 * getAuthedUser() and then loadIdentity(). In the browser that is not cheap --
 * getClaims() has to fetch the JWKS from the Supabase origin (~150-260ms, and the
 * response carries no Cache-Control, so a fresh page load always pays it), on top
 * of a cross-origin TLS handshake to supabase.co, and only then can the
 * users + board_memberships read start. Every one of those round trips sat in
 * front of first paint, because AuthGuard held the page behind a skeleton until
 * they resolved.
 *
 * On the server the same work is two in-region Postgres reads on a connection the
 * instance already holds, and the result ships with the document -- so the shell
 * renders with the user's name already in the HTML and the page below it is
 * revealed as soon as React mounts.
 */
export interface ShellIdentity {
  userId: string
  fullName: string | null
  isLeadership: boolean
  isAdmin: boolean
  isIEMS: boolean
  /**
   * The caller's admin_role, or null. `isAdmin` only says whether there is one;
   * the Management page needs to know *which* (issue #64).
   */
  adminRole: string | null
}

export type ShellIdentityResult =
  | { status: 'ok'; identity: ShellIdentity }
  | { status: 'unauthenticated' }
  | { status: 'onboarding' }

/**
 * Returns the caller's shell identity, or which redirect the layout should take.
 *
 * The outcome is returned rather than acted on here: next/navigation's redirect()
 * works by throwing, and keeping that throw in the layout (where there is no
 * try/catch around it) makes the control flow obvious at the call site.
 */
export async function resolveShellIdentity(): Promise<ShellIdentityResult> {
  // The roles are the session's positions (#151), and there is no
  // "deactivated" answer: SGAuth deactivation ends the session itself, so that
  // person is simply unauthenticated (#152).
  const result = await resolveSgauthUser()
  if (result.status !== 'ok') return { status: 'unauthenticated' }
  const userId = result.user.id
  const positionKeys = result.session.positions.map(p => p.key)

  const [{ rows: profiles }, { rows: memberships }] = await Promise.all([
    pool.query<{ has_completed_onboarding: boolean; full_name: string | null }>(
      'select has_completed_onboarding, full_name from public.users where id = $1',
      [userId]
    ),
    pool.query<{ role: string }>('select role from public.board_memberships where user_id = $1', [userId]),
  ])
  const profile = profiles[0]

  if (!profile) return { status: 'unauthenticated' }
  if (!profile.has_completed_onboarding) return { status: 'onboarding' }

  const adminRole = adminRoleFromPositions(positionKeys)
  const iemsRole = iemsRoleFromPositions(positionKeys)

  return {
    status: 'ok',
    identity: {
      userId,
      fullName: profile.full_name ?? null,
      isLeadership: memberships.some(m => m.role === 'Leadership'),
      // From the live session's positions, never from a stored copy.
      isAdmin: !!adminRole,
      isIEMS: !!iemsRole,
      adminRole,
    },
  }
}
