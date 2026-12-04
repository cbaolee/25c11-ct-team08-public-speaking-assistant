-- 0016_weekly_reports.sql: Weekly Report table and the job's user list on core (ADR-023)
-- Run: required, once, before the weekly report routes are used (after 0003 and 0012).
--      Safe to run again: the table and index are skipped when they exist and the function is
--      replaced. A later column or check change needs a new migration with alter table.
-- Where: core project only (psc-main). Never on a shard project.
-- Applied: psc-main 2026-12-04
-- Effect: creates public.weekly_reports (one row per user and week, RLS on, no policy) and
--         public.weekly_report_candidates(), which only the service key can run. No existing
--         row changes.
-- Time: week_start is the Monday (local date) of the reported week in the user's time zone
--         (profiles.preferences.timezone, or p_default_tz). created_at and emailed_at are UTC.
-- Rows: basis 'none' marks a week with no session at all, so the job does not look at that
--         user again for that week; the read routes never return such a row.
-- How: run this file in the Supabase SQL Editor of psc-main. The app never runs it.
-- Check with: select user_id, week_start, basis, source, emailed_at from public.weekly_reports
--         order by created_at desc limit 20;
--         select * from public.weekly_report_candidates('Asia/Ho_Chi_Minh', 10);
-- Remove: drop function if exists public.weekly_report_candidates(text, integer);
--         drop table if exists public.weekly_reports;

create table if not exists public.weekly_reports (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users(id) on delete cascade,
  week_start   date not null check (extract(isodow from week_start) = 1),
  timezone     text not null check (char_length(timezone) between 1 and 64),
  basis        text not null check (basis in ('last_week', 'recent_sessions', 'none')),
  -- No foreign key: the sessions live on the user's shard project (ADR-012).
  session_ids  uuid[] not null default '{}',
  stats        jsonb not null default '{}'::jsonb,
  narrative    jsonb null,
  plan         jsonb null,
  source       text not null check (source in ('cerebras', 'rule', 'none')),
  created_at   timestamptz not null default now(),
  emailed_at   timestamptz null,
  -- one report per user and week: a second run of the job inserts nothing and sends no email
  constraint weekly_reports_user_week unique (user_id, week_start),
  constraint weekly_reports_none check (
    (basis = 'none') = (source = 'none')
    and (basis = 'none') = (cardinality(session_ids) = 0))
);
create index if not exists weekly_reports_user_week_desc
  on public.weekly_reports(user_id, week_start desc);

alter table public.weekly_reports enable row level security;
-- No policy for anon / authenticated: only the service key reads or writes it.
grant select, insert, update, delete on public.weekly_reports to service_role;

-- Users whose last full week (Monday 00:00 to Sunday 24:00 in their own time zone) has no row
-- yet, oldest account first, at most p_limit. An unknown or missing time zone name counts as
-- p_default_tz. week_start is the Monday of that last week.
create or replace function public.weekly_report_candidates(
  p_default_tz text,
  p_limit integer
)
returns table (user_id uuid, timezone text, week_start date)
language sql
stable
security invoker
as $$
  with users as (
    select p.id, p.created_at, coalesce(tz.name, p_default_tz) as tz
    from public.profiles p
    left join pg_timezone_names tz on tz.name = p.preferences->>'timezone'
  ),
  weeks as (
    select u.id, u.created_at, u.tz,
           (date_trunc('week', now() at time zone u.tz))::date - 7 as week_start
    from users u
  )
  select w.id, w.tz, w.week_start
  from weeks w
  where not exists (
    select 1 from public.weekly_reports r
    where r.user_id = w.id and r.week_start = w.week_start)
  order by w.created_at, w.id
  limit greatest(p_limit, 0);
$$;

revoke execute on function public.weekly_report_candidates(text, integer)
  from public, anon, authenticated;
grant execute on function public.weekly_report_candidates(text, integer) to service_role;
