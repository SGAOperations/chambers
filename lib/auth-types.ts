/**
 * The signed-in user's shape, and the one check on it, with no server imports --
 * so shared modules that browser code also loads (lib/booking-scope.ts) can use
 * them. Reading the session itself is server-only; see lib/auth.ts.
 */

export type AuthedUser = {
  id: string
  email?: string
  /**
   * True only when the role fields below were filled from the caller's SGAuth
   * positions by getAuthedUserWithLiveRoles(). Absent on a plain getAuthedUser(), where
   * app_metadata is empty.
   *
   * Shared code that grants privilege from app_metadata must require this -- see
   * loadScopeContext() and requireBookingManager().
   */
  rolesVerifiedLive?: true
  /**
   * The caller's roles, under the name Supabase gave them.
   *
   * Under Supabase Auth these were copied into the access token. Now they are
   * only ever filled from SGAuth positions, by getAuthedUserWithLiveRoles().
   * The name is kept so the thirty-odd routes that
   * read `user.app_metadata?.is_admin` did not all have to change with the
   * migration (issue #136).
   */
  app_metadata: {
    is_admin?: boolean
    iems_role?: string
    admin_role?: string
    [key: string]: unknown
  }
}

/**
 * Whether this user's admin flag can be trusted to grant privilege.
 *
 * Fails closed: a user whose roles were not read live is treated as non-admin.
 */
export function hasLiveAdmin(user: AuthedUser): boolean {
  return user.rolesVerifiedLive === true && !!user.app_metadata?.is_admin
}
