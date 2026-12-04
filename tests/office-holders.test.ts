import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { officeHolders, positionHolders } from '@/lib/office-holders'

/**
 * Finding who holds an office asks SGAuth live (SGAuth #384) rather than the
 * positions recorded at each person's last sign-in, which went stale whenever
 * an officer left and never came back.
 */

type Holder = { id: string; email: string; name: string | null; preferredName: string | null }

let answer: Record<string, Holder[]>
let calls: { url: string; auth: string | null; keys: string[] }[]
let failWith: number | null

beforeEach(() => {
  process.env.SGAUTH_URL = 'https://auth.example.test/'
  process.env.SGAUTH_PRODUCT_API_KEY = 'sgak_test'
  answer = {}
  calls = []
  failWith = null
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const keys = JSON.parse(String(init.body)).keys as string[]
    calls.push({ url, auth: new Headers(init.headers).get('authorization'), keys })
    if (failWith) return new Response('{}', { status: failWith })
    return Response.json({
      positions: keys.filter(k => k in answer).map(k => ({ key: k, name: k, isLeadership: false, holders: answer[k] })),
      unknownKeys: keys.filter(k => !(k in answer)),
    })
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  delete process.env.SGAUTH_URL
  delete process.env.SGAUTH_PRODUCT_API_KEY
})

const sam: Holder = { id: 'u-sam', email: 'sam@northeastern.edu', name: 'Samantha Example', preferredName: 'Sam' }
const alex: Holder = { id: 'u-alex', email: 'alex@northeastern.edu', name: 'Alex Example', preferredName: null }

describe('officeHolders', () => {
  it('asks SGAuth with the product key, and names each holder by the office they hold', async () => {
    answer = { 'vice-president-of-operational-affairs': [sam], comptroller: [alex] }
    const holders = await officeHolders(['Vice President of Operational Affairs', 'Comptroller'])
    expect(calls).toEqual([
      {
        url: 'https://auth.example.test/api/products/positions/holders',
        auth: 'Bearer sgak_test',
        keys: ['vice-president-of-operational-affairs', 'comptroller'],
      },
    ])
    expect(holders).toEqual([
      { sgauthUserId: 'u-sam', email: sam.email, full_name: 'Sam', office: 'Vice President of Operational Affairs' },
      { sgauthUserId: 'u-alex', email: alex.email, full_name: 'Alex Example', office: 'Comptroller' },
    ])
  })

  it('treats a vacant or unknown position as nobody, not an error', async () => {
    answer = { comptroller: [] }
    expect(await officeHolders(['Comptroller', 'Vice President of Operational Affairs'])).toEqual([])
  })

  it('throws when SGAuth refuses, so a caller can tell an outage from an empty seat', async () => {
    failWith = 500
    await expect(officeHolders(['Comptroller'])).rejects.toThrow(/SGAuth/)
  })

  it('throws when it has no key to ask with', async () => {
    delete process.env.SGAUTH_PRODUCT_API_KEY
    await expect(officeHolders(['Comptroller'])).rejects.toThrow()
    expect(calls).toEqual([])
  })

  it('asks for nothing when no office maps to a position', async () => {
    expect(await officeHolders(['Not An Office'])).toEqual([])
    expect(calls).toEqual([])
  })
})

describe('positionHolders', () => {
  it('asks in batches of 20, the most SGAuth takes', async () => {
    const keys = Array.from({ length: 25 }, (_, i) => `position-${i}`)
    const result = await positionHolders(keys)
    expect(calls.map(c => c.keys.length)).toEqual([20, 5])
    expect(result.size).toBe(25)
  })

  it("falls back to the email's local part when SGAuth has no name", async () => {
    answer = { comptroller: [{ id: 'u-x', email: 'x.y@northeastern.edu', name: null, preferredName: '  ' }] }
    expect((await positionHolders(['comptroller'])).get('comptroller')?.[0].full_name).toBe('x.y')
  })
})
