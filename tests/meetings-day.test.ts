import { describe, expect, it } from 'vitest'
import { busyWindow, dayWindow, layoutDay, type DayMeeting } from '@/lib/meetings-day'

const m = (id: string, room: string | null, time: string, over: Partial<DayMeeting> = {}): DayMeeting => ({
  id, title: id, bodyName: id, room, meetingTime: time, endTime: '23:00', status: 'Reserved', mine: false, ...over,
})

describe('layoutDay', () => {
  it('lists Virtual and roomless meetings apart', () => {
    const { rows, online } = layoutDay([], [m('v', 'Virtual', '18:00'), m('n', null, '19:00'), m('r', 'Curry 318', '18:00')])
    expect(rows.map(r => r.room)).toEqual(['Curry 318'])
    expect(online.map(x => x.id)).toEqual(['v', 'n'])
  })

  it('puts rooms with my meetings first, then the rest by start', () => {
    const { rows } = layoutDay(
      [m('fin', 'Curry 318', '18:00', { mine: true })],
      [m('a', 'Ryder 155', '17:00'), m('b', 'Shillman 220', '19:00'), m('c', 'curry 318 ', '20:00')],
    )
    expect(rows.map(r => r.room)).toEqual(['Curry 318', 'Ryder 155', 'Shillman 220'])
    expect(rows[0].meetings.map(x => x.id)).toEqual(['fin', 'c'])
  })

  it('keeps my copy of a meeting that is in both lists', () => {
    const { rows } = layoutDay([m('x', 'Curry 318', '18:00', { mine: true })], [m('x', 'Curry 318', '18:00')])
    expect(rows).toHaveLength(1)
    expect(rows[0].meetings).toEqual([expect.objectContaining({ id: 'x', mine: true })])
  })

  it('lists virtual and roomless meetings apart', () => {
    const { rows, online } = layoutDay([m('v', 'Curry 318', '18:00', { mine: true, status: 'Virtual' })], [m('n', null, '17:00')])
    expect(rows).toHaveLength(0)
    expect(online.map(x => x.id)).toEqual(['v', 'n'])
  })
})

describe('dayWindow', () => {
  it('spans the meetings with an hour either side', () => {
    expect(dayWindow([m('a', 'R', '17:30', { endTime: '19:00' }), m('b', 'R', '20:00', { endTime: '21:15' })]))
      .toEqual({ start: 16 * 60, end: 23 * 60 })
  })

  it('is at least six hours, and stays within the day', () => {
    expect(dayWindow([m('a', 'R', '18:00', { endTime: '19:00' })])).toEqual({ start: 17 * 60, end: 23 * 60 })
    expect(dayWindow([m('a', 'R', '22:00', { endTime: '23:30' })])).toEqual({ start: 18 * 60, end: 24 * 60 })
    expect(dayWindow([m('a', 'R', '00:30', { endTime: '01:00' })])).toEqual({ start: 0, end: 6 * 60 })
  })

  it('shows the evening on an empty day', () => {
    expect(dayWindow([])).toEqual({ start: 17 * 60, end: 23 * 60 })
  })
})

describe('busyWindow', () => {
  const evening = ['17:30', '18:00', '18:00', '18:30', '19:00', '19:00', '19:30', '20:00', '20:15']
    .map((t, i) => m(`e${i}`, 'R', t, { endTime: `${Number(t.slice(0, 2)) + 1}${t.slice(2)}` }))

  it('fits the evening when one meeting is at lunchtime', () => {
    const all = [m('lunch', 'R', '12:00', { endTime: '13:00' }), ...evening]
    const whole = dayWindow(all)
    expect(whole).toEqual({ start: 11 * 60, end: 23 * 60 })
    expect(busyWindow(all, whole)).toEqual({ start: 17 * 60, end: 23 * 60 })
  })

  it('is null when the busy part is the whole window', () => {
    expect(busyWindow(evening, dayWindow(evening))).toBeNull()
    expect(busyWindow(evening.slice(0, 2), dayWindow(evening))).toBeNull()
  })
})
