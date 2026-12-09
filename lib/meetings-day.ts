/**
 * One day of SGA meetings laid out by room, for /meetings (issue #306).
 *
 * Most members have one meeting a week, so a list of their own meetings is
 * nearly empty. The day view shows every SGA meeting a member may see on one
 * day, one row per room along a time track, with their own bodies' meetings
 * marked: their committee meetings and events (the same set the public
 * landing page and corridor display show), plus everything of the bodies they
 * belong to. Closed bodies a member isn't in stay out, as the FAQ promises.
 *
 * Pure, so it runs in the browser and in tests alike.
 */

/** What the day view needs of a meeting, whoever's it is. */
export interface DayMeeting {
  id: string
  title: string
  bodyName: string
  /** Null for a meeting with no room (online). */
  room: string | null
  /** 'HH:MM' or 'HH:MM:SS', Boston local. */
  meetingTime: string
  endTime: string
  status: string
  /** What the meeting is for, when it says more than the body's name. */
  purpose?: string | null
  /** One of the member's own bodies. */
  mine: boolean
}

export interface DayRow {
  room: string
  meetings: DayMeeting[]
}

export interface DayLayout {
  rows: DayRow[]
  /** Meetings with no room to draw them in. */
  online: DayMeeting[]
}

/** Minutes after midnight for 'HH:MM[:SS]'. */
export function toMinute(time: string): number {
  const [h, m] = time.split(':').map(Number)
  return h * 60 + (m || 0)
}

const roomKey = (room: string) => room.trim().toLowerCase()

/**
 * Merges the member's meetings with everyone's (a meeting in both is the
 * member's), and lays them out by room: rooms with one of theirs first, then
 * the rest by when their first meeting starts. Virtual meetings, and any with
 * no room, are listed apart.
 */
export function layoutDay(mine: DayMeeting[], everyone: DayMeeting[]): DayLayout {
  const ids = new Set(mine.map(m => m.id))
  const all = [...mine, ...everyone.filter(m => !ids.has(m.id))]

  const online: DayMeeting[] = []
  const byRoom = new Map<string, DayRow>()
  for (const m of all) {
    if (!m.room?.trim() || m.status === 'Virtual' || /^(virtual|online)$/i.test(m.room.trim())) {
      online.push(m)
      continue
    }
    const key = roomKey(m.room)
    if (!byRoom.has(key)) byRoom.set(key, { room: m.room.trim(), meetings: [] })
    byRoom.get(key)!.meetings.push(m)
  }

  const byStart = (a: DayMeeting, b: DayMeeting) => toMinute(a.meetingTime) - toMinute(b.meetingTime)
  const rows = Array.from(byRoom.values())
  for (const r of rows) r.meetings.sort(byStart)
  rows.sort((a, b) => {
    const am = a.meetings.some(m => m.mine), bm = b.meetings.some(m => m.mine)
    if (am !== bm) return am ? -1 : 1
    return byStart(a.meetings[0], b.meetings[0]) || a.room.localeCompare(b.room)
  })
  online.sort((a, b) => (a.mine === b.mine ? byStart(a, b) : a.mine ? -1 : 1))
  return { rows, online }
}

/**
 * The hours the track spans: the day's meetings, an hour either side, and at
 * least six hours. SGA meets mostly in the evening, so drawing 7am to 11pm
 * would leave most of the track empty and every block too narrow to read.
 * An empty day shows the evening.
 */
export function dayWindow(meetings: DayMeeting[], minHours = 6): { start: number; end: number } {
  if (meetings.length === 0) return { start: 17 * 60, end: 23 * 60 }
  let first = 24 * 60, last = 0
  for (const m of meetings) {
    first = Math.min(first, toMinute(m.meetingTime))
    last = Math.max(last, toMinute(m.endTime))
  }
  let start = Math.max(0, Math.floor(first / 60) * 60 - 60)
  // Short of the minimum, run later into the evening, then earlier.
  const end = Math.min(24 * 60, Math.max(Math.ceil(last / 60) * 60 + 60, start + minHours * 60))
  start = Math.max(0, Math.min(start, end - minHours * 60))
  return { start, end }
}

/**
 * Where most of the day's meetings are, for the track to open on: the tightest run
 * of starts holding `share` of them, an hour either side, at least `minHours`,
 * inside `whole`. SGA meets in the evening, and one lunchtime meeting
 * shouldn't open the day on an empty afternoon. The rest of the day stays on
 * the track, a scroll away. Null when it is most of the window anyway.
 */
export function busyWindow(
  meetings: DayMeeting[],
  whole: { start: number; end: number },
  share = 0.8,
  minHours = 6,
): { start: number; end: number } | null {
  if (meetings.length < 3) return null
  const spans = meetings
    .map(m => ({ start: toMinute(m.meetingTime), end: toMinute(m.endTime) }))
    .sort((a, b) => a.start - b.start)
  const k = Math.ceil(spans.length * share)
  let best: { start: number; end: number } | null = null
  for (let i = 0; i + k <= spans.length; i++) {
    const run = spans.slice(i, i + k)
    const w = { start: run[0].start, end: Math.max(...run.map(s => s.end)) }
    if (!best || w.end - w.start < best.end - best.start) best = w
  }
  let start = Math.max(whole.start, Math.floor(best!.start / 60) * 60 - 60)
  const end = Math.min(whole.end, Math.max(Math.ceil(best!.end / 60) * 60 + 60, start + minHours * 60))
  start = Math.max(whole.start, Math.min(start, end - minHours * 60))
  // Not worth singling out when it is most of the window anyway.
  return end - start >= (whole.end - whole.start) * 0.75 ? null : { start, end }
}
