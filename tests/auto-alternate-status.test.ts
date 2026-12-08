import { describe, expect, it } from 'vitest'
import { alternateStatusFor, autoWeekMeetingStatus } from '@/lib/booking-status'

describe('alternateStatusFor', () => {
  it('names what moved', () => {
    expect(alternateStatusFor(false, false)).toBe('Scheduled')
    expect(alternateStatusFor(true, false)).toBe('Alternate Room')
    expect(alternateStatusFor(false, true)).toBe('Alternate Time')
    expect(alternateStatusFor(true, true)).toBe('Alternate Room and Time')
  })
})

describe('autoWeekMeetingStatus', () => {
  it('switches a scheduled week when its room or meeting time is overridden', () => {
    expect(autoWeekMeetingStatus(null, 'Scheduled', true, false)).toBe('Alternate Room')
    expect(autoWeekMeetingStatus(null, 'Scheduled', false, true)).toBe('Alternate Time')
    expect(autoWeekMeetingStatus('Alternate Room', 'Scheduled', true, true)).toBe('Alternate Room and Time')
  })

  it('goes back to following the series when both overrides are cleared', () => {
    expect(autoWeekMeetingStatus('Alternate Room', 'Scheduled', false, false)).toBeNull()
    expect(autoWeekMeetingStatus('Scheduled', 'Scheduled', false, false)).toBeNull()
  })

  it('stores null when the result is what the series already says', () => {
    expect(autoWeekMeetingStatus(null, 'Alternate Room', true, false)).toBeNull()
  })

  it('leaves cancelled and tentative weeks alone', () => {
    expect(autoWeekMeetingStatus('Cancelled', 'Scheduled', true, false)).toBe('Cancelled')
    expect(autoWeekMeetingStatus(null, 'Tentative', true, true)).toBeNull()
    expect(autoWeekMeetingStatus(null, null, true, false)).toBeNull()
  })
})
