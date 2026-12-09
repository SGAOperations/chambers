/**
 * Every rule about a booking's status, in one place (issue #280).
 *
 * A room booking, weekly occurrence or tabling session used to carry one
 * `status`, which answered two questions at once: whether the body is meeting,
 * and what happened to the room. Epic #279 split it into a meeting status, a
 * virtual flag and a room (ops) status. Every list of statuses and every rule
 * that reads one lives here, so the split was a change to this file rather than
 * to the fifteen places that used to keep their own copy.
 *
 * Pure and dependency-free: it is imported by client components (the booking
 * forms, My Rooms, the glossary) as well as by server code, so nothing here may
 * reach for the database or a server-only module.
 *
 * The colour maps hold whole Tailwind class strings, never assembled ones, so
 * Tailwind's source scan still finds every class.
 */

/**
 * Every status a row can hold, in the order the forms list them. Matches the
 * status CHECK constraints on one_time_room_bookings, weekly_room_bookings,
 * weekly_room_occurrences and tabling_sessions in db/neon/0001_baseline.sql;
 * tests/booking-status.test.ts fails if the two drift.
 *
 * Every map below is checked against this list with `satisfies`, so adding a
 * status fails the build until it has colours and a definition (issue #228).
 * The maps stay typed by string because callers index them with a row's raw,
 * unvalidated status.
 */
export const BOOKING_STATUSES = [
  'Reserved',
  'Alternate Room',
  'Alternate Time',
  'Alternate Room and Time',
  'Waitlisted',
  'Unavailable',
  'Pending Cancellation',
  'Cancelled',
  'Virtual',
  'Missed',
  'Repurposed',
  'Tentative',
] as const
export type BookingStatus = typeof BOOKING_STATUSES[number]

/**
 * The statuses a member can be shown (publicStatus): every one but Pending
 * Cancellation, since a filed request reads as what the body asked for. The My
 * Rooms glossary lists these.
 */
export const MEMBER_STATUSES = BOOKING_STATUSES.filter(s => s !== 'Pending Cancellation')

/** What a new booking is, and what the forms and writers fall back to. */
export const DEFAULT_STATUS = 'Reserved' satisfies BookingStatus

/** What a cancellation request puts a booking on until it is settled. */
export const PENDING_CANCELLATION = 'Pending Cancellation' satisfies BookingStatus

/** What a status cell, pill, card or bar falls back to is the caller's choice. */
type StatusMap = Record<string, string>

// ─── The split (epic #279) ───────────────────────────────────────────────────
//
// A reservation's old single `status` was split into a meeting status the body
// owns, a virtual flag, and an ops status Operational Affairs owns
// (db/neon/0023_status_split.sql). The cancellation lifecycle
// (lib/cancellation-split.ts) and the admin booking forms
// (lib/status-split-input.ts) write them (#282), every reader reads them through
// the rules below (#284), and `status` itself is gone (db/neon/0027). The old
// word survives as a label: joinStatus() below, what the weekly grid colours by
// and what audit_logs.new_status records.

/** Whether and how the body is meeting. Matches the meeting_status CHECK constraints. */
export const MEETING_STATUSES = [
  'Scheduled',
  'Alternate Room',
  'Alternate Time',
  'Alternate Room and Time',
  'Cancelled',
  'Tentative',
] as const
export type MeetingStatus = typeof MEETING_STATUSES[number]

/** What Operational Affairs has done with the room. Matches the ops_status CHECK constraints. */
export const OPS_STATUSES = [
  'Reserved',
  'Tentative',
  'Waitlisted',
  'Unavailable',
  'Pending Cancellation',
  'Cancelled',
  'Missed',
  'Repurposed',
] as const
export type OpsStatus = typeof OPS_STATUSES[number]

export interface SplitStatus {
  /** Null where the meeting was never recorded (Unavailable, Missed, Repurposed). */
  meetingStatus: MeetingStatus | null
  /** Null only for a row with no status at all (an occurrence inheriting its series). */
  isVirtual: boolean | null
  opsStatus: OpsStatus | null
}

/**
 * The three new values one old status maps to: public.status_split_of() in
 * db/neon/0023_status_split.sql, in TypeScript (0027 drops the SQL one once the
 * backfill has run). tests/status-split.test.ts checks the two agree on every
 * status. Still what an API caller sending an old `status` is read as.
 *
 * `requestType` is the cancellation_type of the request behind a Pending
 * Cancellation row; with none, it reads as a cancellation, the same default
 * Auto-Cancel applies. Going virtual keeps the meeting Scheduled and releases
 * the room, so a Virtual row's room is Cancelled.
 */
export function splitStatus(status: string | null | undefined, requestType?: string | null): SplitStatus {
  if (status == null) return { meetingStatus: null, isVirtual: null, opsStatus: null }
  switch (status) {
    case 'Reserved':
      return { meetingStatus: 'Scheduled', isVirtual: false, opsStatus: 'Reserved' }
    case 'Alternate Room':
    case 'Alternate Time':
    case 'Alternate Room and Time':
      return { meetingStatus: status, isVirtual: false, opsStatus: 'Reserved' }
    case 'Waitlisted':
      return { meetingStatus: 'Scheduled', isVirtual: false, opsStatus: 'Waitlisted' }
    case 'Tentative':
      return { meetingStatus: 'Tentative', isVirtual: false, opsStatus: 'Tentative' }
    case PENDING_CANCELLATION:
      return requestType === 'Virtual'
        ? { meetingStatus: 'Scheduled', isVirtual: true, opsStatus: PENDING_CANCELLATION }
        : { meetingStatus: 'Cancelled', isVirtual: false, opsStatus: PENDING_CANCELLATION }
    case 'Cancelled':
      return { meetingStatus: 'Cancelled', isVirtual: false, opsStatus: 'Cancelled' }
    case 'Virtual':
      return { meetingStatus: 'Scheduled', isVirtual: true, opsStatus: 'Cancelled' }
    case 'Unavailable':
    case 'Missed':
    case 'Repurposed':
      return { meetingStatus: null, isVirtual: false, opsStatus: status }
    default:
      // Not a status the CHECK constraint allows; the database would refuse it.
      return { meetingStatus: null, isVirtual: false, opsStatus: null }
  }
}

/**
 * The one old status a split maps back to: public.status_join_of() in
 * db/neon/0025_status_split_writers.sql, in TypeScript. The database used it to
 * keep `status` in step until 0027 dropped both; it is now only the label a
 * split shows as. Splitting any old status and joining it again gives the same
 * status back.
 *
 * The pairs `status` has no word for land on the nearest one a reader would act
 * on: an Alternate Room gone online reads Virtual, a meeting the body called
 * off while the room is still held reads Cancelled.
 */
export function joinStatus(split: SplitStatus): BookingStatus | null {
  const { meetingStatus, isVirtual, opsStatus } = split
  switch (opsStatus) {
    case null:
      return null
    case 'Cancelled':
      return isVirtual && meetingStatus !== 'Cancelled' ? 'Virtual' : 'Cancelled'
    case 'Reserved':
      if (meetingStatus === 'Cancelled') return 'Cancelled'
      if (meetingStatus === 'Tentative') return 'Tentative'
      if (isVirtual) return 'Virtual'
      if (meetingStatus === 'Alternate Room' || meetingStatus === 'Alternate Time' || meetingStatus === 'Alternate Room and Time') {
        return meetingStatus
      }
      return 'Reserved'
    default:
      return opsStatus
  }
}

/** A split as the row's columns, for a write through the Data API. */
export interface SplitColumns {
  meeting_status: MeetingStatus | null
  is_virtual: boolean | null
  ops_status: OpsStatus | null
}

// ─── Reading the split ───────────────────────────────────────────────────────

/** A row's three columns as the rules read them. Anything missing reads as null. */
export function splitOf(row: Partial<SplitColumns> | null | undefined): SplitStatus {
  return {
    meetingStatus: row?.meeting_status ?? null,
    isVirtual: row?.is_virtual ?? null,
    opsStatus: row?.ops_status ?? null,
  }
}

/**
 * The split one week of a weekly series actually has.
 *
 * Each of the three columns on an occurrence is an override on its own: null
 * means "as the series", for that column only (db/neon/0023). Every reader that
 * resolves a week -- My Rooms, the Bookings tab and grid, Auto-Cancel, the Slack
 * reminders, the committee display, the calendar invites and the Sunday
 * reminder -- goes through this one function.
 */
export function resolveSplit(
  occurrence: Partial<SplitColumns> | null | undefined,
  series: Partial<SplitColumns> | null | undefined
): SplitStatus {
  const o = splitOf(occurrence)
  const s = splitOf(series)
  return {
    meetingStatus: o.meetingStatus ?? s.meetingStatus,
    isVirtual: o.isVirtual ?? s.isVirtual,
    opsStatus: o.opsStatus ?? s.opsStatus,
  }
}

/** Whether an occurrence overrides anything about its series. */
export function overridesSeries(occurrence: Partial<SplitColumns> | null | undefined): boolean {
  const o = splitOf(occurrence)
  return o.meetingStatus !== null || o.isVirtual !== null || o.opsStatus !== null
}

const ALTERNATES = new Set<string>(['Alternate Room', 'Alternate Time', 'Alternate Room and Time'])

/**
 * The one status a member is shown (epic #279, issue #284): My Rooms, the
 * calendar invites and emails, the Slack reminders, the committee display.
 *
 * It answers the member's question -- am I meeting, where, and is there a room
 * -- so the meeting decides it first, and the room only where it changes the
 * answer. That is the difference from joinStatus: a request the body has filed
 * reads as what the body asked for, Cancelled or Virtual, from the moment it is
 * filed, not Pending Cancellation. Operational Affairs' side of the request is
 * shown to admins (opsStatus), and to leadership on My Rooms as a note.
 *
 *   meeting Cancelled             Cancelled
 *   room Missed, Repurposed       that: a settled record of what happened
 *   online                        Virtual: the meeting needs no room
 *   room Unavailable, Waitlisted  that: there is no room to go to
 *   room Cancelled                Cancelled: no room, and not online
 *   Tentative on either side      Tentative
 *   an alternate                  that alternate
 *   otherwise                     Reserved
 *
 * Null only for a row with no room status at all.
 */
export function publicStatus(split: SplitStatus): BookingStatus | null {
  const { meetingStatus, isVirtual, opsStatus } = split
  if (opsStatus === null) return null
  if (meetingStatus === 'Cancelled') return 'Cancelled'
  if (opsStatus === 'Missed' || opsStatus === 'Repurposed') return opsStatus
  if (isVirtual) return 'Virtual'
  if (opsStatus === 'Unavailable' || opsStatus === 'Waitlisted') return opsStatus
  if (opsStatus === 'Cancelled') return 'Cancelled'
  if (meetingStatus === 'Tentative' || opsStatus === 'Tentative') return 'Tentative'
  if (opsStatus === PENDING_CANCELLATION) return PENDING_CANCELLATION
  if (meetingStatus && ALTERNATES.has(meetingStatus)) return meetingStatus as BookingStatus
  return 'Reserved'
}

/** Whether a cancellation or move online is waiting on Operational Affairs. */
export function isReleasePending(split: SplitStatus): boolean {
  return split.opsStatus === PENDING_CANCELLATION
}

// ─── Rules ───────────────────────────────────────────────────────────────────
//
// Each rule reads the split (issue #284). The member-facing ones go through
// publicStatus, so they agree with what the member is shown; the ones about the
// room or about a request read the column that owns the answer.
//
// Each is an allow-list or a block-list on purpose, and which one matters. An
// allow-list (the meeting-is-on rules) says nothing for a status added later,
// which is the safe answer for anything that tells people where to go. A
// block-list (the cancellable and revisable rules) keeps offering an action for
// a status added later, which is the safe answer for anything that lets a body
// fix its own booking.

/**
 * The statuses that say plainly the body is meeting: the booking as made, as
 * moved, or moved online.
 */
const MEETING_ON = new Set<string>([
  'Reserved',
  'Alternate Room',
  'Alternate Time',
  'Alternate Room and Time',
  'Virtual',
])

/**
 * Whether a room is actually being held for the body, and so could be released.
 * Read by the Sunday weekly-cancel reminder.
 *
 * The room is Reserved, and the body has neither called the meeting off nor
 * left it Tentative. A meeting that went online without a request still holds
 * its room, so it counts: that is exactly the room worth reminding someone to
 * give back.
 */
export function holdsRoom(split: SplitStatus): boolean {
  return split.opsStatus === 'Reserved'
    && split.meetingStatus !== 'Cancelled'
    && split.meetingStatus !== 'Tentative'
}

/** What a status says about whether a session is on a calendar. */
export type CalendarState =
  /** On the calendar, as a meeting that is happening. */
  | 'confirmed'
  /** On the calendar, marked tentative -- Outlook hatches it. */
  | 'tentative'
  /** Not on the calendar; taken off if it was. */
  | 'off'
  /** Left exactly as it is, neither added nor removed. */
  | 'leave'

/**
 * What a reservation does to a calendar (issue #69).
 *
 *   Reserved, the alternates, Virtual
 *                         go on as confirmed. Virtual is included: the meeting
 *                         still happens, and its location says so.
 *   Tentative             goes on hatched: it is a real plan, not yet settled.
 *   Waitlisted            stays off until an administrator settles it, since
 *                         there is no room to go to yet.
 *   a pending request     leaves the calendar alone. Operational Affairs has not
 *                         acted, and removing the event now would mean putting
 *                         it back if the request is dismissed.
 *   Cancelled, Unavailable, Missed, Repurposed, and anything added later
 *                         come off: none of them is a meeting in that room.
 */
export function calendarStateOf(split: SplitStatus): CalendarState {
  if (isReleasePending(split)) return 'leave'
  const shown = publicStatus(split)
  if (!shown) return 'off'
  if (MEETING_ON.has(shown)) return 'confirmed'
  if (shown === 'Tentative') return 'tentative'
  return 'off'
}

/**
 * Whether the day-before Slack reminder is written for this reservation (issue
 * #104).
 *
 * What the member is shown is meeting-is-on, or Cancelled: a channel should
 * hear that tomorrow's meeting is off, and from the moment the body asks, not
 * once Operational Affairs gets to the room. Waitlisted, Tentative,
 * Unavailable, Missed, Repurposed and anything added later post nothing,
 * because none of them says plainly whether or where the body is meeting.
 */
export function isReminded(split: SplitStatus): boolean {
  const shown = publicStatus(split)
  return !!shown && (MEETING_ON.has(shown) || shown === 'Cancelled')
}

/**
 * Whether the committee display draws this reservation (issue #187). The same
 * rule as the Slack reminder, and for the same reason: a screen in a corridor
 * is the wrong place to be equivocal. Cancelled is drawn deliberately --
 * someone walking to a meeting that is not happening is exactly who the screen
 * exists to catch.
 */
export function isDisplayed(split: SplitStatus): boolean {
  return isReminded(split)
}

/** Whether the meeting moved to a different room. */
export function hasAlternateRoom(split: SplitStatus): boolean {
  return split.meetingStatus === 'Alternate Room' || split.meetingStatus === 'Alternate Room and Time'
}

/** Whether the meeting moved to a different time. */
export function hasAlternateTime(split: SplitStatus): boolean {
  return split.meetingStatus === 'Alternate Time' || split.meetingStatus === 'Alternate Room and Time'
}

/** A meeting that moved online: still happening, with no room to point at. */
export function isVirtual(split: SplitStatus): boolean {
  return publicStatus(split) === 'Virtual'
}

/** A meeting a member is told is off. */
export function isCancelled(split: SplitStatus): boolean {
  return publicStatus(split) === 'Cancelled'
}

/**
 * Whether a body's leadership may ask to cancel this booking, from My Rooms or
 * /chambers-cancel. Not once the meeting is called off or online, and not while
 * a request is open or once the room is given up.
 */
export function isCancellable(split: SplitStatus): boolean {
  return split.meetingStatus !== 'Cancelled'
    && split.isVirtual !== true
    && split.opsStatus !== PENDING_CANCELLATION
    && split.opsStatus !== 'Cancelled'
}

/**
 * Whether a body's leadership may ask for a revision to this booking. Not once
 * the meeting is called off for good or the room went unused or to another use.
 * A meeting the body has asked to cancel can still be revised while the request
 * is open: the request may be dismissed.
 */
export function isRevisable(split: SplitStatus): boolean {
  if (isReleasePending(split)) return true
  if (split.opsStatus === 'Missed' || split.opsStatus === 'Repurposed') return false
  return publicStatus(split) !== 'Cancelled'
}

/**
 * Whether a weekly series is no longer a booking the body has, so the Call for
 * Programs does not offer to renew it: the body called it off, Operational
 * Affairs gave up the room for a meeting that is not online, or there never
 * was a room.
 */
export function isGone(split: SplitStatus): boolean {
  return split.meetingStatus === 'Cancelled'
    || split.opsStatus === 'Unavailable'
    || (split.opsStatus === 'Cancelled' && split.isVirtual !== true)
}

// ─── Colours ─────────────────────────────────────────────────────────────────

/** My Rooms cards: a tinted fill and a border. */
export const statusCardClasses: StatusMap = {
  'Reserved': 'bg-success-bg border-[#22c55e]',
  'Alternate Room': 'bg-field border-focus',
  'Alternate Time': 'bg-field border-focus',
  'Alternate Room and Time': 'bg-field border-focus',
  'Waitlisted': 'bg-danger-bg border-[#ef4444]',
  'Unavailable': 'bg-danger-bg border-[#ef4444]',
  'Pending Cancellation': 'bg-caution-bg border-[#f97316]',
  'Cancelled': 'bg-[#2a1042] border-[#a855f7]',
  'Virtual': 'bg-event-bg border-[#06b6d4]',
  'Missed': 'bg-[#1a1a2e] border-[#a78bfa]',
  'Repurposed': 'bg-[#1a1a1a] border-white',
  'Tentative': 'bg-[#2d2800] border-[#fef08a]',
} satisfies Record<BookingStatus, string>

/** My Rooms list rows and calendar dots: a solid bar. */
export const statusBarClasses: StatusMap = {
  'Reserved': 'bg-[#22c55e]',
  'Alternate Room': 'bg-focus',
  'Alternate Time': 'bg-focus',
  'Alternate Room and Time': 'bg-focus',
  'Waitlisted': 'bg-[#ef4444]',
  'Unavailable': 'bg-[#ef4444]',
  'Pending Cancellation': 'bg-[#f97316]',
  'Cancelled': 'bg-[#a855f7]',
  'Virtual': 'bg-[#06b6d4]',
  'Missed': 'bg-[#a78bfa]',
  'Repurposed': 'bg-white',
  'Tentative': 'bg-[#fef08a]',
} satisfies Record<BookingStatus, string>

/** The status label's own colour, wherever it is written as text. */
export const statusTextClasses: StatusMap = {
  'Reserved': 'text-success',
  'Alternate Room': 'text-focus',
  'Alternate Time': 'text-focus',
  'Alternate Room and Time': 'text-focus',
  'Waitlisted': 'text-danger',
  'Unavailable': 'text-danger',
  'Pending Cancellation': 'text-caution',
  'Cancelled': 'text-[#c084fc]',
  'Virtual': 'text-event',
  'Missed': 'text-[#a78bfa]',
  'Repurposed': 'text-white',
  'Tentative': 'text-[#fef08a]',
} satisfies Record<BookingStatus, string>

/** Admin pills (Bookings, Audit, Archive): a tinted fill and coloured text. */
export const statusPillClasses: StatusMap = {
  'Reserved': 'bg-success-bg text-success',
  'Alternate Room': 'bg-field text-focus',
  'Alternate Time': 'bg-field text-focus',
  'Alternate Room and Time': 'bg-field text-focus',
  'Waitlisted': 'bg-danger-bg text-danger',
  'Unavailable': 'bg-danger-bg text-danger',
  'Pending Cancellation': 'bg-caution-bg text-caution',
  'Cancelled': 'bg-[#2a1042] text-[#c084fc]',
  'Virtual': 'bg-event-bg text-event',
  'Missed': 'bg-[#1a1a2e] text-[#a78bfa]',
  'Repurposed': 'bg-[#1a1a1a] text-white',
  'Tentative': 'bg-[#2d2800] text-[#fef08a]',
} satisfies Record<BookingStatus, string>

/** The weekly grid's cells, which are drawn with an inline hex, not a class. */
export const statusCellHex: StatusMap = {
  'Reserved': '#4ade80',
  'Alternate Room': '#4285f4',
  'Alternate Time': '#4285f4',
  'Alternate Room and Time': '#4285f4',
  'Waitlisted': '#f87171',
  'Unavailable': '#f87171',
  'Pending Cancellation': '#fb923c',
  'Cancelled': '#c084fc',
  'Virtual': '#22d3ee',
  'Missed': '#a78bfa',
  'Repurposed': '#ffffff',
  'Tentative': '#fef08a',
} satisfies Record<BookingStatus, string>

// ─── Glossary ────────────────────────────────────────────────────────────────

/**
 * What each status means to someone reading My Rooms, and what they should do
 * about it -- the copy behind the status glossary (issue #228).
 *
 * Written from what Chambers does with each status rather than from the label,
 * and so from the rules above: which ones still get a Slack reminder and a spot
 * on the calendar (isReminded, calendarStateOf), which are set by a cancellation
 * request, and which alert Operational Affairs (Missed). When
 * one of those rules changes, the sentence here describing it should change with
 * it; tests/booking-status.test.ts pins the ones that name a rule.
 */
export const STATUS_DEFINITIONS = {
  'Reserved': {
    meaning: 'The room is booked for your body at the date and time shown.',
    action: 'Nothing. Go to the room listed.',
  },
  'Alternate Room': {
    meaning: 'The meeting is on, at the usual time, but in a different room from usual.',
    action: 'Check the location before you go.',
  },
  'Alternate Time': {
    meaning: 'The meeting is on, in the usual room, but at a different time from usual.',
    action: 'Check the start time before you go.',
  },
  'Alternate Room and Time': {
    meaning: 'The meeting is on, but both the room and the time have changed.',
    action: 'Check the location and the start time before you go.',
  },
  'Waitlisted': {
    meaning: 'The room has been asked for but not confirmed. CSC has put the booking on its waitlist, so there is no room to go to yet.',
    action: "Don't count on the room until the status changes. No meeting reminder is posted in the meantime.",
  },
  'Unavailable': {
    meaning: 'The room could not be booked for this date. There is no room for this meeting.',
    action: "Ask your body's leadership whether you are meeting somewhere else.",
  },
  'Pending Cancellation': {
    meaning: "Your body's leadership has asked to cancel this booking or move it online, and Operational Affairs hasn't released the room yet. Members already see it as Cancelled or Virtual; only admins see this status.",
    action: 'Nothing. Operational Affairs releases the room, and leadership sees a note on the booking until then.',
  },
  'Cancelled': {
    meaning: "The meeting is not happening. If your leadership has only just asked, Operational Affairs may still be giving the room up.",
    action: "Don't go.",
  },
  'Virtual': {
    meaning: 'The meeting is still happening, but online rather than in a room, at the time shown.',
    action: "Ask your body's leadership for the link.",
  },
  'Missed': {
    meaning: 'An administrator recorded that this reservation went unused. Operational Affairs is alerted automatically when this happens.',
    action: 'If you think it is a mistake, reach out to the Comptroller.',
  },
  'Repurposed': {
    meaning: "The reservation has been put to another use, so it is no longer your body's meeting in this room.",
    action: "Ask your body's leadership if you aren't sure where you are meeting.",
  },
  'Tentative': {
    meaning: 'The plan is real, but not confirmed yet, and it may still change.',
    action: 'Expect it to happen, but check back before you go.',
  },
} satisfies Record<BookingStatus, { meaning: string; action: string }>

// ─── Alternate statuses from a week's overrides ──────────────────────────────

/** The meeting statuses the weekly form may switch on its own. */
const AUTO_MEETING_STATUSES: readonly MeetingStatus[] = [
  'Scheduled',
  'Alternate Room',
  'Alternate Time',
  'Alternate Room and Time',
]

/** Scheduled, or the Alternate status that names what moved. */
export function alternateStatusFor(roomDiffers: boolean, timeDiffers: boolean): MeetingStatus {
  if (roomDiffers && timeDiffers) return 'Alternate Room and Time'
  if (roomDiffers) return 'Alternate Room'
  if (timeDiffers) return 'Alternate Time'
  return 'Scheduled'
}

/**
 * A week's meeting status after its room or meeting time override changes.
 *
 * A week that overrides the series' room or meeting time is meeting somewhere
 * or sometime other than usual, so its status follows: Alternate Room,
 * Alternate Time, or Alternate Room and Time. With neither overridden it goes
 * back to following the series (null).
 *
 * Only Scheduled and the Alternate statuses are switched. A Cancelled or
 * Tentative week keeps its status. The admin form calls this only when one of
 * those two fields changes, so a status picked by hand afterwards stands.
 */
export function autoWeekMeetingStatus(
  own: MeetingStatus | null,
  series: MeetingStatus | null,
  roomDiffers: boolean,
  timeDiffers: boolean,
): MeetingStatus | null {
  const resolved = own ?? series
  if (resolved == null || !AUTO_MEETING_STATUSES.includes(resolved)) return own
  if (!roomDiffers && !timeDiffers) return null
  const next = alternateStatusFor(roomDiffers, timeDiffers)
  return next === series ? null : next
}
