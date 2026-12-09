'use client'

import { useEffect, useState } from 'react'
import BookingModal from '../bookings/booking-modal'
import {
  type FlatBooking,
  bookingTitle,
  formatLongDate,
  formatTime,
  openRequestStatusStyles,
  senateTypeBadgeColors,
  DEFAULT_SENATE_BADGE,
} from './shared'
import {
  STATUS_DEFINITIONS,
  calendarStateOf,
  isCancellable,
  isReleasePending,
  isRevisable,
  isVirtual,
  statusPillClasses,
  type BookingStatus,
} from '@/lib/booking-status'
import { OPEN_STATUS_DESCRIPTIONS, type OpenRequestStatus } from '@/lib/request-status'
import { buildMeetingIcs } from '@/lib/meeting-ics'
import ChangeMeeting from './change-meeting'

interface BookingDetailModalProps {
  booking: FlatBooking
  isLeadership: boolean
  /** Before today: nothing to add to a calendar, and nothing left to cancel or revise. */
  isPast?: boolean
  /** Every upcoming meeting in the same booking, this one included. */
  siblings: FlatBooking[]
  /** Another body's meeting, opened from the day view: the status help speaks to the body's own members. */
  othersMeeting?: boolean
  onClose: () => void
  /** A change was requested: close and refresh. */
  onChanged: () => void
}

/**
 * What Senate members need to know about a session type (issues #78, #306).
 * Attendance is taken in SenatePortal for Full Body and Weekly sessions only.
 */
const SENATE_NOTES: Record<string, string> = {
  'Full Body': 'Attendance is taken in SenatePortal.',
  'Weekly': 'Attendance is taken in SenatePortal.',
  'Office Hours': "Attendance isn't taken for office hours.",
}

const SENATE_PORTAL_URL = 'https://attendance.northeasternsga.com'

function downloadIcs(b: FlatBooking) {
  const ics = buildMeetingIcs({
    id: b.id,
    title: bookingTitle(b),
    location: b.location,
    date: b.date,
    startTime: b.meetingTime,
    endTime: b.endTime,
    description: `${b.scopeLabel}. ${b.status} in Chambers. See Meetings for changes.`,
  })
  const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `${bookingTitle(b).replace(/[^\w\- ]+/g, '').trim() || 'meeting'} ${b.date}.ics`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[6.5rem_1fr] gap-2">
      <dt className="text-fg-3">{label}</dt>
      <dd className="text-fg min-w-0">{children}</dd>
    </div>
  )
}

export default function BookingDetailModal({ booking, isLeadership, isPast = false, siblings, othersMeeting = false, onClose, onChanged }: BookingDetailModalProps) {
  // "Change this meeting" replaces the panel's content rather than opening a
  // second modal over it (issue #308).
  const [changing, setChanging] = useState(false)
  const canCancel = !isPast && isLeadership && isCancellable(booking.split)
  const canRevise = !isPast && isLeadership && isRevisable(booking.split)
  // Members see what the body asked for at once; leaders also see that
  // Operational Affairs has yet to give the room up (issue #284).
  const releasePending = isLeadership && isReleasePending(booking.split)

  // A meeting that is happening, or tentatively, is worth a calendar entry.
  // While a cancellation is pending a member already sees Cancelled, so only a
  // move online still offers it.
  const calendarState = calendarStateOf(booking.split)
  const canAddToCalendar = !isPast && (
    calendarState === 'confirmed' || calendarState === 'tentative'
    || (calendarState === 'leave' && isVirtual(booking.split))
  )
  const hasAttendance = booking.senateType === 'Full Body' || booking.senateType === 'Weekly'
  const definition = STATUS_DEFINITIONS[booking.status as BookingStatus]

  // A multi-body booking collapses to "Owner + N others". There is no hover on
  // touch, so the field has to be tap-to-expand to reveal the peer bodies (#28).
  const [bodiesExpanded, setBodiesExpanded] = useState(false)
  const scopeFull = booking.scopeFull ?? [booking.scopeLabel]
  const hasPeerBodies = scopeFull.length > 1

  // The booking's open revision request, if any, so its leaders can see where it
  // stands -- with Operational Affairs or with CSC (issue #128). Only leaders may
  // request a revision, so only they are asked about one.
  const [openRevision, setOpenRevision] = useState<{ status: OpenRequestStatus; created_at: string } | null>(null)
  useEffect(() => {
    if (!isLeadership) return
    let cancelled = false
    fetch(`/api/revision-requests?booking_id=${encodeURIComponent(booking.bookingId)}`)
      .then(res => (res.ok ? res.json() : null))
      .then(data => { if (!cancelled) setOpenRevision(data?.revision ?? null) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [isLeadership, booking.bookingId])

  return (
    <BookingModal
      title={bookingTitle(booking)}
      size="md"
      badge={
        <span className={`rounded-md px-2 py-0.5 text-xs font-semibold ${statusPillClasses[booking.status] || 'bg-field text-fg-2'}`}>
          {booking.status}
        </span>
      }
      onClose={onClose}
    >
      {changing ? (
        <ChangeMeeting
          booking={booking}
          siblings={siblings}
          hasOpenRevision={!!openRevision}
          onBack={() => setChanging(false)}
          onDone={onChanged}
        />
      ) : (
      <div className="space-y-5">
        {/* The status, explained where it is shown (issue #306), in place of the old glossary. */}
        {definition && !othersMeeting && (
          <div className="rounded-xl border border-line bg-field px-4 py-3 text-sm space-y-1">
            <p className="text-fg leading-relaxed">{definition.meaning}</p>
            <p className="text-fg-2 leading-relaxed"><span className="text-fg-3">What to do: </span>{definition.action}</p>
          </div>
        )}

        {releasePending && (
          <div className="rounded-lg border border-caution/40 bg-caution-bg px-3 py-2.5 text-sm text-caution">
            Operational Affairs hasn&apos;t released the room yet. Your request is with them.
          </div>
        )}

        <dl className="space-y-2 text-sm">
          <Fact label="When">
            {formatLongDate(booking.date)}, {formatTime(booking.meetingTime)}
          </Fact>
          <Fact label="Where">{booking.location}</Fact>
          <Fact label="Body">
            {hasPeerBodies ? (
              <button
                type="button"
                onClick={() => setBodiesExpanded(v => !v)}
                aria-expanded={bodiesExpanded}
                className="text-left underline decoration-dotted underline-offset-4 hover:text-fg transition-colors"
              >
                {bodiesExpanded ? scopeFull.join(' + ') : booking.scopeLabel}
              </button>
            ) : booking.scopeLabel}
          </Fact>
          {booking.purpose?.trim() && booking.purpose.trim() !== bookingTitle(booking) && (
            <Fact label="Purpose">{booking.purpose}</Fact>
          )}
          {/*
            The room is often held from earlier than the meeting starts, for
            setup (issue #126). Members arrive at the start time above; this is
            the window the room is ours.
          */}
          <Fact label="Room held">{formatTime(booking.startTime)} – {formatTime(booking.endTime)}</Fact>
          {booking.reservationCode && (
            <Fact label="Res. code"><span className="font-mono">{booking.reservationCode}</span></Fact>
          )}
        </dl>

        {booking.senateType && (
          <div className="rounded-xl border border-line px-4 py-3 text-sm flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${senateTypeBadgeColors[booking.senateType] || DEFAULT_SENATE_BADGE}`}>
              {booking.senateType}
            </span>
            <span className="text-fg-2">{SENATE_NOTES[booking.senateType] ?? 'Senate session.'}</span>
          </div>
        )}

        {(canAddToCalendar || hasAttendance) && (
          <div className="flex flex-wrap gap-2">
            {canAddToCalendar && (
              <button
                type="button"
                onClick={() => downloadIcs(booking)}
                className="flex-1 min-w-[10rem] py-2.5 rounded-xl border border-line bg-field hover:bg-card-hover text-fg font-semibold text-sm transition-colors"
              >
                Add to calendar
              </button>
            )}
            {hasAttendance && (
              <a
                href={SENATE_PORTAL_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 min-w-[10rem] py-2.5 rounded-xl border border-line bg-field hover:bg-card-hover text-fg font-semibold text-sm text-center transition-colors"
              >
                Go to SenatePortal ↗
              </a>
            )}
          </div>
        )}

        {isLeadership && !isPast && (openRevision || canCancel || canRevise) && (
          <section className="border-t border-line pt-4 space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-widest text-fg-3">For leadership</h3>

            {openRevision && (
              <div className={`rounded-lg border px-3 py-2.5 text-sm ${openRequestStatusStyles[openRevision.status]}`}>
                <p className="font-semibold">Revision request: {openRevision.status}</p>
                <p className="text-xs mt-0.5 opacity-90">
                  {OPEN_STATUS_DESCRIPTIONS[openRevision.status]} Submitted{' '}
                  {new Date(openRevision.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}.
                </p>
              </div>
            )}

            {(canCancel || (canRevise && !openRevision)) && (
              <button
                onClick={() => setChanging(true)}
                className="w-full py-2.5 rounded-xl bg-card-hover hover:bg-line text-fg font-semibold text-sm transition-colors"
              >
                Change this meeting
              </button>
            )}
          </section>
        )}
      </div>
      )}
    </BookingModal>
  )
}
