'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import ScopeLabel from '@/app/_components/scope-label'
import type { BookingScope, Division } from '@/lib/booking-scope'
import { OPEN_STATUS_DESCRIPTIONS, isOpenRequestStatus, type RoomRequestStatus } from '@/lib/request-status'
import { publicStatus, resolveSplit, statusPillClasses, type SplitColumns } from '@/lib/booking-status'
import { formatTime12 } from '@/lib/time-input'

type SplitRow = Partial<SplitColumns> & { meeting_time?: string | null }

export interface MyRequest {
  id: string
  type: 'One-Time Room' | 'Weekly Room' | 'Tabling'
  purpose: string
  capacity: number | null
  status: RoomRequestStatus
  notes: string | null
  created_at: string
  body_id: string
  scope: BookingScope
  division: Division | null
  bodies: { name: string } | null
  room_request_bodies: { body_id: string; bodies: { name: string } | null }[] | null
  room_request_details: { room_name: string | null; start_date: string; start_time: string; end_time: string; end_date: string | null }[] | null
  tabling_request_sessions: { session_date: string; start_time: string; end_time: string; location: string | null; tables: number | null }[] | null
  user_alerts: { denial_reason: string | null }[] | null
  /** The booking a fulfilled request became, through bookings.request_id. */
  bookings: {
    id: string
    one_time_room_bookings: (SplitRow & { room_name: string; booking_date: string; start_time: string; end_time: string })[] | null
    weekly_room_bookings: (SplitRow & { room_name: string | null; start_date: string; end_date: string; start_time: string; end_time: string })[] | null
    tabling_bookings: { tabling_sessions: (SplitRow & { location: string; session_date: string; start_time: string; end_time: string })[] | null }[] | null
  }[] | null
}

const TYPE_LABEL: Record<MyRequest['type'], string> = {
  'One-Time Room': 'Room',
  'Weekly Room': 'Weekly room',
  'Tabling': 'Table',
}

const STATUS_PILL: Record<string, string> = {
  'Ops Review': 'bg-warning/10 text-warning',
  'Awaiting CSC': 'bg-[#a78bfa]/10 text-[#c4b5fd]',
  'Fulfilled': 'bg-success-bg text-success',
  'Denied': 'bg-danger-bg text-danger',
}

function formatDate(date: string) {
  return new Date(date + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
}

/** One line of what was asked for or granted. */
interface Slot {
  where: string | null
  date: string
  endDate?: string | null
  start: string
  end: string
  status?: string | null
}

function askedSlots(r: MyRequest): Slot[] {
  if (r.type === 'Tabling') {
    return (r.tabling_request_sessions ?? []).map(s => ({ where: s.location, date: s.session_date, start: s.start_time, end: s.end_time }))
  }
  return (r.room_request_details ?? []).map(d => ({ where: d.room_name, date: d.start_date, endDate: d.end_date, start: d.start_time, end: d.end_time }))
}

function grantedSlots(r: MyRequest): Slot[] {
  const out: Slot[] = []
  for (const b of r.bookings ?? []) {
    for (const o of b.one_time_room_bookings ?? []) {
      out.push({ where: o.room_name, date: o.booking_date, start: o.start_time, end: o.end_time, status: publicStatus(resolveSplit(o, null)) })
    }
    for (const w of b.weekly_room_bookings ?? []) {
      out.push({ where: w.room_name, date: w.start_date, endDate: w.end_date, start: w.start_time, end: w.end_time, status: publicStatus(resolveSplit(w, null)) })
    }
    for (const t of b.tabling_bookings ?? []) {
      for (const s of t.tabling_sessions ?? []) {
        out.push({ where: s.location, date: s.session_date, start: s.start_time, end: s.end_time, status: publicStatus(resolveSplit(s, null)) })
      }
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start))
}

const hm = (t: string) => t.slice(0, 5)

function SlotLine({ slot, compare }: { slot: Slot; compare?: Slot }) {
  // Granted lines mark what differs from what was asked: a different room or time.
  const roomDiffers = !!compare && !!compare.where && !!slot.where && compare.where.trim().toLowerCase() !== slot.where.trim().toLowerCase()
  const timeDiffers = !!compare && (hm(compare.start) !== hm(slot.start) || hm(compare.end) !== hm(slot.end))
  const changed = 'text-warning font-medium'
  return (
    <li className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm">
      <span className="text-fg tabular-nums">
        {slot.endDate && slot.endDate !== slot.date ? `${formatDate(slot.date)} – ${formatDate(slot.endDate)}` : formatDate(slot.date)}
      </span>
      <span className={`tabular-nums ${timeDiffers ? changed : 'text-fg-2'}`}>
        {formatTime12(hm(slot.start))} – {formatTime12(hm(slot.end))}
      </span>
      <span className={roomDiffers ? changed : 'text-fg-2'}>{slot.where || 'No preference'}</span>
      {slot.status && (
        <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${statusPillClasses[slot.status] || 'bg-field text-fg-2'}`}>{slot.status}</span>
      )}
    </li>
  )
}

function RequestCard({ r }: { r: MyRequest }) {
  const [open, setOpen] = useState(false)
  const asked = askedSlots(r)
  const granted = grantedSlots(r)
  const first = asked[0]
  const scope = (
    <ScopeLabel row={r} linkedBodies={(r.room_request_bodies ?? []).map(x => ({ id: x.body_id, name: x.bodies?.name ?? '' }))} />
  )
  const denial = r.status === 'Denied' ? r.user_alerts?.[0]?.denial_reason : null

  return (
    <li className="border-b border-line last:border-b-0">
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        aria-expanded={open}
        className="w-full text-left flex items-start gap-3 px-4 sm:px-5 py-3.5 hover:bg-card-hover transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus"
      >
        <div className="flex-1 min-w-0">
          <div className="flex items-start justify-between gap-3">
            <p className="font-semibold text-fg truncate min-w-0">{r.purpose}</p>
            <span className={`flex-shrink-0 rounded-md px-2 py-0.5 text-xs font-semibold ${STATUS_PILL[r.status] || 'bg-field text-fg-2'}`}>{r.status}</span>
          </div>
          <p className="text-sm text-fg-2 mt-0.5 truncate">
            {TYPE_LABEL[r.type]} · {scope}
            {first ? ` · ${formatDate(first.date)}${asked.length > 1 ? ` + ${asked.length - 1} more` : ''}` : ''}
          </p>
        </div>
      </button>

      {open && (
        <div className="mx-4 sm:mx-5 pt-4 pb-5 border-t border-line/60 space-y-5">
          {isOpenRequestStatus(r.status) && (
            <p className="text-sm text-fg-2">{OPEN_STATUS_DESCRIPTIONS[r.status]}</p>
          )}

          <div className={granted.length ? 'grid gap-4 sm:grid-cols-2' : ''}>
            <section>
              <h4 className="text-xs font-semibold uppercase tracking-widest text-fg-3 mb-1.5">Requested</h4>
              <ul className="space-y-1">
                {asked.map((s, i) => <SlotLine key={i} slot={s} />)}
              </ul>
              {r.capacity != null && r.type !== 'Tabling' && (
                <p className="text-xs text-fg-3 mt-1.5">{r.capacity} {r.capacity === 1 ? 'person' : 'people'}</p>
              )}
            </section>
            {granted.length > 0 && (
              <section>
                <h4 className="text-xs font-semibold uppercase tracking-widest text-fg-3 mb-1.5">Received</h4>
                <ul className="space-y-1">
                  {granted.map((s, i) => <SlotLine key={i} slot={s} compare={asked.find(a => a.date === s.date) ?? (asked.length === 1 ? asked[0] : undefined)} />)}
                </ul>
                <Link href="/meetings" className="inline-block mt-2 text-xs font-medium text-fg-2 hover:text-fg underline underline-offset-2">
                  View in Meetings
                </Link>
              </section>
            )}
          </div>

          {r.status === 'Fulfilled' && r.notes && (
            <div>
              <h4 className="text-xs font-semibold uppercase tracking-widest text-fg-3 mb-1">Ops note</h4>
              <p className="text-sm text-fg">{r.notes}</p>
            </div>
          )}
          {denial && (
            <div>
              <h4 className="text-xs font-semibold uppercase tracking-widest text-fg-3 mb-1">Denial reason</h4>
              <p className="text-sm text-fg">{denial}</p>
            </div>
          )}
          <p className="text-xs text-fg-3">
            Submitted {new Date(r.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
          </p>
        </div>
      )}
    </li>
  )
}

/**
 * Every request this user has made, of every type, newest first (issue #307).
 * Replaces the "Viewing Previous Requests" switch, which only listed the type
 * of the tab it was flipped on.
 */
export default function MyRequests() {
  const [requests, setRequests] = useState<MyRequest[] | null>(null)
  const [error, setError] = useState(false)

  useEffect(() => {
    let cancelled = false
    fetch('/api/me/requests')
      .then(res => (res.ok ? res.json() : Promise.reject()))
      .then(data => { if (!cancelled) setRequests(data.requests ?? []) })
      .catch(() => { if (!cancelled) setError(true) })
    return () => { cancelled = true }
  }, [])

  if (error) return <p className="text-sm text-danger">Couldn&apos;t load requests. Try again soon.</p>
  if (!requests) {
    return (
      <div className="border border-line rounded-xl bg-card divide-y divide-line animate-pulse">
        {[0, 1, 2].map(i => (
          <div key={i} className="px-5 py-4 space-y-2">
            <div className="h-4 w-40 rounded bg-field" />
            <div className="h-3 w-56 rounded bg-field" />
          </div>
        ))}
      </div>
    )
  }
  if (requests.length === 0) {
    return <p className="text-sm text-fg-2">No requests yet.</p>
  }
  return (
    <ul className="border border-line rounded-xl bg-card overflow-hidden">
      {requests.map(r => <RequestCard key={r.id} r={r} />)}
    </ul>
  )
}
