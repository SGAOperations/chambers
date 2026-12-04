import { describe, expect, it } from 'vitest'
import {
  BOOKING_STATUSES,
  joinStatus,
  MEETING_STATUSES,
  OPS_STATUSES,
  splitStatus,
  type SplitColumns,
} from '@/lib/booking-status'
import {
  filedColumns,
  restoredColumns,
  settledColumns,
  sharedSplit,
  type PreviousSplit,
} from '@/lib/cancellation-split'
import { createTestDb, type TestDb } from './helpers/db'

/**
 * db/neon/0025_status_split_writers.sql and lib/cancellation-split.ts (issue
 * #282): the cancellation lifecycle writes the split, and the database keeps
 * `status` in step from it.
 */

type Pg = TestDb['pg']

async function newBooking(pg: Pg, type = 'One-Time Room'): Promise<string> {
  const { rows: [body] } = await pg.query<{ id: string }>(
    `insert into public.bodies (name, division) values ('B ' || gen_random_uuid(), 'Senate') returning id`
  )
  const { rows: [b] } = await pg.query<{ id: string }>(
    `insert into public.bookings (body_id, type, purpose) values ($1, $2, 'Meeting') returning id`,
    [body.id, type]
  )
  return b.id
}

async function oneTime(pg: Pg, status: string): Promise<string> {
  const { rows: [r] } = await pg.query<{ id: string }>(
    `insert into public.one_time_room_bookings (booking_id, room_name, booking_date, start_time, end_time, status)
     values ($1, 'Curry 318', '2026-12-01', '18:00', '19:00', $2) returning id`,
    [await newBooking(pg), status]
  )
  return r.id
}

async function weeklyWithWeek(pg: Pg, status: string): Promise<{ series: string; week: string }> {
  const { rows: [s] } = await pg.query<{ id: string }>(
    `insert into public.weekly_room_bookings (booking_id, room_name, start_date, end_date, start_time, end_time, status)
     values ($1, 'Curry 318', '2026-09-01', '2026-12-15', '18:00', '19:00', $2) returning id`,
    [await newBooking(pg, 'Weekly Room'), status]
  )
  const { rows: [w] } = await pg.query<{ id: string }>(
    `insert into public.weekly_room_occurrences (weekly_booking_id, occurrence_date) values ($1, '2026-10-06') returning id`,
    [s.id]
  )
  return { series: s.id, week: w.id }
}

/** What a Data API .update(write).eq('id', id) sends. */
async function write(pg: Pg, table: string, id: string, cols: Partial<SplitColumns>) {
  const keys = Object.keys(cols)
  await pg.query(
    `update public.${table} set ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')} where id = $1`,
    [id, ...keys.map(k => cols[k as keyof SplitColumns])]
  )
}

async function row(pg: Pg, table: string, id: string) {
  const { rows: [r] } = await pg.query<SplitColumns & { status: string | null }>(
    `select status, meeting_status, is_virtual, ops_status from public.${table} where id = $1`, [id]
  )
  return r
}

const previousOf = (r: SplitColumns): PreviousSplit => sharedSplit([r])

describe('status_join_of', () => {
  it('agrees with joinStatus() on every combination', async () => {
    const { pg } = await createTestDb([], { dropStatus: false })
    for (const m of [...MEETING_STATUSES, null]) {
      for (const v of [true, false, null]) {
        for (const o of [...OPS_STATUSES, null]) {
          const { rows: [r] } = await pg.query<{ s: string | null }>(
            'select public.status_join_of($1, $2, $3) as s', [m, v, o]
          )
          expect(r.s, `${m} / ${v} / ${o}`).toBe(joinStatus({ meetingStatus: m, isVirtual: v, opsStatus: o }))
        }
      }
    }
  })

  it('gives back every old status it is split from', () => {
    for (const s of BOOKING_STATUSES) {
      expect(joinStatus(splitStatus(s, 'Virtual'))).toBe(s)
      expect(joinStatus(splitStatus(s, 'Cancellation'))).toBe(s)
    }
  })
})

describe('trigger', () => {
  it('keeps a split the writer set, and derives status from it', async () => {
    const { pg } = await createTestDb([], { dropStatus: false })
    const id = await oneTime(pg, 'Alternate Room')
    await write(pg, 'one_time_room_bookings', id, { is_virtual: true })
    expect(await row(pg, 'one_time_room_bookings', id)).toEqual({
      status: 'Virtual', meeting_status: 'Alternate Room', is_virtual: true, ops_status: 'Reserved',
    })
  })

  it('still derives the split for a writer that sets only status', async () => {
    const { pg } = await createTestDb([], { dropStatus: false })
    const id = await oneTime(pg, 'Reserved')
    await pg.query(`update public.one_time_room_bookings set status = 'Waitlisted' where id = $1`, [id])
    expect(await row(pg, 'one_time_room_bookings', id)).toEqual({
      status: 'Waitlisted', meeting_status: 'Scheduled', is_virtual: false, ops_status: 'Waitlisted',
    })
  })

  it('keeps a split named on insert', async () => {
    const { pg } = await createTestDb([], { dropStatus: false })
    const { rows: [r] } = await pg.query<{ id: string }>(
      `insert into public.one_time_room_bookings (booking_id, room_name, booking_date, start_time, end_time, status, meeting_status, ops_status)
       values ($1, 'Curry 318', '2026-12-01', '18:00', '19:00', 'Reserved', 'Tentative', 'Tentative') returning id`,
      [await newBooking(pg)]
    )
    expect((await row(pg, 'one_time_room_bookings', r.id)).status).toBe('Tentative')
  })

  it("joins a week's override with what it inherits", async () => {
    const { pg } = await createTestDb([], { dropStatus: false })
    const { series, week } = await weeklyWithWeek(pg, 'Alternate Time')
    await write(pg, 'weekly_room_occurrences', week, filedColumns('Virtual'))
    expect(await row(pg, 'weekly_room_occurrences', week)).toEqual({
      status: 'Pending Cancellation', meeting_status: null, is_virtual: true, ops_status: 'Pending Cancellation',
    })
    // Clearing every override goes back to inheriting status too.
    await write(pg, 'weekly_room_occurrences', week, { is_virtual: null, ops_status: null })
    expect((await row(pg, 'weekly_room_occurrences', week)).status).toBeNull()
    expect((await row(pg, 'weekly_room_bookings', series)).status).toBe('Alternate Time')
  })
})

describe('the cancellation lifecycle', () => {
  it('cancellation: filed, then settled', async () => {
    const { pg } = await createTestDb([], { dropStatus: false })
    const id = await oneTime(pg, 'Reserved')
    await write(pg, 'one_time_room_bookings', id, filedColumns('Cancellation'))
    expect(await row(pg, 'one_time_room_bookings', id)).toEqual({
      status: 'Pending Cancellation', meeting_status: 'Cancelled', is_virtual: false, ops_status: 'Pending Cancellation',
    })
    await write(pg, 'one_time_room_bookings', id, settledColumns('Cancelled'))
    expect(await row(pg, 'one_time_room_bookings', id)).toEqual({
      status: 'Cancelled', meeting_status: 'Cancelled', is_virtual: false, ops_status: 'Cancelled',
    })
  })

  it('virtual from an Alternate Room keeps the Alternate Room through settling', async () => {
    const { pg } = await createTestDb([], { dropStatus: false })
    const id = await oneTime(pg, 'Alternate Room')
    await write(pg, 'one_time_room_bookings', id, filedColumns('Virtual'))
    await write(pg, 'one_time_room_bookings', id, settledColumns('Virtual'))
    expect(await row(pg, 'one_time_room_bookings', id)).toEqual({
      status: 'Virtual', meeting_status: 'Alternate Room', is_virtual: true, ops_status: 'Cancelled',
    })
  })

  it('dismissing puts back what filing moved', async () => {
    const { pg } = await createTestDb([], { dropStatus: false })
    const id = await oneTime(pg, 'Alternate Time')
    const before = previousOf(await row(pg, 'one_time_room_bookings', id))
    await write(pg, 'one_time_room_bookings', id, filedColumns('Cancellation'))
    await write(pg, 'one_time_room_bookings', id, restoredColumns('Cancellation', before)!)
    expect(await row(pg, 'one_time_room_bookings', id)).toEqual({
      status: 'Alternate Time', meeting_status: 'Alternate Time', is_virtual: false, ops_status: 'Reserved',
    })
  })

  it('dismissing a week goes back to inheriting the series', async () => {
    const { pg } = await createTestDb([], { dropStatus: false })
    const { series, week } = await weeklyWithWeek(pg, 'Reserved')
    const seriesSplit = await row(pg, 'weekly_room_bookings', series)
    const before = previousOf(seriesSplit) // a week with no overrides resolves to its series
    await write(pg, 'weekly_room_occurrences', week, filedColumns('Virtual'))
    await write(pg, 'weekly_room_occurrences', week, restoredColumns('Virtual', before, seriesSplit)!)
    expect(await row(pg, 'weekly_room_occurrences', week)).toEqual({
      status: null, meeting_status: null, is_virtual: null, ops_status: null,
    })
  })
})

describe('restoredColumns', () => {
  const known: PreviousSplit = { previous_meeting_status: 'Scheduled', previous_is_virtual: false, previous_ops_status: 'Reserved' }

  it('restores only what the request moved', () => {
    expect(restoredColumns('Cancellation', known)).toEqual({ meeting_status: 'Scheduled', ops_status: 'Reserved' })
    expect(restoredColumns('Virtual', known)).toEqual({ is_virtual: false, ops_status: 'Reserved' })
  })

  it('declines when the request did not record what it moved', () => {
    expect(restoredColumns('Cancellation', { ...known, previous_ops_status: null })).toBeNull()
    expect(restoredColumns('Cancellation', { ...known, previous_meeting_status: null })).toBeNull()
    expect(restoredColumns('Virtual', { ...known, previous_is_virtual: null })).toBeNull()
    // A series request over sessions that disagreed on the meeting.
    const mixed = sharedSplit([
      { meeting_status: 'Scheduled', is_virtual: false, ops_status: 'Reserved' },
      { meeting_status: 'Alternate Room', is_virtual: false, ops_status: 'Reserved' },
    ])
    expect(restoredColumns('Cancellation', mixed)).toBeNull()
    expect(restoredColumns('Virtual', mixed)).toEqual({ is_virtual: false, ops_status: 'Reserved' })
  })
})
