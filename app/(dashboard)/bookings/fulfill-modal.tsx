'use client'

import { useEffect, useState } from 'react'
import BookingModal from './booking-modal'
import ScopeLabel from '@/app/_components/scope-label'
import type { BookingScope, Division } from '@/lib/booking-scope'

interface Booking {
  id: string
  purpose: string
  bodies: { name: string } | null
}

interface FulfillModalProps {
  request: {
    id: string
    type: string
    purpose: string
    body_id: string
    bodyName: string
    scope: BookingScope
    division: Division | null
    linkedBodies: { id: string; name: string }[]
  }
  onClose: () => void
  onSuccess: () => void
}

const inputCls = "w-full bg-surface border border-line rounded-lg px-3 py-2.5 text-sm text-fg placeholder:text-fg-3 focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand transition"
const labelCls = "block text-xs font-medium text-fg-2 mb-1"

export default function FulfillModal({ request, onClose, onSuccess }: FulfillModalProps) {
  const [bookings, setBookings] = useState<Booking[]>([])
  const [loading, setLoading] = useState(true)
  const [booking_id, setBookingId] = useState('')
  const [notes, setNotes] = useState('')
  const [isEvent, setIsEvent] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const fetchBookings = async () => {
      const res = await fetch(`/api/administrator/requests/bookings?type=${encodeURIComponent(request.type)}&body_id=${request.body_id}`)
      const data = await res.json()
      setBookings(data.bookings || [])
      setLoading(false)
    }
    fetchBookings()
  }, [request.type])

  const handleSubmit = async () => {
    if (!booking_id) {
      setError('Please select a booking to link.')
      return
    }

    setSaving(true)
    const res = await fetch('/api/administrator/requests', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: request.id,
        status: 'Fulfilled',
        booking_id,
        notes,
        is_event: isEvent,
      }),
    })

    if (res.ok) {
      onSuccess()
      onClose()
    } else {
      const data = await res.json()
      setError(data.error || 'Something went wrong.')
    }
    setSaving(false)
  }

  return (
    <BookingModal title="Fulfill Request" onClose={onClose}>
      <div className="space-y-4">
        {/* Request summary */}
        <div className="bg-surface rounded-lg px-4 py-3 space-y-1">
          <p className="text-xs font-medium text-fg-2 uppercase tracking-wide">Request</p>
          <p className="text-sm font-semibold text-fg">{request.purpose}</p>
          <p className="text-xs text-fg-2">{request.type}</p>
          <ScopeLabel
            row={{ body_id: request.body_id, scope: request.scope, division: request.division, bodies: { name: request.bodyName } }}
            linkedBodies={request.linkedBodies}
            className="text-xs text-fg-2"
          />
        </div>

        {/* Booking dropdown */}
        <div>
          <label className={labelCls}>Link to Booking *</label>
          {loading ? (
            <p className="text-sm text-fg-3">Loading bookings...</p>
          ) : bookings.length === 0 ? (
            <p className="text-sm text-fg-3">No unlinked {request.type} bookings found. Create one in the Bookings tab first.</p>
          ) : (
            <select
              value={booking_id}
              onChange={e => setBookingId(e.target.value)}
              className={inputCls}
            >
              <option value="">Select Booking</option>
              {bookings.map(b => (
                <option key={b.id} value={b.id}>
                  {b.bodies?.name} — {b.purpose}
                </option>
              ))}
            </select>
          )}
        </div>

        {/* Notes */}
        <div>
          <label className={labelCls}>Notes</label>
          <textarea
            placeholder="Optional"
            value={notes}
            onChange={e => setNotes(e.target.value)}
            rows={3}
            className={inputCls}
          />
        </div>

        {/* Event booking flag */}
        <label className="flex items-center gap-3 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={isEvent}
            onChange={e => setIsEvent(e.target.checked)}
            className="w-4 h-4 rounded border border-line bg-surface accent-brand cursor-pointer"
          />
          <span className="text-sm text-fg">Mark as Event Booking</span>
        </label>

        {error && <p className="text-danger text-sm">{error}</p>}

        <div className="flex gap-2 pt-2">
          <button
            onClick={handleSubmit}
            disabled={saving || bookings.length === 0}
            className="px-4 py-2 bg-brand hover:bg-brand-hover text-white text-sm rounded-lg font-medium transition-colors disabled:opacity-50"
          >
            {saving ? 'Fulfilling...' : 'Fulfill Request'}
          </button>
          <button
            onClick={onClose}
            className="px-4 py-2 border border-line text-fg text-sm rounded-lg hover:bg-card-hover transition-colors"
          >
            Cancel
          </button>
        </div>
      </div>
    </BookingModal>
  )
}