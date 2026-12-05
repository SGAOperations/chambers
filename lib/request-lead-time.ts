/**
 * What the lead-time policy says about the date someone just picked on Request
 * a Booking (issue #307).
 *
 * The policies used to sit in a sidebar that phones never showed, as a
 * paragraph nobody connected to the date they were choosing. This turns them
 * into a line under the date field that answers "is this enough notice?" for
 * that date. It never blocks: Operational Affairs can often still find a room
 * at short notice, and the hard minimum, when an administrator sets one, is
 * enforced separately (min_days_advance_room / _tabling).
 *
 * The numbers are Operational Affairs' own:
 *   Rooms    guaranteed with 10 days' notice; two weeks asked for; often
 *            findable with 3.
 *   Tables   honored with two weeks' notice; priority with three.
 */

export type LeadTimeTone = 'ok' | 'caution' | 'warn'
export type LeadTimeKind = 'room' | 'tabling'

export const ROOM_GUARANTEE_DAYS = 10
export const ROOM_ASK_DAYS = 14
export const ROOM_LIKELY_DAYS = 3
export const TABLING_HONOR_DAYS = 14
export const TABLING_PRIORITY_DAYS = 21

/** Whole calendar days from `from` to `to`, both 'YYYY-MM-DD'. */
export function daysBetween(from: string, to: string): number {
  const [y1, m1, d1] = from.split('-').map(Number)
  const [y2, m2, d2] = to.split('-').map(Number)
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000)
}

function away(days: number): string {
  if (days === 0) return "That's today."
  if (days === 1) return "That's tomorrow."
  return `That's ${days} days away.`
}

export function leadTimeNote(
  kind: LeadTimeKind,
  date: string,
  today: string
): { tone: LeadTimeTone; text: string } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  const days = daysBetween(today, date)
  if (days < 0) return { tone: 'warn', text: 'That date has already passed.' }

  if (kind === 'room') {
    if (days < ROOM_LIKELY_DAYS) {
      return { tone: 'warn', text: `${away(days)} With under ${ROOM_LIKELY_DAYS} days' notice, Ops usually can't find a room, but you can still ask.` }
    }
    if (days < ROOM_GUARANTEE_DAYS) {
      return { tone: 'caution', text: `${away(days)} Ops can't guarantee rooms under ${ROOM_GUARANTEE_DAYS} days, but can often find one with ${ROOM_LIKELY_DAYS} days' notice.` }
    }
    if (days < ROOM_ASK_DAYS) {
      return { tone: 'ok', text: `${away(days)} Rooms are guaranteed from ${ROOM_GUARANTEE_DAYS} days out, though Ops asks for two weeks.` }
    }
    return { tone: 'ok', text: `${away(days)} Plenty of notice.` }
  }

  if (days < TABLING_HONOR_DAYS) {
    return { tone: 'warn', text: `${away(days)} Tabling needs two weeks' notice to be honored, but you can still ask.` }
  }
  if (days < TABLING_PRIORITY_DAYS) {
    return { tone: 'caution', text: `${away(days)} Enough to be honored. Requests made three weeks out get priority.` }
  }
  return { tone: 'ok', text: `${away(days)} Enough notice for priority.` }
}
