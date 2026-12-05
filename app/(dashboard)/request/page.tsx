'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useIdentity } from '../identity-context'
import TimeField from '@/app/_components/time-field'
import DateField from '@/app/_components/date-field'
import { Skeleton } from '@/app/_components/skeleton'
import BookingScopeSelector, { type BookingScopeValue } from '@/app/_components/booking-scope-selector'
import type { Division } from '@/lib/booking-scope'
import { leadTimeNote, type LeadTimeKind } from '@/lib/request-lead-time'
import { todayInAppZone } from '@/lib/app-zone'
import { WEEKLY_START_TIME_ERROR, invalidWeeklyStartTime } from '@/lib/request-times'
import { LOCATION_REQUIRED_ERROR, MAX_LOCATION, MAX_TABLES, TABLES_ERROR, invalidTableCount } from '@/lib/tabling-request'
import { canWriteAdmin } from '@/lib/admin-roles'
import CallForProgramsForm, { type CallState } from './call-for-programs-form'
import MyRequests from './my-requests'
import RoomPicker from '../browse/room-picker'
import { SOURCE_LABEL, type DayRoom, type RoomSource } from '../browse/day-rooms'
import { readRequestRoomPrefill } from '../browse/request-link'

type RequestType = 'One-Time Room' | 'Weekly Room' | 'Tabling'

/**
 * The tabs (issue #307): Book a Room, Book a Table, the call for programs while
 * a call is open, and My requests. A weekly room is still requested from Book a
 * Room, behind a link: a leader asks for one about once every two semesters, so
 * it does not earn a tab of its own. The call for programs is not a room
 * request -- it posts to /api/call-for-programs and has its own form.
 */
type Tab = 'room' | 'table' | 'programs' | 'mine'
const TAB_LABELS: Record<Tab, string> = {
  room: 'Book a Room',
  table: 'Book a Table',
  programs: 'Call for Programs',
  mine: 'My requests',
}

interface Body {
  id: string
  name: string
  division: Division
}

interface TablingSession {
  session_date: string
  start_time: string
  end_time: string
  /** Where the body would like to table. Optional, as Preferred Room is. */
  location: string
  /**
   * Kept as a string because that is what the input gives back, and '' has to
   * stay distinguishable from 0 for the validation below.
   */
  tables: string
}

interface OneTimeSession {
  session_date: string
  start_time: string
  end_time: string
  room_name: string
  /**
   * Set when room_name came from the room picker or from Browse Rooms, so
   * Operational Affairs gets the exact room and not only its name. Typing in
   * the field clears both: the text no longer names the room they identify.
   */
  room_source: RoomSource | null
  room_ref: number | null
}

const inputCls = "w-full bg-surface border border-line rounded-lg px-3 py-2.5 text-sm text-fg placeholder:text-fg-3 focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand transition"
const labelCls = "block text-xs font-medium text-fg-2 mb-1"

// Most meetings booked through this form run in the evening, so default to a common
// 5-8pm slot rather than mid-morning -- still fully editable per session.
const DEFAULT_START_TIME = '17:00'
const DEFAULT_END_TIME = '20:00'

const emptySession = (): TablingSession => ({
  session_date: '',
  start_time: DEFAULT_START_TIME,
  end_time: DEFAULT_END_TIME,
  location: '',
  // Almost every tabling request is for one table, so it is prefilled rather
  // than left blank for everyone to type the same digit.
  tables: '1',
})

const emptyOneTimeSession = (): OneTimeSession => ({
  session_date: '',
  start_time: DEFAULT_START_TIME,
  end_time: DEFAULT_END_TIME,
  room_name: '',
  room_source: null,
  room_ref: null,
})

const OPS_EMAIL = 'sgaOperations@northeastern.edu'

/**
 * The lead-time policy, at the top of the form where everyone sees it rather
 * than in a sidebar phones never showed (issue #307). The line under each date
 * field says what the policy means for the date picked.
 */
function PolicyNote({ type }: { type: RequestType }) {
  const body = type === 'Tabling'
    ? <>Ask <strong className="text-fg font-semibold">two weeks</strong> ahead for a table to be honored, and three weeks ahead for priority.</>
    : type === 'Weekly Room'
      ? <>A weekly room holds the same slot all semester. Only use this if the Comptroller or the VP of Operational Affairs asked you to.</>
      : <>Ops asks for <strong className="text-fg font-semibold">two weeks&apos;</strong> notice. Rooms are guaranteed from 10 days out, and often findable with 3.</>
  return (
    <div className={`rounded-xl border px-4 py-3 text-sm leading-relaxed ${type === 'Weekly Room' ? 'border-warning/40 bg-warning/10 text-fg-2' : 'border-line bg-surface text-fg-2'}`}>
      <p>{body}</p>
      <p className="text-xs text-fg-3 mt-1">
        Questions? <a href={`mailto:${OPS_EMAIL}`} className="underline underline-offset-2 hover:text-fg">{OPS_EMAIL}</a>
      </p>
    </div>
  )
}

const LEAD_TONE = {
  ok: 'text-fg-3',
  caution: 'text-warning',
  warn: 'text-caution',
} as const

/** What the lead-time policy says about this date, under its field. Never blocks. */
function LeadTime({ kind, date, today }: { kind: LeadTimeKind; date: string; today: string }) {
  const note = leadTimeNote(kind, date, today)
  if (!note) return null
  return <p aria-live="polite" className={`text-xs mt-1.5 ${LEAD_TONE[note.tone]}`}>{note.text}</p>
}

function getMinDate(days: number): string {
  const d = new Date()
  d.setDate(d.getDate() + days)
  return d.toISOString().split('T')[0]
}

export default function RequestPage() {
  const router = useRouter()
  const { isAdmin, adminRole } = useIdentity()
  const [tab, setTab] = useState<Tab>('room')
  // Book a Room asks for a one-time room unless the weekly link was followed.
  const [weekly, setWeekly] = useState(false)
  const type: RequestType = tab === 'table' ? 'Tabling' : weekly ? 'Weekly Room' : 'One-Time Room'
  const [today] = useState(() => todayInAppZone())
  // The open call for programs and the bodies this user leads, if any.
  const [callState, setCallState] = useState<CallState>({ call: null, bodies: [] })
  const showCallTab = !!callState.call && callState.bodies.length > 0
  const [bodies, setBodies] = useState<Body[]>([])
  // The multi-body pool is every active body; leadership may request any combination.
  const [allBodies, setAllBodies] = useState<Body[]>([])
  // Leadership may only request a divisional booking for a division they actually lead.
  const [leadershipDivisions, setLeadershipDivisions] = useState<Division[]>([])
  const [bodiesLoading, setBodiesLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [error, setError] = useState('')
  const [minDaysRoom, setMinDaysRoom] = useState(0)
  const [minDaysTabling, setMinDaysTabling] = useState(0)

  const [scopeValue, setScopeValue] = useState<BookingScopeValue>({
    scope: 'single',
    body_id: '',
    division: null,
    body_ids: [],
  })

  const [form, setForm] = useState({
    purpose: '',
    // Kept as a string because that is what the input gives back, and '' has to
    // stay distinguishable from 0 for the validation below.
    capacity: '',
    notes: '',
    room_name: '',
    start_date: '',
    end_date: '',
    start_time: DEFAULT_START_TIME,
    end_time: DEFAULT_END_TIME,
  })

  const [sessions, setSessions] = useState<TablingSession[]>([emptySession()])
  const [oneTimeSessions, setOneTimeSessions] = useState<OneTimeSession[]>([emptyOneTimeSession()])
  /** Which one-time session the room picker is open for, if any. */
  const [pickerFor, setPickerFor] = useState<number | null>(null)

  /** Tabling books a table, not a room, so there is no capacity to fit. */
  const needsCapacity = type === 'One-Time Room' || type === 'Weekly Room'

  const fetchCall = (): Promise<CallState | null> =>
    fetch('/api/call-for-programs').then(res => (res.ok ? res.json() : null))

  useEffect(() => {
    const fetchBodies = async () => {
      const res = await fetch('/api/request')
      const data = await res.json()
      setMinDaysRoom(data.minDaysRoom ?? 0)
      setMinDaysTabling(data.minDaysTabling ?? 0)
      const resolved = data.bodies || []
      if (resolved.length === 0 && !(isAdmin && canWriteAdmin(adminRole))) {
        router.replace('/dashboard')
        return
      }
      setBodies(resolved)
      setAllBodies(data.allBodies || resolved)
      setLeadershipDivisions(data.leadershipDivisions || [])
      setBodiesLoading(false)
      // Reached from "Request" on Browse Rooms: start a one-time request
      // for that room on that day. The time is still the requester's to set.
      const prefill = readRequestRoomPrefill(window.location.search)
      if (prefill) {
        setTab('room')
        setWeekly(false)
        setOneTimeSessions([{
          ...emptyOneTimeSession(),
          session_date: prefill.date,
          room_name: prefill.name,
          room_source: prefill.source,
          room_ref: prefill.ref,
        }])
      }
    }
    fetchBodies()
    // Opens the tab straight away when the page was reached from the My Rooms
    // banner or the Slack message (?type=programs).
    fetchCall().then(data => {
      if (!data) return
      setCallState(data)
      if (data.call && data.bodies.length > 0 &&
          new URLSearchParams(window.location.search).get('type') === 'programs') {
        setTab('programs')
      }
    })
  }, [])

  const updateSession = (index: number, field: keyof TablingSession, value: string) => {
    setSessions(prev => prev.map((s, i) => i === index ? { ...s, [field]: value } : s))
  }

  const updateOneTimeSession = (index: number, field: 'session_date' | 'start_time' | 'end_time' | 'room_name', value: string) => {
    setOneTimeSessions(prev => prev.map((s, i) => {
      if (i !== index) return s
      // A hand-edited room is a typed room, whatever was picked before.
      return field === 'room_name' ? { ...s, room_name: value, room_source: null, room_ref: null } : { ...s, [field]: value }
    }))
  }

  const pickRoom = (index: number, room: DayRoom) => {
    setOneTimeSessions(prev => prev.map((s, i) => i === index ? { ...s, room_name: room.name, room_source: room.source, room_ref: room.ref } : s))
    setPickerFor(null)
  }

  const handleSubmit = async () => {
    setError('')

    if (!scopeValue.body_id || !form.purpose) {
      setError('Please fill out all required fields.')
      return
    }

    // Rooms are assigned by how many people are coming, so a room request
    // without a headcount cannot be actioned (issue #76). Tabling has no room to
    // size, so it is not asked.
    if (needsCapacity) {
      const n = Number(form.capacity)
      if (!form.capacity.trim() || !Number.isInteger(n) || n < 1 || n > 10000) {
        setError('Please enter the expected attendance as a whole number of people.')
        return
      }
    }

    if (scopeValue.scope === 'divisional' && !scopeValue.division) {
      setError('Please select a division.')
      return
    }

    if (scopeValue.scope === 'multi' && scopeValue.body_ids.filter(id => id !== scopeValue.body_id).length === 0) {
      setError('Select at least one other body for a multi-body request.')
      return
    }

    if (type === 'One-Time Room') {
      for (const s of oneTimeSessions) {
        if (!s.session_date || !s.start_time || !s.end_time) {
          setError('Please fill out all session fields.')
          return
        }
      }
      if (minDaysRoom > 0) {
        const minDate = getMinDate(minDaysRoom)
        for (const s of oneTimeSessions) {
          if (s.session_date < minDate) {
            setError(`Room bookings require at least ${minDaysRoom} day${minDaysRoom === 1 ? '' : 's'} advance notice. Please select a date of ${minDate} or later.`)
            return
          }
        }
      }
    }

    if (type === 'Weekly Room' && (!form.start_date || !form.end_date)) {
      setError('Please select start and end dates.')
      return
    }

    // The picker only offers half hours, so this catches a value that got into
    // the form some other way rather than a choice someone made (issue #163).
    if (type === 'Weekly Room' && invalidWeeklyStartTime(form.start_time)) {
      setError(WEEKLY_START_TIME_ERROR)
      return
    }

    if (type === 'Weekly Room' && minDaysRoom > 0 && form.start_date) {
      const minDate = getMinDate(minDaysRoom)
      if (form.start_date < minDate) {
        setError(`Room bookings require at least ${minDaysRoom} day${minDaysRoom === 1 ? '' : 's'} advance notice. Please select a start date of ${minDate} or later.`)
        return
      }
    }

    if (type === 'Tabling') {
      for (const s of sessions) {
        if (!s.session_date || !s.start_time || !s.end_time) {
          setError('Please fill out all session fields.')
          return
        }
      }
      // How many tables is what Operational Affairs has to reserve, so it is
      // asked rather than guessed (issue #164). The location beside it became
      // required with Auto-Request (#226), which hands it to CSC as written.
      for (const s of sessions) {
        if (invalidTableCount(s.tables)) {
          setError(TABLES_ERROR)
          return
        }
        if (!s.location.trim()) {
          setError(LOCATION_REQUIRED_ERROR)
          return
        }
      }
      if (minDaysTabling > 0) {
        const minDate = getMinDate(minDaysTabling)
        for (const s of sessions) {
          if (s.session_date < minDate) {
            setError(`Tabling bookings require at least ${minDaysTabling} day${minDaysTabling === 1 ? '' : 's'} advance notice. Please select a date of ${minDate} or later.`)
            return
          }
        }
      }
    }

    setSubmitting(true)

    const payload: Record<string, unknown> = {
      type,
      ...scopeValue,
      purpose: form.purpose,
      notes: form.notes,
      // Null rather than 0 for tabling: the column means "not asked for" when
      // empty, and 0 would read as a booking for nobody.
      capacity: needsCapacity ? Number(form.capacity) : null,
    }

    if (type === 'One-Time Room') {
      payload.sessions = oneTimeSessions
    }

    if (type === 'Weekly Room') {
      payload.details = {
        room_name: form.room_name || null,
        start_date: form.start_date,
        start_time: form.start_time,
        end_time: form.end_time,
        end_date: form.end_date,
      }
    }

    if (type === 'Tabling') {
      payload.sessions = sessions
    }

    const res = await fetch('/api/request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })

    if (res.ok) {
      setSubmitted(true)
    } else {
      const data = await res.json()
      setError(data.error || 'Something went wrong.')
    }
    setSubmitting(false)
  }

  const resetForm = () => {
    setForm({ purpose: '', capacity: '', notes: '', room_name: '', start_date: '', end_date: '', start_time: DEFAULT_START_TIME, end_time: DEFAULT_END_TIME })
    setScopeValue({ scope: 'single', body_id: '', division: null, body_ids: [] })
    setSessions([emptySession()])
    setOneTimeSessions([emptyOneTimeSession()])
    setSubmitted(false)
    setError('')
  }

  if (submitted) return (
    <div className="max-w-xl">
      <h1 className="text-2xl font-bold text-fg mb-2">Request Submitted</h1>
      <p className="text-fg-2 text-sm mb-6">Operational Affairs usually replies within 48 hours. You can follow it under My requests.</p>
      <div className="flex flex-wrap gap-3">
        <button
          onClick={resetForm}
          className="px-4 py-2 bg-brand hover:bg-brand-hover text-white text-sm rounded-lg font-medium transition-colors"
        >
          Submit Another Request
        </button>
        <button
          onClick={() => { resetForm(); setTab('mine') }}
          className="px-4 py-2 border border-line bg-card hover:bg-card-hover text-fg text-sm rounded-lg font-medium transition-colors"
        >
          See My requests
        </button>
      </div>
    </div>
  )

  const tabs: Tab[] = ['room', 'table', ...(showCallTab ? ['programs' as const] : []), 'mine']

  return (
    <div className="space-y-6 max-w-3xl">
      <h1 className="text-2xl font-bold text-fg">Request a Booking</h1>

      {/* Horizontally scrollable so every tab stays reachable on a phone (issue #24). */}
      <div role="tablist" className="flex gap-1 border-b border-line overflow-x-auto overflow-y-hidden">
        {tabs.map(t => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            onClick={() => { setTab(t); setError('') }}
            className={`px-4 py-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap flex-shrink-0 ${
              tab === t ? 'border-brand text-fg font-semibold' : 'border-transparent text-fg-2 hover:text-fg'
            } ${t === 'mine' ? 'ml-auto' : ''}`}
          >
            {TAB_LABELS[t]}
          </button>
        ))}
      </div>

      {tab === 'programs' ? (
        <div className="space-y-4">
          <p className="text-sm text-fg-2 leading-relaxed">
            Operational Affairs books every body&apos;s weekly room for the semester at once. Tell us whether yours should stay as it was or move, so it can be requested with the rest.
          </p>
          <CallForProgramsForm state={callState} onSubmitted={() => fetchCall().then(data => { if (data) setCallState(data) })} />
        </div>
      ) : tab === 'mine' ? (
        <MyRequests />
      ) : (
        <>
          <PolicyNote type={type} />

          {tab === 'room' && (
            <p className="text-sm text-fg-2 -mt-2">
              {weekly ? (
                <>Requesting a weekly room for the semester. <button type="button" onClick={() => { setWeekly(false); setError('') }} className="underline underline-offset-2 hover:text-fg">Back to a one-time room</button></>
              ) : (
                <>Need the same room every week? <button type="button" onClick={() => { setWeekly(true); setError('') }} className="underline underline-offset-2 hover:text-fg">Request a weekly room</button></>
              )}
            </p>
          )}

          <div className="space-y-3">
            {bodiesLoading ? (
              <div>
                <label className={labelCls}>Body *</label>
                <Skeleton className="h-10 w-full animate-pulse bg-surface border border-line" />
              </div>
            ) : (
              <BookingScopeSelector
                value={scopeValue}
                onChange={setScopeValue}
                ownerBodies={bodies}
                allBodies={allBodies}
                allowedDivisions={leadershipDivisions}
              />
            )}

            <div className={needsCapacity ? 'grid grid-cols-1 sm:grid-cols-3 gap-3' : ''}>
              <div className={needsCapacity ? 'sm:col-span-2' : ''}>
                <label className={labelCls}>Purpose *</label>
                <input type="text" placeholder="e.g. Focus Group" value={form.purpose} onChange={e => setForm({ ...form, purpose: e.target.value })} className={inputCls} />
              </div>

              {/*
                CSC sizes the room by headcount, so this is required to make the
                booking -- but the request had nowhere to say it, and admins were
                asking after the fact or guessing from the purpose (issue #76).

                inputMode numeric rather than type="number": the spinner arrows
                are meaningless for a headcount, and a number input silently
                yields '' for anything unparseable, which would turn a typo into
                "not specified" instead of an error.
              */}
              {needsCapacity && (
                <div>
                  <label className={labelCls}>Expected Attendance *</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    placeholder="e.g. 25"
                    value={form.capacity}
                    onChange={e => setForm({ ...form, capacity: e.target.value.replace(/[^0-9]/g, '') })}
                    className={inputCls}
                  />
                </div>
              )}
            </div>

            {/* One-Time Room fields */}
            {type === 'One-Time Room' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-fg">Sessions</span>
                  <button
                    onClick={() => setOneTimeSessions(prev => [...prev, emptyOneTimeSession()])}
                    className="text-xs text-fg-2 hover:text-fg font-medium transition-colors"
                  >
                    + Add Session
                  </button>
                </div>

                {oneTimeSessions.map((s, i) => (
                  <div key={i} className="border border-line rounded-xl p-4 space-y-3 bg-surface">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-fg-3 uppercase tracking-wide">Session {i + 1}</span>
                      {oneTimeSessions.length > 1 && (
                        <button
                          onClick={() => setOneTimeSessions(prev => prev.filter((_, idx) => idx !== i))}
                          className="text-xs text-fg-3 hover:text-danger transition-colors"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                    <div>
                      <div className="flex items-end justify-between gap-3 mb-1">
                        <label className={`${labelCls} mb-0`} htmlFor={`ot-room-${i}`}>Preferred Room</label>
                        <button
                          type="button"
                          onClick={() => setPickerFor(i)}
                          disabled={!s.session_date || s.start_time >= s.end_time}
                          title={!s.session_date ? 'Pick a date first' : s.start_time >= s.end_time ? 'End time must be after start time' : undefined}
                          className="text-xs text-fg-2 hover:text-fg font-medium transition-colors disabled:text-fg-3 disabled:cursor-not-allowed"
                        >
                          Find a room
                        </button>
                      </div>
                      <input id={`ot-room-${i}`} type="text" placeholder="Optional" value={s.room_name} onChange={e => updateOneTimeSession(i, 'room_name', e.target.value)} className={inputCls} />
                      {s.room_source && (
                        <p className="text-[11px] text-fg-3 mt-1">
                          Picked from {SOURCE_LABEL[s.room_source]}
                          {s.room_source === 'registrar' ? ' · Operational Affairs will ask the Registrar for it' : ''}
                        </p>
                      )}
                    </div>
                    <div>
                      <label className={labelCls}>Date *</label>
                      <DateField value={s.session_date} min={minDaysRoom > 0 ? getMinDate(minDaysRoom) : undefined} onChange={v => updateOneTimeSession(i, 'session_date', v)} />
                      <LeadTime kind="room" date={s.session_date} today={today} />
                    </div>
                    <div className="flex flex-col sm:flex-row gap-3">
                      <div className="flex-1 min-w-0">
                        <label className={labelCls}>Start Time *</label>
                        <TimeField value={s.start_time} onChange={v => updateOneTimeSession(i, 'start_time', v)} />
                      </div>
                      <div className="flex-1 min-w-0">
                        <label className={labelCls}>End Time *</label>
                        <TimeField value={s.end_time} onChange={v => updateOneTimeSession(i, 'end_time', v)} />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Weekly Room fields */}
            {type === 'Weekly Room' && (
              <>
                <div>
                  <label className={labelCls}>Preferred Room</label>
                  <input type="text" placeholder="Optional" value={form.room_name} onChange={e => setForm({ ...form, room_name: e.target.value })} className={inputCls} />
                </div>
                <div className="flex flex-col sm:flex-row gap-3">
                  <div className="flex-1 min-w-0">
                    <label className={labelCls}>Start Date *</label>
                    <DateField value={form.start_date} min={minDaysRoom > 0 ? getMinDate(minDaysRoom) : undefined} onChange={v => setForm({ ...form, start_date: v })} />
                    <LeadTime kind="room" date={form.start_date} today={today} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <label className={labelCls}>End Date *</label>
                    <DateField value={form.end_date} min={minDaysRoom > 0 ? getMinDate(minDaysRoom) : undefined} onChange={v => setForm({ ...form, end_date: v })} />
                  </div>
                </div>
                <div className="flex flex-col sm:flex-row gap-3">
                  <div className="flex-1 min-w-0">
                    <label className={labelCls}>Start Time *</label>
                    {/* Half hours only: a weekly slot is scheduled against a grid
                        of them, so an in-between start cannot be granted as asked
                        (issue #163). The end time keeps the finer steps. */}
                    <TimeField interval={30} value={form.start_time} onChange={v => setForm({ ...form, start_time: v })} />
                    <p className="text-xs text-fg-3 mt-1">Weekly bookings start on the hour or the half hour.</p>
                  </div>
                  <div className="flex-1 min-w-0">
                    <label className={labelCls}>End Time *</label>
                    <TimeField value={form.end_time} onChange={v => setForm({ ...form, end_time: v })} />
                  </div>
                </div>
              </>
            )}

            {/* Tabling fields */}
            {type === 'Tabling' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-fg">Sessions</span>
                  <button
                    onClick={() => setSessions(prev => [...prev, emptySession()])}
                    className="text-xs text-fg-2 hover:text-fg font-medium transition-colors"
                  >
                    + Add Session
                  </button>
                </div>

                {sessions.map((s, i) => (
                  <div key={i} className="border border-line rounded-xl p-4 space-y-3 bg-surface">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-fg-3 uppercase tracking-wide">Session {i + 1}</span>
                      {sessions.length > 1 && (
                        <button
                          onClick={() => setSessions(prev => prev.filter((_, idx) => idx !== i))}
                          className="text-xs text-fg-3 hover:text-danger transition-colors"
                        >
                          Remove
                        </button>
                      )}
                    </div>

                    {/* Still a preference rather than a promise, but required
                        since Auto-Request (#226) puts it straight into the email
                        CSC reserves from -- see LOCATION_REQUIRED_ERROR. */}
                    <div>
                      <label className={labelCls}>Preferred Location *</label>
                      <input
                        type="text"
                        placeholder="e.g. Curry Crossroads"
                        maxLength={MAX_LOCATION}
                        value={s.location}
                        onChange={e => updateSession(i, 'location', e.target.value)}
                        className={inputCls}
                      />
                    </div>

                    <div>
                      <label className={labelCls}>Date *</label>
                      <DateField value={s.session_date} min={minDaysTabling > 0 ? getMinDate(minDaysTabling) : undefined} onChange={v => updateSession(i, 'session_date', v)} />
                      <LeadTime kind="tabling" date={s.session_date} today={today} />
                    </div>

                    <div>
                      <label className={labelCls}>Number of Tables *</label>
                      <input
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={MAX_TABLES}
                        value={s.tables}
                        onChange={e => updateSession(i, 'tables', e.target.value)}
                        className={inputCls}
                      />
                    </div>

                    <div className="flex flex-col sm:flex-row gap-3">
                      <div className="flex-1 min-w-0">
                        <label className={labelCls}>Start Time *</label>
                        <TimeField value={s.start_time} onChange={v => updateSession(i, 'start_time', v)} />
                      </div>
                      <div className="flex-1 min-w-0">
                        <label className={labelCls}>End Time *</label>
                        <TimeField value={s.end_time} onChange={v => updateSession(i, 'end_time', v)} />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div>
              <label className={labelCls}>Additional Notes</label>
              <textarea
                placeholder="Optional"
                value={form.notes}
                onChange={e => setForm({ ...form, notes: e.target.value })}
                rows={3}
                className={inputCls}
              />
            </div>
          </div>

          {error && <p className="text-danger text-sm">{error}</p>}

          <button
            onClick={handleSubmit}
            disabled={submitting}
            className="px-6 py-2.5 bg-brand hover:bg-brand-hover hover:scale-105 text-white text-sm rounded-lg font-medium transition-all disabled:opacity-50"
          >
            {submitting ? 'Submitting...' : 'Submit Request'}
          </button>
        </>
      )}

      {pickerFor !== null && oneTimeSessions[pickerFor] && (
        <RoomPicker
          date={oneTimeSessions[pickerFor].session_date}
          start={oneTimeSessions[pickerFor].start_time}
          end={oneTimeSessions[pickerFor].end_time}
          onPick={room => pickRoom(pickerFor, room)}
          onClose={() => setPickerFor(null)}
        />
      )}
    </div>
  )
}