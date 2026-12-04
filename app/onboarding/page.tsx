'use client'

import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'

/**
 * First sign-in: a welcome and a name. Bodies come from SGA positions (#151)
 * and the password is SGAuth's (#149), so there is nothing else to ask.
 */
export default function OnboardingPage() {
  const [step, setStep] = useState<1 | 2>(1)
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [fullName, setFullName] = useState('')

  const router = useRouter()

  // Auth guard + onboarding check, answered by the server (issue #136).
  useEffect(() => {
    const init = async () => {
      const res = await fetch('/api/onboarding/state', { cache: 'no-store' })

      if (res.status === 401) {
        router.push('/')
        return
      }
      if (res.status === 409) {
        router.push('/my-rooms')
        return
      }
      if (!res.ok) {
        setError('We could not load your account. Please refresh and try again.')
        setLoading(false)
        return
      }

      const state: { full_name: string } = await res.json()
      setFullName(state.full_name)
      setLoading(false)
    }
    init()
  }, [router])

  // Block accidental close/reload mid-wizard
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => { e.preventDefault() }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [])

  const handleSaveName = async () => {
    setError('')
    if (!fullName.trim()) {
      setError('Please enter your name.')
      return
    }
    setSubmitting(true)
    const res = await fetch('/api/onboarding/profile', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ full_name: fullName.trim() }),
    })
    if (!res.ok) {
      setSubmitting(false)
      const data = await res.json().catch(() => ({}))
      setError(data.error ?? 'Something went wrong.')
      return
    }
    const done = await fetch('/api/onboarding/complete', { method: 'PATCH' })
    setSubmitting(false)
    if (!done.ok) {
      const data = await done.json().catch(() => ({}))
      setError(data.error ?? 'Something went wrong.')
      return
    }
    window.location.href = '/my-rooms'
  }

  if (loading) return null

  const inputClass =
    'w-full bg-[#0f2a4a] border border-[#1e5080] rounded-lg px-3 py-2.5 text-sm text-[#f0f6ff] placeholder:text-[#6a96bb] focus:outline-none focus:ring-2 focus:ring-[#c8102e]/30 focus:border-[#c8102e] transition'
  const btnClass =
    'w-full bg-[#c8102e] hover:bg-[#a00d24] hover:scale-105 text-white py-2.5 rounded-lg font-medium text-sm transition-all disabled:opacity-50 mt-2'

  return (
    <div className="min-h-screen bg-gradient-to-br from-[#112244] via-[#0a1628] to-[#060e1a] flex items-center justify-center px-4 relative">
      <div className="absolute inset-0 opacity-[0.03]" style={{ backgroundImage: 'radial-gradient(circle, #ffffff 1px, transparent 1px)', backgroundSize: '32px 32px' }} />

      <div className="bg-[#184073] rounded-2xl shadow-2xl w-full max-w-lg p-12 space-y-6 relative z-10">
        {/* Brand */}
        <div className="text-center">
          <span className="text-[#c8102e] font-bold text-3xl tracking-tight">Chambers</span>
          <p className="text-[#93b8d8] text-xs mt-1">Step {step} of 2</p>
        </div>

        {/* Step 1 — Welcome */}
        {step === 1 && (
          <div className="space-y-5">
            <div className="text-center space-y-2">
              <h2 className="text-[#f0f6ff] font-semibold text-lg">Welcome to Chambers</h2>
              <p className="text-[#93b8d8] text-sm leading-relaxed">
                Chambers is the official room and event booking platform for the Northeastern Student Government Association.
                Before you get started, we&apos;ll take a moment to set up your account — it only takes a minute.
              </p>
            </div>
            <button onClick={() => setStep(2)} className={btnClass}>
              Get Started
            </button>
          </div>
        )}

        {/* Step 2 — Your Name */}
        {step === 2 && (
          <div className="space-y-4">
            <div>
              <h2 className="text-[#f0f6ff] font-semibold text-lg mb-1">Your Name</h2>
              <p className="text-[#93b8d8] text-sm mb-4">Confirm or update the name displayed on your account.</p>
              <label className="block text-xs font-medium text-[#93b8d8] mb-1.5">Full Name</label>
              <input
                type="text"
                value={fullName}
                onChange={e => setFullName(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && !submitting && handleSaveName()}
                placeholder="Your full name"
                className={inputClass}
              />
            </div>
            {error && <p className="text-[#c8102e] text-sm">{error}</p>}
            <button onClick={handleSaveName} disabled={submitting} className={btnClass}>
              {submitting ? 'Saving…' : 'Finish Setup'}
            </button>
          </div>
        )}

      </div>
    </div>
  )
}
