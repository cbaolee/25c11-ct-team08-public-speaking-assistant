-- 0017_weekly_report_cron.sql: call the protected Weekly Report endpoint (ADR-023)
-- Run: required, after 0016 and after the app endpoint is deployed. Safe to run again.
--      Needs the pg_cron and pg_net extensions and the Vault secrets of 0013.
-- Where: core project only (psc-main). Never on a shard project.
-- Applied: 2026-12-04 (psc-main)
-- Effect: creates or replaces the weekly_reports cron job, which calls the app every ten
--         minutes on Monday and Tuesday (UTC). Each call builds the reports of at most
--         batch_size users ([weekly_report] in app_constants.toml) whose last full local week
--         has no report yet; Tuesday catches up users that Monday did not reach. The app URL
--         and cron secret are read from Supabase Vault at run time; neither is stored here.
-- Vault: the same secrets as the Schedule reminder job (0013): schedule_app_url and
--         schedule_cron_secret. The app checks the secret against SCHEDULE_CRON_SECRET.
-- How: run 0013 first (it creates the extensions and explains the Vault secrets), then run
--       this file in the SQL Editor of psc-main. The app never runs this migration.
-- Check with: select * from cron.job where jobname = 'weekly_reports';
--         select * from cron.job_run_details order by start_time desc limit 20;
--         select status, content from net._http_response order by created desc limit 20;
-- Remove: select cron.unschedule('weekly_reports');

create extension if not exists pg_cron;
create extension if not exists pg_net;

do $weekly_reports$
begin
  if exists (
    select 1
    from cron.job
    where jobname = 'weekly_reports'
  ) then
    perform cron.unschedule('weekly_reports');
  end if;
end
$weekly_reports$;

select cron.schedule(
  'weekly_reports',
  '*/10 * * * 1,2',
  $weekly_job$
    select net.http_post(
      url := concat(
        rtrim((
          select decrypted_secret
          from vault.decrypted_secrets
          where name = 'schedule_app_url'
          limit 1
        ), '/'),
        '/internal/weekly-reports/run'
      ),
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'X-Cron-Secret', (
          select decrypted_secret
          from vault.decrypted_secrets
          where name = 'schedule_cron_secret'
          limit 1
        )
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 120000
    );
  $weekly_job$
);
