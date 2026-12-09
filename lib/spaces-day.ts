/**
 * One day of SGA Spaces, one row per space along a time track, the way
 * /meetings and Browse Rooms read.
 *
 * Space times are wall clock written as UTC ('2 PM' is T14:00Z), so minutes
 * here are read straight off the UTC fields. Pure, for the browser and tests.
 */

export interface SpaceRef { id: string; name: string; capacity: number }

export interface SpaceBookingLike {
  id: string
  space_id: string
  creator_id: string
  title: string
  start_time: string
  end_time: string
}

export interface BlackoutLike { id: string; space_id: string | null; start_time: string; end_time: string }

export interface Span { start: number; end: number }

export interface SpaceDayRow<B> {
  space: SpaceRef
  bookings: { booking: B; start: number; end: number }[]
  blackouts: (Span & { id: string })[]
}

/** Bookings may not start before 7am (the dead zone, as the server enforces). */
export const OPEN_MINUTE = 7 * 60
export const DAY_END = 24 * 60
/** What a click asks for before it is clamped to what's free. */
export const DEFAULT_LENGTH = 60

const dayStartMs = (date: string) => Date.parse(`${date}T00:00:00.000Z`)

/** [start, end) of an ISO span in minutes of `date`, clipped to the day; null when it misses it. */
export function clipToDay(date: string, startIso: string, endIso: string): Span | null {
  const base = dayStartMs(date)
  const start = Math.max(0, Math.round((Date.parse(startIso) - base) / 60_000))
  const end = Math.min(DAY_END, Math.round((Date.parse(endIso) - base) / 60_000))
  return end > start ? { start, end } : null
}

export function layoutSpacesDay<B extends SpaceBookingLike>(
  date: string,
  spaces: SpaceRef[],
  bookings: B[],
  blackouts: BlackoutLike[],
): SpaceDayRow<B>[] {
  return spaces.map(space => ({
    space,
    bookings: bookings
      .filter(b => b.space_id === space.id)
      .flatMap(b => {
        const s = clipToDay(date, b.start_time, b.end_time)
        return s ? [{ booking: b, ...s }] : []
      })
      .sort((a, b) => a.start - b.start),
    // A blackout with no space covers every space.
    blackouts: blackouts
      .filter(bl => bl.space_id === null || bl.space_id === space.id)
      .flatMap(bl => {
        const s = clipToDay(date, bl.start_time, bl.end_time)
        return s ? [{ id: bl.id, ...s }] : []
      }),
  }))
}

function busy(row: SpaceDayRow<SpaceBookingLike>): Span[] {
  return [...row.bookings, ...row.blackouts]
}

/**
 * The first minute of `date` a new booking may start at: 7am, or later
 * today for the advance-notice window. DAY_END when none is left.
 */
export function earliestStart(date: string, cutoffIso: string): number {
  const cutoff = Math.ceil((Date.parse(cutoffIso) - dayStartMs(date)) / 60_000 / 15) * 15
  return Math.min(DAY_END, Math.max(OPEN_MINUTE, cutoff))
}

/**
 * The booking a click at `minute` asks for in one space: an hour, cut short by
 * the next booking or blackout. Null when the minute isn't free or bookable.
 */
export function slotAt(row: SpaceDayRow<SpaceBookingLike>, minute: number, earliest: number): Span | null {
  if (minute < earliest || minute >= DAY_END) return null
  const spans = busy(row)
  if (spans.some(s => minute >= s.start && minute < s.end)) return null
  const next = Math.min(DAY_END, ...spans.filter(s => s.start > minute).map(s => s.start))
  return { start: minute, end: Math.min(minute + DEFAULT_LENGTH, next) }
}

/** The spaces with nothing on for the whole of `span`. */
export function freeSpaceIds(rows: SpaceDayRow<SpaceBookingLike>[], span: Span): string[] {
  return rows
    .filter(r => !busy(r).some(s => s.start < span.end && s.end > span.start))
    .map(r => r.space.id)
}

/** Minutes of `date` back to the wall-clock ISO the booking API takes. */
export function minuteToIso(date: string, minute: number): string {
  return new Date(dayStartMs(date) + minute * 60_000).toISOString()
}
