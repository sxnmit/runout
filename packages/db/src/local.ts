// A local database built from the real migrations, for tests. PGlite is
// Postgres compiled to run in Node, so the functions and grants behave as they
// do on Supabase, without reaching any hosted project.

import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { storeOver, type Connection, type Store } from "./store.ts";
import { rankingsStoreOver, type RankingsStore } from "./rankings-store.ts";

const folder = new URL("../supabase/migrations/", import.meta.url);

const NAME = /^\d{4}_[a-z0-9_]+\.sql$/;

/**
 * Numbers the Coordinator has given to migrations in open pull requests, which
 * a later migration on this branch may skip until they land: 0007 to 0010 for
 * #79, #76, #80 and #131, skipped by 0012 (logic migration slice 1). 0015 is
 * unused for good (#137 was renumbered from it to 0011), so 0016 (slice 4)
 * always skips it. 0017 is #229's (slice 5, venue access), skipped by #137's
 * 0018 (the sign-up route's private code) until #229 lands. Once 0007 to 0010
 * and 0017 are on dev only "0015" stays; a number in it that is present
 * changes nothing.
 */
export const WAITING_FOR = ["0007", "0008", "0009", "0010", "0015", "0017"];

/**
<<<<<<< HEAD
 * From 0100 on, numbers come in blocks of 20, one block per area of the
 * build (docs in build scope, Dec 17): 0100-0119 accounts, 0120-0139
 * leagues, 0140-0159 rankings, 0160-0179 drills, 0180-0199 memberships, and
 * so on. Areas build in parallel, so a block may be missing or partly used;
 * inside a block the numbers still run from its first one with no gap, so
 * two branches of one area can't both take the next number unnoticed.
 */
export const BLOCK_START = 100;
export const BLOCK_SIZE = 20;
=======
 * Blocks of numbers handed to teams building in parallel (wave 11: 0100
 * Accounts, 0120 Leagues, 0140 Rankings, 0160 Drills, 0180 Memberships). The
 * first file of a block may follow any lower number, so a block lands before
 * or after the others; inside a block the numbers run on with no gaps.
 */
export const BLOCK_STARTS = [100, 120, 140, 160, 180];
const BLOCK_END = 200;
>>>>>>> origin/dev

/**
 * The migration files in the order Supabase runs them (by file name). Throws,
 * naming the files, when a name is off the pattern or the numbers repeat or
 * skip: two branches that each add the next number would otherwise both run,
 * in an order nobody chose. Only the numbers in `waitingFor` may be skipped,
 * below BLOCK_START; from there each block starts at its own first number.
 */
export function migrationOrder(files: string[], waitingFor: string[] = WAITING_FOR): string[] {
  const visible = files.filter((file) => !file.startsWith("."));
  const misnamed = visible.filter((file) => !NAME.test(file));
  if (misnamed.length) {
    throw new Error(`Migration files must be named like 0003_short_name.sql (four digits, lower case): ${misnamed.join(", ")}`);
  }
  const sorted = [...visible].sort();
  const number = (n: number) => String(n).padStart(4, "0");
  const blockOf = (n: number) => (n < BLOCK_START ? -1 : Math.floor((n - BLOCK_START) / BLOCK_SIZE));
  let next = 1;
  sorted.forEach((file, i) => {
<<<<<<< HEAD
    const actual = Number(file.slice(0, 4));
    const previous = i === 0 ? 0 : Number(sorted[i - 1].slice(0, 4));
    // The first file of a block starts that block's count at the block's own first number.
    if (actual >= BLOCK_START && blockOf(actual) !== blockOf(previous)) next = BLOCK_START + blockOf(actual) * BLOCK_SIZE;
    while (next < BLOCK_START && waitingFor.includes(number(next)) && file.slice(0, 4) !== number(next)) next++;
=======
    while (waitingFor.includes(number(next)) && file.slice(0, 4) !== number(next)) next++;
    const at = Number(file.slice(0, 4));
    const block = [...BLOCK_STARTS].reverse().find((start) => at >= start && at < BLOCK_END);
    if (block !== undefined && next <= block) next = block;
>>>>>>> origin/dev
    const expected = number(next++);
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

/**
 * The migration scripts joined in the order Supabase runs them, leaving out
 * the numbers in `without`: a database a script has not reached yet, such as
 * staging before this branch's migrations run, for tests that the code copes.
 */
export function migrationScript(without: string[] = []): string {
  return migrationOrder(readdirSync(folder))
    .filter((file) => !without.includes(file.slice(0, 4)))
    .map((file) => readFileSync(new URL(file, folder), "utf8"))
    .join("\n");
}

/** Every migration script, joined in the order Supabase runs them. */
export const MIGRATION = migrationScript();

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
 * (SUPABASE_SETUP), with every migration run (or `script`, from
 * migrationScript). `before` runs first, to stand in for a database an older
 * script made.
 */
export async function freshDatabase(before = "", script = MIGRATION): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(SUPABASE_SETUP);
  try {
    if (before) await db.exec(before);
    await db.exec(script);
  } catch (e) {
    await db.close();
    throw e;
  }
  return db;
}

/**
 * The server routes' store over a local PGlite database, each transaction run
 * as `role` (the server's role unless a test says otherwise), so a test has
 * exactly the access the deployed server has. PGlite is one connection, so
 * transactions run one after another; the real races are in the race tests.
 */
export function pgliteStore(pg: PGlite, role: "runout_server" | "anon" | "authenticated" = "runout_server"): Store {
  return storeOver(pgliteConnection(pg, role));
}

/** The rankings routes' store over a local PGlite database, run as `role` as pgliteStore is. */
export function pgliteRankingsStore(pg: PGlite, role: "runout_server" | "anon" | "authenticated" = "runout_server"): RankingsStore {
  return rankingsStoreOver(pgliteConnection(pg, role));
}

function pgliteConnection(pg: PGlite, role: string): Connection {
  return {
    transaction: (fn) =>
      pg.transaction(async (tx) => {
        await tx.query(`set local role ${role}`);
        return fn({
          async query(text, params = []) {
            const result = await tx.query<never>(text, params);
            return { rows: result.rows, count: result.affectedRows ?? result.rows.length };
          },
        });
      }),
  };
}
