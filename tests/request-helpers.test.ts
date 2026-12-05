import { describe, expect, it } from 'vitest'
import { leadTimeNote } from '@/lib/request-lead-time'
import { formatTime12, parseTimeInput, timeOptions } from '@/lib/time-input'

/** Request a Booking (issue #307): the lead-time line and the time field. */

describe('leadTimeNote', () => {
  const today = '2026-12-05'
  const at = (date: string, kind: 'room' | 'tabling' = 'room') => leadTimeNote(kind, date, today)

  it('says nothing until a date is picked', () => {
    expect(at('')).toBeNull()
  })

  it('reads the room policy against the date', () => {
    expect(at('2026-12-04')?.tone).toBe('warn')
    expect(at('2026-12-06')).toMatchObject({ tone: 'warn', text: expect.stringMatching(/^That's tomorrow\./) })
    expect(at('2026-12-10')).toEqual({ tone: 'caution', text: "That's 5 days away. Rooms aren't guaranteed under three weeks' notice, but Ops can often find one." })
    expect(at('2026-12-25')?.tone).toBe('caution')
    expect(at('2026-12-26')).toEqual({ tone: 'ok', text: "That's 21 days away. Three weeks or more, so you should get a room." })
  })

  it('reads the tabling policy against the date', () => {
    expect(at('2026-12-18', 'tabling')?.tone).toBe('warn')
    expect(at('2026-12-19', 'tabling')?.tone).toBe('caution')
    expect(at('2026-12-26', 'tabling')?.tone).toBe('ok')
  })

  it('counts calendar days across the DST change', () => {
    expect(leadTimeNote('room', '2026-11-02', '2026-10-31')?.text).toMatch(/^That's 2 days away\./)
  })
})

describe('parseTimeInput', () => {
  it.each([
    ['5:30 pm', '17:30'], ['530p', '17:30'], ['5:30PM', '17:30'], ['17:30', '17:30'],
    ['9am', '09:00'], ['12am', '00:00'], ['12 pm', '12:00'], ['noon', '12:00'],
    ['5', '17:00'], ['9', '09:00'], ['05:00', '05:00'], ['8:15 a.m.', '08:15'],
  ])('reads %s as %s', (raw, want) => {
    expect(parseTimeInput(raw)).toBe(want)
  })

  it.each(['', 'soon', '25:00', '13pm', '5:75'])('rejects %j', raw => {
    expect(parseTimeInput(raw)).toBeNull()
  })
})

describe('time options', () => {
  it('formats and steps', () => {
    expect(formatTime12('00:05')).toBe('12:05 AM')
    expect(formatTime12('12:00')).toBe('12:00 PM')
    expect(timeOptions(30)).toHaveLength(48)
    expect(timeOptions(15)[69]).toBe('17:15')
  })
})
