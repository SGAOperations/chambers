import type { Db } from './db/data-api'
import { cancellationRequestTarget, insertAuditRows } from './audit'
import { queueBookingRequestAlert } from './admin-slack-alerts'
import { joinStatus, PENDING_CANCELLATION, splitOf } from './booking-status'
import { filedColumns, requestTargets, sharedSplit, writeTargets, type SplitTarget } from './cancellation-split'

/**
 * Filing a cancellation request, factored out of app/api/cancellation-requests
 * so it has two callers: that route (My Rooms) and /chambers-cancel in Slack.
 * Both must file exactly the same request -- same statuses moved, same audit
 * entry, same admin alert -- or the Cancellations tab would treat them apart.
 *
 * Authorization is the caller's job. This writes through the service-role
 * client and assumes the caller has already established that `requestedBy`
 * may manage the booking.
 */

export type CancellationScope = 'occurrence' | 'series'
export type CancellationType = 'Cancellation' | 'Virtual'

export interface CancellationRequestInput {
  bookingId: string
  bookingType: string
  occurrenceId: string | null
  scope: CancellationScope
  cancellationType: CancellationType
  requestedBy: string
}

/**
 * The one status a set of rows all hold, or null where they disagree.
 *
 * A series-scoped request moves every session on the booking at once, and those
 * can legitimately start out differently -- one week Reserved, another already
 * Waitlisted. There is no honest single "from" for that, so the audit entry
 * records only where they landed rather than inventing a value that was true of
 * some of them. A blank is treated as no answer for the same reason.
 */
function sharedStatus(rows: SplitTarget[]): string | null {
  const values = new Set(rows.map(r => joinStatus(splitOf(r.resolved)) ?? ''))
  if (values.size !== 1) return null
  return [...values][0] || null
}

export async function fileCancellationRequest(
  adminSupabase: Db,
  input: CancellationRequestInput
): Promise<{ error: string | null }> {
  const {
    bookingId: booking_id,
    bookingType,
    occurrenceId: occurrence_id,
    scope,
    cancellationType: cancellation_type,
    requestedBy,
  } = input

  // The reservations this request moves, read before they are moved: so the
  // request can record what they were (dismissing it puts them back, #282), and
  // the audit entry can say what it changed rather than only where it left
  // things (issue #211). Series scope reads whichever rows the write below
  // touches; a weekly series' weeks inherit from its one row.
  let targets: SplitTarget[]
  try {
    targets = await requestTargets(adminSupabase, {
      bookingId: booking_id,
      bookingType,
      scope,
      occurrenceId: scope === 'occurrence' ? occurrence_id : null,
      occurrenceDate: null,
    })
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) }
  }

  // The date this request is about, resolved now while occurrence_id still
  // names a live row (issue #96).
  //
  // It will not always. The weekly PATCH handler used to delete and reinsert
  // every occurrence on each save, orphaning occurrence_id, and requests made
  // before issue #113 still point at those lost rows. Even now an occurrence's
  // id changes when its series moves to another day of the week. Storing the
  // date is what lets the request still be matched to its reservation -- without
  // it, marking the request Done finds nothing to do, and Auto-Cancel cannot
  // tell which request asked for what.
  const occurrenceDate = scope === 'occurrence' && occurrence_id ? targets[0]?.date ?? null : null

  // Null where there is no single answer, which is not an error -- see
  // sharedStatus() and sharedSplit(). A week records what it resolves to, its
  // series' values where it has none of its own.
  const previousStatus = sharedStatus(targets)
  const previous = sharedSplit(targets.map(t => t.resolved))

  // Create cancellation request
  const { error: requestError } = await adminSupabase
    .from('cancellation_requests')
    .insert({
      booking_id,
      occurrence_id: occurrence_id || null,
      occurrence_date: occurrenceDate,
      requested_by: requestedBy,
      scope,
      status: 'Pending',
      cancellation_type,
      ...(targets.length ? previous : {}),
    })

  if (requestError) return { error: requestError.message }

  // The meeting is off (or online) from now, and the room Pending Cancellation
  // until Operational Affairs releases it. Each row keeps everything else it
  // had: only the columns filing changes are written (lib/cancellation-split.ts).
  const writeError = await writeTargets(adminSupabase, targets, filedColumns(cancellation_type))
  if (writeError) return { error: writeError }

  // Filing a request *is* a change to the booking -- one week, one session or
  // the whole run is Pending Cancellation from here on -- and until issue #211
  // the Audit tab heard about it only at the far end, when an admin marked the
  // request Done ('cancelled') or closed it ('dismissed'). A booking sitting at
  // Pending Cancellation therefore had no entry saying who put it there or when,
  // which is the one status change on a booking that someone other than an admin
  // can make.
  //
  // Written after the statuses have actually moved, so the entry is never a
  // claim about a change that did not happen, and best effort like every other
  // audit write (lib/audit.ts): the request is already filed, and failing the
  // response over the log would only invite a second, duplicate request.
  await insertAuditRows(adminSupabase, [{
    booking_id,
    admin_id: requestedBy,
    new_status: PENDING_CANCELLATION,
    target: cancellationRequestTarget(bookingType, scope),
    target_date: scope === 'occurrence' ? occurrenceDate : null,
    action: 'requested',
    // Omitted where the rows disagreed, and where they were already pending --
    // a second request over an unresolved one moves nothing, and "Pending
    // Cancellation -> Pending Cancellation" would read as though it had.
    changes: previousStatus && previousStatus !== PENDING_CANCELLATION
      ? [{ label: 'Status', from: previousStatus, to: PENDING_CANCELLATION }]
      : null,
  }])

  // The alert this whole feature exists for (issue #219). A cancellation filed
  // an hour before the meeting used to sit on the Cancellations tab until an
  // admin happened to look, which is regularly after the room has already gone
  // unused -- so Operational Affairs and the Comptroller are DM'd directly.
  //
  // Queued and best effort, like the audit write above and for the same reason:
  // the request is filed and the statuses have moved, and failing the response
  // over a notification would only invite a second, duplicate request.
  //
  // occurrenceDate is passed so an occurrence-scoped request is reported against
  // the week it is actually about rather than the next one on the series.
  queueBookingRequestAlert(adminSupabase, {
    kind: 'cancellation',
    bookingId: booking_id,
    requestedBy,
    onDate: scope === 'occurrence' ? occurrenceDate : null,
    detail:
      scope === 'occurrence'
        ? `${cancellation_type} of this date only`
        : `${cancellation_type} of the whole booking`,
  })

  return { error: null }
}
