'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { loginUrl } from '@nusgaops/sgauth/urls'
import { useOnlineStatus } from '@/lib/use-online-status'

/**
 * The landing page's way in (issue #149): one button to SGAuth's sign-in, in
 * the corner of the public committee page.
 *
 * Someone who already has an SGAuth session is sent on to the app, by the
 * /api/me/login-state read. The page itself is static, so this is the only
 * per-visitor thing on it.
 *
 * Offline it says so instead (issue #71): Chambers is a PWA, so this page can
 * be a saved copy that looks live when it is not, and a sign-in that cannot
 * load reads as Chambers being broken.
 */
export default function SignInButton({ sgauthUrl }: { sgauthUrl: string }) {
  const router = useRouter()
  const isOnline = useOnlineStatus()
  const [checking, setChecking] = useState(true)

  useEffect(() => {
    const check = async () => {
      try {
        const res = await fetch('/api/me/login-state', { cache: 'no-store' })
        if (res.ok) {
          const state = (await res.json()) as { has_completed_onboarding: boolean }
          router.push(state.has_completed_onboarding ? '/my-rooms' : '/onboarding')
          return
        }
      } catch {
        // No answer is not "signed out" -- but offering sign-in is the harmless
        // outcome either way: SGAuth sends a signed-in visitor straight back.
      }
      setChecking(false)
    }
    check()
  }, [router])

  // Built on click, not on the server: the origin is whichever host the visitor
  // is on. A location change, not router.push -- SGAuth is another origin.
  const signIn = () => {
    window.location.href = loginUrl(window.location.origin + '/', { baseUrl: sgauthUrl })
  }

  return (
    <button
      onClick={signIn}
      disabled={!isOnline || checking}
      className="bg-[#c8102e] hover:bg-[#a00d24] text-white px-4 py-2 rounded-lg font-medium text-sm transition-colors disabled:opacity-50 whitespace-nowrap"
    >
      {!isOnline ? 'Offline' : checking ? 'Checking…' : 'Sign in'}
    </button>
  )
}
