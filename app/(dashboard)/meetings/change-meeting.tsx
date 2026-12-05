'use client'

import { useState } from 'react'
import { type FlatBooking, formatDate } from './shared'
import { isCancellable, isRevisable } from '@/lib/booking-status'
import { RevisionForm } from './revision-form'

type Choice = 'cancel' | 'online' | 'other'
type Scope = 'one' | 'all' | 'pick'

/**
 * "Change this meeting" (issue #308): one flow, inside the meeting's detail
 * panel, for everything a leader can ask Ops to do to a meeting.
 *
 *   Cancel it          a Cancellation request
 *   Move it online     a Virtual request
 *   Something else     the free-text revision form
 *
 * The first two are the same cancellation request they always were
 * (cancellation_type Cancellation / Virtual); only the wording and the way the
 * dates are chosen changed. "Pick dates" files one occurrence request per date,
 * or the whole booking when every remaining date is picked, since the API takes
 * one date or the whole booking.
 */
export default function ChangeMeeting({
  booking,
  siblings,
  hasOpenRevision,
  onBack,
  onDone,
}: {
  booking: FlatBooking
  /** Every upcoming meeting in the same booking, this one included, in date order. */
  siblings: FlatBooking[]
  hasOpenRevision: boolean
  onBack: () => void
  onDone: () => void
}) {
  const [choice, setChoice] = useState<Choice | null>(null)
  const [scope, setScope] = useState<Scope>('one')
  const [picked, setPicked] = useState<Set<string>>(() => new Set([booking.id]))
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  const canCancel = isCancellable(booking.split)
  const canRevise = isRevisable(booking.split) && !hasOpenRevision
  // Only dates that can still be cancelled are offered.
  const remaining = siblings.filter(s => isCancellable(s.split))
  const multi = remaining.length > 1

  if (choice === 'other') {
    return (
      <RevisionForm
        booking={{ id: booking.bookingId, type: booking.type, bodyName: booking.bodyName, purpose: booking.purpose, location: booking.location }}
        onClose={() => setChoice(null)}
        onSuccess={onDone}
      />
    )
  }

  const dates: FlatBooking[] =
    scope === 'one' ? [booking]
      : scope === 'all' ? remaining
        : remaining.filter(s => picked.has(s.id))

  const submit = async () => {
    if (!choice) return
    if (dates.length === 0) {
      setError('Pick at least one date.')
      return
    }
    setSubmitting(true)
    setError('')
    const cancellation_type = choice === 'cancel' ? 'Cancellation' : 'Virtual'
    // The whole booking when that is what was chosen: every remaining date, or
    // a one-time or tabling booking with only this meeting left, which has
    // always been filed that way. A weekly series' last week stays one week.
    const whole = multi
      ? scope === 'all' || (scope === 'pick' && dates.length === remaining.length)
      : booking.type !== 'Weekly Room'
    const bodies = whole
      ? [{ booking_id: booking.bookingId, occurrence_id: null, scope: 'series', cancellation_type }]
      : dates.map(d => ({ booking_id: booking.bookingId, occurrence_id: d.id, scope: 'occurrence', cancellation_type }))
    try {
      for (const body of bodies) {
        const res = await fetch('/api/cancellation-requests', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
        if (!res.ok) {
          const data = await res.json().catch(() => ({}))
          throw new Error(data.error || 'Something went wrong.')
        }
      }
      onDone()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.')
      setSubmitting(false)
    }
  }

  const option = (value: Choice, title: string, hint: string, disabled: boolean) => (
    <label
      className={`flex items-start gap-3 rounded-xl border px-4 py-3 transition-colors ${
        disabled ? 'opacity-50 cursor-not-allowed border-line'
          : choice === value ? 'border-fg-3 bg-card-hover cursor-pointer' : 'border-line hover:bg-card-hover cursor-pointer'
      }`}
    >
      <input
        type="radio"
        name="change"
        className="mt-1 accent-focus"
        checked={choice === value}
        disabled={disabled}
        onChange={() => { setChoice(value); setError('') }}
      />
      <span>
        <span className="block text-sm font-semibold text-fg">{title}</span>
        <span className="block text-sm text-fg-2">{hint}</span>
      </span>
    </label>
  )

  const n = dates.length
  const label = choice === 'cancel'
    ? (n > 1 ? `Cancel ${n} meetings` : 'Cancel meeting')
    : (n > 1 ? `Move ${n} meetings online` : 'Move online')

  return (
    <div className="space-y-5">
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold text-fg mb-2">What do you want to change?</legend>
        {option('cancel', 'Cancel it', "The meeting isn't happening.", !canCancel)}
        {option('online', 'Move it online', 'The meeting still happens, but not in the room.', !canCancel)}
        {option('other', 'Something else', 'Ask Ops for a different time or room.', !canRevise)}
        {!canCancel && <p className="text-xs text-fg-3">This meeting is already cancelled, online, or has a request open.</p>}
        {hasOpenRevision && <p className="text-xs text-fg-3">There&apos;s already a change request open for this booking.</p>}
      </fieldset>

      {(choice === 'cancel' || choice === 'online') && (
        <>
          {multi && (
            <fieldset className="space-y-2">
              <legend className="text-sm font-semibold text-fg mb-2">Which meetings?</legend>
              {([
                ['one', `Just ${formatDate(booking.date)}`],
                ['all', `Every remaining meeting (${remaining.length})`],
                ['pick', 'Pick dates'],
              ] as [Scope, string][]).map(([value, text]) => (
                <label key={value} className="flex items-center gap-3 cursor-pointer text-sm text-fg">
                  <input type="radio" name="scope" className="accent-focus" checked={scope === value} onChange={() => setScope(value)} />
                  {text}
                </label>
              ))}
              {scope === 'pick' && (
                <div className="mt-2 grid grid-cols-2 sm:grid-cols-3 gap-1.5 max-h-48 overflow-y-auto pr-1">
                  {remaining.map(s => (
                    <label key={s.id} className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-sm cursor-pointer ${picked.has(s.id) ? 'border-fg-3 bg-card-hover text-fg' : 'border-line text-fg-2'}`}>
                      <input
                        type="checkbox"
                        className="accent-focus"
                        checked={picked.has(s.id)}
                        onChange={e => setPicked(prev => {
                          const next = new Set(prev)
                          if (e.target.checked) next.add(s.id)
                          else next.delete(s.id)
                          return next
                        })}
                      />
                      {formatDate(s.date)}
                    </label>
                  ))}
                </div>
              )}
            </fieldset>
          )}

          <p className="text-sm text-fg-2">
            Members will see {n > 1 ? 'these' : 'this'} as {choice === 'cancel' ? 'Cancelled' : 'Virtual'} right away. Ops will release the room.
          </p>
        </>
      )}

      {error && <p className="text-sm text-danger">{error}</p>}

      <div className="flex flex-wrap gap-2">
        {(choice === 'cancel' || choice === 'online') && (
          <button
            type="button"
            onClick={submit}
            disabled={submitting || n === 0}
            className={`px-4 py-2 text-sm rounded-lg font-semibold transition-colors disabled:opacity-50 ${
              choice === 'cancel'
                ? 'border border-danger/40 bg-danger-bg hover:bg-danger/20 text-danger'
                : 'bg-card-hover hover:bg-line text-fg'
            }`}
          >
            {submitting ? 'Sending...' : label}
          </button>
        )}
        <button
          type="button"
          onClick={onBack}
          className="px-4 py-2 border border-line text-fg text-sm rounded-lg hover:bg-card-hover transition-colors"
        >
          Back
        </button>
      </div>
    </div>
  )
}
