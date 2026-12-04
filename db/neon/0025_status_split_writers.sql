-- The writers set the split; `status` follows it (issue #282, epic #279).
--
-- 0023 added meeting_status, is_virtual and ops_status and a trigger that
-- derived all three from `status`, the column every writer still set. From this
-- release the cancellation lifecycle -- filing, Done and Auto-Cancel, dismissing,
-- the NUSSO release and the admin Cancel -- writes the three columns instead,
-- because the pairs it now leaves are ones `status` cannot say: a meeting moved
-- to an Alternate Room that then goes online keeps its Alternate Room.
--
-- So the trigger now works in both directions:
--
--   a write that sets any of the three   keeps them, and `status` is derived
--                                        from them (public.status_join_of), so
--                                        every reader not yet moved (#284) still
--                                        sees a status it knows;
--   a write that sets only `status`      derives the three from it, as 0023 did,
--                                        so a writer not yet moved stays in step.
--
-- "Sets" is judged against the old row on update, and on insert against what an
-- insert that never named the columns would carry: the column defaults on the
-- three base tables, and null on weekly_room_occurrences.
--
-- On weekly_room_occurrences the three are overrides where null inherits the
-- series. The derived `status` override is joined from the resolved values --
-- the occurrence's where it has one, the series' where not -- and is null only
-- when all three overrides are, so a week with no override of its own still
-- inherits its series' status too.
--
-- The trigger goes in #285, with `status`. No begin/commit: the migration runner
-- wraps each file in its own transaction.
--
-- To undo: re-run the function and trigger definitions in 0023, and
--   drop function if exists public.status_join_of(text, boolean, text);

-- The one old status a split maps back to. lib/booking-status.ts joinStatus()
-- is the same table in TypeScript; tests/status-split.test.ts checks the two
-- agree, and that splitting then joining every old status gives it back.
create or replace function public.status_join_of(meeting_status text, is_virtual boolean, ops_status text)
returns text
language sql immutable
as $$
  select case
    when ops_status is null then null
    when ops_status = 'Cancelled' then
      case when coalesce(is_virtual, false) and meeting_status is distinct from 'Cancelled'
           then 'Virtual' else 'Cancelled' end
    when ops_status = 'Reserved' then
      case
        when meeting_status = 'Cancelled' then 'Cancelled'
        when meeting_status = 'Tentative' then 'Tentative'
        when coalesce(is_virtual, false) then 'Virtual'
        when meeting_status in ('Alternate Room', 'Alternate Time', 'Alternate Room and Time') then meeting_status
        else 'Reserved'
      end
    -- Pending Cancellation, Tentative, Waitlisted, Unavailable, Missed and
    -- Repurposed are the same word in both vocabularies.
    else ops_status
  end
$$;

revoke all on function public.status_join_of(text, boolean, text) from public;

create or replace function public.status_split_trigger()
returns trigger
language plpgsql
as $$
declare
  request_type text;
  split record;
  split_set boolean;
  series record;
begin
  if tg_op = 'UPDATE' then
    split_set := new.meeting_status is distinct from old.meeting_status
              or new.is_virtual is distinct from old.is_virtual
              or new.ops_status is distinct from old.ops_status;
  elsif tg_table_name = 'weekly_room_occurrences' then
    split_set := new.meeting_status is not null or new.is_virtual is not null or new.ops_status is not null;
  else
    split_set := new.meeting_status is distinct from 'Scheduled'
              or new.is_virtual is distinct from false
              or new.ops_status is distinct from 'Reserved';
  end if;

  -- ─── The writer set the split: derive `status` from it ───
  if split_set then
    if tg_table_name = 'weekly_room_occurrences' then
      if new.meeting_status is null and new.is_virtual is null and new.ops_status is null then
        new.status := null;
      else
        select w.meeting_status, w.is_virtual, w.ops_status into series
          from public.weekly_room_bookings w where w.id = new.weekly_booking_id;
        new.status := public.status_join_of(
          coalesce(new.meeting_status, series.meeting_status),
          coalesce(new.is_virtual, series.is_virtual),
          coalesce(new.ops_status, series.ops_status)
        );
      end if;
    else
      new.status := public.status_join_of(new.meeting_status, new.is_virtual, new.ops_status);
    end if;
    return new;
  end if;

  -- An update that touched neither: nothing to keep in step.
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then
    return new;
  end if;

  -- ─── The writer set only `status`: derive the split, as 0023 did ───
  -- IF rather than CASE: plpgsql resolves every new.<field> in an expression,
  -- including branches for other tables, and each table has only its own.
  if new.status = 'Pending Cancellation' then
    if tg_table_name = 'one_time_room_bookings' then
      request_type := public.status_split_request_type('dated', new.id, new.booking_id, new.booking_date);
    elsif tg_table_name = 'tabling_sessions' then
      request_type := public.status_split_request_type('dated', new.id,
        (select tb.booking_id from public.tabling_bookings tb where tb.id = new.tabling_booking_id),
        new.session_date);
    elsif tg_table_name = 'weekly_room_occurrences' then
      request_type := public.status_split_request_type('occurrence', new.id,
        (select w.booking_id from public.weekly_room_bookings w where w.id = new.weekly_booking_id),
        new.occurrence_date);
    elsif tg_table_name = 'weekly_room_bookings' then
      request_type := public.status_split_request_type('series', new.id, new.booking_id, null);
    end if;
  end if;

  split := public.status_split_of(new.status, request_type);
  new.meeting_status := split.meeting_status;
  new.ops_status := split.ops_status;
  new.is_virtual := case
    when tg_table_name = 'weekly_room_occurrences' then split.is_virtual
    else coalesce(split.is_virtual, false)
  end;
  return new;
end;
$$;

revoke all on function public.status_split_trigger() from public;

-- Fires on a write to any of the four now, not only `status`.
drop trigger if exists status_split on public.one_time_room_bookings;
create trigger status_split before insert or update of status, meeting_status, is_virtual, ops_status
  on public.one_time_room_bookings for each row execute function public.status_split_trigger();
drop trigger if exists status_split on public.weekly_room_bookings;
create trigger status_split before insert or update of status, meeting_status, is_virtual, ops_status
  on public.weekly_room_bookings for each row execute function public.status_split_trigger();
drop trigger if exists status_split on public.weekly_room_occurrences;
create trigger status_split before insert or update of status, meeting_status, is_virtual, ops_status
  on public.weekly_room_occurrences for each row execute function public.status_split_trigger();
drop trigger if exists status_split on public.tabling_sessions;
create trigger status_split before insert or update of status, meeting_status, is_virtual, ops_status
  on public.tabling_sessions for each row execute function public.status_split_trigger();
