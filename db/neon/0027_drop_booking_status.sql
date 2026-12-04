-- Drops the old single `status` from the four reservation tables, and stops
-- requiring audit_logs.new_status (issue #286, epic #279).
--
-- 0023 split each reservation's status into meeting_status, is_virtual and
-- ops_status, and 0025 kept `status` in step both ways so readers and writers
-- could move one at a time. Every reader moved in #284 and every writer now
-- sets the three columns alone, so `status`, the trigger that kept it in step,
-- and the functions that mapped between the two go.
--
-- What stays:
--   * audit_logs.new_status, as history. Entries written before 0026 have
--     nothing else, and splitting their label after the fact would invent
--     detail it never had (see 0026), so the Audit tab still shows it for
--     them. It is no longer required and no longer written: new entries carry
--     only new_meeting_status, new_is_virtual and new_ops_status.
--   * The split columns, their defaults and CHECK constraints, from 0023.
--
-- Rolling back means filling audit_logs.new_status for entries written since
-- and making it required again, then re-adding `status` with its constraint and
-- deriving it from the split (status_join_of) for every row:
--   alter table public.<each of the four> add column status text;
--   then re-apply 0023_status_split.sql's functions and 0025_status_split_writers.sql,
--   and `update public.<table> set status = public.status_join_of(meeting_status,
--   is_virtual, ops_status)` (occurrences: only where any split column is set).
--
-- No begin/commit: the migration runner wraps each file in its own transaction.

drop trigger if exists status_split on public.one_time_room_bookings;
drop trigger if exists status_split on public.weekly_room_bookings;
drop trigger if exists status_split on public.weekly_room_occurrences;
drop trigger if exists status_split on public.tabling_sessions;

drop function if exists public.status_split_trigger();
drop function if exists public.status_split_of(text, text);
drop function if exists public.status_split_request_type(text, uuid, uuid, date);
drop function if exists public.status_join_of(text, boolean, text);

-- Dropping the column drops its CHECK constraint and default with it; the
-- explicit drops say which constraint is meant to go.
alter table public.one_time_room_bookings
  drop constraint if exists one_time_room_bookings_status_check,
  drop column if exists status;
alter table public.weekly_room_bookings
  drop constraint if exists weekly_room_bookings_status_check,
  drop column if exists status;
alter table public.weekly_room_occurrences
  drop constraint if exists weekly_room_occurrences_status_check,
  drop column if exists status;
alter table public.tabling_sessions
  drop constraint if exists tabling_sessions_status_check,
  drop column if exists status;

alter table public.audit_logs alter column new_status drop not null;
comment on column public.audit_logs.new_status is
  'The one status an entry recorded before the split (epic #279). Null on entries written since 0027; read new_meeting_status, new_is_virtual and new_ops_status instead.';
