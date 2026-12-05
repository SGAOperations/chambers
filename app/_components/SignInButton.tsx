'use client'

import { loginUrl } from '@nusgaops/sgauth/urls'
import { useOnlineStatus } from '@/lib/use-online-status'

/**
 * The landing page's way in (issue #149): one button to SGAuth's sign-in, in
 * the corner of the public committee page.
 *
 * Someone already signed in never sees it: proxy.ts sends them from / straight
 * to /meetings before the page renders (#305). It used to ask
 * an API route from the browser, greyed out as "Checking…" until the
 * answer came back, and then jump.
 *
 * Offline it says so instead (issue #71): Chambers is a PWA, so this page can
 * be a saved copy that looks live when it is not, and a sign-in that cannot
 * load reads as Chambers being broken.
 */
export default function SignInButton({ sgauthUrl }: { sgauthUrl: string }) {
  const isOnline = useOnlineStatus()

  // Built on click, not on the server: the origin is whichever host the visitor
  // is on. A location change, not router.push -- SGAuth is another origin.
  // Back to /, which proxy.ts forwards to /meetings once the cookie is set.
  const signIn = () => {
    window.location.href = loginUrl(window.location.origin + '/', { baseUrl: sgauthUrl })
  }

  return (
    <button
      onClick={signIn}
      disabled={!isOnline}
      className="bg-brand hover:bg-brand-hover text-white px-4 py-2 rounded-lg font-medium text-sm transition-colors disabled:opacity-50 whitespace-nowrap"
    >
      {isOnline ? 'Sign in' : 'Offline'}
    </button>
  )
}
