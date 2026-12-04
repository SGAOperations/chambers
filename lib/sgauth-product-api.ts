/**
 * Server-to-server calls to SGAuth's product API (`/api/products/*`), made with
 * SGAUTH_PRODUCT_API_KEY. Used where there is no signed-in session to read:
 * Slack requests (lib/slack-identity.ts) and finding who holds a position
 * (lib/office-holders.ts).
 *
 * Null on any failure, which is logged with the path and status only, never the
 * key or the body.
 */

function sgauthBase(): string | null {
  const url = process.env.SGAUTH_URL
  return url ? url.replace(/\/+$/, '') : null
}

/** SGAuth's origin, or production's when SGAUTH_URL is unset, for links shown to people. */
export function sgauthPublicBase(): string {
  return sgauthBase() ?? 'https://auth.northeasternsga.com'
}

export async function callSgauthProductApi<T>(
  path: string,
  body: unknown,
  { timeoutMs }: { timeoutMs: number }
): Promise<T | null> {
  const base = sgauthBase()
  const key = process.env.SGAUTH_PRODUCT_API_KEY
  if (!base || !key) {
    console.error('sgauth product api: SGAUTH_URL or SGAUTH_PRODUCT_API_KEY is not set')
    return null
  }
  try {
    const res = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
      cache: 'no-store',
    })
    if (!res.ok) {
      console.error('sgauth product api: refused', { path, status: res.status })
      return null
    }
    return (await res.json()) as T
  } catch (e) {
    console.error('sgauth product api: unreachable', {
      path,
      error: e instanceof Error ? e.name : 'unknown',
    })
    return null
  }
}
