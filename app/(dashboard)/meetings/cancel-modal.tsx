'use client'

import { useState } from 'react'

interface CancelModalProps {
  booking: {
    id: string
    type: 'One-Time Room' | 'Weekly Room' | 'Tabling'
    bodyName: string
    purpose: string
    location: string
    date: string
    occurrenceId?: string
    sessionCount?: number
  }
  onClose: () => void
  onSuccess: () => void
}

export default function CancelModal({ booking, onClose, onSuccess }: CancelModalProps) {
  const isWeekly = booking.type === 'Weekly Room'
  const isMultiSession = !isWeekly && (booking.sessionCount ?? 1) > 1

  const [scope, setScope] = useState<'occurrence' | 'series'>(
    isWeekly || isMultiSession ? 'occurrence' : 'series'
  )
  const [cancellationType, setCancellationType] = useState<'Cancellation' | 'Virtual'>('Cancellation')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  const handleSubmit = async () => {
    setSubmitting(true)
    const res = await fetch('/api/cancellation-requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        booking_id: booking.id,
        occurrence_id: scope === 'occurrence' ? booking.occurrenceId : null,
        scope,
        cancellation_type: cancellationType,
      }),
    })

    if (res.ok) {
      onSuccess()
      onClose()
    } else {
      const data = await res.json()
      setError(data.error || 'Something went wrong.')
    }
    setSubmitting(false)
  }

  const showScopeSelector = isWeekly || isMultiSession

  const seriesWarning = isWeekly
    ? 'This will request cancellation of all occurrences in this series.'
    : (booking.sessionCount ?? 1) > 1
      ? 'This will request cancellation of all sessions in this booking.'
      : 'This will request cancellation of this booking.'

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50">
      <div className="bg-card rounded-2xl shadow-2xl w-full max-w-md p-8 space-y-5">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-bold text-fg">Request Cancellation</h2>
          <button onClick={onClose} className="text-fg-3 hover:text-fg text-lg leading-none transition-colors">✕</button>
        </div>

        {/* Booking summary */}
        <div className="bg-surface rounded-lg px-4 py-3 space-y-1">
          <p className="text-sm font-semibold text-fg">{booking.bodyName} — {booking.location}</p>
          <p className="text-xs text-fg-2">{booking.purpose} · {booking.type === 'One-Time Room' ? 'One-Time/Multiple Room' : booking.type}</p>
        </div>

        {/* Cancellation type selector */}
        <div className="space-y-2">
          <p className="text-xs font-medium text-fg-2">Cancellation Type</p>
          <div className="flex flex-col gap-2">
            <label className="flex items-center gap-3 cursor-pointer">
              <input
                type="radio"
                name="cancellationType"
                value="Cancellation"
                checked={cancellationType === 'Cancellation'}
                onChange={() => setCancellationType('Cancellation')}
                className="accent-brand"
              />
              <span className="text-sm text-fg">Full Cancellation</span>
            </label>
            <label className="flex items-center gap-3 cursor-pointer">
              <input
                type="radio"
                name="cancellationType"
                value="Virtual"
                checked={cancellationType === 'Virtual'}
                onChange={() => setCancellationType('Virtual')}
                className="accent-brand"
              />
              <span className="text-sm text-fg">Going Virtual</span>
            </label>
          </div>
        </div>

        {/* Scope selector — weekly uses occurrence/series labels; one-time/tabling use session labels */}
        {showScopeSelector && (
          <div className="space-y-2">
            <p className="text-xs font-medium text-fg-2">Cancellation Scope</p>
            <div className="flex flex-col gap-2">
              <label className="flex items-center gap-3 cursor-pointer">
                <input
                  type="radio"
                  name="scope"
                  value="occurrence"
                  checked={scope === 'occurrence'}
                  onChange={() => setScope('occurrence')}
                  className="accent-brand"
                />
                <span className="text-sm text-fg">
                  {isWeekly ? 'This occurrence only' : 'This session only'}
                </span>
              </label>
              <label className="flex items-center gap-3 cursor-pointer">
                <input
                  type="radio"
                  name="scope"
                  value="series"
                  checked={scope === 'series'}
                  onChange={() => setScope('series')}
                  className="accent-brand"
                />
                <span className="text-sm text-fg">
                  {isWeekly ? 'Entire series' : 'All sessions'}
                </span>
              </label>
            </div>
          </div>
        )}

        {/* Series warning */}
        {scope === 'series' && (
          <div className="bg-caution-bg border border-[#f97316] rounded-lg px-4 py-3">
            <p className="text-sm font-semibold text-caution">Warning</p>
            <p className="text-sm text-[#fdba74] mt-0.5">
              {seriesWarning}
              {' '}
              An admin may reach out to confirm the cancellation.
            </p>
          </div>
        )}

        {error && <p className="text-danger text-sm">{error}</p>}

        <div className="flex gap-2 pt-2">
          <button
            onClick={handleSubmit}
            disabled={submitting}
            className="px-4 py-2 bg-brand hover:bg-brand-hover hover:scale-105 text-white text-sm rounded-lg font-medium transition-all disabled:opacity-50"
          >
            {submitting ? 'Submitting...' : 'Submit Request'}
          </button>
          <button
            onClick={onClose}
            className="px-4 py-2 border border-line text-fg text-sm rounded-lg hover:bg-card-hover transition-colors"
          >
            Cancel
          </button>
        </div>


      </div>
    </div>
  )
}
