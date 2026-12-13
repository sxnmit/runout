// A local database built from the real migrations, for tests. PGlite is
// Postgres compiled to run in Node, so the functions and grants behave as they
// do on Supabase, without reaching any hosted project.

import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const folder = new URL("../supabase/migrations/", import.meta.url);

/** Every migration script, in the order Supabase runs them (by file name). */
export const MIGRATION = readdirSync(folder)
  .filter((file) => /^\d{4}_.+\.sql$/.test(file))
  .sort()
  .map((file) => readFileSync(new URL(file, folder), "utf8"))
  .join("\n");

/**
 * A database set up the way Supabase sets one up: the roles, the realtime
 * publication, and its default grants, which give anon and authenticated every
 * new table and function in public unless a script takes them back by name.
 * `before` runs first, to stand in for a database an older script made.
 */
export async function freshDatabase(before = ""): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create publication supabase_realtime;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant all on functions to anon, authenticated;
  `);
  try {
    if (before) await db.exec(before);
    await db.exec(MIGRATION);
  } catch (e) {
    await db.close();
    throw e;
  }
  return db;
}
