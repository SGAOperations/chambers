-- Drop what Chambers kept from before it signed in through SGAuth (issue #250).
--
-- SGAuth has been the only sign-in since the cutover (docs/sgauth/cutover.md),
-- and the code that read or wrote everything below goes in the same release:
-- Better Auth, Chambers' own signup and passwords, the Users tab, membership
-- requests, and Chambers' own Slack links (#268 moved those to SGAuth).
--
-- In order:
--
--   1. People deactivated in Chambers lose their body memberships. Deactivation
--      was users.is_active, which this drops, and every query that skipped them
--      stops checking it. Their rows stay: bookings, requests and the audit log
--      point at them. Deactivation from here on is SGAuth's, which ends the
--      session everywhere, and memberships come only from positions.
--   2. The audit log's frozen office is filled in from users.admin_role for
--      entries written before 0008 added it, since the Audit tab can no longer
--      fall back to the column.
--   3. The tables go: Better Auth's (0002), signup codes, membership requests,
--      Chambers' Slack links, and the rollback snapshot of memberships the
--      cutover runbook made by hand.
--   4. The columns go: is_active, admin_role, iems_role (roles are positions,
--      lib/permissions.ts), sessions_revoked_at, the invite OTP, and Better
--      Auth's email_verified, image and updated_at. The lower-case email check
--      from 0002 stays; SGAuth sign-in writes lower-cased emails too.
--
-- Everything is `if exists`: the test database never applies 0002 or 0008, and the
-- snapshot table exists only where someone ran the runbook. No begin/commit:
-- the migration runner wraps each file in its own transaction.
--
-- Undo: there is no undo for the data. Restore from a Neon branch made at a
-- point in time before this ran, then re-apply the definitions in 0001 and 0002
-- by hand. A database restored that way is also one the migration runner's
-- baseline probe for 0002 (users.email_verified) recognises again.

-- 1. Deactivated people.
do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'users' and column_name = 'is_active') then
    delete from public.board_memberships m
     using public.users u
     where u.id = m.user_id and u.is_active is false;
  end if;
end $$;

-- 2. The audit log's frozen office.
do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'users' and column_name = 'admin_role')
     and exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'audit_logs' and column_name = 'admin_role') then
    update public.audit_logs a
       set admin_role = u.admin_role
      from public.users u
     where u.id = a.admin_id and a.admin_role is null and u.admin_role is not null;
  end if;
end $$;

-- 3. Tables.
drop table if exists public.auth_sessions;
drop table if exists public.auth_accounts;
drop table if exists public.auth_verifications;
drop table if exists public.signup_otps;
drop table if exists public.membership_requests;
drop table if exists public.slack_connect_tokens;
drop table if exists public.slack_connections;
drop table if exists public.board_memberships_pre_sgauth;

-- 4. Columns. Their check constraints go with them.
alter table public.users
  drop column if exists is_active,
  drop column if exists admin_role,
  drop column if exists iems_role,
  drop column if exists sessions_revoked_at,
  drop column if exists otp_hash,
  drop column if exists otp_expires_at,
  drop column if exists email_verified,
  drop column if exists image,
  drop column if exists updated_at;
