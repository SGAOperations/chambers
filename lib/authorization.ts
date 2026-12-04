import { getAuthedUser, type AuthedUser } from './auth'
import { adminRoleFromPositions, iemsRoleFromPositions } from './permissions'
import { resolveSgauthUser } from './sgauth'

/**
 * getAuthedUser(), with the caller's roles filled in live.
 *
 * Routes decide what a caller may do by reading app_metadata:
 *
 *   if (!user || !hasLiveAdmin(user)) return 401
 *
 * The roles come from the positions on the caller's SGAuth session, translated
 * to Chambers' office names (lib/permissions.ts, #151). A position removed in
 * SGAuth stops counting within the SDK's minute-long session cache, and a
 * deactivated or revoked account has no session at all (#152).
 *
 * The field is still called app_metadata, the name Supabase gave it, so the
 * thirty-odd routes reading `user.app_metadata?.is_admin` did not all have to
 * change (#136). rolesVerifiedLive marks the fields as filled here, and shared
 * code that grants privilege requires it, so a route that forgets to call this
 * fails closed (hasLiveAdmin()).
 *
 * Use it on routes that make an authorization decision, not on hot read paths
 * that merely need the caller's id -- /api/my-rooms keeps plain getAuthedUser().
 */
export async function getAuthedUserWithLiveRoles(
  // Ignored; see getAuthedUser(). Kept so call sites did not change with #136.
  _legacyClient?: unknown
): Promise<AuthedUser | null> {
  const user = await getAuthedUser()
  if (!user) return null

  const result = await resolveSgauthUser()
  if (result.status !== 'ok') return null
  const keys = result.session.positions.map(p => p.key)
  const adminRole = adminRoleFromPositions(keys)
  const iemsRole = iemsRoleFromPositions(keys)
  return {
    ...user,
    rolesVerifiedLive: true,
    app_metadata: {
      ...user.app_metadata,
      is_admin: !!adminRole,
      admin_role: adminRole ?? undefined,
      iems_role: iemsRole ?? undefined,
    },
  }
}
