import { db } from '@/lib/db/data-api'
import { NextResponse } from 'next/server'
import { checkRateLimit } from '@/lib/check-rate-limit'
import { getAuthedUserWithLiveRoles } from '@/lib/authorization'
import { canWriteAdmin } from '@/lib/admin-roles'
import { notifyCancelledReservations } from '@/lib/room-invites'
import { waitUntil } from '@vercel/functions'
import { cancellationRequestTarget, insertAuditRows, sharedAuditSplit } from '@/lib/audit'
import { splitChanges } from '@/lib/status-split-input'
import type { SplitColumns } from '@/lib/booking-status'
import {
  applyCancellationOutcomes,
  cancellationAuditRows,
  collectPending,
} from '@/lib/pending-cancellations'
import { PENDING_CANCELLATION } from '@/lib/booking-status'
import {
  requestTargets,
  restoredColumns,
  statusAfter,
  type CancellationKind,
  type PreviousSplit,
} from '@/lib/cancellation-split'

const adminSupabase = db

export async function GET() {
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

  const { data: cancellations } = await supabase
    .from('cancellation_requests')
    .select(`
      id, scope, status, created_at, cancellation_type, occurrence_id, occurrence_date, booking_id,
      bookings(id, type, purpose, bodies(name)),
      users(full_name)
    `)
    .order('created_at', { ascending: false })

  // Enrich with occurrence date (weekly) and reservation code
  // Direct joins are unavailable since occurrence_id no longer has a FK constraint
  const enriched = await Promise.all(
    (cancellations || []).map(async (c) => {
      const bookingType = (c.bookings as unknown as { type: string } | null)?.type
      let occurrence_date: string | null = null
      let reservation_code: string | null = null

      if (c.scope === 'occurrence' && c.occurrence_id) {
        if (bookingType === 'Weekly Room') {
          // Matched on the stored date first, and only then on the id. The id
          // did not survive an edit to the booking before issue #113 -- the
          // PATCH handler regenerated every occurrence -- which is why these
          // rows showed no date at all (issue #96).
          const q = adminSupabase
            .from('weekly_room_occurrences')
            .select('occurrence_date, reservation_code, weekly_room_bookings!inner(booking_id)')
          const { data: occ } = c.occurrence_date
            ? await q
                .eq('occurrence_date', c.occurrence_date)
                .eq('weekly_room_bookings.booking_id', c.booking_id)
                .maybeSingle()
            : await q.eq('id', c.occurrence_id).maybeSingle()
          occurrence_date = occ?.occurrence_date ?? c.occurrence_date ?? null
          reservation_code = occ?.reservation_code ?? null
        } else if (bookingType === 'One-Time Room') {
          const { data: session } = await adminSupabase
            .from('one_time_room_bookings')
            .select('reservation_code')
            .eq('id', c.occurrence_id)
            .single()
          reservation_code = session?.reservation_code ?? null
        } else if (bookingType === 'Tabling') {
          const { data: session } = await adminSupabase
            .from('tabling_sessions')
            .select('reservation_code')
            .eq('id', c.occurrence_id)
            .single()
          reservation_code = session?.reservation_code ?? null
        }
      } else {
        // series scope — grab first session's reservation code
        if (bookingType === 'One-Time Room') {
          const { data: session } = await adminSupabase
            .from('one_time_room_bookings')
            .select('reservation_code')
            .eq('booking_id', c.booking_id)
            .limit(1)
            .single()
          reservation_code = session?.reservation_code ?? null
        } else if (bookingType === 'Weekly Room') {
          const { data: wb } = await adminSupabase
            .from('weekly_room_bookings')
            .select('reservation_code')
            .eq('booking_id', c.booking_id)
            .single()
          reservation_code = wb?.reservation_code ?? null
        } else if (bookingType === 'Tabling') {
          const { data: tb } = await adminSupabase
            .from('tabling_bookings')
            .select('reservation_code')
            .eq('booking_id', c.booking_id)
            .single()
          reservation_code = tb?.reservation_code ?? null
        }
      }

      // The stored date is the fallback for every type: even where the code
      // lookup fails because the row is gone, the request still knows
      // which date it was about.
      return { ...c, occurrence_date: occurrence_date ?? c.occurrence_date ?? null, reservation_code }
    })
  )

  return NextResponse.json({ cancellations: enriched })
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

  // `action` defaults to 'done', which is what every caller sent before issue
  // #139 added the other one.
  const { id, action = 'done' } = await request.json()
  if (!id) return NextResponse.json({ error: 'A cancellation request id is required.' }, { status: 400 })
  if (action !== 'done' && action !== 'dismiss') {
    return NextResponse.json({ error: "action must be 'done' or 'dismiss'." }, { status: 400 })
  }

  const { data: req } = await adminSupabase
    .from('cancellation_requests')
    .select('id, status, booking_id, scope, occurrence_id, occurrence_date, cancellation_type, previous_meeting_status, previous_is_virtual, previous_ops_status, bookings(type)')
    .eq('id', id)
    .maybeSingle()

  if (!req) return NextResponse.json({ error: 'Cancellation request not found.' }, { status: 404 })

  if (action === 'dismiss') {
    // Closes the request without acting on it (issue #139) -- for one that
    // cannot be carried out as asked, most often because it came in too late
    // for CSC to release the room.
    //
    // The reservations it moved go back to what they were before it (#282):
    // the meeting (or the virtual flag) and the room, from what the request
    // recorded when it was filed. Only rows still Pending Cancellation -- one an
    // admin has since set to something else in the booking editor keeps that.
    //
    // A request that does not know what they were -- filed before #282, or a
    // series request over sessions that disagreed -- leaves them at Pending
    // Cancellation, as dismissing always did, for the admin to settle in the
    // booking editor; the response says so.
    //
    // Only an open request: a Done one has already cancelled its booking and
    // been acted on, and relabelling it would misstate what happened.
    if (req.status !== 'Pending') {
      return NextResponse.json({ error: 'Only a pending cancellation request can be dismissed.' }, { status: 409 })
    }

    const bookingType = (Array.isArray(req.bookings) ? req.bookings[0] : req.bookings)?.type
    const kind: CancellationKind = req.cancellation_type === 'Virtual' ? 'Virtual' : 'Cancellation'
    const previous: PreviousSplit = {
      previous_meeting_status: req.previous_meeting_status,
      previous_is_virtual: req.previous_is_virtual,
      previous_ops_status: req.previous_ops_status,
    }

    const restored: { date: string | null; to: string | null; before: SplitColumns; after: SplitColumns }[] = []
    // Every row the request still holds, as it is left: restored or not.
    const finals: SplitColumns[] = []
    let unrestored = 0
    if (req.booking_id) {
      let targets
      try {
        targets = await requestTargets(adminSupabase, {
          bookingId: req.booking_id,
          bookingType,
          scope: req.scope,
          occurrenceId: req.occurrence_id,
          occurrenceDate: req.occurrence_date,
        })
      } catch (e) {
        return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 })
      }
      for (const t of targets.filter(t => t.resolved.ops_status === PENDING_CANCELLATION)) {
        const write = restoredColumns(kind, previous, t.series)
        if (!write) {
          unrestored++
          finals.push(t.resolved)
          continue
        }
        const { error } = await adminSupabase
          .from(t.table)
          .update(write)
          .eq('id', t.id)
          .eq('ops_status', PENDING_CANCELLATION)
        if (error) return NextResponse.json({ error: error.message }, { status: 500 })
        const resolvedWrite = t.series
          ? Object.fromEntries(Object.entries(write).map(([k, v]) => [k, v ?? t.series![k as keyof typeof t.series]]))
          : write
        const after = { ...t.resolved, ...resolvedWrite } as SplitColumns
        restored.push({ date: t.date, to: statusAfter(t.resolved, resolvedWrite), before: t.resolved, after })
        finals.push(after)
      }
    }

    // Logged against what the request covered, in the Audit tab's own terms
    // (issue #120): one week or session by its date, or the series or booking
    // as a whole. The status is the booking's real one afterwards, and the
    // change is recorded where one was made.
    if (req.booking_id) {
      const oneDate = req.scope === 'occurrence'
      const landed = new Set(restored.map(r => r.to))
      const to = restored.length && !unrestored && landed.size === 1 ? [...landed][0] : null
      // The lines that moved, where every restored row moved the same way: the
      // shared value before, to the shared value after, per column.
      const shared = (rows: SplitColumns[]) => {
        const s = sharedAuditSplit(rows)
        return { meeting_status: s.new_meeting_status ?? null, is_virtual: s.new_is_virtual ?? null, ops_status: s.new_ops_status ?? null }
      }
      const before = shared(restored.map(r => r.before))
      const after = shared(restored.map(r => r.after))
      const moved = Object.fromEntries(
        (Object.keys(after) as (keyof SplitColumns)[])
          .filter(k => before[k] !== null && after[k] !== null)
          .map(k => [k, after[k]])
      ) as Partial<SplitColumns>
      const changes = to ? splitChanges(before, moved) : []
      await insertAuditRows(adminSupabase, [{
        booking_id: req.booking_id,
        admin_id: user.id,
        new_status: to ?? PENDING_CANCELLATION,
        ...sharedAuditSplit(finals),
        // The same words the 'requested' entry used for this request, so the
        // pair reads as a pair (issue #211).
        target: cancellationRequestTarget(bookingType, req.scope),
        target_date: oneDate ? req.occurrence_date ?? null : null,
        action: 'dismissed',
        changes: changes.length ? changes : null,
      }])
    }
    const { error } = await adminSupabase
      .from('cancellation_requests')
      .update({ status: 'Dismissed' })
      .eq('id', id)
      .eq('status', 'Pending')

    if (error) return NextResponse.json({ error: error.message }, { status: 500 })

    return NextResponse.json({
      success: true,
      dismissed: true,
      restored: restored.length,
      // Left at Pending Cancellation for the admin to settle by hand.
      ...(unrestored ? { unrestored } : {}),
    })
  }

  // Which dated reservations this request covers, and what each is due. Read
  // from the same collector Auto-Cancel uses, so the two agree about whose row a
  // request owns -- including the inheritance that makes a series-level
  // cancellation produce pending occurrences that do not say so themselves.
  //
  // `skipped` is included here where Auto-Cancel excludes it. A missing
  // reservation code means CSC cannot be asked, which is why Auto-Cancel will
  // not touch those rows; it says nothing about whether an administrator has
  // dealt with it. Marking Done by hand is that administrator saying they have.
  const { lines, skipped } = await collectPending()
  const covered = [...lines, ...skipped].filter(l => l.cancellationRequestId === id)

  const failures = await applyCancellationOutcomes(covered)

  // Same notice Auto-Cancel sends, for the same reason: approving a request
  // changed a status and told the body nothing (issue #69).
  waitUntil(
    (async () => {
      try {
        await notifyCancelledReservations(covered)
      } catch (e) {
        console.error('Cancellation notice failed:', e)
      }
    })()
  )

  // One entry per booking touched, so the change shows up in the Audit tab
  // beside every other status change rather than appearing to have happened by
  // itself. Best effort, as in Auto-Cancel.
  const auditRows = cancellationAuditRows(covered, user.id)
  if (auditRows.length) {
    const { error: auditError } = await adminSupabase.from('audit_logs').insert(auditRows)
    if (auditError) console.error('Cancellation done audit log failed:', auditError)
  }

  const { error } = await adminSupabase
    .from('cancellation_requests')
    .update({ status: 'Done' })
    .eq('id', id)

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  return NextResponse.json({
    success: true,
    applied: covered.length,
    cancelled: covered.filter(l => l.resultingStatus === 'Cancelled').length,
    virtual: covered.filter(l => l.resultingStatus === 'Virtual').length,
    // The request is closed either way -- the admin has said it is handled -- but
    // they need to know if a status did not move with it.
    ...(failures.length ? { statusUpdateFailed: failures } : {}),
  })
}