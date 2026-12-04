import type { Db } from './db/data-api'
import {
  joinStatus,
  PENDING_CANCELLATION,
  type MeetingStatus,
  type OpsStatus,
  type SplitColumns,
} from './booking-status'

/**
 * What a cancellation request does to a booking's split status (issue #282,
 * the lifecycle in epic #279's revised design):
 *
 *   filed      the meeting is Cancelled (or goes online) right away, and the
 *              room is Pending Cancellation until Operational Affairs acts;
 *   settled    Done, Auto-Cancel or a NUSSO release: the room is Cancelled;
 *   dismissed  all of it goes back to what it was before the request, which
 *              the request recorded when it was filed (previous_*).
 *
 * Each writes only the columns it means to change, so a meeting already moved
 * to an Alternate Room that goes online keeps its Alternate Room. The database
 * derives the old `status` from the result (db/neon/0025).
 */

export type CancellationKind = 'Cancellation' | 'Virtual'

export type SplitTable = 'one_time_room_bookings' | 'weekly_room_bookings' | 'weekly_room_occurrences' | 'tabling_sessions'

/** What filing a request writes. */
export function filedColumns(kind: CancellationKind): Partial<SplitColumns> {
  return kind === 'Virtual'
    ? { is_virtual: true, ops_status: PENDING_CANCELLATION }
    : { meeting_status: 'Cancelled', ops_status: PENDING_CANCELLATION }
}

/** What settling a request writes: the room is released either way. */
export function settledColumns(outcome: 'Cancelled' | 'Virtual'): Partial<SplitColumns> {
  return outcome === 'Virtual'
    ? { is_virtual: true, ops_status: 'Cancelled' }
    : { meeting_status: 'Cancelled', ops_status: 'Cancelled' }
}

/** The split a request recorded for the rows it moved. Null where it did not know. */
export interface PreviousSplit {
  previous_meeting_status: MeetingStatus | null
  previous_is_virtual: boolean | null
  previous_ops_status: OpsStatus | null
}

/**
 * The value each column had on every row, or null for a column where they
 * disagreed: a series request moves sessions that can start out differently,
 * and there is no honest single "before" for those.
 */
export function sharedSplit(rows: SplitColumns[]): PreviousSplit {
  const shared = <K extends keyof SplitColumns>(k: K): SplitColumns[K] | null => {
    const values = new Set(rows.map(r => r[k]))
    return values.size === 1 ? [...values][0] : null
  }
  return {
    previous_meeting_status: shared('meeting_status'),
    previous_is_virtual: shared('is_virtual'),
    previous_ops_status: shared('ops_status'),
  }
}

/**
 * What dismissing a request writes back to one row, or null when the request
 * does not know enough to: one filed before #282, or a series request over
 * sessions that disagreed on a column the request moved. Only the columns
 * filing changed are restored.
 *
 * `series` is the weekly series behind an occurrence. The request recorded the
 * week's resolved values; one that matches the series goes back to inheriting
 * it rather than becoming an override of the same value.
 */
export function restoredColumns(
  kind: CancellationKind,
  previous: PreviousSplit,
  series: SplitColumns | null = null
): Partial<SplitColumns> | null {
  if (previous.previous_ops_status === null) return null
  const out: Partial<SplitColumns> = { ops_status: previous.previous_ops_status }
  if (kind === 'Virtual') {
    if (previous.previous_is_virtual === null) return null
    out.is_virtual = previous.previous_is_virtual
  } else {
    if (previous.previous_meeting_status === null) return null
    out.meeting_status = previous.previous_meeting_status
  }
  if (series) {
    for (const k of Object.keys(out) as (keyof SplitColumns)[]) {
      if (out[k] === series[k]) (out as Record<string, unknown>)[k] = null
    }
  }
  return out
}

/** The old status a row lands on, for the audit entry. */
export function statusAfter(resolved: SplitColumns, write: Partial<SplitColumns>): string | null {
  const s = { ...resolved, ...write }
  return joinStatus({ meetingStatus: s.meeting_status, isVirtual: s.is_virtual, opsStatus: s.ops_status })
}

// ─── Which rows a request covers ─────────────────────────────────────────────

/** One reservation row a request moves. */
export interface SplitTarget {
  table: SplitTable
  id: string
  /** The date it is for; null on a weekly series row. */
  date: string | null
  status: string | null
  /** The row's own columns: on an occurrence, overrides where null inherits. */
  own: SplitColumns
  /** What the row actually has, with an occurrence's inheritance resolved. */
  resolved: SplitColumns
  /** The series behind an occurrence. */
  series: SplitColumns | null
}

const SPLIT = 'meeting_status, is_virtual, ops_status'

type Row = SplitColumns & { id: string; status: string | null }

function columns(r: SplitColumns): SplitColumns {
  return { meeting_status: r.meeting_status, is_virtual: r.is_virtual, ops_status: r.ops_status }
}

function plain(table: SplitTable, r: Row, date: string | null): SplitTarget {
  return { table, id: r.id, date, status: r.status, own: columns(r), resolved: columns(r), series: null }
}

export interface RequestRef {
  bookingId: string
  bookingType: string | null | undefined
  scope: 'occurrence' | 'series'
  occurrenceId: string | null
  /** Matched first where known: an occurrence's id does not survive every edit (issue #96). */
  occurrenceDate: string | null
}

/**
 * The rows a request moves: for one date, that reservation; for the whole
 * booking, every one-time or tabling session, or the weekly series row (whose
 * weeks inherit from it).
 *
 * Throws when a read fails, so a caller never writes over rows it could not see.
 */
export async function requestTargets(db: Db, ref: RequestRef): Promise<SplitTarget[]> {
  const { bookingId, bookingType, scope, occurrenceId, occurrenceDate } = ref
  const fail = (what: string, message: string): never => {
    throw new Error(`Could not read ${what}: ${message}`)
  }

  if (bookingType === 'Weekly Room') {
    const { data: series, error } = await db
      .from('weekly_room_bookings')
      .select(`id, status, ${SPLIT}`)
      .eq('booking_id', bookingId)
      .maybeSingle()
    if (error) fail('the weekly series', error.message)
    if (!series) return []
    const s = series as unknown as Row
    if (scope === 'series') return [plain('weekly_room_bookings', s, null)]

    let q = db
      .from('weekly_room_occurrences')
      .select(`id, occurrence_date, status, ${SPLIT}`)
      .eq('weekly_booking_id', s.id)
    if (occurrenceDate) q = q.eq('occurrence_date', occurrenceDate)
    else if (occurrenceId) q = q.eq('id', occurrenceId)
    else return []
    const { data: occ, error: occError } = await q.maybeSingle()
    if (occError) fail('the week', occError.message)
    if (!occ) return []
    const o = occ as unknown as Row & { occurrence_date: string }
    const seriesSplit = columns(s)
    return [{
      table: 'weekly_room_occurrences',
      id: o.id,
      date: o.occurrence_date,
      status: o.status ?? s.status,
      own: columns(o),
      resolved: {
        meeting_status: o.meeting_status ?? seriesSplit.meeting_status,
        is_virtual: o.is_virtual ?? seriesSplit.is_virtual,
        ops_status: o.ops_status ?? seriesSplit.ops_status,
      },
      series: seriesSplit,
    }]
  }

  if (bookingType === 'One-Time Room') {
    let q = db
      .from('one_time_room_bookings')
      .select(`id, booking_date, status, ${SPLIT}`)
      .eq('booking_id', bookingId)
    if (scope === 'occurrence') {
      if (occurrenceId) q = q.eq('id', occurrenceId)
      else if (occurrenceDate) q = q.eq('booking_date', occurrenceDate)
      else return []
    }
    const { data, error } = await q
    if (error) fail('the reservation', error.message)
    return ((data ?? []) as unknown as (Row & { booking_date: string })[])
      .map(r => plain('one_time_room_bookings', r, r.booking_date))
  }

  if (bookingType === 'Tabling') {
    const { data: tb, error } = await db
      .from('tabling_bookings').select('id').eq('booking_id', bookingId).maybeSingle()
    if (error) fail('the tabling booking', error.message)
    if (!tb) return []
    let q = db
      .from('tabling_sessions')
      .select(`id, session_date, status, ${SPLIT}`)
      .eq('tabling_booking_id', tb.id)
    if (scope === 'occurrence') {
      if (occurrenceId) q = q.eq('id', occurrenceId)
      else if (occurrenceDate) q = q.eq('session_date', occurrenceDate)
      else return []
    }
    const { data, error: sessionsError } = await q
    if (sessionsError) fail('the tabling sessions', sessionsError.message)
    return ((data ?? []) as unknown as (Row & { session_date: string })[])
      .map(r => plain('tabling_sessions', r, r.session_date))
  }

  return []
}

/** Writes the same columns to every target, one update per table. */
export async function writeTargets(
  db: Db,
  targets: Pick<SplitTarget, 'table' | 'id'>[],
  write: Partial<SplitColumns>
): Promise<string | null> {
  const byTable = new Map<SplitTable, string[]>()
  for (const t of targets) byTable.set(t.table, [...(byTable.get(t.table) ?? []), t.id])
  for (const [table, ids] of byTable) {
    const { error } = await db.from(table).update(write).in('id', ids)
    if (error) return error.message
  }
  return null
}
