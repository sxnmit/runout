// A local database built from the real migrations, for tests. PGlite is
// Postgres compiled to run in Node, so the functions and grants behave as they
// do on Supabase, without reaching any hosted project.

import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const folder = new URL("../supabase/migrations/", import.meta.url);

const NAME = /^\d{4}_[a-z0-9_]+\.sql$/;

/**
 * The migration files in the order Supabase runs them (by file name). Throws,
 * naming the files, when a name is off the pattern or the numbers repeat or
 * skip: two branches that each add the next number would otherwise both run,
 * in an order nobody chose.
 */
export function migrationOrder(files: string[]): string[] {
  const visible = files.filter((file) => !file.startsWith("."));
  const misnamed = visible.filter((file) => !NAME.test(file));
  if (misnamed.length) {
    throw new Error(`Migration files must be named like 0003_short_name.sql (four digits, lower case): ${misnamed.join(", ")}`);
  }
  const sorted = [...visible].sort();
  sorted.forEach((file, i) => {
    const expected = String(i + 1).padStart(4, "0");
    if (file.slice(0, 4) === expected) return;
    const same = sorted.filter((f) => f.slice(0, 4) === file.slice(0, 4));
    throw new Error(
      same.length > 1
        ? `Migration number ${file.slice(0, 4)} is used twice: ${same.join(", ")}. Renumber one of them.`
        : `Migration ${expected} is missing: after ${sorted[i - 1] ?? "the start"} comes ${file}. Number them 0001, 0002, ... with no gaps.`,
    );
  });
  return sorted;
}

/** Every migration script, joined in the order Supabase runs them. */
export const MIGRATION = migrationOrder(readdirSync(folder))
  .map((file) => readFileSync(new URL(file, folder), "utf8"))
  .join("\n");

/**
 * What Supabase sets up before any script runs: the roles, the realtime
 * publication, its default grants, which give anon and authenticated every
 * new table and function in public unless a script takes them back by name,
 * and a stand-in for its auth schema. auth.uid() reads the signed-in user from
 * the request settings as Supabase's does, so a test signs someone in with
 * `select set_config('request.jwt.claim.sub', '<user id>', false)`. Roles
 * belong to the whole server, so they are made only if missing.
 */
export const SUPABASE_SETUP = `
  do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
  do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
  create publication supabase_realtime;
  alter default privileges in schema public grant all on tables to anon, authenticated;
  alter default privileges in schema public grant all on functions to anon, authenticated;
  create schema auth;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as $$
    select coalesce(
      nullif(current_setting('request.jwt.claim.sub', true), ''),
      nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'
    )::uuid
  $$;
  grant usage on schema auth to anon, authenticated;
`;

/**
 * A fresh in-memory database set up the way Supabase sets one up
 * (SUPABASE_SETUP), with every migration run. `before` runs first, to stand in
 * for a database an older script made.
 */
export async function freshDatabase(before = ""): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(SUPABASE_SETUP);
  try {
    if (before) await db.exec(before);
    await db.exec(MIGRATION);
  } catch (e) {
    await db.close();
    throw e;
  }
  return db;
}
