import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  BOOKING_STATUSES,
  DEFAULT_STATUS,
  PENDING_CANCELLATION,
  STATUS_DEFINITIONS,
  calendarStateOf,
  hasAlternateRoom,
  hasAlternateTime,
  holdsRoom,
  isCancellable,
  isCancelled,
  isDisplayed,
  isGone,
  isReminded,
  isRevisable,
  isVirtual,
  joinStatus,
  overridesSeries,
  publicStatus,
  resolveSplit,
  splitStatus,
  type SplitStatus,
  statusBarClasses,
  statusCardClasses,
  statusCellHex,
  statusPillClasses,
  statusTextClasses,
} from '@/lib/booking-status'

/**
 * The rules in lib/booking-status.ts, pinned status by status (issue #280).
 *
 * Each rule is written out as the exact set of statuses it accepts, rather than
 * tested with a few examples, so moving a status into or out of a rule -- which
 * is what the meeting/room split (#279) will do -- shows up here as a deliberate
 * edit and nowhere else.
 */

/**
 * Every split a row can be backfilled to: each old status as it splits, with
 * Pending Cancellation twice, once for each kind of request.
 */
const CASES: [string, SplitStatus][] = BOOKING_STATUSES.flatMap((s): [string, SplitStatus][] =>
  s === PENDING_CANCELLATION
    ? [['Pending Cancellation (cancel)', splitStatus(s, 'Cancellation')], ['Pending Cancellation (virtual)', splitStatus(s, 'Virtual')]]
    : [[s, splitStatus(s)]]
)

/** The cases for which `rule` is true, in BOOKING_STATUSES order. */
function accepted(rule: (s: SplitStatus) => boolean): string[] {
  return CASES.filter(([, split]) => rule(split)).map(([name]) => name)
}

/** A split from a status the rules have never heard of. */
const UNKNOWN = splitStatus('Some Status Added Later')
const NONE: SplitStatus = { meetingStatus: null, isVirtual: null, opsStatus: null }

const split = (meetingStatus: SplitStatus['meetingStatus'], isVirtual: boolean, opsStatus: SplitStatus['opsStatus']): SplitStatus =>
  ({ meetingStatus, isVirtual, opsStatus })

describe('BOOKING_STATUSES', () => {
  it('matches every status CHECK constraint in the baseline schema, in order', () => {
    const sql = readFileSync(
      fileURLToPath(new URL('../db/neon/0001_baseline.sql', import.meta.url)),
      'utf8'
    )
    const tables = ['one_time_room_bookings', 'weekly_room_bookings', 'weekly_room_occurrences', 'tabling_sessions']
    for (const table of tables) {
      const match = sql.match(new RegExp(`constraint ${table}_status_check CHECK \\(\\(status = ANY \\(ARRAY\\[([^\\]]+)\\]`))
      expect(match, table).not.toBeNull()
      const values = [...match![1].matchAll(/'([^']+)'::text/g)].map(m => m[1])
      expect(values, table).toEqual([...BOOKING_STATUSES])
    }
  })

  it('names its default and pending statuses from the list', () => {
    expect(BOOKING_STATUSES).toContain(DEFAULT_STATUS)
    expect(BOOKING_STATUSES).toContain(PENDING_CANCELLATION)
  })
})

describe('resolveSplit', () => {
  const series = { meeting_status: 'Alternate Room' as const, is_virtual: false, ops_status: 'Reserved' as const }

  it("takes each of the week's own columns over the series'", () => {
    expect(resolveSplit({ meeting_status: null, is_virtual: true, ops_status: null }, series))
      .toEqual(split('Alternate Room', true, 'Reserved'))
  })

  it('inherits the series where the week has nothing, or no row at all', () => {
    expect(resolveSplit({ meeting_status: null, is_virtual: null, ops_status: null }, series)).toEqual(split('Alternate Room', false, 'Reserved'))
    expect(resolveSplit(undefined, series)).toEqual(split('Alternate Room', false, 'Reserved'))
  })

  it('is all null when neither has a value', () => {
    expect(resolveSplit(null, null)).toEqual(NONE)
  })

  it('overridesSeries: any one column set', () => {
    expect(overridesSeries({ meeting_status: null, is_virtual: false, ops_status: null })).toBe(true)
    expect(overridesSeries({ meeting_status: null, is_virtual: null, ops_status: null })).toBe(false)
    expect(overridesSeries(undefined)).toBe(false)
  })
})

describe('publicStatus', () => {
  it('is what a member is shown for every backfilled split', () => {
    expect(Object.fromEntries(CASES.map(([name, s]) => [name, publicStatus(s)]))).toEqual({
      'Reserved': 'Reserved',
      'Alternate Room': 'Alternate Room',
      'Alternate Time': 'Alternate Time',
      'Alternate Room and Time': 'Alternate Room and Time',
      'Waitlisted': 'Waitlisted',
      'Unavailable': 'Unavailable',
      // What the body asked for, from the moment it asked.
      'Pending Cancellation (cancel)': 'Cancelled',
      'Pending Cancellation (virtual)': 'Virtual',
      'Cancelled': 'Cancelled',
      'Virtual': 'Virtual',
      'Missed': 'Missed',
      'Repurposed': 'Repurposed',
      'Tentative': 'Tentative',
    })
  })

  it('differs from joinStatus only on an open request', () => {
    for (const [name, s] of CASES) {
      if (s.opsStatus === PENDING_CANCELLATION) expect(joinStatus(s), name).toBe(PENDING_CANCELLATION)
      else expect(publicStatus(s), name).toBe(joinStatus(s))
    }
  })

  it('reads the pairs the old status had no word for', () => {
    expect(publicStatus(split('Alternate Room', true, 'Reserved'))).toBe('Virtual')
    expect(publicStatus(split('Cancelled', false, 'Reserved'))).toBe('Cancelled')
    expect(publicStatus(split('Scheduled', true, 'Waitlisted'))).toBe('Virtual')
    expect(publicStatus(split('Scheduled', false, 'Tentative'))).toBe('Tentative')
    expect(publicStatus(split('Tentative', false, 'Reserved'))).toBe('Tentative')
    expect(publicStatus(NONE)).toBeNull()
  })
})

describe('rules', () => {
  it('holdsRoom: the room is Reserved and the meeting neither off nor Tentative', () => {
    expect(accepted(holdsRoom)).toEqual(['Reserved', 'Alternate Room', 'Alternate Time', 'Alternate Room and Time'])
    // Online without a request still holds the room.
    expect(holdsRoom(split('Scheduled', true, 'Reserved'))).toBe(true)
    expect(holdsRoom(split('Cancelled', false, 'Reserved'))).toBe(false)
    expect(holdsRoom(NONE)).toBe(false)
    expect(holdsRoom(UNKNOWN)).toBe(false)
  })

  it('calendarStateOf: confirmed, tentative, leave or off for every split', () => {
    expect(Object.fromEntries(CASES.map(([name, s]) => [name, calendarStateOf(s)]))).toEqual({
      'Reserved': 'confirmed',
      'Alternate Room': 'confirmed',
      'Alternate Time': 'confirmed',
      'Alternate Room and Time': 'confirmed',
      'Waitlisted': 'off',
      'Unavailable': 'off',
      'Pending Cancellation (cancel)': 'leave',
      'Pending Cancellation (virtual)': 'leave',
      'Cancelled': 'off',
      'Virtual': 'confirmed',
      'Missed': 'off',
      'Repurposed': 'off',
      'Tentative': 'tentative',
    })
    expect(calendarStateOf(NONE)).toBe('off')
    expect(calendarStateOf(UNKNOWN)).toBe('off')
  })

  it('isReminded: what the member sees is meeting-is-on or Cancelled, a filed request included', () => {
    expect(accepted(isReminded)).toEqual([
      'Reserved', 'Alternate Room', 'Alternate Time', 'Alternate Room and Time',
      'Pending Cancellation (cancel)', 'Pending Cancellation (virtual)', 'Cancelled', 'Virtual',
    ])
    expect(isReminded(NONE)).toBe(false)
    expect(isReminded(UNKNOWN)).toBe(false)
  })

  it('isDisplayed: the same splits the reminder is written for', () => {
    expect(accepted(isDisplayed)).toEqual(accepted(isReminded))
    expect(isDisplayed(UNKNOWN)).toBe(false)
  })

  it('hasAlternateRoom and hasAlternateTime read the meeting', () => {
    expect(accepted(hasAlternateRoom)).toEqual(['Alternate Room', 'Alternate Room and Time'])
    expect(accepted(hasAlternateTime)).toEqual(['Alternate Time', 'Alternate Room and Time'])
    expect(hasAlternateTime(split('Alternate Time', true, 'Reserved'))).toBe(true)
  })

  it('isVirtual and isCancelled agree with what the member is shown', () => {
    expect(accepted(isVirtual)).toEqual(['Pending Cancellation (virtual)', 'Virtual'])
    expect(accepted(isCancelled)).toEqual(['Pending Cancellation (cancel)', 'Cancelled'])
    expect(isVirtual(NONE)).toBe(false)
    expect(isCancelled(NONE)).toBe(false)
  })

  it('isCancellable: not off, not online, no open request, room not given up', () => {
    expect(accepted(s => !isCancellable(s))).toEqual([
      'Pending Cancellation (cancel)', 'Pending Cancellation (virtual)', 'Cancelled', 'Virtual',
    ])
    expect(isCancellable(split('Alternate Room', true, 'Reserved'))).toBe(false)
    expect(isCancellable(UNKNOWN)).toBe(true)
    expect(isCancellable(NONE)).toBe(true)
  })

  it('isRevisable: everything but Cancelled, Missed and Repurposed, an open request included', () => {
    expect(accepted(s => !isRevisable(s))).toEqual(['Cancelled', 'Missed', 'Repurposed'])
    expect(isRevisable(UNKNOWN)).toBe(true)
    expect(isRevisable(NONE)).toBe(true)
  })

  it('isGone: called off, never had a room, or the room given up for a meeting not online', () => {
    expect(accepted(isGone)).toEqual(['Unavailable', 'Pending Cancellation (cancel)', 'Cancelled'])
    expect(isGone(NONE)).toBe(false)
  })
})

describe('colours and glossary', () => {
  const maps = { statusCardClasses, statusBarClasses, statusTextClasses, statusPillClasses, statusCellHex, STATUS_DEFINITIONS }

  it.each(Object.entries(maps))('%s covers exactly the status list', (_name, map) => {
    expect(Object.keys(map)).toEqual([...BOOKING_STATUSES])
  })

  it('says no reminder is posted exactly where none is', () => {
    for (const s of BOOKING_STATUSES) {
      const { action } = STATUS_DEFINITIONS[s]
      if (/no meeting reminder/i.test(action)) expect(isReminded(splitStatus(s)), s).toBe(false)
    }
  })

  it('describes Pending Cancellation as showing members what the body asked for', () => {
    const { meaning } = STATUS_DEFINITIONS[PENDING_CANCELLATION]
    for (const s of ['Cancelled', 'Virtual']) expect(meaning).toContain(s)
    for (const s of ['Cancellation', 'Virtual'] as const) {
      expect(publicStatus(splitStatus(PENDING_CANCELLATION, s))).toBe(s === 'Virtual' ? 'Virtual' : 'Cancelled')
    }
  })
})
