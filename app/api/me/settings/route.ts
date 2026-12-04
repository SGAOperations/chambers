import { db } from '@/lib/db/data-api'
import { NextResponse } from 'next/server'
import { checkRateLimit } from '@/lib/check-rate-limit'
import { getAuthedUser } from '@/lib/auth'
import { getAuthedUserWithLiveRoles } from '@/lib/authorization'
import { findSgaEmailOption, isSpacesEmailDestination, loadSgaEmailOptions } from '@/lib/spaces-email'

const adminSupabase = db

export async function GET() {
  const supabase = db

  const user = await getAuthedUser(supabase)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const rateLimitRes = await checkRateLimit(user.id)
  if (rateLimitRes) return rateLimitRes

  const [{ data: profile, error }, sgaEmailOptions, live] = await Promise.all([
    adminSupabase
      .from('users')
      .select('full_name, email, email_preferences, senate_type_preferences, spaces_email_destination, spaces_sga_email, board_memberships(id, role, bodies(id, name, division))')
      .eq('id', user.id)
      .single(),
    loadSgaEmailOptions(adminSupabase, [user.id]),
    // Roles come from the user's SGA positions (#151), read off the live session.
    getAuthedUserWithLiveRoles(),
  ])

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  return NextResponse.json({
    full_name: profile.full_name,
    email_preferences: profile.email_preferences,
    senate_type_preferences: profile.senate_type_preferences,
    admin_role: live?.app_metadata.admin_role ?? null,
    iems_role: live?.app_metadata.iems_role ?? null,
    personal_email: profile.email,
    spaces_email_destination: profile.spaces_email_destination ?? 'personal',
    spaces_sga_email: profile.spaces_sga_email ?? null,
    // Recomputed from live Leadership on every read, so the modal never offers
    // an inbox for a body the user has since stepped down from (issue #109).
    sga_email_options: sgaEmailOptions.get(user.id) ?? [],
    // Synced from positions (lib/position-sync.ts); there is nothing to join,
    // leave or request here.
    memberships: profile.board_memberships ?? [],
  })
}

export async function PATCH(request: Request) {
  const supabase = db

  const user = await getAuthedUser(supabase)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const rateLimitRes = await checkRateLimit(user.id)
  if (rateLimitRes) return rateLimitRes

  const body = await request.json()
  const { full_name, email_preferences, senate_type_preferences, spaces_email_destination, spaces_sga_email } = body

  if (full_name !== undefined && (typeof full_name !== 'string' || full_name.trim() === '')) {
    return NextResponse.json({ error: 'full_name must be a non-empty string' }, { status: 400 })
  }

  if (
    email_preferences !== undefined &&
    (typeof email_preferences !== 'object' || Array.isArray(email_preferences) || email_preferences === null)
  ) {
    return NextResponse.json({ error: 'email_preferences must be a plain object' }, { status: 400 })
  }

  if (
    senate_type_preferences !== undefined &&
    (typeof senate_type_preferences !== 'object' || Array.isArray(senate_type_preferences) || senate_type_preferences === null)
  ) {
    return NextResponse.json({ error: 'senate_type_preferences must be a plain object' }, { status: 400 })
  }

  // Where booking emails go -- SGA Spaces and rooms alike (issues #109, #190).
  // Sent together, because whether the
  // inbox is required depends on the destination. The inbox must be one the user
  // may choose right now -- the send path re-checks this too, but refusing here
  // means Settings never shows a choice as saved that would silently not apply.
  if (spaces_email_destination !== undefined) {
    if (!isSpacesEmailDestination(spaces_email_destination)) {
      return NextResponse.json({ error: 'Invalid booking email destination.' }, { status: 400 })
    }
    if (spaces_email_destination !== 'personal' || spaces_sga_email) {
      const options = (await loadSgaEmailOptions(adminSupabase, [user.id])).get(user.id)
      if (!findSgaEmailOption(options, spaces_sga_email)) {
        return NextResponse.json(
          { error: 'Choose an SGA email from a body you hold Leadership in.' },
          { status: 400 }
        )
      }
    }
  }

  const updates: Record<string, unknown> = {}
  if (full_name !== undefined) updates.full_name = full_name.trim()
  if (email_preferences !== undefined) updates.email_preferences = email_preferences
  if (senate_type_preferences !== undefined) updates.senate_type_preferences = senate_type_preferences
  if (spaces_email_destination !== undefined) {
    updates.spaces_email_destination = spaces_email_destination
    updates.spaces_sga_email = spaces_sga_email || null
  }

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ error: 'No valid fields to update' }, { status: 400 })
  }

  const { error } = await adminSupabase.from('users').update(updates).eq('id', user.id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  return NextResponse.json({ success: true })
}
