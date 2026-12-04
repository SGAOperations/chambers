import { db } from '@/lib/db/data-api'
import { NextResponse } from 'next/server'
import { sendMissedReservationEmail } from '@/lib/emails/missed-reservation'
import { sendBookingUpdatedEmail } from '@/lib/emails/booking-updated'
import { sendBookingCreatedEmail } from '@/lib/emails/booking-created'
import { meetingTimeForStorage, resolveMeetingTime } from '@/lib/meeting-time'
import { changed, collectChanges, formatDate, formatTime } from '@/lib/emails/changes'
import { checkRateLimit } from '@/lib/check-rate-limit'
import { planInvites } from '@/lib/room-calendar'
import { appToday, oneTimeRoomSessions, sendPerAudience, type OneTimeRow } from '@/lib/room-invites'
import { getAuthedUserWithLiveRoles } from '@/lib/authorization'
import { canWriteAdmin } from '@/lib/admin-roles'
import { waitUntil } from '@vercel/functions'
import {
  loadScopeContext,
  validateScopeSelection,
  resolveBookingRecipients,
  syncBookingBodies,
  type ScopedRow,
} from '@/lib/booking-scope'
import { OPEN_REQUEST_STATUSES } from '@/lib/request-status'
import { readSplits, splitRow, SPLIT_AUDIT_FIELDS } from '@/lib/status-split-input'
import { joinStatus, publicStatus, splitOf, type SplitColumns } from '@/lib/booking-status'
import { auditSplit, diffFields, insertAuditRows, sharedAuditSplit, type AuditField, type AuditRow } from '@/lib/audit'

const adminSupabase = db

interface OneTimeSession {
  /** Present for a session that already exists; absent for one just added. */
  id?: string
  room_name: string
  booking_date: string
  start_time: string
  end_time: string
  /** Blank means the session meets when its reservation starts (issue #126). */
  meeting_time: string
  /** Sent by a tab opened before #282; the three below replace it. */
  status?: string
  meeting_status?: string | null
  is_virtual?: boolean | null
  ops_status?: string | null
  reservation_code: string
}

export async function POST(request: Request) {
  const supabase = db

  const user = await getAuthedUserWithLiveRoles(supabase)
  if (!user || !user.app_metadata?.is_admin) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // Closed to a view-only admin, who may read Bookings and nothing else (#217).
  if (!canWriteAdmin(user.app_metadata?.admin_role)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const rateLimitRes = await checkRateLimit(user.id)
  if (rateLimitRes) return rateLimitRes

  const { body_id, purpose, sessions, semester_id, scope, division, body_ids } = await request.json()

  const { data: semester } = await adminSupabase
    .from('semesters')
    .select('id')
    .eq('id', semester_id)
    .single()

  if (!semester) {
    return NextResponse.json({ error: 'Invalid semester.' }, { status: 400 })
  }

  const ctx = await loadScopeContext(supabase, user)
  const selection = validateScopeSelection(ctx, { scope, body_id, division, body_ids })
  if (!selection.ok) return NextResponse.json({ error: selection.error }, { status: 400 })

  // Each session's meeting and room status (issue #282), validated before
  // anything is written.
  const read = readSplits(sessions as OneTimeSession[])
  if (!read.ok) return NextResponse.json({ error: read.error }, { status: 400 })

  // admin_role is already a claim on the verified JWT, so this no longer needs
  // a round trip to the users table.
  const creatorRole = user.app_metadata?.admin_role ?? null

  // Create parent booking
  const { data: booking, error: bookingError } = await adminSupabase
    .from('bookings')
    .insert({
      body_id: selection.value.body_id,
      scope: selection.value.scope,
      division: selection.value.division,
      purpose,
      type: 'One-Time Room',
      created_by: user.id,
      creator_role: creatorRole,
      semester_id,
    })
    .select()
    .single()

  if (bookingError) return NextResponse.json({ error: bookingError.message }, { status: 500 })

  const { error: bodiesError } = await syncBookingBodies(
    adminSupabase, booking.id, selection.value.scope, selection.value.body_ids
  )
  if (bodiesError) return NextResponse.json({ error: bodiesError }, { status: 500 })

  // Create one-time room booking rows
  const sessionRows = sessions.map((s: OneTimeSession, i: number) => ({
    booking_id: booking.id,
    room_name: s.room_name || null,
    booking_date: s.booking_date,
    start_time: s.start_time,
    end_time: s.end_time,
    meeting_time: meetingTimeForStorage(s.meeting_time, s.start_time),
    reservation_code: s.reservation_code || null,
    ...splitRow(read.splits[i]),
  }))

  // Selected back for their ids, which the calendar invite uses as its event
  // ids (issue #69).
  const { data: createdSessions, error: detailError } = await adminSupabase
    .from('one_time_room_bookings')
    .insert(sessionRows)
    .select('id, booking_date, start_time, end_time, meeting_status, is_virtual, ops_status, room_name')

  if (detailError) return NextResponse.json({ error: detailError.message }, { status: 500 })

  // Opens the booking's history in the Audit tab (issue #120). Creating one was
  // never logged, so a booking's trail used to start at its first edit.
  await insertAuditRows(adminSupabase, [{
    booking_id: booking.id, admin_id: user.id, new_status: sessionRows[0]?.status ?? 'Reserved',
    ...sharedAuditSplit(sessionRows),
    target: 'booking', target_date: null, action: 'created', changes: null,
  }])

  // Chambers emailed on update and on a missed reservation but never on
  // creation, so the first email a body received about a booking was one saying
  // it had changed (issue #79). waitUntil for the same reason as the update
  // email: the rows are already written.
  waitUntil(
    (async () => {
      try {
        const scopedRow: ScopedRow = {
          id: booking.id,
          body_id: selection.value.body_id,
          scope: selection.value.scope,
          division: selection.value.division,
        }
        const recipients = await resolveBookingRecipients(adminSupabase, scopedRow)
        if (!recipients.length) return

        const { data: bodyData } = await adminSupabase
          .from('bodies').select('name').eq('id', selection.value.body_id).single()

        const bodyName = bodyData?.name ?? 'Unknown'
        const plan = planInvites(
          null,
          oneTimeRoomSessions((createdSessions ?? []) as OneTimeRow[], purpose, bodyName),
          appToday()
        )

        await sendPerAudience(recipients, plan, bodyName, async audience => {
          await sendBookingCreatedEmail({
            bodyName,
            bookingType: 'One-Time Room',
            purpose,
            roomOrTable: sessionRows[0]?.room_name || 'N/A',
            status: publicStatus(splitOf(sessionRows[0])) ?? 'Reserved',
            sessions: sessionRows.map((r: { booking_date: string; start_time: string; end_time: string; meeting_time: string | null; room_name: string | null }) => ({
              date: r.booking_date,
              startTime: r.start_time,
              endTime: r.end_time,
              meetingTime: resolveMeetingTime(r.meeting_time, r.start_time),
              roomOrTable: r.room_name,
            })),
            recipients: audience.recipients,
            invite: audience.plan,
          })
        })
      } catch (e) {
        console.error('Booking created email failed:', e)
      }
    })()
  )

  return NextResponse.json({ success: true })
}

export async function PATCH(request: Request) {
  const supabase = db

  const user = await getAuthedUserWithLiveRoles(supabase)
  if (!user || !user.app_metadata?.is_admin) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // Closed to a view-only admin, who may read Bookings and nothing else (#217).
  if (!canWriteAdmin(user.app_metadata?.admin_role)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const rateLimitRes = await checkRateLimit(user.id)
  if (rateLimitRes) return rateLimitRes

  const { booking_id, body_id, purpose, sessions, scope, division, body_ids } = await request.json()

  const ctx = await loadScopeContext(supabase, user)
  const selection = validateScopeSelection(ctx, { scope, body_id, division, body_ids })
  if (!selection.ok) return NextResponse.json({ error: selection.error }, { status: 400 })

  // Each session's meeting and room status (issue #282), validated before
  // anything is written.
  const read = readSplits(sessions as OneTimeSession[])
  if (!read.ok) return NextResponse.json({ error: read.error }, { status: 400 })

  // Read before writing so the email can say what moved (issue #79). The session
  // rows are deleted and reinserted below, so the previous values have to be
  // taken now or not at all.
  const [{ data: prevBooking }, { data: prevSessions }] = await Promise.all([
    adminSupabase.from('bookings').select('purpose').eq('id', booking_id).single(),
    adminSupabase
      .from('one_time_room_bookings')
      .select('id, room_name, booking_date, start_time, end_time, meeting_time, meeting_status, is_virtual, ops_status, reservation_code')
      .eq('booking_id', booking_id)
      .order('booking_date', { ascending: true }),
  ])

  const { error: bookingError } = await adminSupabase
    .from('bookings')
    .update({
      body_id: selection.value.body_id,
      scope: selection.value.scope,
      division: selection.value.division,
      purpose,
    })
    .eq('id', booking_id)

  if (bookingError) return NextResponse.json({ error: bookingError.message }, { status: 500 })

  // Clears the join rows when the scope moved away from 'multi'.
  const { error: bodiesError } = await syncBookingBodies(
    adminSupabase, booking_id, selection.value.scope, selection.value.body_ids
  )
  if (bodiesError) return NextResponse.json({ error: bodiesError }, { status: 500 })

  const sessionRows = sessions.map((s: OneTimeSession, i: number) => ({
    booking_id,
    room_name: s.room_name || null,
    booking_date: s.booking_date,
    start_time: s.start_time,
    end_time: s.end_time,
    meeting_time: meetingTimeForStorage(s.meeting_time, s.start_time),
    reservation_code: s.reservation_code || null,
    ...splitRow(read.splits[i]),
  }))

  // Written in place, keyed on the session's own id -- the treatment issue #113
  // gave weekly occurrences, for the same reason (issue #69). Deleting every row
  // and reinserting gave each session a new id on every save, so a calendar
  // invite had nothing stable to name and would add an event per edit rather
  // than moving the one it had.
  //
  // Updates and inserts run before the delete: if that last step fails, the
  // booking is left with a session too many rather than with none at all.
  const kept: string[] = []
  for (const [i, s] of (sessions as OneTimeSession[]).entries()) {
    if (!s.id) continue
    const { error } = await adminSupabase
      .from('one_time_room_bookings')
      .update(sessionRows[i])
      .eq('id', s.id)
      .eq('booking_id', booking_id)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    kept.push(s.id)
  }

  const toInsert = sessionRows.filter((_: unknown, i: number) => !(sessions as OneTimeSession[])[i].id)
  if (toInsert.length) {
    const { data: inserted, error: insertError } = await adminSupabase
      .from('one_time_room_bookings')
      .insert(toInsert)
      .select('id')
    if (insertError) return NextResponse.json({ error: insertError.message }, { status: 500 })
    for (const row of (inserted ?? []) as { id: string }[]) kept.push(row.id)
  }

  // Asked of the table rather than of the payload, so a session removed in the
  // editor goes even if the read above failed.
  let staleQuery = adminSupabase
    .from('one_time_room_bookings')
    .delete()
    .eq('booking_id', booking_id)
  if (kept.length) staleQuery = staleQuery.not('id', 'in', `(${kept.join(',')})`)

  const { error: deleteError } = await staleQuery
  if (deleteError) return NextResponse.json({ error: deleteError.message }, { status: 500 })

  const firstSession = sessionRows[0]

  // Audit entries (issue #120): one per session this save changed, added or
  // removed, plus one for the booking if its purpose moved. Sessions are matched
  // on id, which they now keep across saves (issue #69), so a session is
  // compared with itself rather than with whichever one happened to sort first.
  type SessionValues = {
    room: string | null; date: string; start: string; end: string; meeting: string; split: Partial<SplitColumns>; code: string | null
  }
  const sessionValues = (r: { room_name: string | null; booking_date: string; start_time: string; end_time: string; meeting_time: string | null; reservation_code: string | null } & Partial<SplitColumns>): SessionValues => ({
    room: r.room_name || null,
    date: r.booking_date,
    start: r.start_time,
    end: r.end_time,
    // Resolved, so a blank meeting time reads as the start time it means (#126).
    meeting: resolveMeetingTime(r.meeting_time, r.start_time),
    split: { meeting_status: r.meeting_status, is_virtual: r.is_virtual, ops_status: r.ops_status },
    code: r.reservation_code || null,
  })
  const SESSION_FIELDS: AuditField<SessionValues>[] = [
    { label: 'Room', get: v => v.room },
    { label: 'Date', get: v => v.date, format: formatDate },
    { label: 'Start time', get: v => v.start, format: formatTime },
    { label: 'End time', get: v => v.end, format: formatTime },
    { label: 'Meeting time', get: v => v.meeting, format: formatTime },
    // The meeting and the room, rather than the one status they show as: a
    // change between two pairs that show the same (an Alternate Room going
    // online and a Scheduled one doing so are both Virtual) is still a change.
    ...SPLIT_AUDIT_FIELDS.map(f => ({ label: f.label, get: (v: SessionValues) => f.get(v.split) })),
    { label: 'Reservation code', get: v => v.code },
  ]

  type PrevSession = { id: string; room_name: string | null; booking_date: string; start_time: string; end_time: string; meeting_time: string | null; reservation_code: string | null } & SplitColumns
  const prevById = new Map(((prevSessions ?? []) as PrevSession[]).map(p => [p.id, p]))
  const auditRows: AuditRow[] = []

  const purposeChange = changed('Purpose', prevBooking?.purpose, purpose)
  if (purposeChange) {
    auditRows.push({
      booking_id, admin_id: user.id, new_status: firstSession.status, ...sharedAuditSplit(sessionRows),
      target: 'booking', target_date: null, action: 'updated', changes: [purposeChange],
    })
  }

  for (const [i, s] of (sessions as OneTimeSession[]).entries()) {
    const prev = s.id ? prevById.get(s.id) : undefined
    const next = sessionRows[i]
    if (!prev) {
      auditRows.push({
        booking_id, admin_id: user.id, new_status: next.status, ...auditSplit(next),
        target: 'session', target_date: next.booking_date, action: 'added', changes: null,
      })
      continue
    }
    const changes = diffFields(sessionValues(prev), sessionValues(next), SESSION_FIELDS)
    if (changes.length) {
      auditRows.push({
        booking_id, admin_id: user.id, new_status: next.status, ...auditSplit(next),
        target: 'session', target_date: next.booking_date, action: 'updated', changes,
      })
    }
  }

  const keptIds = new Set(kept)
  for (const prev of prevById.values()) {
    if (keptIds.has(prev.id)) continue
    auditRows.push({
      booking_id, admin_id: user.id, new_status: joinStatus(splitOf(prev)) ?? 'Reserved', ...auditSplit(prev),
      target: 'session', target_date: prev.booking_date, action: 'removed', changes: null,
    })
  }

  // A save that changed nothing is still recorded, and user_alerts needs a row
  // to point at.
  if (!auditRows.length) {
    auditRows.push({
      booking_id, admin_id: user.id, new_status: firstSession.status, ...sharedAuditSplit(sessionRows),
      target: 'booking', target_date: null, action: 'updated', changes: [],
    })
  }
  const auditLogId = await insertAuditRows(adminSupabase, auditRows)

  const { data: bodyData } = await adminSupabase
    .from('bodies')
    .select('name')
    .eq('id', selection.value.body_id)
    .single()
  const bodyName = bodyData?.name ?? 'Unknown'

  // The audience is the whole scope, not just the owning body -- see resolveBookingRecipients for
  // the divisional/multi fan-out policy.
  const scopedRow: ScopedRow = {
    id: booking_id,
    body_id: selection.value.body_id,
    scope: selection.value.scope,
    division: selection.value.division,
  }
  const recipients = await resolveBookingRecipients(adminSupabase, scopedRow)

  if (recipients.length && auditLogId) {
    await adminSupabase.from('user_alerts').insert(
      recipients.map(r => ({
        user_id: r.userId,
        audit_log_id: auditLogId,
        booking_id,
        booking_type: 'One-Time Room',
        booking_date: firstSession.booking_date,
        start_time: firstSession.start_time,
      }))
    )
  }

  // Notification only -- the booking is already written, so don't hold the
  // admin's response open for a Resend round trip.
  waitUntil(
    (async () => {
      try {
        // Sessions are compared position by position against the previous list,
        // sorted the same way. A change in how many there are is reported on its
        // own line, since pairing them up past that point would invent moves.
        const prevFirst = ((prevSessions ?? []) as PrevSession[])[0]
        const sessionCountChange = changed(
          'Sessions',
          `${(prevSessions ?? []).length}`,
          `${sessionRows.length}`
        )

        const changes = collectChanges(
          changed('Purpose', prevBooking?.purpose, purpose),
          sessionCountChange,
          changed('Room', prevFirst?.room_name, firstSession.room_name),
          changed('Date', prevFirst?.booking_date, firstSession.booking_date, formatDate),
          changed('Start time', prevFirst?.start_time, firstSession.start_time, formatTime),
          changed('End time', prevFirst?.end_time, firstSession.end_time, formatTime),
          // Effective values on both sides, so a session that has never set a
          // meeting time does not report one when its start time moves (#126).
          changed(
            'Meeting time',
            resolveMeetingTime(prevFirst?.meeting_time, prevFirst?.start_time),
            resolveMeetingTime(firstSession.meeting_time, firstSession.start_time),
            formatTime
          ),
          changed('Status', prevFirst && publicStatus(splitOf(prevFirst)), publicStatus(splitOf(firstSession))),
          changed('Reservation code', prevFirst?.reservation_code, firstSession.reservation_code),
        )

        // What this edit does to calendars: sessions that are still meetings go
        // on or move, and ones that stopped being meetings -- cancelled, or
        // removed in the editor -- come off.
        const { data: storedSessions } = await adminSupabase
          .from('one_time_room_bookings')
          .select('id, booking_date, start_time, end_time, meeting_status, is_virtual, ops_status, room_name')
          .eq('booking_id', booking_id)

        const plan = planInvites(
          oneTimeRoomSessions(
            ((prevSessions ?? []) as OneTimeRow[]),
            prevBooking?.purpose ?? null,
            bodyName
          ),
          oneTimeRoomSessions((storedSessions ?? []) as OneTimeRow[], purpose, bodyName),
          appToday()
        )

        await sendPerAudience(recipients, plan, bodyName, async audience => {
          await sendBookingUpdatedEmail({
            bodyName,
            purpose,
            roomOrTable: firstSession.room_name || 'N/A',
            date: firstSession.booking_date,
            startTime: firstSession.start_time,
            endTime: firstSession.end_time,
            meetingTime: resolveMeetingTime(firstSession.meeting_time, firstSession.start_time),
            status: publicStatus(splitOf(firstSession)) ?? 'Reserved',
            changes,
            recipients: audience.recipients,
            invite: audience.plan,
          })
        })
      } catch (e) {
        console.error('Booking updated email failed:', e)
      }
    })()
  )

  // Resolve any pending revision request for this booking
  await adminSupabase
    .from('revision_requests')
    .update({ status: 'Done' })
    .eq('booking_id', booking_id)
    .in('status', OPEN_REQUEST_STATUSES)

  // When the room becomes Missed (issue #282): not on every later save of a
  // booking that already was, which mailed Operational Affairs again each time.
  const prevFirst = ((prevSessions ?? []) as PrevSession[])[0]
  if (firstSession.ops_status === 'Missed' && prevFirst?.ops_status !== 'Missed') {
    waitUntil(
      (async () => {
        try {
          const leaders = await resolveBookingRecipients(adminSupabase, scopedRow, {
            leadershipOnly: true,
          })
          const contacts = leaders.map(l => l.fullName).filter(Boolean)

          await sendMissedReservationEmail({
            bodyName,
            date: firstSession.booking_date,
            roomOrTable: firstSession.room_name,
            startTime: firstSession.start_time,
            endTime: firstSession.end_time,
            contacts,
          })
        } catch (e) {
          console.error('Resend email failed:', e)
        }
      })()
    )
  }

  return NextResponse.json({ success: true })
}
