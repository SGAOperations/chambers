'use client'

import { useCallback, useEffect, useState } from 'react'
import type { RegistrarReservation, RegistrarSpace } from '@/lib/25live/client'
import type { TimelineBlock, TimelineGroup, TimelineRow } from './space-timeline'

/**
 * Every room Chambers can show for one Boston day, with what is booked in each:
 * the Registrar's 25Live rooms, while REGISTRAR_SPACES_ENABLED is on. Shared by
 * Browse Rooms and the room picker on Request a Booking, so the two can never
 * disagree about what is free.
 */

export type RoomSource = 'registrar'

export const SOURCE_LABEL: Record<RoomSource, string> = { registrar: 'Registrar' }

export interface DayRoom {
  key: string
  source: RoomSource
  /** The room's 25Live space id. */
  ref: number
  name: string
  /** As each system names it, "Boston - " dropped from 25Live's. */
  building: string
  capacity: number | null
  /** The second line under the name: seats, or what the room is. */
  detail: string
  blocks: TimelineBlock[]
}

/** Whether anything booked in a room overlaps [start, end), in minutes. */
export function isBusy(room: DayRoom, startMinute: number, endMinute: number): boolean {
  return room.blocks.some(b => b.startMinute < endMinute && b.endMinute > startMinute)
}

const byCode = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true })

/** Rooms into timeline groups: one per building, A to Z within. */
export function groupRooms(rooms: DayRoom[], row: (room: DayRoom) => Partial<TimelineRow> = () => ({})): TimelineGroup[] {
  const groups = new Map<string, { source: RoomSource; building: string; rooms: DayRoom[] }>()
  for (const r of rooms) {
    const key = `${r.source}:${r.building}`
    if (!groups.has(key)) groups.set(key, { source: r.source, building: r.building, rooms: [] })
    groups.get(key)!.rooms.push(r)
  }
  return [...groups.entries()]
    .sort(([, a], [, b]) => a.building.localeCompare(b.building))
    .map(([key, g]) => ({
      key,
      heading: g.building,
      source: SOURCE_LABEL[g.source],
      rows: g.rooms
        .sort((a, b) => byCode(a.name, b.name))
        .map(r => ({ key: r.key, name: r.name, detail: r.detail, blocks: r.blocks, ...row(r) })),
    }))
}

interface Loaded<T> {
  data: T | null
  error: string | null
  status: number | null
}

async function getJsonOrError<T>(url: string, what: string): Promise<Loaded<T>> {
  try {
    const res = await fetch(url)
    const body = await res.json().catch(() => null)
    if (!res.ok) return { data: null, error: body?.error ?? `${what} failed (${res.status})`, status: res.status }
    return { data: body as T, error: null, status: res.status }
  } catch {
    return { data: null, error: `Could not reach ${what}.`, status: null }
  }
}

export interface DayRooms {
  loading: boolean
  rooms: DayRoom[]
  /** One line per system that failed, naming it. */
  errors: { source: RoomSource; message: string }[]
  /** False when the Registrar rooms are switched off (REGISTRAR_SPACES_ENABLED). */
  registrarAvailable: boolean
  reload: () => void
}

/**
 * Load one day. `withRegistrar` asks for the Registrar rooms too; while their
 * flag is off the API 404s, which reads here as "not available", not an error,
 * so callers without the flag (the Request form) can simply always ask.
 */
export function useDayRooms(date: string, withRegistrar: boolean): DayRooms {
  const [state, setState] = useState<Omit<DayRooms, 'reload' | 'loading'> & { key: string | null }>({
    key: null,
    rooms: [],
    errors: [],
    registrarAvailable: false,
  })
  const [nonce, setNonce] = useState(0)
  const reload = useCallback(() => setNonce(n => n + 1), [])
  // Loading is "the data on screen is not for what was asked", which needs no
  // state of its own: the previous day stays visible, dimmed, until the next lands.
  const wanted = `${date}|${withRegistrar}|${nonce}`

  useEffect(() => {
    let active = true
    ;(async () => {
      const regRes = withRegistrar
        ? await getJsonOrError<{ spaces: RegistrarSpace[]; reservations: RegistrarReservation[] }>(`/api/registrar-spaces?date=${date}`, '25Live')
        : ({ data: null, error: null, status: 404 } as Loaded<never>)
      if (!active) return

      const rooms: DayRoom[] = []

      if (regRes.data) {
        const regBlocks = new Map<number, TimelineBlock[]>()
        for (const r of regRes.data.reservations) {
          if (!regBlocks.has(r.spaceId)) regBlocks.set(r.spaceId, [])
          regBlocks.get(r.spaceId)!.push({ key: `r${r.id}-${r.startMinute}`, startMinute: r.startMinute, endMinute: r.endMinute, title: r.title })
        }
        for (const s of regRes.data.spaces) {
          rooms.push({
            key: `r${s.id}`,
            source: 'registrar',
            ref: s.id,
            name: s.name,
            building: s.building.replace(/^Boston - /, ''),
            capacity: s.capacity,
            detail: s.capacity ? `${s.capacity} seats` : 'capacity unknown',
            blocks: regBlocks.get(s.id) ?? [],
          })
        }
      }

      const errors: DayRooms['errors'] = []
      if (withRegistrar && regRes.error && regRes.status !== 404) errors.push({ source: 'registrar', message: regRes.error })

      setState({
        key: `${date}|${withRegistrar}|${nonce}`,
        rooms,
        errors,
        registrarAvailable: !!regRes.data,
      })
    })()
    return () => { active = false }
  }, [date, withRegistrar, nonce])

  const { key, ...rest } = state
  return { ...rest, loading: key !== wanted, reload }
}
