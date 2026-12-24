/**
 * Cancellation statistics for the admin Cancellations tab: per body, how often
 * it cancels and how much notice it gives.
 *
 * Two sources, because they answer different questions:
 *
 *   - Meetings (weekly occurrences and one-off rooms) say what happened: a
 *     meeting's resolved meeting_status is Cancelled, or is_virtual moved it
 *     online. That covers every way a meeting gets cancelled -- a member's
 *     request, an admin, a whole series -- and gives the rate.
 *   - Cancellation requests say when the body told us. Notice is the time from
 *     filing to the meeting's start. Only requests about one dated meeting have
 *     a start to measure to; a series request is counted but has no notice.
 *     Dismissed requests are left out: an admin turned them down, and the
 *     meeting went ahead.
 *
 * Pure, so it can be tested without a database.
 */

import { APP_TIME_ZONE } from './app-zone'

export interface StatMeeting {
  body: string
  /** 'YYYY-MM-DD' */
  date: string
  cancelled: boolean
  /** Moved online rather than cancelled. */
  virtual: boolean
}

export interface StatRequest {
  body: string
  type: 'Cancellation' | 'Virtual'
  scope: 'occurrence' | 'series'
  /** Filed to the meeting's start; null when there's no single meeting to measure to. */
  noticeHours: number | null
}

export const NOTICE_BUCKETS = [
  { key: 'day', label: 'Under 1 day', maxHours: 24 },
  { key: 'twoDays', label: '1–2 days', maxHours: 48 },
  { key: 'week', label: '2–7 days', maxHours: 24 * 7 },
  { key: 'twoWeeks', label: '1–2 weeks', maxHours: 24 * 14 },
  { key: 'more', label: '2 weeks or more', maxHours: Infinity },
] as const

export interface BodyStats {
  body: string
  /** Meetings on record for the period. */
  meetings: number
  cancelled: number
  virtual: number
  /** cancelled / meetings; null with no meetings. */
  rate: number | null
  /** Requests filed (not dismissed), occurrence and series. */
  requests: number
  /** Requests with a notice time, the ones the figures below are over. */
  measured: number
  medianNoticeHours: number | null
  under24: number
  under48: number
  /** Count per NOTICE_BUCKETS entry, in order. */
  buckets: number[]
}

function median(values: number[]): number | null {
  if (values.length === 0) return null
  const s = [...values].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

export function bucketOf(hours: number): number {
  const i = NOTICE_BUCKETS.findIndex(b => hours < b.maxHours)
  return i === -1 ? NOTICE_BUCKETS.length - 1 : i
}

function statsFor(body: string, meetings: StatMeeting[], requests: StatRequest[]): BodyStats {
  const notices = requests.map(r => r.noticeHours).filter((h): h is number => h !== null)
  const buckets = NOTICE_BUCKETS.map(() => 0)
  for (const h of notices) buckets[bucketOf(h)]++
  const cancelled = meetings.filter(m => m.cancelled).length
  return {
    body,
    meetings: meetings.length,
    cancelled,
    virtual: meetings.filter(m => m.virtual && !m.cancelled).length,
    rate: meetings.length ? cancelled / meetings.length : null,
    requests: requests.length,
    measured: notices.length,
    medianNoticeHours: median(notices),
    under24: notices.filter(h => h < 24).length,
    under48: notices.filter(h => h < 48).length,
    buckets,
  }
}

/**
 * Every body with a meeting or a request in the period, most cancellations
 * first, then by name; and the same figures over everyone.
 */
export function summarize(meetings: StatMeeting[], requests: StatRequest[]): { overall: BodyStats; bodies: BodyStats[] } {
  const names = new Set([...meetings.map(m => m.body), ...requests.map(r => r.body)])
  const bodies = [...names]
    .map(body => statsFor(body, meetings.filter(m => m.body === body), requests.filter(r => r.body === body)))
    .sort((a, b) => b.cancelled - a.cancelled || b.requests - a.requests || a.body.localeCompare(b.body))
  return { overall: statsFor('All bodies', meetings, requests), bodies }
}

/**
 * The instant a Boston wall-clock date and time happens, as epoch ms. Meeting
 * dates and times are stored as Boston local, filing times as instants.
 */
export function bostonInstant(date: string, time: string): number {
  const [y, mo, d] = date.split('-').map(Number)
  const [h, mi] = time.split(':').map(Number)
  const asUtc = Date.UTC(y, mo - 1, d, h, mi || 0)
  // Boston's offset at that moment, found by asking what wall clock the UTC
  // guess shows there; twice, so a guess on the far side of a DST change settles.
  let t = asUtc
  for (let i = 0; i < 2; i++) {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: APP_TIME_ZONE, year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', hourCycle: 'h23',
    }).formatToParts(new Date(t))
    const get = (type: string) => Number(parts.find(p => p.type === type)?.value)
    const shown = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'))
    t += asUtc - shown
  }
  return t
}

/** Hours from filing to the meeting's start; negative when filed after it began. */
export function noticeHours(filedAt: string, date: string, time: string): number {
  return (bostonInstant(date, time) - Date.parse(filedAt)) / 3_600_000
}

/** '3 h', '2.5 d', '3 wk', for a median. */
export function formatNotice(hours: number | null): string {
  if (hours === null) return '—'
  if (hours < 0) return 'After start'
  if (hours < 24) return `${Math.round(hours)} h`
  const days = hours / 24
  if (days < 14) return `${days < 10 ? Math.round(days * 10) / 10 : Math.round(days)} d`
  return `${Math.round(days / 7)} wk`
}
