-- 0015_idempotency_and_versions.sql: idempotency keys and row versions for background writes
-- Run: required before the app accepts Idempotency-Key and If-Match (issue #148). Safe to run
--      again. Needs the pg_cron extension.
-- Where: core project only (psc-main). Never on a shard project.
-- Applied: not yet run on Supabase
-- Effect: creates public.idempotency_keys (one row per user and key) with RLS on and no policy,
--         and the pg_cron job purge_idempotency_keys (every hour, UTC) that deletes rows older
--         than 24 hours. Adds `version integer not null default 1` to profiles, scripts and
--         schedule_events, and a trigger on each that adds 1 on every update, so the app never
--         sets it. Existing rows start at version 1. Running again changes no data.
-- Why only these tables: they are the rows a user edits from the browser. schedule_checkins
--         is written once per day and session, and schedule_reminders only by the server.
-- Keys: the browser makes one random key per write (UUID) and sends it again on every retry.
--         request_hash is a SHA-256 of the method, path and body, so the same key with another
--         request is refused instead of returning the wrong answer.
-- How: on Supabase, enable pg_cron in Dashboard -> Database -> Extensions, then run this file
--         in the SQL Editor of psc-main. The app never runs it.
-- Check with: select * from public.idempotency_keys order by created_at desc limit 20;
--         select * from cron.job where jobname = 'purge_idempotency_keys';
--         select id, version from public.scripts order by created_at desc limit 5;
-- Remove: select cron.unschedule('purge_idempotency_keys');

create extension if not exists pg_cron;

-- ---------- idempotency keys ----------
create table if not exists public.idempotency_keys (
  user_id          uuid not null references auth.users(id) on delete cascade,
  key              text not null check (key ~ '^[A-Za-z0-9_-]{8,100}$'),
  request_hash     text not null check (request_hash ~ '^[0-9a-f]{64}$'),
  status           text not null default 'pending' check (status in ('pending', 'done')),
  response_status  integer check (response_status between 100 and 599),
  response         jsonb,
  created_at       timestamptz not null default now(),
  primary key (user_id, key),
  -- a finished request always has its answer
  check (status = 'pending' or response_status is not null)
);
create index if not exists idempotency_keys_created_at on public.idempotency_keys(created_at);

alter table public.idempotency_keys enable row level security;
-- No policy for anon / authenticated: only the service key reads or writes it.
grant select, insert, update, delete on public.idempotency_keys to service_role;

do $purge$
begin
    if exists (select 1 from cron.job where jobname = 'purge_idempotency_keys') then
        perform cron.unschedule('purge_idempotency_keys');
    end if;
end
$purge$;

-- The job runs as postgres and bypasses RLS intentionally, to clean rows of all users.
select cron.schedule('purge_idempotency_keys', '23 * * * *', $$
    delete from public.idempotency_keys where created_at < now() - interval '24 hours'
$$);

-- ---------- row versions ----------
alter table public.profiles        add column if not exists version integer not null default 1;
alter table public.scripts         add column if not exists version integer not null default 1;
alter table public.schedule_events add column if not exists version integer not null default 1;

-- Adds 1 to version on every update. A client cannot set it: any value it sends is replaced.
create or replace function public.bump_row_version()
returns trigger
language plpgsql
as $$
begin
  new.version := old.version + 1;
  return new;
end;
$$;

drop trigger if exists profiles_bump_version on public.profiles;
create trigger profiles_bump_version
  before update on public.profiles
  for each row execute function public.bump_row_version();

drop trigger if exists scripts_bump_version on public.scripts;
create trigger scripts_bump_version
  before update on public.scripts
  for each row execute function public.bump_row_version();

drop trigger if exists schedule_events_bump_version on public.schedule_events;
create trigger schedule_events_bump_version
  before update on public.schedule_events
  for each row execute function public.bump_row_version();
