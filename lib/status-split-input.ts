import {
  BOOKING_STATUSES,
  joinStatus,
  MEETING_STATUSES,
  OPS_STATUSES,
  splitStatus,
  type SplitColumns,
} from './booking-status'
import { changed, collectChanges, type BookingChange } from './emails/changes'

/**
 * A reservation's split status as an admin form sends it (issue #282): the
 * three columns, validated. A client still sending only `status` -- a tab
 * opened before this release -- gets it split the way the database would.
 *
 * `override` is for one week of a weekly series, where null means "as the
 * series" for each column on its own.
 */

export interface SplitInput {
  status?: unknown
  meeting_status?: unknown
  is_virtual?: unknown
  ops_status?: unknown
}

export type SplitResult = { ok: true; split: SplitColumns } | { ok: false; error: string }

const MEETING = new Set<string>(MEETING_STATUSES)
const OPS = new Set<string>(OPS_STATUSES)
const STATUSES = new Set<string>(BOOKING_STATUSES)

export function readSplit(s: SplitInput, { override = false }: { override?: boolean } = {}): SplitResult {
  const named = 'meeting_status' in s || 'is_virtual' in s || 'ops_status' in s
  if (!named) {
    if (s.status == null || s.status === '') {
      return override
        ? { ok: true, split: { meeting_status: null, is_virtual: null, ops_status: null } }
        : { ok: true, split: { meeting_status: 'Scheduled', is_virtual: false, ops_status: 'Reserved' } }
    }
    if (typeof s.status !== 'string' || !STATUSES.has(s.status)) return { ok: false, error: `Unknown status: ${String(s.status)}` }
    const v = splitStatus(s.status)
    return { ok: true, split: { meeting_status: v.meetingStatus, is_virtual: v.isVirtual, ops_status: v.opsStatus } }
  }

  const meeting = s.meeting_status ?? null
  if (meeting !== null && (typeof meeting !== 'string' || !MEETING.has(meeting))) {
    return { ok: false, error: `Unknown meeting status: ${String(meeting)}` }
  }
  const ops = s.ops_status ?? null
  if (ops !== null && (typeof ops !== 'string' || !OPS.has(ops))) {
    return { ok: false, error: `Unknown room status: ${String(ops)}` }
  }
  if (!override && ops === null) return { ok: false, error: 'A room status is required.' }
  const virtual = s.is_virtual ?? null
  if (virtual !== null && typeof virtual !== 'boolean') return { ok: false, error: 'is_virtual must be true or false.' }

  return {
    ok: true,
    split: {
      meeting_status: meeting as SplitColumns['meeting_status'],
      is_virtual: override ? virtual : virtual ?? false,
      ops_status: ops as SplitColumns['ops_status'],
    },
  }
}

/** The one status a split shows as, with an override resolved against its series first. */
export function statusOfSplit(split: SplitColumns, series?: SplitColumns | null): string | null {
  const r = series
    ? {
        meeting_status: split.meeting_status ?? series.meeting_status,
        is_virtual: split.is_virtual ?? series.is_virtual,
        ops_status: split.ops_status ?? series.ops_status,
      }
    : split
  if (series && split.meeting_status === null && split.is_virtual === null && split.ops_status === null) return null
  return joinStatus({ meetingStatus: r.meeting_status, isVirtual: r.is_virtual, opsStatus: r.ops_status })
}

/** A base row's three columns plus the status they show as, for an insert or update. */
export function splitRow(split: SplitColumns): SplitColumns & { status: string } {
  return { ...split, status: statusOfSplit(split) ?? 'Reserved' }
}

/** Every session's split, or the first error. */
export function readSplits(sessions: SplitInput[]): { ok: true; splits: SplitColumns[] } | { ok: false; error: string } {
  const splits: SplitColumns[] = []
  for (const s of sessions) {
    const r = readSplit(s)
    if (!r.ok) return r
    splits.push(r.split)
  }
  return { ok: true, splits }
}

/** The audit fields for a split, labelled as the forms label them. */
export const SPLIT_AUDIT_FIELDS: { label: string; key: keyof SplitColumns; get: (v: Partial<SplitColumns>) => string | null }[] = [
  { label: 'Meeting', key: 'meeting_status', get: v => v.meeting_status ?? null },
  { label: 'Online', key: 'is_virtual', get: v => (v.is_virtual == null ? null : v.is_virtual ? 'Virtual' : 'In person') },
  { label: 'Room', key: 'ops_status', get: v => v.ops_status ?? null },
]

/**
 * The audit changes between two splits, one line per column that moved, in the
 * forms' own labels. A column the `next` side leaves undefined is one the write
 * did not touch, so it is not reported.
 */
export function splitChanges(
  prev: Partial<SplitColumns> | null | undefined,
  next: Partial<SplitColumns>
): BookingChange[] {
  return collectChanges(
    ...SPLIT_AUDIT_FIELDS.map(f => {
      const key = f.key
      if (next[key] === undefined) return null
      return changed(f.label, prev ? f.get(prev) : null, f.get(next))
    })
  )
}
