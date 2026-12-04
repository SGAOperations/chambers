import { describe, expect, it } from 'vitest'
import { auditSplit, sharedAuditSplit } from '@/lib/audit'
import { cancellationAuditRows } from '@/lib/pending-cancellations'
import { splitChanges } from '@/lib/status-split-input'
import { createTestDb, migration } from './helpers/db'

/**
 * The audit log's meeting, online and room columns (issue #285, db/neon/0026).
 */

describe('auditSplit', () => {
  it('copies the three columns, null where the write did not say', () => {
    expect(auditSplit({ meeting_status: 'Cancelled', ops_status: 'Pending Cancellation' })).toEqual({
      new_meeting_status: 'Cancelled', new_is_virtual: null, new_ops_status: 'Pending Cancellation',
    })
    expect(auditSplit(null)).toEqual({ new_meeting_status: null, new_is_virtual: null, new_ops_status: null })
  })

  it('keeps only what every row shares', () => {
    expect(sharedAuditSplit([
      { meeting_status: 'Scheduled', is_virtual: false, ops_status: 'Reserved' },
      { meeting_status: 'Alternate Room', is_virtual: false, ops_status: 'Reserved' },
    ])).toEqual({ new_meeting_status: null, new_is_virtual: false, new_ops_status: 'Reserved' })
  })
})

describe('splitChanges', () => {
  it('names each column that moved, in the forms’ labels', () => {
    expect(splitChanges(
      { meeting_status: 'Scheduled', is_virtual: false, ops_status: 'Reserved' },
      { meeting_status: 'Cancelled', ops_status: 'Pending Cancellation' },
    )).toEqual([
      { label: 'Meeting', from: 'Scheduled', to: 'Cancelled' },
      { label: 'Room', from: 'Reserved', to: 'Pending Cancellation' },
    ])
  })

  it('leaves out a column the write did not touch, or did not change', () => {
    expect(splitChanges(
      { meeting_status: 'Scheduled', is_virtual: false, ops_status: 'Reserved' },
      { is_virtual: false },
    )).toEqual([])
    expect(splitChanges(
      { meeting_status: 'Scheduled', is_virtual: false, ops_status: 'Reserved' },
      { is_virtual: true },
    )).toEqual([{ label: 'Online', from: 'In person', to: 'Virtual' }])
  })
})

describe('settling a request', () => {
  it('records the room released, and the column the request was about', () => {
    const [cancel, online] = cancellationAuditRows([
      { source: 'one_time', id: 'a', bookingId: 'b', resultingStatus: 'Cancelled', date: '2026-12-01' },
      { source: 'occurrence', id: 'c', bookingId: 'b', resultingStatus: 'Virtual', date: '2026-12-02' },
    ], 'admin')
    expect(cancel).toMatchObject({
      new_meeting_status: 'Cancelled', new_is_virtual: null, new_ops_status: 'Cancelled',
      changes: [{ label: 'Room', from: 'Pending Cancellation', to: 'Cancelled' }],
    })
    expect(online).toMatchObject({
      new_meeting_status: null, new_is_virtual: true, new_ops_status: 'Cancelled',
      target: 'occurrence',
    })
  })
})

describe('0026', () => {
  it('takes the split on an entry, and refuses what the booking tables would', async () => {
    const { pg, addUser } = await createTestDb([{ name: 'B', division: 'Senate' }])
    const admin = await addUser('a@example.com')
    const { rows: [body] } = await pg.query<{ id: string }>(`select id from public.bodies limit 1`)
    const { rows: [b] } = await pg.query<{ id: string }>(
      `insert into public.bookings (body_id, type, purpose) values ($1, 'One-Time Room', 'M') returning id`, [body.id]
    )
    const insert = (meeting: string | null, ops: string | null) => pg.query(
      `insert into public.audit_logs (booking_id, admin_id, new_status, new_meeting_status, new_is_virtual, new_ops_status)
       values ($1, $2, 'Reserved', $3, false, $4)`, [b.id, admin, meeting, ops]
    )
    await insert('Alternate Room', 'Reserved')
    await insert(null, null)
    await expect(insert('Virtual', 'Reserved')).rejects.toThrow(/new_meeting_status_check/)
    await expect(insert('Scheduled', 'Released')).rejects.toThrow(/new_ops_status_check/)
  })
})

describe('0027', () => {
  it('takes an entry with no new_status, and keeps the ones that have one', async () => {
    const { pg, addUser } = await createTestDb([{ name: 'B', division: 'Senate' }], { dropStatus: false })
    const admin = await addUser('a@example.com')
    const { rows: [body] } = await pg.query<{ id: string }>(`select id from public.bodies limit 1`)
    const { rows: [b] } = await pg.query<{ id: string }>(
      `insert into public.bookings (body_id, type, purpose) values ($1, 'One-Time Room', 'M') returning id`, [body.id]
    )
    await pg.query(`insert into public.audit_logs (booking_id, admin_id, new_status) values ($1, $2, 'Pending Cancellation')`, [b.id, admin])
    await pg.exec(migration('0027_drop_booking_status.sql'))
    await pg.query(
      `insert into public.audit_logs (booking_id, admin_id, new_meeting_status, new_is_virtual, new_ops_status)
       values ($1, $2, 'Scheduled', true, 'Cancelled')`, [b.id, admin]
    )
    const { rows } = await pg.query<{ new_status: string | null }>(`select new_status from public.audit_logs order by created_at, id`)
    expect(rows.map(r => r.new_status).sort()).toEqual(['Pending Cancellation', null].sort())
  })
})
