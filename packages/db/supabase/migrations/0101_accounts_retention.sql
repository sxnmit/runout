-- Accounts area: the audit log's retention runs by itself. Where the project
-- has pg_cron (Supabase: Database > Extensions), a daily job removes audit
-- entries older than 730 days (packages/domain RETENTION_DAYS.auditLog,
-- docs/legal/retention.md) and records the purge itself. Where it hasn't
-- (a plain Postgres, PGlite in tests), nothing is scheduled and an admin runs
-- POST /api/v1/admin/audit/purge instead. Safe to run more than once: the job
-- is replaced by name. Changes no data. The same run empties account_deletions
-- (0100, D-A09).

do $migration$
begin
  if exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron') then
    execute $sql$select cron.schedule('runout-audit-retention', '17 3 * * *', $job$select public.server_audit_purge(null, now() - interval '730 days')$job$)$sql$;
  else
    raise notice 'pg_cron is not installed: the audit log retention job is not scheduled (run POST /api/v1/admin/audit/purge as an admin).';
  end if;
end
$migration$;
