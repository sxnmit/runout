// Migration 0235 on PGlite: the retention jobs run by themselves. 0101 and 0200
// schedule their daily pg_cron jobs only when pg_cron is already there, and
// staging had none, so 0235 turns pg_cron on where the database lets it and
// schedules both jobs. PGlite has no pg_cron, so it shows the "can't be made"
// path for real (the file still succeeds); a stand-in cron.schedule, which
// replaces a job by name as pg_cron's does, shows the scheduling path.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { RETENTION_DAYS } from "@runout/domain/accounts";
import { freshDatabase } from "../src/local.ts";

const file = (name: string) => readFileSync(new URL(`../supabase/migrations/${name}`, import.meta.url), "utf8");
const M0235 = file("0235_retention_jobs.sql");

/** Every cron.schedule('name', 'schedule', $job$command$job$) in a migration's text. */
function schedules(sql: string): { name: string; schedule: string; command: string }[] {
  return [...sql.matchAll(/cron\.schedule\('([^']+)', '([^']+)', \$job\$(.*?)\$job\$\)/g)].map((m) => ({ name: m[1], schedule: m[2], command: m[3] }));
}

/** A cron schema with pg_cron's cron.schedule(text, text, text): insert, or replace the job of the same name. */
async function fakeCron(db: PGlite) {
  await db.exec(`
    create schema cron;
    create table cron.job (jobid bigserial primary key, jobname text unique, schedule text not null, command text not null, username text not null default current_user, active boolean not null default true);
    create function cron.schedule(job_name text, schedule text, command text) returns bigint language sql as $f$
      insert into cron.job (jobname, schedule, command) values (job_name, schedule, command)
      on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command
      returning jobid
    $f$;
  `);
}

const jobs = async (db: PGlite) =>
  (await db.query<{ jobname: string; schedule: string; command: string }>("select jobname, schedule, command from cron.job order by jobname")).rows;

test("0235 schedules exactly what 0101 and 0200 would: the same names, times and commands", () => {
  const before = [...schedules(file("0101_accounts_retention.sql")), ...schedules(file("0200_push_tokens.sql"))];
  assert.deepEqual(before.map((j) => j.name), ["runout-audit-retention", "runout-push-purge"]);
  assert.deepEqual(schedules(M0235), before);
  assert.match(before[0].command, new RegExp(`interval '${RETENTION_DAYS.auditLog} days'`), "the audit job keeps the domain's audit log period");
});

test("0235 without pg_cron (PGlite): the extension can't be made, the file still succeeds, nothing is scheduled; again on a re-run", async () => {
  const db = await freshDatabase(); // freshDatabase ran every migration, 0235 included
  assert.equal((await db.query("select 1 from pg_extension where extname = 'pg_cron'")).rows.length, 0);
  assert.equal((await db.query("select 1 from pg_namespace where nspname = 'cron'")).rows.length, 0, "no cron schema was left behind");
  await db.exec(M0235);
  await db.exec(M0235);
  assert.equal((await db.query<{ p: string | null }>("select to_regprocedure('cron.schedule(text,text,text)')::text as p")).rows[0].p, null);
  await db.close();
});

test("0235 with pg_cron: both jobs scheduled once, a re-run replaces them by name, and each command runs", async () => {
  const db = await freshDatabase();
  await fakeCron(db);
  await db.exec(M0235);
  const expected = [
    { jobname: "runout-audit-retention", schedule: "17 3 * * *", command: "select public.server_audit_purge(null, now() - interval '730 days')" },
    { jobname: "runout-push-purge", schedule: "23 4 * * *", command: "select public.push_purge()" },
  ];
  assert.deepEqual(await jobs(db), expected);
  // A project where 0101 and 0200 already scheduled them (pg_cron was on) ends with the same two.
  await db.exec(file("0101_accounts_retention.sql"));
  await db.exec(file("0200_push_tokens.sql"));
  await db.exec(M0235);
  assert.deepEqual(await jobs(db), expected);
  // The commands are real calls: run each as pg_cron would.
  await db.exec(`insert into auth.users (id) values ('00000000-0000-4000-8000-0000000000a1');
    insert into public.audit_log (at, actor, subject, action) values (now() - interval '800 days', null, null, 'account.created'), (now(), null, null, 'account.created');`);
  for (const job of expected) await db.exec(job.command);
  const left = await db.query<{ old: number }>("select count(*) filter (where at < now() - interval '730 days')::int as old from public.audit_log");
  assert.equal(left.rows[0].old, 0, "the audit job removed the entry older than 730 days");
  await db.close();
});

test("0235 with pg_cron that refuses a job fails, rather than leaving retention silently off", async () => {
  const db = await freshDatabase();
  await db.exec(`create schema cron;
    create function cron.schedule(job_name text, schedule text, command text) returns bigint language plpgsql as $f$
    begin raise exception 'can only create jobs in database postgres'; end $f$;`);
  await assert.rejects(db.exec(M0235), /can only create jobs/);
  await db.close();
});
