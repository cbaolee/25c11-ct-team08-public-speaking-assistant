-- 0014_split_keeps_reminders.sql: preserve reminder claims when splitting a series (ADR-016)
-- Run: required, after 0012. Safe to run again.
-- Where: core project only (psc-main). Never on a shard project.
-- Applied: not yet run on Supabase
-- Effect: copies reminder claims to the new event in the split transaction.

create or replace function public.split_schedule_event(
  p_user_id uuid,
  p_event_id uuid,
  p_end_until date,
  p_new_event jsonb
)
returns setof public.schedule_events
language plpgsql
security invoker
as $$
declare
  n public.schedule_events;
begin
  return query
    update public.schedule_events
       set end_kind = 'until', end_until = p_end_until, end_count = null, updated_at = now()
     where id = p_event_id and user_id = p_user_id
    returning *;
  if not found or p_new_event is null then
    return;
  end if;
  n := jsonb_populate_record(null::public.schedule_events, p_new_event);
  insert into public.schedule_events (
      user_id, start_date, all_day, start_time, timezone, duration_min, category, color,
      script_kind, script_id, script_title, note, repeat_kind, repeat_days, end_kind,
      end_until, end_count, schedule_set_at, details_edited_at)
    values (
      p_user_id, n.start_date, n.all_day, n.start_time, n.timezone, n.duration_min,
      n.category, n.color, n.script_kind, n.script_id, n.script_title, coalesce(n.note, ''),
      n.repeat_kind, coalesce(n.repeat_days, '{}'), n.end_kind, n.end_until, n.end_count,
      coalesce(n.schedule_set_at, now()), n.details_edited_at)
    returning * into n;

  insert into public.schedule_reminders (event_id, occ_day, status, attempted_at, sent_at)
    select n.id, r.occ_day, r.status, r.attempted_at, r.sent_at
      from public.schedule_reminders r
     where r.event_id = p_event_id and r.occ_day >= n.start_date
    on conflict do nothing;
  return next n;
end
$$;

revoke execute on function public.split_schedule_event(uuid, uuid, date, jsonb)
  from public, anon, authenticated;
grant execute on function public.split_schedule_event(uuid, uuid, date, jsonb) to service_role;
