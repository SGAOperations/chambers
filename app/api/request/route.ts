import { db } from '@/lib/db/data-api'
import { NextResponse } from 'next/server'
import { checkRateLimit } from '@/lib/check-rate-limit'
import { getAuthedUserWithLiveRoles } from '@/lib/authorization'
import { canWriteAdmin } from '@/lib/admin-roles'
import { audienceLabel, queueAdminRequestAlert } from '@/lib/admin-slack-alerts'
import { DIVISIONS, loadScopeContext, validateScopeSelection } from '@/lib/booking-scope'
import { OPS_REVIEW } from '@/lib/request-status'
import { WEEKLY_START_TIME_ERROR, invalidWeeklyStartTime } from '@/lib/request-times'
import {
  LOCATION_ERROR,
  LOCATION_REQUIRED_ERROR,
  TABLES_ERROR,
  cleanLocation,
  invalidTableCount,
} from '@/lib/tabling-request'

const adminSupabase = db

export async function GET() {
  const supabase = db

  const user = await getAuthedUserWithLiveRoles(supabase)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const rateLimitRes = await checkRateLimit(user.id)
  if (rateLimitRes) return rateLimitRes

  // A view-only admin gets no admin elevation here (#217): that tier reads the
  // Bookings tab and is an ordinary user everywhere else.
  const isAdmin =
    !!user.app_metadata?.is_admin && canWriteAdmin(user.app_metadata?.admin_role)

  // The settings row is independent of the bodies lookup, so fetch both at once
  // rather than gating the bodies query behind it.
  //
  // `allBodies` is the pool for a multi-body request -- any leadership may request a multi-body
  // booking with any combination, so everyone gets the full active list. That leaks nothing:
  // bodies_select_authenticated is already USING (true) for any authenticated user.
  const [{ data: settings }, bodiesResult, { data: allBodies }] = await Promise.all([
    supabase
      .from('app_settings')
      .select('min_days_advance_room, min_days_advance_tabling')
      .eq('id', 1)
      .maybeSingle(),
    isAdmin
      ? // Admins get every active body
        supabase
          .from('bodies')
          .select('id, name, division')
          .eq('is_active', true)
          .order('name', { ascending: true })
      : // Everyone else gets the bodies where they hold Leadership
        supabase
          .from('board_memberships')
          .select('body_id, bodies(id, name, division)')
          .eq('user_id', user.id)
          .eq('role', 'Leadership'),
    supabase
      .from('bodies')
      .select('id, name, division')
      .eq('is_active', true)
      .order('name', { ascending: true }),
  ])

  const minDaysRoom = settings?.min_days_advance_room ?? 0
  const minDaysTabling = settings?.min_days_advance_tabling ?? 0

  const bodies = isAdmin
    ? bodiesResult.data ?? []
    : ((bodiesResult.data ?? []) as { bodies: unknown }[])
        .map(m => m.bodies)
        .filter(Boolean)

  // Leadership may only request a divisional booking for a division they actually lead.
  const ctx = await loadScopeContext(supabase, user)
  const leadershipDivisions = isAdmin ? [...DIVISIONS] : ctx.leadershipDivisions

  return NextResponse.json({
    bodies,
    allBodies: allBodies ?? [],
    leadershipDivisions,
    minDaysRoom,
    minDaysTabling,
  })
}

interface OneTimeSessionInput {
  session_date: string
  start_time: string
  end_time: string
  room_name: string
  /** Set when the room was picked from the Browse timeline rather than typed. */
  room_source?: unknown
  room_ref?: unknown
}

// 'nusso' picks exist in older requests (db/neon/0019); new ones are Registrar only.
const ROOM_SOURCES = new Set(['registrar'])

/**
 * A session's picked room, or null when it was typed by hand. Only meaningful
 * once invalidPick() has passed: a half-sent pick reads as null here.
 */
function pickedRoom(s: OneTimeSessionInput): { source: string; ref: number } | null {
  if (typeof s.room_source !== 'string' || !ROOM_SOURCES.has(s.room_source)) return null
  if (!Number.isInteger(s.room_ref) || (s.room_ref as number) <= 0) return null
  return { source: s.room_source, ref: s.room_ref as number }
}

/**
 * True when the client sent part of a pick, or one that is not a room id. A
 * pick with no name is invalid too: room_name is what every screen shows.
 */
function invalidPick(s: OneTimeSessionInput): boolean {
  if (s.room_source == null && s.room_ref == null) return false
  return pickedRoom(s) === null || typeof s.room_name !== 'string' || s.room_name.trim() === ''
}

export async function POST(request: Request) {
  const supabase = db

  const user = await getAuthedUserWithLiveRoles(supabase)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const rateLimitRes = await checkRateLimit(user.id)
  if (rateLimitRes) return rateLimitRes

  const body = await request.json()
  const { type, body_id, purpose, notes, details, sessions, scope, division, body_ids, capacity } = body

  // Verifies Leadership on the originating body, and -- for a divisional request -- that the user
  // actually leads that division. Any leadership may request a multi-body booking with any
  // combination of bodies, so there is no restriction on the non-owning bodies.
  const ctx = await loadScopeContext(supabase, user)
  // `name` is only for the admin Slack alert at the bottom (issue #219), which
  // has to say whose request this is. Taken off this read rather than as a
  // lookup of its own: the rows are already being fetched to validate the
  // selection.
  const { data: activeBodies } = await adminSupabase
    .from('bodies')
    .select('id, name')
    .eq('is_active', true)
  const activeBodyRows = (activeBodies ?? []) as { id: string; name: string }[]
  const validBodyIds = activeBodyRows.map(b => b.id)

  const selection = validateScopeSelection(
    ctx, { scope, body_id, division, body_ids }, validBodyIds
  )
  if (!selection.ok) return NextResponse.json({ error: selection.error }, { status: 403 })

  // Expected attendance. Validated here and not only in the browser: the form is
  // the only caller today, but this is what actually writes the column, and a
  // room request without a headcount cannot be actioned (issue #76).
  //
  // Required for rooms, refused for tabling -- a table has no capacity to fit,
  // and accepting one would put a number in the column that means nothing.
  const needsCapacity = type === 'One-Time Room' || type === 'Weekly Room'
  let capacityValue: number | null = null

  if (needsCapacity) {
    const n = typeof capacity === 'number' ? capacity : Number(capacity)
    if (!Number.isInteger(n) || n < 1 || n > 10000) {
      return NextResponse.json(
        { error: 'Expected attendance is required, as a whole number of people.' },
        { status: 400 }
      )
    }
    capacityValue = n
  }

  /**
   * Where the body wants to table and how many tables it needs (issue #164).
   *
   * Resolved before anything is written, so a bad number cannot leave a request
   * row behind with no sessions under it. The table count is required here --
   * Operational Affairs has to reserve a specific number and was previously
   * guessing -- and so, since Auto-Request (issue #226), is the location, which
   * now goes to CSC as written.
   *
   * The columns stay nullable: requests from before either was required have
   * nothing honest to put there, and Auto-Request sets those aside as incomplete.
   */
  const tablingSessions: {
    session_date: string
    start_time: string
    end_time: string
    location: string
    tables: number
  }[] = []

  if (type === 'Tabling') {
    // A tabling request with no sessions asks for nothing, and would sit in Ops
    // Review as an incomplete request no one can act on.
    if (!Array.isArray(sessions) || sessions.length === 0) {
      return NextResponse.json({ error: 'Add at least one tabling session.' }, { status: 400 })
    }
    for (const s of (sessions ?? []) as { session_date: string; start_time: string; end_time: string; location?: unknown; tables?: unknown }[]) {
      if (invalidTableCount(s.tables)) {
        return NextResponse.json({ error: TABLES_ERROR }, { status: 400 })
      }
      const location = cleanLocation(s.location)
      if (location === undefined) {
        return NextResponse.json({ error: LOCATION_ERROR }, { status: 400 })
      }
      // Blank counts as missing: cleanLocation folds whitespace to null.
      if (location === null) {
        return NextResponse.json({ error: LOCATION_REQUIRED_ERROR }, { status: 400 })
      }
      tablingSessions.push({
        session_date: s.session_date,
        start_time: s.start_time,
        end_time: s.end_time,
        location,
        tables: Number(s.tables),
      })
    }
  }

  // Fetch advance notice settings and validate dates
  const { data: settings } = await adminSupabase
    .from('app_settings')
    .select('min_days_advance_room, min_days_advance_tabling')
    .eq('id', 1)
    .maybeSingle()

  const minDaysRoom = settings?.min_days_advance_room ?? 0
  const minDaysTabling = settings?.min_days_advance_tabling ?? 0

  function getMinDateStr(days: number): string {
    const d = new Date()
    d.setUTCDate(d.getUTCDate() + days)
    return d.toISOString().split('T')[0]
  }

  if (type === 'One-Time Room' && minDaysRoom > 0) {
    const minDate = getMinDateStr(minDaysRoom)
    for (const s of sessions as { session_date: string }[]) {
      if (s.session_date < minDate) {
        return NextResponse.json(
          { error: `Room bookings require at least ${minDaysRoom} day${minDaysRoom === 1 ? '' : 's'} advance notice. Please select a date of ${minDate} or later.` },
          { status: 400 }
        )
      }
    }
  }

  // A weekly slot is scheduled against a grid of half hours, so a start in
  // between cannot be granted as it was asked for (issue #163). Checked here as
  // well as in the form because this is what actually writes the row.
  if (type === 'Weekly Room' && invalidWeeklyStartTime(details?.start_time)) {
    return NextResponse.json({ error: WEEKLY_START_TIME_ERROR }, { status: 400 })
  }

  if (type === 'Weekly Room' && minDaysRoom > 0) {
    const minDate = getMinDateStr(minDaysRoom)
    if (details.start_date < minDate) {
      return NextResponse.json(
        { error: `Room bookings require at least ${minDaysRoom} day${minDaysRoom === 1 ? '' : 's'} advance notice. Please select a start date of ${minDate} or later.` },
        { status: 400 }
      )
    }
  }

  if (type === 'Tabling' && minDaysTabling > 0) {
    const minDate = getMinDateStr(minDaysTabling)
    for (const s of sessions as { session_date: string }[]) {
      if (s.session_date < minDate) {
        return NextResponse.json(
          { error: `Tabling bookings require at least ${minDaysTabling} day${minDaysTabling === 1 ? '' : 's'} advance notice. Please select a date of ${minDate} or later.` },
          { status: 400 }
        )
      }
    }
  }

  // Checked before anything is written, so a bad pick cannot leave a request
  // row behind with no sessions under it.
  if (type === 'One-Time Room' && (sessions as OneTimeSessionInput[]).some(invalidPick)) {
    return NextResponse.json({ error: 'A picked room is missing its name or id. Pick it again, or type the room instead.' }, { status: 400 })
  }

  // Create the request
  const { data: roomRequest, error: requestError } = await adminSupabase
    .from('room_requests')
    .insert({
      type,
      body_id: selection.value.body_id,
      scope: selection.value.scope,
      division: selection.value.division,
      purpose,
      capacity: capacityValue,
      notes: notes || null,
      requested_by: user.id,
      status: OPS_REVIEW,
    })
    .select()
    .single()

  if (requestError) return NextResponse.json({ error: requestError.message }, { status: 500 })

  if (selection.value.scope === 'multi') {
    const { error: bodiesError } = await adminSupabase
      .from('room_request_bodies')
      .insert(selection.value.body_ids.map(bid => ({ request_id: roomRequest.id, body_id: bid })))

    if (bodiesError) return NextResponse.json({ error: bodiesError.message }, { status: 500 })
  }

  // Insert type-specific details
  if (type === 'One-Time Room') {
    const picks = (sessions as OneTimeSessionInput[]).map(s => pickedRoom(s))
    // The picked-room columns (db/neon/0019) are only sent when some session
    // used the picker. PostgREST wants the same keys on every row of a bulk
    // insert, and leaving them off otherwise keeps hand-typed requests working
    // on a database the migration has not reached yet.
    const anyPicked = picks.some(p => p !== null)
    const sessionRows = (sessions as OneTimeSessionInput[]).map((s, i) => ({
      request_id: roomRequest.id,
      room_name: s.room_name || null,
      start_date: s.session_date,
      start_time: s.start_time,
      end_time: s.end_time,
      end_date: null,
      ...(anyPicked ? { room_source: picks[i]?.source ?? null, room_ref: picks[i]?.ref ?? null } : {}),
    }))

    const { error: detailError } = await adminSupabase
      .from('room_request_details')
      .insert(sessionRows)

    if (detailError) return NextResponse.json({ error: detailError.message }, { status: 500 })
  }

  if (type === 'Weekly Room') {
    const { error: detailError } = await adminSupabase
      .from('room_request_details')
      .insert({
        request_id: roomRequest.id,
        room_name: details.room_name || null,
        start_date: details.start_date,
        start_time: details.start_time,
        end_time: details.end_time,
        end_date: details.end_date || null,
      })

    if (detailError) return NextResponse.json({ error: detailError.message }, { status: 500 })
  }

  if (type === 'Tabling') {
    const sessionRows = tablingSessions.map(s => ({
      request_id: roomRequest.id,
      session_date: s.session_date,
      start_time: s.start_time,
      end_time: s.end_time,
      location: s.location,
      tables: s.tables,
    }))

    const { error: sessionError } = await adminSupabase
      .from('tabling_request_sessions')
      .insert(sessionRows)

    if (sessionError) return NextResponse.json({ error: sessionError.message }, { status: 500 })
  }

  // Tell Operational Affairs and the Comptroller over Slack (issue #219).
  //
  // Last, after every row is in: the alert says the request exists, so it must
  // not go out while a detail insert could still fail the response. Queued
  // rather than awaited, and it swallows its own failures -- a filed request is
  // not allowed to turn into an error because Slack was unreachable.
  //
  // The first date is the one the message leads with, because it is the one with
  // the least time left on it. The others are counted, not listed; the Requests
  // tab has them.
  const dates =
    type === 'Tabling'
      ? tablingSessions.map(s => ({
          date: s.session_date,
          start: s.start_time,
          end: s.end_time,
          room: s.location,
        }))
      : type === 'Weekly Room'
        ? [{
            date: details.start_date as string,
            start: details.start_time as string,
            end: details.end_time as string,
            room: (details.room_name as string) || null,
          }]
        : (sessions ?? []).map((s: {
            session_date: string
            start_time: string
            end_time: string
            room_name?: string
          }) => ({
            date: s.session_date,
            start: s.start_time,
            end: s.end_time,
            room: s.room_name || null,
          }))

  const sortedDates = [...dates].sort((a, b) => a.date.localeCompare(b.date))
  const first = sortedDates[0]

  queueAdminRequestAlert(adminSupabase, {
    kind: 'booking',
    bookingType: type,
    audience: audienceLabel(
      activeBodyRows.find(b => b.id === selection.value.body_id)?.name,
      selection.value.scope,
      selection.value.division,
      selection.value.body_ids.length
    ),
    requestedBy: user.id,
    room: first?.room ?? null,
    date: first?.date ?? null,
    startTime: first?.start ?? null,
    endTime: first?.end ?? null,
    moreDates: Math.max(0, sortedDates.length - 1),
    detail: purpose,
  })

  return NextResponse.json({ success: true })
}