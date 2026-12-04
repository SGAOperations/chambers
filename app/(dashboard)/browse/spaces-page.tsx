'use client'

import Link from 'next/link'
import { useMemo, useState } from 'react'
import { Skeleton } from '@/app/_components/skeleton'
import DateField from '@/app/_components/date-field'
import { useIdentity } from '../identity-context'
import SpaceTimeline, { type TimelineGroup } from './space-timeline'
import { canWriteAdmin } from '@/lib/admin-roles'
import { todayInAppZone } from '@/lib/app-zone'
import { bostonWallClockNow } from '@/lib/boston-time'
import { groupRooms, useDayRooms } from './day-rooms'
import { requestRoomHref } from './request-link'

const field =
  'bg-[#0a1628] border border-[#1e5080] rounded-lg px-3 py-2 text-[#f0f6ff] text-sm focus:outline-none focus:border-[#c8102e] transition-colors'
const labelCls = 'block text-xs font-medium text-[#93b8d8] mb-1'
const stepBtn =
  'h-[42px] w-10 rounded-lg border border-[#1e5080] text-[#f0f6ff] hover:border-[#c8102e] transition-colors disabled:opacity-40 disabled:hover:border-[#1e5080]'

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

function ResultsSkeleton() {
  return (
    <div className="space-y-3 animate-pulse">
      {[0, 1, 2].map(g => (
        <div key={g} className="space-y-2">
          <Skeleton className="h-4 w-40" />
          {[0, 1, 2].map(i => <Skeleton key={i} className="h-9 w-full border border-[#1e5080]" />)}
        </div>
      ))}
    </div>
  )
}

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <div className="border border-dashed border-[#1e5080] rounded-xl p-8 text-center">
      <p className="text-[#93b8d8] text-sm">{children}</p>
    </div>
  )
}

/**
 * Browse Rooms: the Registrar's 25Live rooms on one day-grid, with what is
 * booked in each. View only -- a room is requested through Request a Booking,
 * which the Request link on each row fills in.
 *
 * Only reachable while REGISTRAR_SPACES_ENABLED is on (browse/page.tsx; see
 * lib/25live/client.ts for why it is a flag).
 */
export default function SpacesPage() {
  const { isAdmin, isLeadership, adminRole } = useIdentity()
  // The same people the sidebar shows Request a Booking to.
  const canRequest = isLeadership || (isAdmin && canWriteAdmin(adminRole))

  const today = todayInAppZone()
  const [date, setDate] = useState(today)
  const [capacity, setCapacity] = useState('')
  const [query, setQuery] = useState('')
  const [building, setBuilding] = useState('')

  const day = useDayRooms(date, true)

  const groups = useMemo<TimelineGroup[]>(() => {
    const q = query.trim().toLowerCase()
    const cap = Number(capacity)
    const rooms = day.rooms.filter(r =>
      (!q || r.name.toLowerCase().includes(q) || r.building.toLowerCase().includes(q)) &&
      // An unknown capacity is kept: the system not knowing is not the room being small.
      (!(cap > 0) || r.capacity === null || r.capacity >= cap)
    )
    // Request this room: the form fills in the room and the day, and the
    // requester sets the time there. Only for people who can submit a request.
    return groupRooms(rooms, r => canRequest ? {
      action: (
        <Link
          href={requestRoomHref({ date, name: r.name, building: r.building, source: r.source, ref: r.ref })}
          prefetch={false}
          className="py-1 px-2.5 border border-[#1e5080] hover:border-[#c8102e] text-[#f0f6ff] text-xs font-medium rounded-lg transition-colors whitespace-nowrap"
        >
          Request
        </Link>
      ),
    } : {})
  }, [day.rooms, query, capacity, canRequest, date])

  const buildingOptions = useMemo(
    () => groups.map(g => ({ key: g.key, label: g.heading })).sort((a, b) => a.label.localeCompare(b.label)),
    [groups]
  )
  const visible = building ? groups.filter(g => g.key === building) : groups

  // Only drawn once data has arrived, which is always after hydration, so the
  // server's clock and the browser's never have to agree.
  const now = bostonWallClockNow()
  const nowMinute = date === today ? now.getUTCHours() * 60 + now.getUTCMinutes() : null

  const shownRooms = visible.reduce((n, g) => n + g.rows.length, 0)
  const errors = day.errors.map(e => `Registrar (25Live): ${e.message}`)

  return (
    <div className="flex flex-col gap-5 h-full min-h-0">
      <div className="flex-shrink-0">
        <h1 className="text-2xl font-bold text-[#f0f6ff]">Browse Rooms</h1>
        <p className="text-sm text-[#93b8d8] mt-1">Viewing only. Request a room through Request a Booking.</p>
      </div>

      <div className="flex-shrink-0 rounded-xl border border-[#1e5080] bg-[#0f2a4a] p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <span className={labelCls}>Date</span>
            <div className="flex items-center gap-2">
              <button onClick={() => setDate(d => addDays(d, -1))} aria-label="Previous day" className={stepBtn}>‹</button>
              <div className="w-40"><DateField value={date} onChange={v => v && setDate(v)} /></div>
              <button onClick={() => setDate(d => addDays(d, 1))} aria-label="Next day" className={stepBtn}>›</button>
              {date !== today && (
                <button
                  onClick={() => setDate(today)}
                  className="h-[42px] px-3 rounded-lg border border-[#1e5080] text-sm text-[#f0f6ff] hover:border-[#c8102e] transition-colors"
                >
                  Today
                </button>
              )}
            </div>
          </div>
          <div>
            <label className={labelCls} htmlFor="s-building">Building</label>
            <select id="s-building" className={`${field} h-[42px] max-w-[16rem]`} value={building} onChange={e => setBuilding(e.target.value)}>
              <option value="">All buildings</option>
              {buildingOptions.map(b => <option key={b.key} value={b.key}>{b.label}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls} htmlFor="s-query">Room</label>
            <input id="s-query" className={`${field} w-32 h-[42px]`} placeholder="e.g. RY 405" value={query} onChange={e => setQuery(e.target.value)} />
          </div>
          <div>
            <label className={labelCls} htmlFor="s-cap">Min. capacity</label>
            <input id="s-cap" type="number" min={0} placeholder="any" className={`${field} w-24 h-[42px]`} value={capacity} onChange={e => setCapacity(e.target.value)} />
          </div>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto space-y-4">
        {errors.length > 0 && (
          <div className="rounded-xl border border-[#1e5080] bg-[#184073] px-4 py-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            <div className="flex-1 min-w-0 space-y-0.5">
              {errors.map(e => <p key={e} className="text-sm text-[#f0f6ff]">{e}</p>)}
            </div>
            <button
              onClick={day.reload}
              className="py-1.5 px-3 bg-[#c8102e] hover:bg-[#a50d26] text-white text-sm font-medium rounded-lg transition-colors"
            >
              Try again
            </button>
          </div>
        )}

        {day.loading && day.rooms.length === 0 ? (
          <ResultsSkeleton />
        ) : shownRooms === 0 ? (
          errors.length > 0 ? null : <Notice>No rooms match those filters.</Notice>
        ) : (
          <div className={`space-y-4 transition-opacity ${day.loading ? 'opacity-50' : ''}`}>
            <p className="text-sm text-[#93b8d8]">
              {shownRooms} {shownRooms === 1 ? 'room' : 'rooms'} · shaded blocks are booked
            </p>
            <SpaceTimeline groups={visible} nowMinute={nowMinute} />
            <p className="text-xs text-[#6a96bb] pb-2">
              Registrar rooms come from 25Live&apos;s public view, refreshed every few minutes. One that looks free can still be held for something 25Live does not show publicly, so confirm with Operational Affairs before you book or plan around it.
            </p>
          </div>
        )}
      </div>
    </div>
  )
}
