import { describe, expect, it } from 'vitest'
import { readSplit, readSplits, statusOfSplit } from '@/lib/status-split-input'
import { MEETING_STATUSES, OPS_STATUSES, type SplitColumns } from '@/lib/booking-status'
import { createTestDb } from './helpers/db'

/**
 * lib/status-split-input.ts (issue #282): what the admin booking routes accept
 * for a reservation's meeting and room status.
 */

describe('readSplit', () => {
  it('takes the three columns as sent', () => {
    expect(readSplit({ meeting_status: 'Alternate Room', is_virtual: true, ops_status: 'Reserved' }))
      .toEqual({ ok: true, split: { meeting_status: 'Alternate Room', is_virtual: true, ops_status: 'Reserved' } })
  })

  it('splits a status from a tab opened before the change', () => {
    expect(readSplit({ status: 'Virtual' }))
      .toEqual({ ok: true, split: { meeting_status: 'Scheduled', is_virtual: true, ops_status: 'Cancelled' } })
    expect(readSplit({ status: 'Waitlisted' }, { override: true }))
      .toEqual({ ok: true, split: { meeting_status: 'Scheduled', is_virtual: false, ops_status: 'Waitlisted' } })
  })

  it('prefers the columns when a row carries both', () => {
    const r = readSplit({ status: 'Reserved', meeting_status: 'Cancelled', is_virtual: false, ops_status: 'Pending Cancellation' })
    expect(r.ok && r.split.ops_status).toBe('Pending Cancellation')
  })

  it('refuses what the CHECK constraints would', () => {
    expect(readSplit({ meeting_status: 'Virtual', ops_status: 'Reserved' }).ok).toBe(false)
    expect(readSplit({ meeting_status: 'Scheduled', ops_status: 'Released' }).ok).toBe(false)
    expect(readSplit({ meeting_status: 'Scheduled', is_virtual: 'yes', ops_status: 'Reserved' }).ok).toBe(false)
    expect(readSplit({ status: 'Released' }).ok).toBe(false)
  })

  it('needs a room status on a series or session, not on a week', () => {
    expect(readSplit({ meeting_status: 'Scheduled', is_virtual: false, ops_status: null }).ok).toBe(false)
    expect(readSplit({ meeting_status: null, is_virtual: null, ops_status: null }, { override: true }))
      .toEqual({ ok: true, split: { meeting_status: null, is_virtual: null, ops_status: null } })
    expect(readSplit({}, { override: true }))
      .toEqual({ ok: true, split: { meeting_status: null, is_virtual: null, ops_status: null } })
  })

  it('stops at the first bad session', () => {
    const r = readSplits([{ status: 'Reserved' }, { ops_status: 'Nope' }])
    expect(r.ok).toBe(false)
  })
})

describe('statusOfSplit', () => {
  it('names a base row by its own split', () => {
    expect(statusOfSplit({ meeting_status: 'Alternate Time', is_virtual: true, ops_status: 'Reserved' })).toBe('Virtual')
  })

  it("agrees with the database on what a week shows, for every override against a series", async () => {
    const { pg } = await createTestDb([], { dropStatus: false })
    const { rows: [body] } = await pg.query<{ id: string }>(
      `insert into public.bodies (name, division) values ('B', 'Senate') returning id`
    )
    const { rows: [b] } = await pg.query<{ id: string }>(
      `insert into public.bookings (body_id, type, purpose) values ($1, 'Weekly Room', 'M') returning id`, [body.id]
    )
    const series: SplitColumns = { meeting_status: 'Alternate Room', is_virtual: false, ops_status: 'Reserved' }
    const { rows: [w] } = await pg.query<{ id: string }>(
      `insert into public.weekly_room_bookings (booking_id, room_name, start_date, end_date, start_time, end_time, meeting_status, is_virtual, ops_status)
       values ($1, 'R', '2026-09-01', '2026-12-15', '18:00', '19:00', $2, $3, $4) returning id`,
      [b.id, series.meeting_status, series.is_virtual, series.ops_status]
    )
    const { rows: [o] } = await pg.query<{ id: string }>(
      `insert into public.weekly_room_occurrences (weekly_booking_id, occurrence_date) values ($1, '2026-10-06') returning id`, [w.id]
    )
    for (const m of [null, ...MEETING_STATUSES]) {
      for (const v of [null, true, false]) {
        for (const ops of [null, ...OPS_STATUSES]) {
          const week: SplitColumns = { meeting_status: m, is_virtual: v, ops_status: ops }
          await pg.query(
            `update public.weekly_room_occurrences set meeting_status = $2, is_virtual = $3, ops_status = $4 where id = $1`,
            [o.id, m, v, ops]
          )
          const { rows: [r] } = await pg.query<{ status: string | null }>(
            'select status from public.weekly_room_occurrences where id = $1', [o.id]
          )
          expect(r.status, JSON.stringify(week)).toBe(statusOfSplit(week, series))
        }
      }
    }
  })
})
