'use client'

import { useEffect, useMemo, useState } from 'react'
import { Skeleton } from '@/app/_components/skeleton'
import { NOTICE_BUCKETS, formatNotice, type BodyStats } from '@/lib/cancellation-stats'

interface StatsResponse {
  semesters: { id: string; name: string; isActive: boolean }[]
  semesterId: string | null
  overall: BodyStats | null
  bodies: BodyStats[]
}

/*
  One blue, light to dark, for how much notice a cancellation came with: the
  least notice is the brightest, since late cancellations are the ones that
  matter. Validated as an ordinal ramp against the surface it sits on
  (bg-surface, #0f2a4a); on bg-card the dark end falls below 2:1.
*/
const NOTICE_COLORS = ['#e8f2fe', '#9dc8f7', '#519ced', '#2370cd', '#1757ac']

type SortKey = 'body' | 'meetings' | 'cancelled' | 'rate' | 'virtual' | 'requests' | 'medianNoticeHours' | 'under24' | 'under48'

const pct = (n: number | null) => (n === null ? '—' : `${Math.round(n * 100)}%`)

/** A 100% bar of how far ahead a set of cancellations came, with a tooltip per segment. */
function NoticeBar({ buckets, tall = false }: { buckets: number[]; tall?: boolean }) {
  const total = buckets.reduce((a, b) => a + b, 0)
  if (total === 0) return <span className="text-fg-3 text-xs">—</span>
  return (
    <div className={`flex gap-[2px] w-full ${tall ? 'h-5' : 'h-3'} rounded overflow-hidden`} role="img"
      aria-label={NOTICE_BUCKETS.map((b, i) => `${b.label}: ${buckets[i]}`).join(', ')}>
      {buckets.map((n, i) => n > 0 && (
        <span
          key={NOTICE_BUCKETS[i].key}
          title={`${NOTICE_BUCKETS[i].label}: ${n} of ${total}`}
          className="h-full first:rounded-l last:rounded-r"
          style={{ width: `${(n / total) * 100}%`, background: NOTICE_COLORS[i] }}
        />
      ))}
    </div>
  )
}

function Figure({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div className="rounded-xl border border-line bg-card px-4 py-3 min-w-0">
      <p className="text-xs text-fg-3">{label}</p>
      <p className="text-2xl font-semibold text-fg tabular-nums leading-tight mt-0.5">{value}</p>
      {detail && <p className="text-xs text-fg-2 mt-0.5 truncate">{detail}</p>}
    </div>
  )
}

const COLUMNS: { key: SortKey; label: string; title: string }[] = [
  { key: 'body', label: 'Body', title: 'Divisional bookings count toward their division.' },
  { key: 'meetings', label: 'Meetings', title: 'Room meetings on record this semester.' },
  { key: 'cancelled', label: 'Cancelled', title: 'Meetings now Cancelled, however they got there.' },
  { key: 'rate', label: 'Rate', title: 'Cancelled meetings as a share of all of them.' },
  { key: 'virtual', label: 'Online', title: 'Meetings moved online instead.' },
  { key: 'requests', label: 'Requests', title: 'Cancellation requests filed, not counting dismissed ones.' },
  { key: 'medianNoticeHours', label: 'Median Notice', title: 'From filing a request to the meeting’s start.' },
  { key: 'under24', label: '< 24 h', title: 'Requests filed less than 24 hours before the meeting.' },
  { key: 'under48', label: '< 48 h', title: 'Requests filed less than 48 hours before the meeting.' },
]

/**
 * Cancellation statistics for one semester, by body: how often each cancels
 * and how much notice it gives. The figures are worked out in
 * lib/cancellation-stats.ts; this only lays them out.
 */
export default function CancellationStats() {
  const [semester, setSemester] = useState<string | null>(null)
  const [data, setData] = useState<StatsResponse | null>(null)
  const [error, setError] = useState(false)
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'cancelled', desc: true })

  useEffect(() => {
    let cancelled = false
    fetch(`/api/administrator/cancellations/stats${semester ? `?semester=${semester}` : ''}`)
      .then(res => (res.ok ? res.json() : Promise.reject()))
      .then((d: StatsResponse) => { if (!cancelled) { setData(d); setError(false) } })
      .catch(() => { if (!cancelled) setError(true) })
    return () => { cancelled = true }
  }, [semester])

  const bodies = useMemo(() => {
    if (!data) return []
    const { key, desc } = sort
    const value = (b: BodyStats) => b[key]
    return [...data.bodies].sort((a, b) => {
      const av = value(a), bv = value(b)
      // Empty values sink, whichever way the column is sorted.
      if (av === null || bv === null) return av === bv ? 0 : av === null ? 1 : -1
      const c = typeof av === 'string' ? av.localeCompare(bv as string) : (av as number) - (bv as number)
      return (desc ? -c : c) || a.body.localeCompare(b.body)
    })
  }, [data, sort])

  if (error) return <p className="text-sm text-fg-2">Could not load the statistics.</p>
  if (!data) return (
    <div className="space-y-4 animate-pulse">
      <Skeleton className="h-10 w-56" />
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">{[0, 1, 2, 3, 4].map(i => <Skeleton key={i} className="h-20" />)}</div>
      <Skeleton className="h-64 w-full" />
    </div>
  )
  if (!data.overall) return <p className="text-sm text-fg-3">No semesters yet.</p>

  const o = data.overall
  const loading = semester !== null && data.semesterId !== semester

  return (
    <div className={`space-y-5 ${loading ? 'opacity-60 transition-opacity' : ''}`}>
      <select
        value={data.semesterId ?? ''}
        onChange={e => setSemester(e.target.value)}
        aria-label="Semester"
        className="h-10 rounded-lg border border-line bg-field px-3 text-sm text-fg focus:outline-none focus:ring-2 focus:ring-focus"
      >
        {data.semesters.map(s => (
          <option key={s.id} value={s.id}>{s.name}{s.isActive ? ' (Current)' : ''}</option>
        ))}
      </select>

      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <Figure label="Meetings" value={String(o.meetings)} />
        <Figure label="Cancelled" value={String(o.cancelled)} detail={`${pct(o.rate)} of meetings`} />
        <Figure label="Moved Online" value={String(o.virtual)} />
        <Figure label="Median Notice" value={formatNotice(o.medianNoticeHours)} detail={`over ${o.measured} request${o.measured === 1 ? '' : 's'}`} />
        <Figure label="Under 24 Hours" value={String(o.under24)} detail={o.measured ? `${pct(o.under24 / o.measured)} of requests` : undefined} />
      </div>

      <section className="rounded-xl border border-line bg-surface p-4 space-y-3">
        <h4 className="text-sm font-semibold text-fg">Notice Given</h4>
        <NoticeBar buckets={o.buckets} tall />
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-fg-2">
          {NOTICE_BUCKETS.map((b, i) => (
            <li key={b.key} className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-sm" style={{ background: NOTICE_COLORS[i] }} />
              {b.label}
              <span className="text-fg tabular-nums">{o.buckets[i]}</span>
            </li>
          ))}
        </ul>
      </section>

      {bodies.length === 0 ? (
        <p className="text-sm text-fg-3">No meetings this semester.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-line bg-surface">
          <table className="w-full min-w-[900px] text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs text-fg-3">
                {COLUMNS.map(c => (
                  <th key={c.key} className={`px-3 py-2.5 font-medium whitespace-nowrap ${c.key === 'body' ? 'sticky left-0 z-10 bg-surface' : 'text-right'}`} title={c.title}
                    aria-sort={sort.key === c.key ? (sort.desc ? 'descending' : 'ascending') : 'none'}>
                    <button
                      type="button"
                      onClick={() => setSort(s => ({ key: c.key, desc: s.key === c.key ? !s.desc : c.key !== 'body' && c.key !== 'medianNoticeHours' }))}
                      className="hover:text-fg"
                    >
                      {c.label}{sort.key === c.key ? (sort.desc ? ' ↓' : ' ↑') : ''}
                    </button>
                  </th>
                ))}
                <th className="px-3 py-2.5 font-medium w-48" title="How far ahead each request came, by the scale above.">Notice</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/60">
              {bodies.map(b => (
                <tr key={b.body}>
                  {/* Pinned, so a phone scrolling the figures still sees whose they are. */}
                  <td className="px-3 py-2 text-fg font-medium sticky left-0 z-10 bg-surface max-w-[11rem] sm:max-w-none">{b.body}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-fg-2">{b.meetings}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-fg">{b.cancelled}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-fg-2">{pct(b.rate)}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-fg-2">{b.virtual}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-fg-2">{b.requests}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-fg">{formatNotice(b.medianNoticeHours)}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-fg-2">{b.measured ? b.under24 : '—'}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-fg-2">{b.measured ? b.under48 : '—'}</td>
                  <td className="px-3 py-2"><NoticeBar buckets={b.buckets} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
