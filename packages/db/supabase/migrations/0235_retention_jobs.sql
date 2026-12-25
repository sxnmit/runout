-- The retention jobs run by themselves (Dec 25). 0101 (the audit log, daily
-- at 03:17 UTC) and 0200 (phone push tokens, daily at 04:23 UTC) schedule a
-- pg_cron job only where the project already has pg_cron, and staging didn't:
-- a read of runout_local showed no pg_cron, so neither job was ever made and
-- the audit log and push tokens were cleared only by hand or a little at a
-- time. This file turns pg_cron on where the database lets it, then schedules
-- both jobs, with the same names, times and commands as 0101 and 0200.
--
-- Turning it on: Supabase's documented SQL (docs: Cron > Install):
--   create extension pg_cron with schema pg_catalog;
--   grant usage on schema cron to postgres;
--   grant all privileges on all tables in schema cron to postgres;
-- On Supabase the postgres role may create pg_cron (it is on Supabase's list
-- of extensions a project may turn on, and its library is preloaded). Where
-- the extension can't be made (a plain Postgres without pg_cron, PGlite in
-- tests, a role without the right), the error is caught, a notice says why,
-- and nothing is scheduled: the file still succeeds, as 0101 and 0200 do, and
-- an admin's POST /api/v1/admin/audit/purge stays the fallback for the audit
-- log. The grants run in their own caught block, so a refused grant never
-- takes the extension back.
--
-- Scheduling: only when cron.schedule(text, text, text) exists. cron.schedule
-- replaces a job of the same name, so a project that already had both jobs
-- (because pg_cron was on when 0101 and 0200 ran) keeps exactly two. If
-- pg_cron is there but refuses the job, the file fails, since that is a real
-- fault to fix, not a missing extension.
--
-- Each job runs as the role that runs this file (pg_cron records it). Both
-- functions are security definer and owned by the migration role, as 0100
-- and 0200 made them. To check on a project:
--   select jobname, schedule, command, active from cron.job where jobname like 'runout-%';
--   select jobid, status, start_time from cron.job_run_details order by start_time desc limit 10;
--
-- Changes no table and no grant of Runout's own. Depends on 0100, 0101 and
-- 0200. Safe to run more than once.
--
-- To take it back: select cron.unschedule('runout-audit-retention');
-- select cron.unschedule('runout-push-purge'); and, only if nothing else uses
-- it, drop extension pg_cron (that deletes every job).

do $migration$
declare
  v_why text;
begin
  if not exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron') then
    begin
      create extension if not exists pg_cron with schema pg_catalog;
    exception when others then
      v_why := sqlerrm;
    end;
  end if;

  if pg_catalog.to_regprocedure('cron.schedule(text,text,text)') is null then
    raise notice 'pg_cron could not be turned on here (%): the audit log and push token retention jobs are not scheduled (run POST /api/v1/admin/audit/purge as an admin, or turn on pg_cron in Supabase: Database > Extensions, and run 0235 again).',
      coalesce(v_why, 'no cron.schedule after create extension');
    return;
  end if;

  if exists (select 1 from pg_catalog.pg_roles where rolname = 'postgres')
     and exists (select 1 from pg_catalog.pg_namespace where nspname = 'cron') then
    begin
      grant usage on schema cron to postgres;
      grant all privileges on all tables in schema cron to postgres;
    exception when others then
      raise notice 'pg_cron is on, but its grants to postgres were refused (%); the jobs are still scheduled.', sqlerrm;
    end;
  end if;

  -- The same names, times and commands as 0101 and 0200 (pinned by packages/db/tests/retention-jobs.test.ts).
  execute $sql$select cron.schedule('runout-audit-retention', '17 3 * * *', $job$select public.server_audit_purge(null, now() - interval '730 days')$job$)$sql$;
  execute $sql$select cron.schedule('runout-push-purge', '23 4 * * *', $job$select public.push_purge()$job$)$sql$;
end
$migration$;
