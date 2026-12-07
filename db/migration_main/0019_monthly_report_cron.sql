-- 0019_monthly_report_cron.sql: call the protected Monthly Report endpoint (ADR-025)
-- Run: required, after 0018 and after the app endpoint is deployed. Safe to run again.
--      Needs the pg_cron and pg_net extensions and the Vault secrets of 0013.
-- Where: core project only (psc-main). Never on a shard project.
-- Applied: psc-main 2026-12-04
-- Effect: creates or replaces the monthly_reports cron job, which calls the app every ten
--         minutes on days 28 to 31 and 1 to 2 of each month (UTC). A user becomes a candidate
--         right after their own local month ends (about 23:59 on its last day), so the days
--         around the month end cover every time zone; day 1 and 2 catch up users that earlier
--         runs did not reach. Each call builds the Monthly Report and the Overview Report of at
--         most batch_size users ([monthly_report] in app_constants.toml). Runs with no
--         candidate do nothing. The app URL and cron secret are read from Supabase Vault at run
--         time; neither is stored here.
-- Vault: the same secrets as the Schedule reminder job (0013): schedule_app_url and
--         schedule_cron_secret. The app checks the secret against SCHEDULE_CRON_SECRET.
-- How: run 0013 first (it creates the extensions and explains the Vault secrets), then run
--       this file in the SQL Editor of psc-main. The app never runs this migration.
-- Check with: select * from cron.job where jobname = 'monthly_reports';
--         select * from cron.job_run_details order by start_time desc limit 20;
--         select status, content from net._http_response order by created desc limit 20;
-- Remove: select cron.unschedule('monthly_reports');

create extension if not exists pg_cron;
create extension if not exists pg_net;

do $monthly_reports$
begin
  if exists (
    select 1
    from cron.job
    where jobname = 'monthly_reports'
  ) then
    perform cron.unschedule('monthly_reports');
  end if;
end
$monthly_reports$;

select cron.schedule(
  'monthly_reports',
  '*/10 * 28-31,1,2 * *',
  $monthly_job$
    select net.http_post(
      url := concat(
        rtrim((
          select decrypted_secret
          from vault.decrypted_secrets
          where name = 'schedule_app_url'
          limit 1
        ), '/'),
        '/internal/monthly-reports/run'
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
  $monthly_job$
);
