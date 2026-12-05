import { describe, expect, it } from 'vitest'
import { buildMeetingIcs } from '@/lib/meeting-ics'
import {
  MEMBER_FILTERS,
  addDays,
  flattenMyRooms,
  relativeDay,
  type MyRoomsResponse,
} from '@/app/(dashboard)/meetings/shared'
import { MEMBER_STATUSES } from '@/lib/booking-status'

/** /meetings (issue #306): the helpers behind the single list. */

function oneTime(dates: string[]): MyRoomsResponse {
  return {
    oneTimeBookings: [{
      id: 'b1', body_id: 'body', scope: 'body', division: null,
      bodies: { name: 'Finance' }, booking_bodies: [], canManage: false, purpose: 'Weekly sync',
      one_time_room_bookings: dates.map((d, i) => ({
        id: `o${i}`, room_name: 'Curry 318', booking_date: d, start_time: '18:00:00', end_time: '19:00:00',
        meeting_time: '', meeting_status: 'Scheduled', ops_status: 'Reserved', reservation_code: '',
      })) as unknown as Record<string, string>[],
    }],
    weeklyBookings: [],
    tablingBookings: [],
    senateTypePreferences: {},
  } as unknown as MyRoomsResponse
}

describe('flattenMyRooms', () => {
  const data = oneTime(['2026-11-20', '2026-12-01', '2026-12-05', '2026-12-09'])

  it('drops the past by default, as the Slack cancel flow expects', () => {
    expect(flattenMyRooms(data, '2026-12-05').map(b => b.date)).toEqual(['2026-12-05', '2026-12-09'])
  })

  it('keeps rows back to pastSince for the Past section', () => {
    expect(flattenMyRooms(data, '2026-12-05', { pastSince: addDays('2026-12-05', -14) }).map(b => b.date))
      .toEqual(['2026-12-01', '2026-12-05', '2026-12-09'])
  })
})

describe('day helpers', () => {
  it('adds days across a month and a DST change', () => {
    expect(addDays('2026-11-30', 1)).toBe('2026-12-01')
    expect(addDays('2026-11-01', -1)).toBe('2026-10-31')
  })

  it('names today, tomorrow and yesterday only', () => {
    expect(relativeDay('2026-12-05', '2026-12-05')).toBe('Today')
    expect(relativeDay('2026-12-06', '2026-12-05')).toBe('Tomorrow')
    expect(relativeDay('2026-12-04', '2026-12-05')).toBe('Yesterday')
    expect(relativeDay('2026-12-08', '2026-12-05')).toBeNull()
  })
})

describe('MEMBER_FILTERS', () => {
  it('lets All through and files no status under two other choices', () => {
    for (const s of MEMBER_STATUSES) {
      expect(MEMBER_FILTERS.All()).toBe(true)
      const hits = (['Changed', 'Not confirmed', 'Cancelled'] as const).filter(f => MEMBER_FILTERS[f](s))
      expect(hits.length).toBeLessThanOrEqual(1)
    }
  })
})

describe('buildMeetingIcs', () => {
  const ics = buildMeetingIcs({
    id: 'occ-1', title: 'Budget, round 2', location: 'Curry 318',
    date: '2026-12-09', startTime: '23:00:00', endTime: '00:30:00',
  }, new Date(Date.UTC(2026, 11, 5, 12)))

  it('publishes one event in Boston time with a stable UID', () => {
    expect(ics).toContain('METHOD:PUBLISH')
    expect(ics).toContain('BEGIN:VTIMEZONE')
    expect(ics).toContain('UID:meeting-occ-1@chambers')
    expect(ics).toContain('DTSTART;TZID=America/New_York:20261209T230000')
    expect(ics).toContain('SUMMARY:Budget\\, round 2')
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1)
  })

  it('ends the next day when it runs past midnight', () => {
    expect(ics).toContain('DTEND;TZID=America/New_York:20261210T003000')
  })
})
