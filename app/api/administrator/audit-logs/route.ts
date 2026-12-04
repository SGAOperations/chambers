import { db } from '@/lib/db/data-api'
import { NextResponse } from 'next/server'
import { checkRateLimit } from '@/lib/check-rate-limit'
import { getAuthedUserWithLiveRoles } from '@/lib/authorization'
import { isManagementRole } from '@/lib/admin-roles'

const adminSupabase = db

export async function GET(request: Request) {
  const supabase = db

  const user = await getAuthedUserWithLiveRoles(supabase)
  if (!user || !user.app_metadata?.is_admin) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // Management-page endpoint: being an admin is not enough (#64).
  if (!isManagementRole(user.app_metadata?.admin_role)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const rateLimitRes = await checkRateLimit(user.id)
  if (rateLimitRes) return rateLimitRes

  const { searchParams } = new URL(request.url)
  const booking_id = searchParams.get('booking_id')
  if (!booking_id) return NextResponse.json({ logs: [] })

  // target, target_date, action and changes are issue #120's detail; they are
  // null on entries written before it, which the tab shows as they always were.
  // admin_role is the author's office frozen at write time. Entries written
  // before that column were backfilled from the old users.admin_role (0024).
  // new_meeting_status, new_is_virtual and new_ops_status are issue #285's
  // split, null on entries written before it (0026).
  const COLUMNS = 'id, new_status, new_meeting_status, new_is_virtual, new_ops_status, created_at, target, target_date, action, changes, admin_role, users!admin_id(full_name)'

  // The purpose comes back alongside the entries because it leads every one of
  // them on screen: an entry then names its booking on its own line, rather
  // than only through the selector above the list.
  const [entries, { data: booking }] = await Promise.all([
    adminSupabase
      .from('audit_logs')
      .select(COLUMNS)
      .eq('booking_id', booking_id)
      // Newest first: the question the tab is opened with is almost always "what
      // just happened to this booking".
      .order('created_at', { ascending: false })
      .order('target_date', { ascending: true, nullsFirst: true }),
    adminSupabase.from('bookings').select('purpose').eq('id', booking_id).maybeSingle(),
  ])

  if (entries.error) {
    console.error('Audit log read failed:', entries.error)
    return NextResponse.json({ error: 'Could not read the audit log.' }, { status: 500 })
  }

  return NextResponse.json({
    logs: entries.data || [],
    purpose: booking?.purpose ?? null,
  })
}
