import { describe, expect, it } from 'vitest'
import { filedColumns, restoredColumns, settledColumns, sharedSplit } from '@/lib/cancellation-split'
import type { SplitColumns } from '@/lib/booking-status'
import { createTestDb, migration, type TestDb } from './helpers/db'

/**
 * db/neon/0027_drop_booking_status.sql (epic #279): the four reservation tables
 * lose `status`, and with it the trigger and functions that kept it in step.
 * What a row says lives in its split alone.
 */

type Pg = TestDb['pg']
const TABLES = ['one_time_room_bookings', 'weekly_room_bookings', 'weekly_room_occurrences', 'tabling_sessions']

async function newBooking(pg: Pg): Promise<string> {
  const { rows: [body] } = await pg.query<{ id: string }>(
    `insert into public.bodies (name, division) values ('B ' || gen_random_uuid(), 'Senate') returning id`
  )
  const { rows: [b] } = await pg.query<{ id: string }>(
    `insert into public.bookings (body_id, type, purpose) values ($1, 'One-Time Room', 'Meeting') returning id`,
    [body.id]
  )
  return b.id
}

async function split(pg: Pg, id: string): Promise<SplitColumns> {
  const { rows: [r] } = await pg.query<SplitColumns>(
    'select meeting_status, is_virtual, ops_status from public.one_time_room_bookings where id = $1', [id]
  )
  return r
}

async function write(pg: Pg, id: string, cols: Partial<SplitColumns>) {
  const keys = Object.keys(cols)
  await pg.query(
    `update public.one_time_room_bookings set ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')} where id = $1`,
    [id, ...keys.map(k => cols[k as keyof SplitColumns])]
  )
}

describe('0027', () => {
  it('drops status, its trigger and the functions that mapped it', async () => {
    const { pg } = await createTestDb()
    const { rows: cols } = await pg.query<{ table_name: string }>(
      `select table_name from information_schema.columns
       where table_schema = 'public' and column_name = 'status' and table_name = any($1)`, [TABLES]
    )
    expect(cols).toEqual([])
    const { rows: triggers } = await pg.query(`select tgname from pg_trigger where tgname = 'status_split'`)
    expect(triggers).toEqual([])
    const { rows: fns } = await pg.query<{ proname: string }>(
      `select proname from pg_proc where pronamespace = 'public'::regnamespace and proname like 'status\\_%'`
    )
    expect(fns).toEqual([])
  })

  it('keeps every split it finds', async () => {
    const { pg } = await createTestDb([], { dropStatus: false })
    const { rows: [r] } = await pg.query<{ id: string }>(
      `insert into public.one_time_room_bookings (booking_id, room_name, booking_date, start_time, end_time, status)
       values ($1, 'Curry 318', '2026-12-01', '18:00', '19:00', 'Virtual') returning id`,
      [await newBooking(pg)]
    )
    const before = await split(pg, r.id)
    await pg.exec(migration('0027_drop_booking_status.sql'))
    expect(await split(pg, r.id)).toEqual(before)
    expect(before).toEqual({ meeting_status: 'Scheduled', is_virtual: true, ops_status: 'Cancelled' })
  })

  it('gives a new row a Scheduled meeting in a Reserved room', async () => {
    const { pg } = await createTestDb()
    const { rows: [r] } = await pg.query<{ id: string }>(
      `insert into public.one_time_room_bookings (booking_id, room_name, booking_date, start_time, end_time)
       values ($1, 'Curry 318', '2026-12-01', '18:00', '19:00') returning id`,
      [await newBooking(pg)]
    )
    expect(await split(pg, r.id)).toEqual({ meeting_status: 'Scheduled', is_virtual: false, ops_status: 'Reserved' })
  })

  it('runs the cancellation lifecycle on the split alone', async () => {
    const { pg } = await createTestDb()
    const { rows: [r] } = await pg.query<{ id: string }>(
      `insert into public.one_time_room_bookings (booking_id, room_name, booking_date, start_time, end_time, meeting_status)
       values ($1, 'Curry 318', '2026-12-01', '18:00', '19:00', 'Alternate Room') returning id`,
      [await newBooking(pg)]
    )
    const before = sharedSplit([await split(pg, r.id)])
    await write(pg, r.id, filedColumns('Virtual'))
    expect(await split(pg, r.id)).toEqual({ meeting_status: 'Alternate Room', is_virtual: true, ops_status: 'Pending Cancellation' })
    await write(pg, r.id, restoredColumns('Virtual', before)!)
    expect(await split(pg, r.id)).toEqual({ meeting_status: 'Alternate Room', is_virtual: false, ops_status: 'Reserved' })
    await write(pg, r.id, filedColumns('Cancellation'))
    await write(pg, r.id, settledColumns('Cancelled'))
    expect(await split(pg, r.id)).toEqual({ meeting_status: 'Cancelled', is_virtual: false, ops_status: 'Cancelled' })
  })

  it('still refuses a room status the split does not have', async () => {
    const { pg } = await createTestDb()
    await expect(pg.query(
      `insert into public.one_time_room_bookings (booking_id, room_name, booking_date, start_time, end_time, ops_status)
       values ($1, 'Curry 318', '2026-12-01', '18:00', '19:00', 'Virtual')`,
      [await newBooking(pg)]
    )).rejects.toThrow(/ops_status_check/)
  })
})
