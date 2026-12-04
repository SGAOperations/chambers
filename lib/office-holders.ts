import { positionKeysForOffice } from './permissions'
import { callSgauthProductApi } from './sgauth-product-api'

/**
 * Who holds a position right now, asked of SGAuth live (`POST
 * /api/products/positions/holders`, SGAuth #384), for the places Chambers finds
 * someone *other* than the caller: request alerts, event channels, the landing
 * page and the FAQ.
 *
 * This replaced reading users.sgauth_position_keys, the positions each person's
 * session carried the last time they used Chambers. That record went stale
 * whenever an officer left and never signed in again; SGAuth answers only active
 * users holding a position that is not deleted, with no cache on its side.
 *
 * Holders are SGAuth users, who need not have a Chambers row yet, so they are
 * identified by SGAuth id. Reach them on Slack with slackIdsForSgauthUsers().
 */

export type PositionHolder = {
  sgauthUserId: string
  /** Preferred name, else full name, else the email's local part. */
  full_name: string
  email: string
}

type HoldersResponse = {
  positions: {
    key: string
    holders: { id: string; email: string; name: string | null; preferredName: string | null }[]
  }[]
}

/** SGAuth takes at most 20 keys a call. */
const MAX_KEYS = 20

/** A page waits on this, and a Slack alert after a request; neither should hang on SGAuth. */
const TIMEOUT_MS = 3_000

/**
 * The current holders of each of `keys`, keyed by position key. A vacant or
 * unknown position maps to an empty list.
 *
 * Throws when SGAuth cannot be asked, so callers can tell an empty seat from an
 * outage.
 */
export async function positionHolders(keys: readonly string[]): Promise<Map<string, PositionHolder[]>> {
  const unique = [...new Set(keys)]
  const result = new Map<string, PositionHolder[]>(unique.map(k => [k, []]))
  for (let i = 0; i < unique.length; i += MAX_KEYS) {
    const data = await callSgauthProductApi<HoldersResponse>(
      '/api/products/positions/holders',
      { keys: unique.slice(i, i + MAX_KEYS) },
      { timeoutMs: TIMEOUT_MS }
    )
    if (!data) throw new Error('could not read position holders from SGAuth')
    for (const p of data.positions) {
      result.set(
        p.key,
        p.holders.map(h => ({
          sgauthUserId: h.id,
          email: h.email,
          full_name: h.preferredName?.trim() || h.name?.trim() || h.email.split('@')[0],
        }))
      )
    }
  }
  return result
}

export type OfficeHolder = PositionHolder & { office: string }

/**
 * Who holds each of `offices` (Chambers' admin and IEMS office names, e.g.
 * 'Comptroller'), one entry per office held, in the order `offices` asked for
 * them. Throws when SGAuth cannot be asked.
 */
export async function officeHolders(offices: readonly string[]): Promise<OfficeHolder[]> {
  const keysByOffice = offices.map(office => [office, positionKeysForOffice(office)] as const)
  const allKeys = keysByOffice.flatMap(([, keys]) => keys)
  if (!allKeys.length) return []

  const byKey = await positionHolders(allKeys)
  const holders: OfficeHolder[] = []
  for (const [office, keys] of keysByOffice) {
    const seen = new Set<string>()
    for (const key of keys) {
      for (const h of byKey.get(key) ?? []) {
        if (seen.has(h.sgauthUserId)) continue
        seen.add(h.sgauthUserId)
        holders.push({ ...h, office })
      }
    }
  }
  return holders
}
