import { escapeIcs, icsUtcStamp, VTIMEZONE_LINES } from './emails/ics-core'

/**
 * A one-off .ics file for "Add to calendar" on /meetings (issue #306).
 *
 * Unlike the invites in lib/emails/room-ics.ts, which Chambers sends and later
 * updates or cancels (METHOD:REQUEST with a stable UID and SEQUENCE), this is a
 * file someone saves on their own, so it uses METHOD:PUBLISH: the calendar
 * imports it as a plain event and Chambers never touches it again.
 *
 * Runs in the browser, so it builds a string rather than the Buffer the email
 * path uses.
 */
export interface MeetingIcsInput {
  /** Stable per occurrence, so importing the same meeting twice updates it rather than duplicating it. */
  id: string
  title: string
  location: string
  /** 'YYYY-MM-DD' in Boston local terms. */
  date: string
  /** 'HH:MM[:SS]' in Boston local terms. When the meeting starts, not when the room is held. */
  startTime: string
  endTime: string
  description?: string
}

function toIcsLocal(date: string, time: string): string {
  const [h, m] = time.split(':')
  return `${date.replace(/-/g, '')}T${h}${m}00`
}

function nextDay(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10)
}

export function buildMeetingIcs(m: MeetingIcsInput, now: Date = new Date()): string {
  // Ending at or before the start runs past midnight, as room-ics.ts handles it.
  const endDate = m.endTime.slice(0, 5) <= m.startTime.slice(0, 5) ? nextDay(m.date) : m.date
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Chambers//SGA Room Manager//EN',
    'METHOD:PUBLISH',
    ...VTIMEZONE_LINES,
    'BEGIN:VEVENT',
    `UID:meeting-${m.id}@chambers`,
    `DTSTAMP:${icsUtcStamp(now)}`,
    `DTSTART;TZID=America/New_York:${toIcsLocal(m.date, m.startTime)}`,
    `DTEND;TZID=America/New_York:${toIcsLocal(endDate, m.endTime)}`,
    `SUMMARY:${escapeIcs(m.title)}`,
    `LOCATION:${escapeIcs(m.location)}`,
    ...(m.description ? [`DESCRIPTION:${escapeIcs(m.description)}`] : []),
    'END:VEVENT',
    'END:VCALENDAR',
  ]
  return lines.join('\r\n') + '\r\n'
}
