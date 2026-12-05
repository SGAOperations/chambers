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
 *   Rooms    nothing is formally guaranteed, but three weeks' notice gets a
 *            room in practice; under that Ops can often still find one, and
 *            under 3 days rarely.
 *   Tables   honored with two weeks' notice; priority with three.
 *
 * The old "guaranteed from 10 days, book two weeks ahead" wording dated from
 * when backup rooms were found a different way, and is gone.
 */

export type LeadTimeTone = 'ok' | 'caution' | 'warn'
export type LeadTimeKind = 'room' | 'tabling'

export const ROOM_RELIABLE_DAYS = 21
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
  if (days === 0) return 'Today.'
  if (days === 1) return 'Tomorrow.'
  return `${days} days away.`
}

/** Shown under an empty date field, so the policy is there before a date is. */
export const LEAD_TIME_HINT: Record<LeadTimeKind, string> = {
  room: 'Book 3 weeks ahead to be safe.',
  tabling: 'Book 2 weeks ahead, or 3 for priority.',
}

export function leadTimeNote(
  kind: LeadTimeKind,
  date: string,
  today: string
): { tone: LeadTimeTone; text: string } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  const days = daysBetween(today, date)
  if (days < 0) return { tone: 'warn', text: 'That date has passed.' }

  if (kind === 'room') {
    if (days < ROOM_LIKELY_DAYS) {
      return { tone: 'warn', text: `${away(days)} Rooms are rarely available this soon.` }
    }
    if (days < ROOM_RELIABLE_DAYS) {
      return { tone: 'caution', text: `${away(days)} Not guaranteed under 3 weeks.` }
    }
    return { tone: 'ok', text: `${away(days)} Should be available.` }
  }

  if (days < TABLING_HONOR_DAYS) {
    return { tone: 'warn', text: `${away(days)} Tables need 2 weeks' notice.` }
  }
  if (days < TABLING_PRIORITY_DAYS) {
    return { tone: 'caution', text: `${away(days)} 3 weeks gets priority.` }
  }
  return { tone: 'ok', text: `${away(days)} Gets priority.` }
}
