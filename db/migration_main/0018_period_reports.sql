-- 0018_period_reports.sql: Monthly Report and Overview Report table and the job's user list (ADR-025)
-- Run: required, once, before the monthly report routes are used (after 0016).
--      Safe to run again: the table and indexes are skipped when they exist and the function is
--      replaced. A later column or check change needs a new migration with alter table.
-- Where: core project only (psc-main). Never on a shard project.
-- Applied: psc-main 2026-12-04
-- Effect: creates public.period_reports (RLS on, no policy) and
--         public.monthly_report_candidates(), which only the service key can run. No existing
--         row changes.
-- Rows: kind 'monthly' is one row per user and month; period_start is the first day (local
--         date) of the reported month in the user's time zone. kind 'overview' is one row per
--         user, replaced by each new Overview Report; period_start is the first day of the month
--         the job ran for. basis 'none' marks a month with no session, so the job does not look
--         at that user again for that month; the read routes never return such a row.
-- How: run this file in the Supabase SQL Editor of psc-main. The app never runs it.
-- Check with: select user_id, kind, period_start, basis, source, emailed_at
--         from public.period_reports order by created_at desc limit 20;
--         select * from public.monthly_report_candidates('Asia/Ho_Chi_Minh', 10);
-- Remove: drop function if exists public.monthly_report_candidates(text, integer);
--         drop table if exists public.period_reports;

create table if not exists public.period_reports (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users(id) on delete cascade,
  kind         text not null check (kind in ('monthly', 'overview')),
  period_start date not null check (extract(day from period_start) = 1),
  period_end   date not null check (period_end >= period_start),
  timezone     text not null check (char_length(timezone) between 1 and 64),
  basis        text not null check (basis in ('month', 'all', 'none')),
  -- No foreign key: the sessions live on the user's shard project (ADR-012).
  session_ids  uuid[] not null default '{}',
  stats        jsonb not null default '{}'::jsonb,
  narrative    jsonb null,
  plan         jsonb null,
  source       text not null check (source in ('cerebras', 'rule', 'none')),
  created_at   timestamptz not null default now(),
  emailed_at   timestamptz null,
  -- one Monthly Report per user and month: a second run inserts nothing and sends no email
  constraint period_reports_user_kind_start unique (user_id, kind, period_start),
  constraint period_reports_basis check (
    (kind = 'monthly' and basis in ('month', 'none'))
    or (kind = 'overview' and basis = 'all')),
  constraint period_reports_none check (
    (basis = 'none') = (source = 'none')
    and (basis = 'none') = (cardinality(session_ids) = 0))
);
-- one Overview Report per user
create unique index if not exists period_reports_one_overview
  on public.period_reports(user_id) where kind = 'overview';
create index if not exists period_reports_user_kind_start_desc
  on public.period_reports(user_id, kind, period_start desc);

alter table public.period_reports enable row level security;
-- No policy for anon / authenticated: only the service key reads or writes it.
grant select, insert, update, delete on public.period_reports to service_role;

-- Users whose last full month (day 1 00:00 to the last day 24:00 in their own time zone) has no
-- Monthly Report row yet, oldest account first, at most p_limit. An unknown or missing time zone
-- name counts as p_default_tz. month_start is the first day of that last month.
create or replace function public.monthly_report_candidates(
  p_default_tz text,
  p_limit integer
)
returns table (user_id uuid, timezone text, month_start date)
language sql
stable
security invoker
as $$
  with users as (
    select p.id, p.created_at, coalesce(tz.name, p_default_tz) as tz
    from public.profiles p
    left join pg_timezone_names tz on tz.name = p.preferences->>'timezone'
  ),
  months as (
    select u.id, u.created_at, u.tz,
           (date_trunc('month', now() at time zone u.tz) - interval '1 month')::date
             as month_start
    from users u
  )
  select m.id, m.tz, m.month_start
  from months m
  where not exists (
    select 1 from public.period_reports r
    where r.user_id = m.id and r.kind = 'monthly' and r.period_start = m.month_start)
  order by m.created_at, m.id
  limit greatest(p_limit, 0);
$$;

revoke execute on function public.monthly_report_candidates(text, integer)
  from public, anon, authenticated;
grant execute on function public.monthly_report_candidates(text, integer) to service_role;
