'use client'

import { useEffect, useState } from 'react'
import { Skeleton } from '@/app/_components/skeleton'
import { usePendingActionsWatch } from '../pending-actions-watch'
import AutoCancelModal from './auto-cancel-modal'
import CancellationStats from './cancellation-stats'

function CancellationsTabSkeleton() {
  return (
    <div className="space-y-4">
      {[0, 1, 2].map(i => (
        <div key={i} className="border border-line rounded-xl p-5 bg-card animate-pulse">
          <div className="flex items-center justify-between">
            <div className="space-y-1.5">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-3.5 w-56" />
            </div>
            <Skeleton className="h-6 w-16 rounded-full" />
          </div>
          <div className="mt-3 space-y-1.5">
            <Skeleton className="h-3.5 w-44" />
            <Skeleton className="h-3.5 w-52" />
            <Skeleton className="h-3.5 w-36" />
            <Skeleton className="h-3.5 w-40" />
          </div>
          <div className="mt-4">
            <Skeleton className="h-8 w-24 rounded-lg" />
          </div>
        </div>
      ))}
    </div>
  )
}

interface CancellationRequest {
  id: string
  scope: 'occurrence' | 'series'
  status: 'Pending' | 'Done' | 'Dismissed'
  created_at: string
  cancellation_type: string
  bookings: {
    id: string
    type: string
    purpose: string
    bodies: { name: string } | null
  } | null
  occurrence_date: string | null
  reservation_code: string | null
  users: {
    full_name: string
  } | null
}

function formatDate(date: string) {
  return new Date(date + 'T00:00:00').toLocaleDateString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric'
  })
}

/**
 * When a request came in, to the minute (issue #211).
 *
 * The time is not decoration on this card. Whether CSC can still release a room
 * turns on how much notice they were given, so an admin deciding between Mark as
 * Done and Dismiss is really asking how long before the booking the request
 * arrived -- and a date alone cannot answer that for a request made the day
 * before, let alone one made the same morning.
 *
 * Rendered in the viewer's own timezone, like every other timestamp in the admin
 * UI (the Audit tab's formatTimestamp does the same). created_at is an instant
 * rather than one of the DATE columns lib/app-zone.ts pins to Boston, and the
 * two tabs are read side by side.
 */
function formatSubmitted(ts: string) {
  return new Date(ts).toLocaleString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric',
    hour: 'numeric', minute: '2-digit'
  })
}

interface CancellationsTabProps {
    onCountChange: () => void
}

export default function CancellationsTab({ onCountChange }: CancellationsTabProps) {
  const [cancellations, setCancellations] = useState<CancellationRequest[]>([])
  const [loading, setLoading] = useState(true)
  const [updating, setUpdating] = useState<string | null>(null)
  const [showAutoCancel, setShowAutoCancel] = useState(false)
  // The requests to work, or how each body has cancelled over a semester.
  const [view, setView] = useState<'requests' | 'stats'>('requests')
  // Dismissing is a two-step click: it closes a request without asking CSC for
  // anything, which is easy to confuse with Mark as Done at a glance.
  const [confirmingDismiss, setConfirmingDismiss] = useState<string | null>(null)
  // A failed dismissal, keyed by request, so the error shows on that card.
  const [dismissError, setDismissError] = useState<Record<string, string>>({})
  const { isDanger, registerOrigin } = usePendingActionsWatch()

  const fetchCancellations = async () => {
    const res = await fetch('/api/administrator/cancellations')
    const data = await res.json()
    setCancellations(data.cancellations || [])
    setLoading(false)
  }

  useEffect(() => {
    fetchCancellations()
  }, [])

  const markDone = async (id: string) => {
    setUpdating(id)
    await fetch('/api/administrator/cancellations', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    })
    await fetchCancellations()
    onCountChange()
    setUpdating(null)
  }

  /**
   * Closes a request without acting on it (issue #139). The booking stays at
   * Pending Cancellation for the admin to resolve in the booking editor.
   */
  const dismiss = async (id: string) => {
    setUpdating(id)
    setConfirmingDismiss(null)
    const res = await fetch('/api/administrator/cancellations', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, action: 'dismiss' }),
    })
    if (!res.ok) {
      const data = await res.json().catch(() => ({}))
      setDismissError(prev => ({ ...prev, [id]: data.error ?? 'Could not dismiss this request.' }))
    } else {
      setDismissError(prev => {
        const next = { ...prev }
        delete next[id]
        return next
      })
    }
    await fetchCancellations()
    onCountChange()
    setUpdating(null)
  }

  const header = (
    <div className="flex items-center justify-between flex-wrap gap-3">
      <div role="group" aria-label="View" className="flex rounded-lg border border-line overflow-hidden text-sm">
        {([['requests', 'Requests'], ['stats', 'Statistics']] as const).map(([v, label]) => (
          <button
            key={v}
            type="button"
            onClick={() => setView(v)}
            aria-pressed={view === v}
            className={`px-3 py-1.5 font-medium transition-colors ${view === v ? 'bg-card-hover text-fg' : 'bg-card text-fg-2 hover:text-fg'}`}
          >
            {label}
          </button>
        ))}
      </div>
      {view === 'requests' && (
        <button
          onClick={() => setShowAutoCancel(true)}
          className="px-3 py-1.5 text-sm bg-surface border border-line text-fg rounded-lg font-medium hover:border-fg-2 transition-colors"
        >
          Auto-Cancel
        </button>
      )}
    </div>
  )

  if (view === 'stats') return (
    <div className="space-y-4">
      {header}
      <CancellationStats />
    </div>
  )

  if (loading) return <CancellationsTabSkeleton />

  // Deliberately still rendered when there are no cancellation *requests*: a
  // booking can be set to Pending Cancellation directly by an admin without one,
  // and those are exactly what Auto-Cancel is for.
  if (cancellations.length === 0) return (
    <div className="space-y-4">
      {header}
      <p className="text-fg-3 text-sm">No cancellation requests found.</p>
      {showAutoCancel && <AutoCancelModal onClose={() => setShowAutoCancel(false)} />}
    </div>
  )

  return (
    <div className="space-y-4">
      {header}
      {cancellations.map(c => (
        <div
          key={c.id}
          ref={registerOrigin(c.id)}
          className={`border border-line rounded-xl p-5 bg-card shadow-sm ${isDanger(c.id) ? 'pa-row-danger' : ''}`}
        >
          <div className="flex items-center justify-between">
            <div>
              <p className="font-semibold text-fg pa-row-title">{c.bookings?.bodies?.name}</p>
              <p className="text-sm text-fg-2">{c.bookings?.purpose} · {c.bookings?.type}</p>
            </div>
            <span className={`text-xs font-semibold px-2.5 py-1 rounded-full ${
              c.status === 'Pending'
                ? 'bg-caution-bg text-caution'
                : c.status === 'Dismissed'
                  ? 'bg-surface text-fg-2'
                  : 'bg-success-bg text-success'
            }`}>
              {c.status}
            </span>
          </div>

          <div className="mt-3 text-sm text-fg-2 space-y-0.5">
            <p><span className="font-medium text-fg">Requested by:</span> {c.users?.full_name}</p>
            <p><span className="font-medium text-fg">Scope:</span> {c.scope === 'occurrence' ? 'One date' : 'Whole booking'}</p>
            <p><span className="font-medium text-fg">Type:</span> {c.cancellation_type === 'Virtual' ? 'Move online' : 'Cancel'}</p>
            {c.scope === 'occurrence' && c.occurrence_date && (
              <p><span className="font-medium text-fg">Date:</span> {formatDate(c.occurrence_date)}</p>
            )}
            {c.reservation_code && (
              <p><span className="font-medium text-fg">Res. Code:</span> <span className="font-mono">{c.reservation_code}</span></p>
            )}
            <p><span className="font-medium text-fg">Submitted:</span> {formatSubmitted(c.created_at)}</p>
          </div>

          {dismissError[c.id] && (
            <p className="mt-3 text-sm text-caution">{dismissError[c.id]}</p>
          )}

          {/*
            Dismissing leaves the booking at Pending Cancellation on purpose, so
            the card keeps saying so: otherwise a closed request reads as though
            nothing is left to do.
          */}
          {c.status === 'Dismissed' && (
            <p className="mt-3 text-sm text-fg-2">
              Dismissed without cancelling. The booking is left at Pending Cancellation for an admin to set in the booking editor.
            </p>
          )}

          {c.status === 'Pending' && (
            confirmingDismiss === c.id ? (
              <div className="mt-4 rounded-lg border border-line bg-surface p-3 space-y-2">
                <p className="text-sm text-fg-2">
                  Close this request <span className="text-fg font-medium">without acting on it</span>?
                  Its status is not applied and CSC is not asked to release anything. The booking stays at Pending Cancellation for you to set in the booking editor.
                </p>
                <div className="flex gap-2">
                  <button
                    onClick={() => dismiss(c.id)}
                    className="px-3 py-1.5 text-sm bg-brand hover:bg-[#a50d26] text-white rounded-lg font-medium transition-colors"
                  >
                    Dismiss request
                  </button>
                  <button
                    onClick={() => setConfirmingDismiss(null)}
                    className="px-3 py-1.5 text-sm text-fg-2 hover:text-fg rounded-lg font-medium transition-colors"
                  >
                    Keep it
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-4 flex flex-wrap gap-2">
                <button
                  onClick={() => markDone(c.id)}
                  disabled={updating === c.id}
                  className="px-3 py-1.5 text-sm bg-shell hover:bg-shell-hover text-white rounded-lg font-medium transition-colors disabled:opacity-50"
                >
                  {updating === c.id ? 'Updating...' : 'Mark as Done'}
                </button>
                {/*
                  For a request that cannot be acted on -- most often one made
                  too late for CSC to release the room -- so it closes without
                  the booking being cancelled (issue #139).
                */}
                <button
                  onClick={() => setConfirmingDismiss(c.id)}
                  disabled={updating === c.id}
                  className="px-3 py-1.5 text-sm bg-surface border border-line text-fg-2 hover:text-fg hover:border-fg-2 rounded-lg font-medium transition-colors disabled:opacity-50"
                >
                  Dismiss
                </button>
              </div>
            )
          )}
        </div>
      ))}
      {showAutoCancel && <AutoCancelModal onClose={() => setShowAutoCancel(false)} />}
    </div>
  )
}