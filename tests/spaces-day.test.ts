import { describe, expect, it } from 'vitest'
import { clipToDay, earliestStart, freeSpaceIds, layoutSpacesDay, minuteToIso, slotAt } from '@/lib/spaces-day'

const D = '2026-12-08'
const spaces = [
  { id: 'a', name: 'Conference Room', capacity: 12 },
  { id: 'b', name: 'Lounge', capacity: 20 },
]
const bk = (id: string, space: string, s: string, e: string) => ({
  id, space_id: space, creator_id: 'u', title: id, start_time: `${D}T${s}:00.000Z`, end_time: `${D}T${e}:00.000Z`,
})

describe('layoutSpacesDay', () => {
  it('puts each booking in its space, and a spaceless blackout in all of them', () => {
    const rows = layoutSpacesDay(D, spaces, [bk('x', 'a', '14:00', '15:30'), bk('y', 'b', '09:00', '10:00')], [
      { id: 'bl', space_id: null, start_time: `${D}T18:00:00.000Z`, end_time: `${D}T20:00:00.000Z` },
    ])
    expect(rows[0].bookings.map(b => [b.booking.id, b.start, b.end])).toEqual([['x', 840, 930]])
    expect(rows[1].bookings.map(b => b.booking.id)).toEqual(['y'])
    expect(rows.every(r => r.blackouts.length === 1)).toBe(true)
  })

  it('clips a span that runs past midnight, and drops one on another day', () => {
    expect(clipToDay(D, `${D}T23:00:00.000Z`, '2026-12-09T01:00:00.000Z')).toEqual({ start: 1380, end: 1440 })
    expect(clipToDay(D, '2026-12-09T09:00:00.000Z', '2026-12-09T10:00:00.000Z')).toBeNull()
  })
})

describe('slotAt', () => {
  const rows = layoutSpacesDay(D, spaces, [bk('x', 'a', '14:00', '15:00')], [])

  it('asks for an hour, cut short by the next booking', () => {
    expect(slotAt(rows[0], 12 * 60, 420)).toEqual({ start: 720, end: 780 })
    expect(slotAt(rows[0], 13 * 60 + 30, 420)).toEqual({ start: 810, end: 840 })
  })

  it('refuses a busy minute, and one before the earliest start', () => {
    expect(slotAt(rows[0], 14 * 60 + 15, 420)).toBeNull()
    expect(slotAt(rows[0], 6 * 60, 420)).toBeNull()
  })

  it('lists the spaces free for a span', () => {
    expect(freeSpaceIds(rows, { start: 840, end: 900 })).toEqual(['b'])
    expect(freeSpaceIds(rows, { start: 900, end: 960 })).toEqual(['a', 'b'])
  })
})

describe('earliestStart', () => {
  it('is 7am, or the notice cutoff rounded up to 15 minutes', () => {
    expect(earliestStart(D, '2026-12-07T10:00:00.000Z')).toBe(420)
    expect(earliestStart(D, `${D}T13:05:00.000Z`)).toBe(13 * 60 + 15)
    expect(earliestStart(D, '2026-12-09T10:00:00.000Z')).toBe(1440)
  })

  it('round-trips minutes to the wall-clock ISO', () => {
    expect(minuteToIso(D, 13 * 60 + 15)).toBe(`${D}T13:15:00.000Z`)
  })
})
