/**
 * Reading a time someone typed into the time field (issue #307): "5", "530p",
 * "5:30 pm", "17:30" and "noon" all mean what they look like. Returns 'HH:MM'
 * in 24-hour time, or null when it can't tell.
 *
 * A bare hour from 1 to 6 with no AM/PM reads as PM: almost nothing booked
 * through Chambers starts at 3 in the morning, and "3" for a 3 PM meeting is
 * what people type.
 */
export function parseTimeInput(raw: string): string | null {
  const s = raw.trim().toLowerCase().replace(/\./g, '')
  if (!s) return null
  if (s === 'noon') return '12:00'
  if (s === 'midnight') return '00:00'

  const m = /^(\d{1,2})(?::?(\d{2}))?\s*(a|am|p|pm)?$/.exec(s)
  if (!m) return null
  let hour = Number(m[1])
  const minute = m[2] ? Number(m[2]) : 0
  const period = m[3]?.[0] as 'a' | 'p' | undefined
  if (minute > 59) return null

  if (period) {
    if (hour < 1 || hour > 12) return null
    if (period === 'a') hour = hour === 12 ? 0 : hour
    else hour = hour === 12 ? 12 : hour + 12
  } else {
    if (hour > 23) return null
    if (hour >= 1 && hour <= 6 && !m[1].startsWith('0')) hour += 12
  }
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

/** '17:30' -> '5:30 PM'. */
export function formatTime12(value: string): string {
  const [h, m] = value.split(':').map(Number)
  if (Number.isNaN(h) || Number.isNaN(m)) return ''
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`
}

/** Every time of day at `interval` minutes, as 'HH:MM'. */
export function timeOptions(interval: number): string[] {
  const out: string[] = []
  for (let t = 0; t < 24 * 60; t += interval) {
    out.push(`${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`)
  }
  return out
}
