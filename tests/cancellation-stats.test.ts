import { describe, expect, it } from 'vitest'
import { bostonInstant, bucketOf, formatNotice, noticeHours, summarize, type StatMeeting, type StatRequest } from '@/lib/cancellation-stats'

const meet = (body: string, over: Partial<StatMeeting> = {}): StatMeeting => ({ body, date: '2026-10-01', cancelled: false, virtual: false, ...over })
const req = (body: string, noticeHours: number | null, over: Partial<StatRequest> = {}): StatRequest => ({ body, type: 'Cancellation', scope: 'occurrence', noticeHours, ...over })

describe('bostonInstant', () => {
  it('reads Boston wall clock in both daylight and standard time', () => {
    expect(new Date(bostonInstant('2026-07-01', '18:00:00')).toISOString()).toBe('2026-07-01T22:00:00.000Z')
    expect(new Date(bostonInstant('2026-12-01', '18:00')).toISOString()).toBe('2026-12-01T23:00:00.000Z')
  })

  it('measures notice from filing to the start', () => {
    expect(noticeHours('2026-12-01T11:00:00.000Z', '2026-12-01', '18:00')).toBe(12)
    expect(noticeHours('2026-12-02T00:00:00.000Z', '2026-12-01', '18:00')).toBe(-1)
  })
})

describe('summarize', () => {
  const meetings = [
    meet('Finance'), meet('Finance', { cancelled: true }), meet('Finance', { cancelled: true }), meet('Finance', { virtual: true }),
    meet('Wellness'), meet('Wellness'),
  ]
  const requests = [
    req('Finance', 5), req('Finance', 30), req('Finance', null, { scope: 'series' }),
    req('Finance', 400, { type: 'Virtual' }),
    req('Dining', 100),
  ]
  const { overall, bodies } = summarize(meetings, requests)

  it('gives each body its rate, counts and notice', () => {
    const fin = bodies.find(b => b.body === 'Finance')!
    expect(fin).toMatchObject({ meetings: 4, cancelled: 2, virtual: 1, rate: 0.5, requests: 4, measured: 3, medianNoticeHours: 30, under24: 1, under48: 2 })
    expect(fin.buckets).toEqual([1, 1, 0, 0, 1])
  })

  it('lists a body with requests but no meetings, with no rate', () => {
    expect(bodies.find(b => b.body === 'Dining')).toMatchObject({ meetings: 0, rate: null, measured: 1 })
  })

  it('orders by cancellations, and totals everyone', () => {
    expect(bodies.map(b => b.body)).toEqual(['Finance', 'Dining', 'Wellness'])
    expect(overall).toMatchObject({ meetings: 6, cancelled: 2, requests: 5, measured: 4 })
  })
})

describe('formatting', () => {
  it('buckets notice and prints a median', () => {
    expect([1, 24, 47, 100, 200, 500].map(bucketOf)).toEqual([0, 1, 1, 2, 3, 4])
    expect([null, -2, 5.4, 36, 300, 1000].map(formatNotice)).toEqual(['—', 'After start', '5 h', '1.5 d', '13 d', '6 wk'])
  })
})
