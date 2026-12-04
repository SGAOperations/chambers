import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SgaSession } from '@nusgaops/sgauth'
import { createTestDb, type TestDb } from './helpers/db'
import { emptyDataApi, sessionFor } from './helpers/sgauth'

/**
 * The gates on the main admin routes (issues #151, #152, #156): who gets 401,
 * 403 or through, given only an
 * SGAuth session. What a route does after its gate is not under test here, so
 * the Data API is an empty stand-in; the session, roles and position map run
 * for real on an in-process Postgres.
 */

const state = vi.hoisted(() => ({ db: null as TestDb | null, session: null as SgaSession | null }))

vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('@nusgaops/sgauth', async original => ({
  ...(await original<typeof import('@nusgaops/sgauth')>()),
  createSgauthClient: () => ({ getSession: async () => state.session, clearCache: () => {} }),
}))
vi.mock('@/lib/db/pool', () => ({
  pool: {
    query: (text: string, params?: unknown[]) => state.db!.pool.query(text, params),
    connect: () => state.db!.pool.connect(),
  },
}))
vi.mock('@/lib/db/data-api', () => ({ db: emptyDataApi() }))
vi.mock('@/lib/check-rate-limit', () => ({ checkRateLimit: async () => null }))

const { clearPositionSyncMemo } = await import('@/lib/position-sync')
const positionsRoute = await import('@/app/api/administrator/bodies/positions/route')
const bodiesRoute = await import('@/app/api/administrator/bodies/route')
const requestsRoute = await import('@/app/api/administrator/requests/route')

const VPOA = ['vice-president-of-operational-affairs']
const COMPTROLLER = ['comptroller']
const SBP = ['student-body-president']

function as(email: string, positions: string[] | null) {
  state.session = positions ? sessionFor(email, positions) : null
}

function json(body: unknown, method = 'POST'): Request {
  return new Request('http://localhost/api', {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

beforeEach(async () => {
  state.db = await createTestDb([
    { name: 'Senate', division: 'Senate' },
    { name: 'Appeals Board', division: 'Office of the President' },
  ])
  clearPositionSyncMemo()
})

describe('Bodies tab position map', () => {
  it('is closed to the signed out, to non-admins, and to admins outside Management', async () => {
    as('nobody@northeastern.edu', null)
    expect((await positionsRoute.GET()).status).toBe(401)
    as('senator@northeastern.edu', ['senator'])
    expect((await positionsRoute.GET()).status).toBe(401)
    as('comptroller@northeastern.edu', COMPTROLLER)
    expect((await positionsRoute.GET()).status).toBe(403)
  })

  it('shows Management the positions and the seats', async () => {
    as('vpoa@northeastern.edu', VPOA)
    const res = await positionsRoute.GET()
    expect(res.status).toBe(200)
    const data = await res.json()
    expect(data.positions.length).toBeGreaterThan(80)
    expect(data.seats).toContainEqual(expect.objectContaining({ position_key: 'senator', role: 'Member' }))
  })

  it('a save changes memberships for people already signed in, at once', async () => {
    as('senator@northeastern.edu', ['senator'])
    const senator = (await (await import('@/lib/auth')).getAuthedUser())!
    expect(await state.db!.memberships(senator.id)).toEqual({ Senate: 'Member' })

    as('vpoa@northeastern.edu', VPOA)
    const res = await positionsRoute.PUT(
      json({ body_id: state.db!.bodyIds.get('Appeals Board'), leadership: ['senator'], member: [] }, 'PUT')
    )
    expect(res.status).toBe(200)
    expect(await state.db!.memberships(senator.id)).toEqual({ 'Appeals Board': 'Leadership', Senate: 'Member' })
  })

  it('refuses something that is not a position key', async () => {
    as('vpoa@northeastern.edu', VPOA)
    const res = await positionsRoute.PUT(
      json({ body_id: state.db!.bodyIds.get('Senate'), leadership: ['Speaker of the Senate'], member: [] }, 'PUT')
    )
    expect(res.status).toBe(400)
  })

  it('is closed to the Comptroller for writing too', async () => {
    as('comptroller@northeastern.edu', COMPTROLLER)
    const res = await positionsRoute.PUT(
      json({ body_id: state.db!.bodyIds.get('Senate'), leadership: [], member: [] }, 'PUT')
    )
    expect(res.status).toBe(403)
  })
})

describe('admin routes gate on positions', () => {
  it('editing bodies is Management only', async () => {
    as('comptroller@northeastern.edu', COMPTROLLER)
    expect((await bodiesRoute.POST(json({ name: 'X', division: 'Senate' }))).status).toBe(403)
    as('vpoa@northeastern.edu', VPOA)
    expect((await bodiesRoute.POST(json({ name: 'X', division: 'Senate' }))).status).toBe(200)
  })

  it('reading bodies is any admin, and no one else', async () => {
    as('senator@northeastern.edu', ['senator'])
    expect((await bodiesRoute.GET()).status).toBe(401)
    as('sbp@northeastern.edu', SBP)
    expect((await bodiesRoute.GET()).status).toBe(200)
  })

  it('room requests are closed to the view-only office and open to the Comptroller', async () => {
    as('sbp@northeastern.edu', SBP)
    expect((await requestsRoute.GET()).status).toBe(403)
    as('comptroller@northeastern.edu', COMPTROLLER)
    expect((await requestsRoute.GET()).status).toBe(200)
  })

  it('room requests are closed to body Leadership and to IEMS', async () => {
    as('speaker@northeastern.edu', ['speaker-of-the-senate'])
    expect((await requestsRoute.GET()).status).toBe(401)
    as('events@northeastern.edu', ['director-of-events'])
    expect((await requestsRoute.GET()).status).toBe(401)
  })
})
