'use client'

import { useEffect, useRef, useState } from 'react'
import TimePicker from './time-picker'
import { resolveMeetingTime } from '@/lib/meeting-time'
import DateField from '@/app/_components/date-field'
import BookingScopeSelector, { type BookingScopeValue } from '@/app/_components/booking-scope-selector'
import { DIVISIONS, type Division, type BookingScope } from '@/lib/booking-scope'
import { autoWeekMeetingStatus, type SplitColumns } from '@/lib/booking-status'
import StatusSplitFields, { NO_OVERRIDE, splitOf } from './status-split-fields'


interface Body {
  id: string
  name: string
  division: Division
}

interface Occurrence {
  id: string
  occurrence_date: string
  room_name: string | null
  start_time: string | null
  end_time: string | null
  /** Overrides the series meeting time for this date; null inherits (issue #126). */
  meeting_time: string | null
  meeting_status: SplitColumns['meeting_status']
  is_virtual: SplitColumns['is_virtual']
  ops_status: SplitColumns['ops_status']
  reservation_code: string | null
  senate_type: string | null
  /** Overrides bookings.purpose for this date; null inherits (issue #55). */
  purpose: string | null
  /** Overrides bookings.hidden; null inherits, false forces visible (issue #55). */
  hidden: boolean | null
  /** Marks this single occurrence as an event. Authoritative, not an override (issue #55). */
  is_event: boolean
}

interface EditWeeklyFormProps {
  booking: {
    id: string
    body_id: string
    purpose: string
    /** Only read to label what "Default" means on each occurrence's overrides. */
    hidden: boolean
    scope: BookingScope
    division: Division | null
    booking_bodies: { body_id: string; bodies: { name: string } | null }[] | null
    weekly_room_bookings: {
      id: string
      room_name: string
      start_date: string
      end_date: string
      start_time: string
      end_time: string
      meeting_time: string | null
      meeting_status?: SplitColumns['meeting_status']
      is_virtual?: SplitColumns['is_virtual']
      ops_status?: SplitColumns['ops_status']
      reservation_code: string | null
      weekly_room_occurrences: (Omit<Occurrence, 'meeting_status' | 'is_virtual' | 'ops_status'> & Partial<SplitColumns>)[]
    }[] | null
  }
  bodies: Body[]
  /** Occurrence date (YYYY-MM-DD) to expand on open, e.g. when arriving from a grid cell click. */
  initialExpandedOcc?: string | null
  onClose: () => void
  onSuccess: () => void
}

const inputCls = "w-full bg-surface border border-line rounded-lg px-3 py-2.5 text-sm text-fg placeholder:text-fg-3 focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand transition"
const labelCls = "block text-xs font-medium text-fg-2 mb-1"

function formatDate(date: string) {
  return new Date(date + 'T00:00:00').toLocaleDateString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric'
  })
}

function formatTime(time: string) {
  const [h, m] = time.split(':')
  const hour = parseInt(h)
  const ampm = hour >= 12 ? 'PM' : 'AM'
  const displayHour = hour % 12 || 12
  return `${displayHour}:${m} ${ampm}`
}

function getWeeklyDates(startDate: string, endDate: string): string[] {
  const dates: string[] = []
  const current = new Date(startDate + 'T00:00:00')
  const end = new Date(endDate + 'T00:00:00')
  while (current <= end) {
    dates.push(current.toISOString().split('T')[0])
    current.setDate(current.getDate() + 7)
  }
  return dates
}

export default function EditWeeklyForm({ booking, bodies, initialExpandedOcc, onClose, onSuccess }: EditWeeklyFormProps) {
  const w = booking.weekly_room_bookings?.[0]

  const [scopeValue, setScopeValue] = useState<BookingScopeValue>({
    scope: booking.scope ?? 'single',
    body_id: booking.body_id,
    division: booking.division ?? null,
    body_ids: (booking.booking_bodies ?? []).map(b => b.body_id),
  })

  const [form, setForm] = useState({
    purpose: booking.purpose,
    room_name: w?.room_name ?? '',
    start_date: w?.start_date ?? '',
    end_date: w?.end_date ?? '',
    start_time: w?.start_time.slice(0, 5) ?? '',
    end_time: w?.end_time.slice(0, 5) ?? '',
    // Blank means "follows the start time"; the picker below fills it in from
    // start_time for display, and the server collapses it back (issue #126).
    meeting_time: w?.meeting_time?.slice(0, 5) ?? '',
    reservation_code: w?.reservation_code ?? '',
    ...splitOf(w),
  })

  // A week's split columns are overrides where null follows the series.
  const [occurrences, setOccurrences] = useState<Occurrence[]>(
    (w?.weekly_room_occurrences || []).map(o => ({
      ...o,
      ...splitOf(o, NO_OVERRIDE),
    }))
  )

  const [expandedOcc, setExpandedOcc] = useState<string | null>(initialExpandedOcc ?? null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  // When opened from a grid cell, scroll that occurrence into view.
  const initialOccRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!initialExpandedOcc) return
    const raf = requestAnimationFrame(() => {
      initialOccRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    })
    return () => cancelAnimationFrame(raf)
  }, [initialExpandedOcc])

  // Still keyed on the owning body, which stays populated for every scope.
  const isSenate = bodies.find(b => b.id === scopeValue.body_id)?.name === 'Senate'
  // What an occurrence inherits when its visibility override is left on Default.
  const bookingHidden = booking.hidden

  if (!w) return null

  // `boolean` in the value union for the visibility override, which is the only
  // non-string field here.
  const updateOccurrence = (id: string, field: keyof Occurrence, value: string | boolean | null) => {
    setOccurrences(prev => prev.map(o => o.id === id ? { ...o, [field]: value } : o))
  }

  // A room or meeting time override switches the week to the matching
  // Alternate status, or back to the series' once both are cleared. Only on
  // these two fields, so a status picked by hand afterwards stands.
  const updateWhereOrWhen = (id: string, field: 'room_name' | 'meeting_time', value: string | null) => {
    setOccurrences(prev => prev.map(o => {
      if (o.id !== id) return o
      const next = { ...o, [field]: value }
      const room = next.room_name?.trim().toLowerCase()
      const roomDiffers = !!room && room !== form.room_name.trim().toLowerCase()
      const seriesTime = (form.meeting_time || form.start_time).slice(0, 5)
      const timeDiffers = !!next.meeting_time && next.meeting_time.slice(0, 5) !== seriesTime
      return { ...next, meeting_status: autoWeekMeetingStatus(next.meeting_status, form.meeting_status, roomDiffers, timeDiffers) }
    }))
  }

  const clearOverride = (id: string) => {
    setOccurrences(prev => prev.map(o => o.id === id ? {
      ...o,
      room_name: null,
      start_time: null,
      end_time: null,
      meeting_time: null,
      ...NO_OVERRIDE,
      reservation_code: null,
      senate_type: null,
      purpose: null,
      hidden: null,
      // is_event is deliberately not reset: it is not an override, it is a
      // statement that this date is an event, and clearing the room and time
      // overrides does not stop it being one.
    } : o))
  }

  const handleSubmit = async () => {
    if (!scopeValue.body_id || !form.purpose || !form.room_name || !form.start_date || !form.end_date || !form.start_time || !form.end_time) {
      setError('Please fill out all required fields.')
      return
    }
    if (scopeValue.scope === 'divisional' && !scopeValue.division) {
      setError('Please select a division.')
      return
    }
    if (scopeValue.scope === 'multi' && scopeValue.body_ids.filter(id => id !== scopeValue.body_id).length === 0) {
      setError('Select at least one other body for a multi-body booking.')
      return
    }

    setSaving(true)
    const res = await fetch('/api/administrator/bookings/weekly', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        booking_id: booking.id,
        weekly_id: w.id,
        ...form,
        ...scopeValue,
        occurrences,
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
    <div className="space-y-4">
      {/* Base fields */}
      <BookingScopeSelector
        value={scopeValue}
        onChange={setScopeValue}
        ownerBodies={bodies}
        allBodies={bodies}
        allowedDivisions={[...DIVISIONS]}
      />
      <div>
        <label className={labelCls}>Purpose *</label>
        <input type="text" value={form.purpose} onChange={e => setForm({ ...form, purpose: e.target.value })} className={inputCls} />
      </div>

      <div>
        <label className={labelCls}>Room Name *</label>
        <input type="text" value={form.room_name} onChange={e => setForm({ ...form, room_name: e.target.value })} className={inputCls} />
      </div>

      <div className="flex gap-3">
        <div className="flex-1">
          <label className={labelCls}>Start Date *</label>
          <DateField value={form.start_date} onChange={v => setForm({ ...form, start_date: v })} />
        </div>
        <div className="flex-1">
          <label className={labelCls}>End Date *</label>
          <DateField value={form.end_date} onChange={v => setForm({ ...form, end_date: v })} />
        </div>
      </div>

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="flex-1 min-w-0">
          <label className={labelCls}>Start Time *</label>
          <TimePicker value={form.start_time} onChange={v => setForm({ ...form, start_time: v })} />
        </div>
        <div className="flex-1 min-w-0">
          <label className={labelCls}>End Time *</label>
          <TimePicker value={form.end_time} onChange={v => setForm({ ...form, end_time: v })} />
        </div>
      </div>

      {/* See weekly-form.tsx for why this tracks the start time rather than sitting blank (issue #126). */}
      <div>
        <label className={labelCls}>Meeting Time</label>
        <div className="sm:w-1/2 sm:pr-1.5">
          <TimePicker
            value={form.meeting_time || form.start_time}
            onChange={v => setForm({ ...form, meeting_time: v })}
          />
        </div>
        <p className="text-xs text-fg-3 mt-1">
          When the meeting itself starts. Leave it on the start time unless the room is held early for setup.
        </p>
      </div>

      <div>
        <label className={labelCls}>Reservation Code</label>
        <input type="text" placeholder="Optional" value={form.reservation_code} onChange={e => setForm({ ...form, reservation_code: e.target.value })} className={inputCls} />
      </div>

      <StatusSplitFields
        value={{ meeting_status: form.meeting_status, is_virtual: form.is_virtual, ops_status: form.ops_status }}
        onChange={split => setForm({ ...form, ...split })}
        labelCls={labelCls}
        inputCls={inputCls}
        idPrefix="wk"
      />

      {/* Occurrences */}
      <div className="space-y-2">
        <p className="text-sm font-semibold text-fg">Occurrences</p>
        {getWeeklyDates(form.start_date, form.end_date).map(date => {
          const occ = occurrences.find(o => o.occurrence_date === date)
          // `hidden != null` because false is an override, not an absence.
          const hasOverride = occ && (occ.room_name || occ.start_time || occ.end_time
            || occ.meeting_time
            || occ.meeting_status != null || occ.is_virtual != null || occ.ops_status != null
            || occ.reservation_code || occ.purpose || occ.hidden != null)
          const isExpanded = expandedOcc === date

          return (
            <div
              key={date}
              ref={date === initialExpandedOcc ? initialOccRef : undefined}
              className="border border-line rounded-xl overflow-hidden"
            >
              <div
                className="flex items-center justify-between px-4 py-3 cursor-pointer hover:bg-card-hover"
                onClick={() => setExpandedOcc(isExpanded ? null : date)}
              >
                <div className="flex items-center gap-3">
                  <span className="text-sm text-fg">{formatDate(date)}</span>
                  {hasOverride && (
                    <span className="text-xs bg-warning/10 text-warning px-2 py-0.5 rounded-full font-medium">Overridden</span>
                  )}
                </div>
                <span className="text-slate-400 text-xs">{isExpanded ? '▲' : '▼'}</span>
              </div>

              {isExpanded && occ && (
                <div className="px-4 pb-4 space-y-3 border-t border-line pt-3 bg-surface">
                  <div>
                    <label className={labelCls}>Room Override</label>
                    <input
                      type="text"
                      placeholder={`Default: ${form.room_name}`}
                      value={occ.room_name ?? ''}
                      onChange={e => updateWhereOrWhen(occ.id, 'room_name', e.target.value || null)}
                      className={inputCls}
                    />
                  </div>

                  <div className="flex flex-col sm:flex-row gap-3">
                    <div className="flex-1 min-w-0">
                      <label className={labelCls}>Start Time Override</label>
                      <TimePicker
                        value={occ.start_time?.slice(0, 5) ?? form.start_time}
                        onChange={v => updateOccurrence(occ.id, 'start_time', v)}
                      />
                    </div>
                    <div className="flex-1 min-w-0">
                      <label className={labelCls}>End Time Override</label>
                      <TimePicker
                        value={occ.end_time?.slice(0, 5) ?? form.end_time}
                        onChange={v => updateOccurrence(occ.id, 'end_time', v)}
                      />
                    </div>
                  </div>

                  {/*
                    Shows what this week currently resolves to -- its own meeting
                    time, else the series', else whichever start time applies to
                    it -- and writes an override the moment it is touched, exactly
                    as the room and time overrides above do.

                    Not run through meetingTimeForStorage on save: null here means
                    "inherit the series", not "meet at the start time", so a week
                    that genuinely meets at its own start time has to say so
                    explicitly (issue #126).
                  */}
                  <div>
                    <label className={labelCls}>Meeting Time Override</label>
                    <div className="sm:w-1/2 sm:pr-1.5">
                      <TimePicker
                        value={resolveMeetingTime(
                          occ.meeting_time?.slice(0, 5),
                          form.meeting_time,
                          occ.start_time?.slice(0, 5),
                          form.start_time
                        )}
                        onChange={v => updateWhereOrWhen(occ.id, 'meeting_time', v)}
                      />
                    </div>
                  </div>

                  <StatusSplitFields
                    value={{ meeting_status: occ.meeting_status, is_virtual: occ.is_virtual, ops_status: occ.ops_status }}
                    inherited={{ meeting_status: form.meeting_status, is_virtual: form.is_virtual, ops_status: form.ops_status }}
                    onChange={split => setOccurrences(prev => prev.map(o => o.id === occ.id ? { ...o, ...split } : o))}
                    labelCls={labelCls}
                    inputCls={inputCls}
                    idPrefix={`wk-${date}`}
                  />

                  <div>
                    <label className={labelCls}>Reservation Code Override</label>
                    <input
                      type="text"
                      placeholder={`Default: ${form.reservation_code || 'None'}`}
                      value={occ.reservation_code ?? ''}
                      onChange={e => updateOccurrence(occ.id, 'reservation_code', e.target.value || null)}
                      className={inputCls}
                    />
                  </div>

                  <div>
                    <label className={labelCls}>Purpose Override</label>
                    <input
                      type="text"
                      placeholder={`Default: ${form.purpose || 'None'}`}
                      value={occ.purpose ?? ''}
                      onChange={e => updateOccurrence(occ.id, 'purpose', e.target.value || null)}
                      className={inputCls}
                    />
                  </div>

                  <div>
                    <label className={labelCls}>Visibility Override</label>
                    {/* A select rather than a checkbox because there are three
                        states, not two: inherit, forced visible, forced hidden.
                        Forced-visible is what lets a single week of a hidden
                        series be published, and a checkbox cannot express the
                        difference between that and inheriting a visible parent. */}
                    <select
                      value={occ.hidden == null ? '' : occ.hidden ? 'hidden' : 'visible'}
                      onChange={e =>
                        updateOccurrence(
                          occ.id,
                          'hidden',
                          e.target.value === '' ? null : e.target.value === 'hidden'
                        )
                      }
                      className={inputCls}
                    >
                      <option value="">Default: {bookingHidden ? 'Hidden' : 'Visible'}</option>
                      <option value="visible">Visible</option>
                      <option value="hidden">Hidden</option>
                    </select>
                  </div>

                  <label className="flex items-center gap-2 cursor-pointer">
                    {/* A checkbox here, not a select like the two above, because
                        this one genuinely is two-state: a weekly event is marked
                        on the week it happens, so there is no parent value to
                        inherit and no third option to express. */}
                    <input
                      type="checkbox"
                      checked={occ.is_event}
                      onChange={e => updateOccurrence(occ.id, 'is_event', e.target.checked)}
                      className="accent-brand"
                    />
                    <span className="text-sm text-fg">Mark this date as an Event</span>
                  </label>

                  {isSenate && (
                    <div>
                      <label className={labelCls}>Session Type</label>
                      <select
                        value={occ.senate_type ?? ''}
                        onChange={e => updateOccurrence(occ.id, 'senate_type', e.target.value || null)}
                        className={inputCls}
                      >
                        <option value="">None</option>
                        <option value="Weekly">Weekly</option>
                        <option value="Full Body">Full Body</option>
                        <option value="Office Hours">Office Hours</option>
                      </select>
                    </div>
                  )}

                  {hasOverride && (
                    <button
                      onClick={() => clearOverride(occ.id)}
                      className="text-xs text-slate-400 hover:text-danger transition-colors"
                    >
                      Clear all overrides for this date
                    </button>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>

      {error && <p className="text-danger text-sm">{error}</p>}

      <div className="flex gap-2 pt-2">
        <button
          onClick={handleSubmit}
          disabled={saving}
          className="px-4 py-2 bg-brand hover:bg-brand-hover text-white text-sm rounded-lg font-medium transition-colors disabled:opacity-50"
        >
          {saving ? 'Saving...' : 'Save Changes'}
        </button>
        <button
          onClick={onClose}
          className="px-4 py-2 border border-line text-fg text-sm rounded-lg hover:bg-card-hover transition-colors"
        >
          Cancel
        </button>
      </div>
    </div>
  )
}