import { formatScopeLabel, type BookingScope, type Division } from '@/lib/booking-scope'
import { resolveMeetingTime } from '@/lib/meeting-time'
import { AWAITING_CSC, OPS_REVIEW, type OpenRequestStatus } from '@/lib/request-status'
import { publicStatus, resolveSplit, type SplitColumns, type SplitStatus } from '@/lib/booking-status'

export interface FlatBooking {
  id: string
  bookingId: string //parent booking id
  bodyId: string
  type: 'One-Time Room' | 'Weekly Room' | 'Tabling'
  bodyName: string
  purpose: string
  location: string
  date: string
  startTime: string
  endTime: string
  /**
   * When the meeting itself starts, already resolved through its inheritance
   * chain, so a row always has one (issue #126). Falls back to startTime, which
   * is what every surface here reported before the field existed.
   */
  meetingTime: string
  /** What a member is shown (publicStatus): what the filter and the colours key on. */
  status: string
  /** The split behind it, which the rules (cancellable, revisable) read. */
  split: SplitStatus
  reservationCode: string | null
  senateType: string | null
  /** Resolved server-side across the booking's full scope (issue #19). */
  canManage: boolean
  /** Groups the All Bookings list. Bookings that share manage rights share a key. */
  scopeKey: string
  /** Display name for a group heading -- body name, division, or "X + N others". */
  scopeLabel: string
  /** Every body in the audience, owner first. Length > 1 only for a multi booking with peers. */
  scopeFull: string[]
}

/** The scope-bearing shape /api/my-rooms returns for each booking. */
export interface ScopedBookingRow {
  id: string
  body_id: string
  scope: BookingScope
  division: Division | null
  bodies: { name: string } | null
  booking_bodies: { body_id: string; bodies: { name: string } | null }[] | null
  canManage: boolean
}

/**
 * The /api/my-rooms payload, and the identical object the server page gets back
 * from fetchMyRooms(). Loosely typed on the occurrence rows -- flattenMyRooms
 * reads them structurally and the authoritative shape lives in lib/my-rooms-data.ts.
 */
export interface MyRoomsResponse {
  oneTimeBookings: (ScopedBookingRow & {
    purpose: string
    one_time_room_bookings: Record<string, string>[] | null
  })[]
  weeklyBookings: (ScopedBookingRow & {
    purpose: string
    weekly_room_bookings: (Record<string, string> & {
      weekly_room_occurrences: Record<string, string>[] | null
    })[] | null
  })[]
  tablingBookings: (ScopedBookingRow & {
    purpose: string
    tabling_bookings: (Record<string, string> & {
      tabling_sessions: Record<string, string>[] | null
    })[] | null
  })[]
  senateTypePreferences: Record<string, boolean>
}

/**
 * A divisional booking groups by its division and a multi booking on its own, because in neither
 * case does the owning body determine who sees it.
 */
export function scopeKeyOf(b: ScopedBookingRow): string {
  if (b.scope === 'divisional' && b.division) return `div:${b.division}`
  if (b.scope === 'multi') return `multi:${b.id}`
  return b.body_id
}

export function scopeLabelOf(b: ScopedBookingRow): string {
  return formatScopeLabel(
    b,
    (b.booking_bodies ?? []).map(x => ({ id: x.body_id, name: x.bodies?.name ?? '' }))
  ).short
}

/** The full audience list (owner first) behind scopeLabelOf's collapsed "X + N others". */
export function scopeFullOf(b: ScopedBookingRow): string[] {
  return formatScopeLabel(
    b,
    (b.booking_bodies ?? []).map(x => ({ id: x.body_id, name: x.bodies?.name ?? '' }))
  ).full
}

/**
 * The headline for a booking row: what it is, not who runs it.
 *
 * Rows used to lead with the owning body (calendar day list) or the room (list
 * view), which is the least distinguishing thing about them -- a body's rows all
 * read the same, and so do a room's. The purpose is the title someone typed for
 * this specific booking, so it leads and the rest drops to supporting text
 * (issue #65). Falls back to the scope label for a booking saved without one, so
 * a row is never headed by an empty string.
 */
export function bookingTitle(b: FlatBooking): string {
  return b.purpose?.trim() || b.scopeLabel
}

/**
 * The callout colours for an open revision request on a booking's details. Here
 * rather than inline in the detail modal so the status glossary shows the same
 * colours the modal does.
 */
export const openRequestStatusStyles: Record<OpenRequestStatus, string> = {
  [OPS_REVIEW]: 'border-warning/30 bg-warning/10 text-[#fcd34d]',
  [AWAITING_CSC]: 'border-[#a78bfa]/30 bg-[#a78bfa]/10 text-[#c4b5fd]',
}

// Muted, tinted pills (matching statusCardClasses' style) instead of a solid block,
// distinct per session type so they stay legible when grouped together.
export const senateTypeBadgeColors: Record<string, string> = {
  'Full Body': 'bg-[#2a1042] text-[#c084fc] border border-[#a855f7]/40',
  'Weekly': 'bg-field text-[#93c5fd] border border-focus/40',
  'Office Hours': 'bg-event-bg text-event border border-[#06b6d4]/40',
}
export const DEFAULT_SENATE_BADGE = 'bg-info-bg text-fg-2 border border-[#2d5f8f]/40'

// Re-exported so this module stays the one import for My Rooms' date helpers.
// todayInAppZone lives beside APP_TIME_ZONE now that lib/ needs it too
// (issue #177), and is re-exported here so My Rooms keeps one import for its
// date helpers.
export { APP_TIME_ZONE, todayInAppZone } from '@/lib/app-zone'

/**
 * Whole days from one 'YYYY-MM-DD' to another; negative when `to` is earlier.
 *
 * Anchored at UTC noon rather than subtracting Date objects built from local
 * midnight: on a DST boundary two local midnights are 23 or 25 hours apart, and
 * dividing that by 86,400,000 lands on 0.958 or 1.04 rather than a whole day.
 */
export function dayDiff(from: string, to: string): number {
  const [y1, m1, d1] = from.split('-').map(Number)
  const [y2, m2, d2] = to.split('-').map(Number)
  return (Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000
}

export function formatTime(time: string) {
  const [h, m] = time.split(':')
  const hour = parseInt(h)
  const ampm = hour >= 12 ? 'PM' : 'AM'
  const displayHour = hour % 12 || 12
  return `${displayHour}:${m} ${ampm}`
}

/** 'YYYY-MM-DD' plus `days`, on the calendar. */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

/** "Today", "Tomorrow", "Yesterday", or the weekday, for a day heading. */
export function relativeDay(date: string, today: string): string | null {
  const diff = dayDiff(today, date)
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Tomorrow'
  if (diff === -1) return 'Yesterday'
  return null
}

/** A long date for a day heading: "Friday, December 5". */
export function formatLongDate(date: string) {
  return new Date(date + 'T00:00:00').toLocaleDateString('en-US', {
    weekday: 'long', month: 'long', day: 'numeric'
  })
}

/**
 * The status filter's choices (issue #306): what a member wants to find, not
 * every status value in the data. "All" is the default and lists everything.
 */
export const MEMBER_FILTERS = {
  All: () => true,
  'Changed': (s: string) => s === 'Alternate Room' || s === 'Alternate Time' || s === 'Alternate Room and Time' || s === 'Virtual',
  'Not confirmed': (s: string) => s === 'Waitlisted' || s === 'Tentative' || s === 'Unavailable',
  'Cancelled': (s: string) => s === 'Cancelled',
} satisfies Record<string, (status: string) => boolean>
export type MemberFilter = keyof typeof MEMBER_FILTERS

export function formatDate(date: string) {
  return new Date(date + 'T00:00:00').toLocaleDateString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric'
  })
}

/**
 * Flattens the /api/my-rooms payload into the row list the page renders: one
 * FlatBooking per occurrence/session, sorted by date then start time, with
 * anything before today dropped.
 *
 * Lives here rather than inside the page component because it now has two
 * callers -- the server page, which flattens the data it read directly while
 * rendering the document, and the client, which re-flattens after a refresh.
 * Both must produce byte-identical rows or React would hydrate onto a different
 * list than the server drew.
 */
/** A loosely typed row's split, with an occurrence resolved against its series. */
function rowSplit(row: Record<string, unknown>, series?: Record<string, unknown>): { status: string; split: SplitStatus } {
  const split = resolveSplit(row as Partial<SplitColumns>, (series ?? null) as Partial<SplitColumns> | null)
  return { status: publicStatus(split) ?? 'Reserved', split }
}

export function flattenMyRooms(
  data: MyRoomsResponse,
  today: string,
  opts: { pastSince?: string } = {}
): FlatBooking[] {
    const flat: FlatBooking[] = []

    for (const b of data.oneTimeBookings || []) {
      for (const d of b.one_time_room_bookings || []) {
        flat.push({
          id: d.id,
          bodyId: b.body_id,
          bookingId: b.id,
          type: 'One-Time Room',
          bodyName: b.bodies?.name || '',
          purpose: b.purpose,
          location: d.room_name,
          date: d.booking_date,
          startTime: d.start_time,
          endTime: d.end_time,
          // A one-time session has no series above it, so the chain is two
          // levels: its own meeting time, or its own start time (issue #126).
          meetingTime: resolveMeetingTime(d.meeting_time, d.start_time),
          ...rowSplit(d),
          reservationCode: d.reservation_code,
          senateType: null,
          canManage: !!b.canManage,
          scopeKey: scopeKeyOf(b),
          scopeLabel: scopeLabelOf(b),
          scopeFull: scopeFullOf(b),
        })
      }
    }

    for (const b of data.weeklyBookings || []) {
      const w = b.weekly_room_bookings?.[0]
      if (!w) continue
      for (const occ of w.weekly_room_occurrences || []) {
        flat.push({
        id: occ.id,
        bodyId: b.body_id,
        bookingId: b.id,
        type: 'Weekly Room',
        bodyName: b.bodies?.name || '',
        // `??` rather than the `||` used by the fields below: an occurrence may
        // deliberately override the series purpose, and only null means inherit.
        // Empty strings are normalised to null when written (see the weekly PATCH
        // handler), so they cannot reach here and read as an intentional blank.
        purpose: occ.purpose ?? b.purpose,
        location: occ.room_name || w.room_name,
        date: occ.occurrence_date,
        startTime: occ.start_time || w.start_time,
        endTime: occ.end_time || w.end_time,
        // Three levels, most specific first: this week's override, the series
        // value, then the start time this week actually resolved to -- so a
        // week that moved its start time and set no meeting time reports the
        // moved time rather than the series' (issue #126).
        meetingTime: resolveMeetingTime(
          occ.meeting_time,
          w.meeting_time,
          occ.start_time || w.start_time
        ),
        ...rowSplit(occ, w),
        reservationCode: occ.reservation_code || w.reservation_code,
        senateType: occ.senate_type ?? null,
        canManage: !!b.canManage,
        scopeKey: scopeKeyOf(b),
        scopeLabel: scopeLabelOf(b),
        scopeFull: scopeFullOf(b),
      })
    }
  }

  for (const b of data.tablingBookings || []) {
    const t = b.tabling_bookings?.[0]
    if (!t) continue
    for (const s of t.tabling_sessions || []) {
      flat.push({
        id: s.id,
        bodyId: b.body_id,
        bookingId: b.id,
        type: 'Tabling',
        bodyName: b.bodies?.name || '',
        purpose: b.purpose,
        location: s.location,
        date: s.session_date,
        startTime: s.start_time,
        endTime: s.end_time,
        // As for one-time: each tabling session carries its own date and times,
        // so there is no parent value to inherit (issue #126).
        meetingTime: resolveMeetingTime(s.meeting_time, s.start_time),
        ...rowSplit(s),
        reservationCode: s.reservation_code || t.reservation_code,
        senateType: null,
        canManage: !!b.canManage,
        scopeKey: scopeKeyOf(b),
        scopeLabel: scopeLabelOf(b),
        scopeFull: scopeFullOf(b),
      })
    }
  }

  flat.sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime))

  // `today` is supplied rather than read from the clock so the server and the
  // hydrating client filter against the same boundary. Both sides are
  // 'YYYY-MM-DD', so lexicographic comparison is chronological comparison.
  // /meetings asks for rows back to `pastSince` as well, for its Past section.
  const from = opts.pastSince && opts.pastSince < today ? opts.pastSince : today
  return flat.filter(b => b.date >= from)
}
