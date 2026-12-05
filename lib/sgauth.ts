import { cache } from 'react'
import { headers } from 'next/headers'
import { after } from 'next/server'
import { createSgauthClient, type SgaSession } from '@nusgaops/sgauth'
import { loginUrl, logoutUrl } from '@nusgaops/sgauth/urls'
import { pool } from './db/pool'
import { syncPositions } from './position-sync'
import { notifyRemovedSeats } from './seat-removal'

/**
 * Chambers' sign-in through SGAuth (issues #149, #150). Server-only.
 *
 * The session comes from SGAuth's cookie on northeasternsga.com; Chambers has
 * no login, signup, reset or password flow of its own any more.
 *
 * users.id stays the key every row in Chambers points at. Everything about the
 * person comes from SGAuth: who they are, whether they may sign in at all (a
 * deactivated SGAuth account has no session, so it is signed out of every SGA
 * tool at once -- Chambers keeps no flag of its own), and what they may do,
 * from their positions (#151, lib/permissions.ts and lib/position-sync.ts).
 */

/**
 * The SDK client. Built on first use, not at import, so that importing this
 * module during `next build` -- where SGAUTH_URL may be unset on a Preview --
 * does not throw SgauthConfigError.
 *
 * onError is the SDK's report of an SGAuth outage or timeout. It never carries
 * the cookie or the token, and neither does this log line.
 */
let client: ReturnType<typeof createSgauthClient> | null = null
function sgauthClient() {
  client ??= createSgauthClient({
    // The SDK's default is 3 s. A new serverless instance starts with an empty
    // session cache, so its first lookup has nothing stale to fall back on: if
    // SGAuth is slow to answer (its own cold start), the SDK reports a timeout
    // and returns null, and the API route answers 401 to a signed-in user. The
    // page then sits empty until a refresh lands on a warm instance. 10 s is
    // the SDK's maximum, and still well inside a function's time limit.
    timeoutMs: 10_000,
    onError: ({ kind, status, servedStale }) =>
      console.warn('sgauth upstream failure', { kind, status, servedStale }),
  })
  return client
}

/**
 * The SGAuth session for this request, or null. One lookup per request however
 * many callers ask (React's cache), and the SDK caches across requests for 60 s.
 */
export const getSgauthSession = cache(async (): Promise<SgaSession | null> => {
  // headers() first. During `next build` it is what tells Next this page is
  // per-request and stops the prerender; building the client first would throw
  // SgauthConfigError instead wherever SGAUTH_URL is unset, failing the build.
  const requestHeaders = await headers()
  return sgauthClient().getSession({ headers: requestHeaders })
})

/** The Chambers row an SGAuth session resolves to. */
export type SgauthUserRow = {
  id: string
  email: string
}

export type SgauthUserResult =
  | { status: 'none' }
  | { status: 'ok'; session: SgaSession; user: SgauthUserRow }

const ROW = 'id, email'

/**
 * The Chambers user behind this request's SGAuth session, linking or creating
 * the row on first sign-in, with their positions synced (lib/position-sync.ts)
 * before anything reads their memberships.
 *
 * In order:
 *   1. the row already linked to this SGAuth id;
 *   2. an unlinked row with the same lower-cased email -- someone who was in
 *      Chambers before SGAuth but whom the import's id-map did not cover
 *      (scripts/sgauth/link-users.mjs links the rest ahead of time);
 *   3. a new row, for someone SGAuth knows and Chambers does not yet. They
 *      have whatever their positions give them, and go through onboarding.
 *
 * Deactivation is SGAuth's: a deactivated account gets no session, so it never
 * reaches here (#152).
 *
 * `none` when there is no valid session, or in the one case that needs a person:
 * the email belongs to a row already linked to a *different* SGAuth account.
 * That is logged with ids only and treated as signed out rather than guessed at.
 */
export const resolveSgauthUser = cache(async (): Promise<SgauthUserResult> => {
  const session = await getSgauthSession()
  if (!session) return { status: 'none' }

  const user = await findOrLinkUser(session)
  if (!user) return { status: 'none' }

  const removedSeats = await syncPositions(user.id, session.positions)
  // After the response, so a sign-in never waits on email: a seat that went
  // takes that body's bookings off their calendar (lib/seat-removal.ts).
  if (removedSeats.length) {
    try {
      after(() => notifyRemovedSeats(removedSeats))
    } catch {
      void notifyRemovedSeats(removedSeats)
    }
  }
  return { status: 'ok', session, user }
})

async function findOrLinkUser(session: SgaSession): Promise<SgauthUserRow | null> {
  const sgauthId = session.user.id
  const email = session.user.email.trim().toLowerCase()

  const linked = await pool.query<SgauthUserRow>(
    `select ${ROW} from public.users where sgauth_user_id = $1`,
    [sgauthId]
  )
  if (linked.rows[0]) return linked.rows[0]

  const byEmail = await pool.query<SgauthUserRow>(
    `update public.users set sgauth_user_id = $1
       where email = $2 and sgauth_user_id is null
       returning ${ROW}`,
    [sgauthId, email]
  )
  if (byEmail.rows[0]) return byEmail.rows[0]

  // Two first requests can race to here. The insert does nothing on either
  // unique key, and the re-read below picks up whichever row won.
  const created = await pool.query<SgauthUserRow>(
    `insert into public.users (email, full_name, sgauth_user_id)
       values ($1, $2, $3)
       on conflict do nothing
       returning ${ROW}`,
    [email, session.user.name?.trim() || email.split('@')[0], sgauthId]
  )
  if (created.rows[0]) return created.rows[0]

  const reread = await pool.query<SgauthUserRow>(
    `select ${ROW} from public.users where sgauth_user_id = $1`,
    [sgauthId]
  )
  if (reread.rows[0]) return reread.rows[0]

  const holder = await pool.query<{ id: string }>('select id from public.users where email = $1', [email])
  console.error('sgauth: email already linked to another SGAuth account', {
    chambersId: holder.rows[0]?.id ?? null,
    sgauthId,
  })
  return null
}

/** This deployment's public origin, for SGAuth to send people back to. */
export function chambersOrigin(requestHeaders: Headers): string {
  const host = requestHeaders.get('x-forwarded-host') ?? requestHeaders.get('host') ?? 'chambers.northeasternsga.com'
  const proto = requestHeaders.get('x-forwarded-proto') ?? (host.includes('localhost') ? 'http' : 'https')
  return `${proto}://${host}`
}

/** SGAuth sign-in, returning to `path` on this deployment afterwards. */
export async function sgauthLoginHref(path = '/'): Promise<string> {
  return loginUrl(chambersOrigin(await headers()) + path)
}

/**
 * SGAuth sign-out, returning to Chambers' landing page. Global: there is one
 * SGAuth session, so this signs the user out of every SGA tool. Render it as a
 * plain <a> or a location change, never a prefetching <Link>.
 */
export async function sgauthLogoutHref(): Promise<string> {
  return logoutUrl(chambersOrigin(await headers()) + '/')
}
