import { describe, expect, it } from 'vitest'
import positionMap from '@/docs/sgauth/chambers-position-map.json'
import { createTestDb, migration, STATUS_SPLIT_MIGRATION } from './helpers/db'

describe('0022_sgauth_positions', () => {
  it('seeds the approved map for every body whose name matches', async () => {
    const { pg } = await createTestDb([
      { name: 'Senate', division: 'Senate' },
      { name: 'Appeals Board', division: 'Office of the President' },
    ])

    const { rows } = await pg.query<{ name: string; position_key: string; role: string }>(
      `select b.name, bpr.position_key, bpr.role from public.body_position_roles bpr
         join public.bodies b on b.id = bpr.body_id order by b.name, bpr.role, bpr.position_key`
    )
    expect(rows).toEqual([
      { name: 'Appeals Board', position_key: 'parliamentarian', role: 'Leadership' },
      { name: 'Appeals Board', position_key: 'appeals-board-justice', role: 'Member' },
      { name: 'Senate', position_key: 'executive-vice-president', role: 'Leadership' },
      { name: 'Senate', position_key: 'speaker-of-the-senate', role: 'Leadership' },
      { name: 'Senate', position_key: 'senator', role: 'Member' },
    ])
  })

  it('knows every position the map uses, so the Bodies tab can name them', async () => {
    const { pg } = await createTestDb()
    const { rows } = await pg.query<{ key: string }>('select key from public.sgauth_positions')
    const known = new Set(rows.map(r => r.key))
    const used = [
      ...Object.values(positionMap.adminTiers).flat(),
      ...positionMap.iems,
      ...Object.values(positionMap.bodies).flatMap(b => [...b.leadership, ...b.member]),
    ]
    expect(used.filter(k => !known.has(k))).toEqual([])
  })
})

describe('0024_drop_legacy_auth', () => {
  /** A database as production was before 0024: legacy columns filled, audit rows unstamped. */
  async function before() {
    const db = await createTestDb([{ name: 'Senate', division: 'Senate' }], { statusSplit: false })
    const { pg, addUser, bodyIds } = db
    await pg.exec(migration('0008_audit_log_admin_role.sql'))
    const active = await addUser('active@northeastern.edu', { admin_role: 'Comptroller' })
    const gone = await addUser('gone@northeastern.edu', { admin_role: 'Comptroller', is_active: false })
    for (const id of [active, gone]) {
      await pg.query(
        `insert into public.board_memberships (user_id, body_id, role) values ($1, $2, 'Member')`,
        [id, bodyIds.get('Senate')]
      )
    }
    const { rows: [booking] } = await pg.query<{ id: string }>(
      `insert into public.bookings (body_id, type, purpose) values ($1, 'One-Time Room', 'Meeting') returning id`,
      [bodyIds.get('Senate')]
    )
    await pg.query(
      `insert into public.audit_logs (booking_id, admin_id, new_status) values ($1, $2, 'Reserved')`,
      [booking.id, active]
    )
    await pg.query(
      `insert into public.audit_logs (booking_id, admin_id, new_status, admin_role)
       values ($1, $2, 'Reserved', 'Executive Vice President')`,
      [booking.id, active]
    )
    await pg.exec(migration(STATUS_SPLIT_MIGRATION))
    await pg.exec(migration('0024_drop_legacy_auth.sql'))
    return { ...db, active, gone }
  }

  it('takes the memberships of people deactivated in Chambers, and keeps their rows', async () => {
    const { pg, active, gone, memberships } = await before()
    expect(await memberships(active)).toEqual({ Senate: 'Member' })
    expect(await memberships(gone)).toEqual({})
    const { rows } = await pg.query('select 1 from public.users where id = $1', [gone])
    expect(rows).toHaveLength(1)
  })

  it("stamps old audit entries with their author's office, and leaves stamped ones alone", async () => {
    const { pg } = await before()
    const { rows } = await pg.query<{ admin_role: string }>('select admin_role from public.audit_logs order by admin_role')
    expect(rows.map(r => r.admin_role)).toEqual(['Comptroller', 'Executive Vice President'])
  })

  it('drops the legacy tables and columns', async () => {
    const { pg } = await before()
    const { rows: tables } = await pg.query<{ table_name: string }>(
      `select table_name from information_schema.tables
        where table_schema = 'public'
          and table_name in ('signup_otps', 'membership_requests', 'slack_connect_tokens', 'slack_connections')`
    )
    expect(tables).toEqual([])
    const { rows: columns } = await pg.query<{ column_name: string }>(
      `select column_name from information_schema.columns
        where table_schema = 'public' and table_name = 'users'
          and column_name in ('is_active', 'admin_role', 'iems_role', 'sessions_revoked_at', 'otp_hash', 'otp_expires_at')`
    )
    expect(columns).toEqual([])
  })

  it('is safe to run twice', async () => {
    const { pg } = await before()
    await expect(pg.exec(migration('0024_drop_legacy_auth.sql'))).resolves.toBeDefined()
  })
})
