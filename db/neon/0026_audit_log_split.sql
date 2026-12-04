-- The audit log records the meeting, the online flag and the room separately
-- (issue #285, epic #279).
--
-- audit_logs.new_status was the one status an entry's target was left at. Since
-- the split (0023), a reservation has three values, and the pairs that matter
-- most to an audit trail -- a meeting that went online while its room was later
-- marked Missed, say -- are ones a single status cannot say. Each entry now
-- carries the three as well.
--
-- Nullable, with no backfill, on purpose. Older entries recorded only a status,
-- and splitting it after the fact would invent detail they never had (a Pending
-- Cancellation does not say whether the request was to cancel or go online,
-- and a tabling entry's status could be a comma-joined list). The Audit tab
-- shows those as they always were, from new_status.
--
-- A null column on a new entry means the writer did not know or did not touch
-- it: settling a request to go online, for instance, says nothing about the
-- meeting status, which it does not change.
--
-- new_status stays, and stays required, until `status` itself is dropped.
--
-- No begin/commit: the migration runner wraps each file in its own transaction.
--
-- To undo:
--   alter table public.audit_logs
--     drop column if exists new_meeting_status,
--     drop column if exists new_is_virtual,
--     drop column if exists new_ops_status;

alter table public.audit_logs
  add column if not exists new_meeting_status text,
  add column if not exists new_is_virtual boolean,
  add column if not exists new_ops_status text;

alter table public.audit_logs drop constraint if exists audit_logs_new_meeting_status_check;
alter table public.audit_logs add constraint audit_logs_new_meeting_status_check
  check (new_meeting_status = any (array['Scheduled', 'Alternate Room', 'Alternate Time', 'Alternate Room and Time', 'Cancelled', 'Tentative']));

alter table public.audit_logs drop constraint if exists audit_logs_new_ops_status_check;
alter table public.audit_logs add constraint audit_logs_new_ops_status_check
  check (new_ops_status = any (array['Reserved', 'Tentative', 'Waitlisted', 'Unavailable', 'Pending Cancellation', 'Cancelled', 'Missed', 'Repurposed']));

comment on column public.audit_logs.new_meeting_status is
  'The target''s meeting status after the change (issue #285). Null on entries predating the column, and where the writer did not know or change it.';
comment on column public.audit_logs.new_is_virtual is
  'Whether the target meets online after the change (issue #285). Null as for new_meeting_status.';
comment on column public.audit_logs.new_ops_status is
  'The target''s room (ops) status after the change (issue #285). Null as for new_meeting_status.';
