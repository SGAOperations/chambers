import { resolveSgauthUser } from './sgauth'
import type { AuthedUser } from './auth-types'

export { hasLiveAdmin, type AuthedUser } from './auth-types'

/**
 * The signed-in user for this request, or null when there is no valid session.
 *
 * Server-only. The session is SGAuth's, and `id` is the Chambers users.id it is
 * linked to (lib/sgauth.ts), so every caller keeps working with the id every
 * Chambers table references. Someone deactivated in SGAuth has no session, so
 * they are null here within the SDK's minute-long cache (#152).
 *
 * The argument is ignored. It used to be the Supabase client whose cookies held
 * the session, and is still accepted so call sites did not all have to change in
 * the same PR as the login itself (issue #136); drop it as those call sites move.
 */
export async function getAuthedUser(_legacyClient?: unknown): Promise<AuthedUser | null> {
  const result = await resolveSgauthUser()
  if (result.status !== 'ok') return null
  return { id: result.user.id, email: result.user.email, app_metadata: {} }
}
