// A local database built from the real migrations, for tests. PGlite is
// Postgres compiled to run in Node, so the functions and grants behave as they
// do on Supabase, without reaching any hosted project.

import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { storeOver, type Connection, type Store } from "./store.ts";
import { rankingsStoreOver, type RankingsStore } from "./rankings-store.ts";
import { membershipsStoreOver, type MembershipsStore } from "./memberships-store.ts";

const folder = new URL("../supabase/migrations/", import.meta.url);

const NAME = /^\d{4}_[a-z0-9_]+\.sql$/;

/**
 * Numbers the Coordinator has given to migrations in open pull requests, which
 * a later migration on this branch may skip until they land: 0007, 0008 and
 * 0010 for #79, #76 and #131, skipped by 0012 (logic migration slice 1). 0009
 * is unused for good (#80's team sign-ups were renumbered from it to 0226,
 * Dec 24) and so is 0015 (#137 was renumbered from it to 0011), so later
 * numbers always skip them. 0017 is #229's (slice 5, venue access), skipped by
 * #137's 0018 (the sign-up route's private code) until #229 lands. 0221 to
 * 0225 are the venue point of sale's (0221 to 0224) and #76's (0225, if it
 * is renumbered there), skipped by 0226 (team sign-ups) until they land. 0227
 * to 0232 are open pull requests' (leagues near you, league hall, admin
 * people, sign-up corrections, the complete export and one more), skipped by
 * 0233 (changing the sign-in email) until they land; 0234 (one device key for
 * one thing, PR 394) skips 0227 to 0233 the same way, and 0235 (the retention
 * jobs) and 0236 (devices in Download my data) skip 0233 and 0234 until they
 * land. 0237 and 0238 are this wave's open pull requests (Dec 25), skipped by
 * 0239 (claiming past results) until they land. 0240 to 0242 are the Dec 26
 * wave's other open pull requests, skipped by 0243 (a director's event at a
 * hall) until they land. 0244 to 0246 are open pull requests' (the member
 * list download, merging duplicate players, a hall's last owner deleting
 * their account), skipped by 0247 (where an event is, for its public pages)
 * until they land. A number in it that is present changes nothing.
 */
export const WAITING_FOR = ["0007", "0008", "0009", "0010", "0015", "0017", "0221", "0222", "0223", "0224", "0225", "0227", "0228", "0229", "0230", "0231", "0232", "0233", "0234", "0237", "0238", "0240", "0241", "0242", "0244", "0245", "0246"];

/**
 * Blocks of numbers handed to teams building in parallel (wave 11: 0100
 * Accounts, 0120 Leagues, 0140 Rankings, 0160 Drills, 0180 Memberships, 0190
 * Venue finder: the second half of 0180's block, built apart; then 0200 Phone
 * app, up to 0219; then 0221 Venue point of sale, up to 0239: decisions.md,
 * Dec 23, with team sign-ups at 0226, Dec 24). The
 * first file of a block may follow any lower number, so a block lands before
 * or after the others; inside a block the numbers run on with no gaps.
 */
export const BLOCK_STARTS = [100, 120, 140, 160, 180, 190, 200, 221];
const BLOCK_END = 240;

/**
 * The migration files in the order Supabase runs them (by file name). Throws,
 * naming the files, when a name is off the pattern or the numbers repeat or
 * skip: two branches that each add the next number would otherwise both run,
 * in an order nobody chose. Only the numbers in `waitingFor` may be skipped.
 */
export function migrationOrder(files: string[], waitingFor: string[] = WAITING_FOR): string[] {
  const visible = files.filter((file) => !file.startsWith("."));
  const misnamed = visible.filter((file) => !NAME.test(file));
  if (misnamed.length) {
    throw new Error(`Migration files must be named like 0003_short_name.sql (four digits, lower case): ${misnamed.join(", ")}`);
  }
  const sorted = [...visible].sort();
  const number = (n: number) => String(n).padStart(4, "0");
  let next = 1;
  sorted.forEach((file, i) => {
    const at = Number(file.slice(0, 4));
    const block = [...BLOCK_STARTS].reverse().find((start) => at >= start && at < BLOCK_END);
    if (block !== undefined && next <= block) next = block;
    // After the block's start, so a number waiting inside a block may be skipped too.
    while (waitingFor.includes(number(next)) && file.slice(0, 4) !== number(next)) next++;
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

/** The memberships routes' store over a local PGlite database, run as `role` as pgliteStore is. */
export function pgliteMembershipsStore(pg: PGlite, role: "runout_server" | "anon" | "authenticated" = "runout_server"): MembershipsStore {
  return membershipsStoreOver(pgliteConnection(pg, role));
}

/** pgliteStore's transactions, for stores kept in their own files (packages/db/src/league). */
export function pgliteConnection(pg: PGlite, role: "runout_server" | "anon" | "authenticated" = "runout_server"): Connection {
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

/** Made-up accounts and venues for the memberships tests: what membershipsTestStore and the Postgres checks start from. */
export type MembershipsSeed = {
  users: { id: string; name: string }[];
  venues: { id: string; name: string; currency?: string; staff: { userId: string; role: "owner" | "manager" | "staff" }[] }[];
  /** Runout events, with the SHA-256 (hex) of each one's director key. */
  events?: { id: string; name: string; keyHash: string }[];
};

const sqlText = (s: string) => `'${s.replaceAll("'", "''")}'`;

/** The SQL that writes a MembershipsSeed: auth users, their accounts, venues and venue staff. Run as the database owner. */
export function membershipsSeedSql(seed: MembershipsSeed): string {
  const lines: string[] = [];
  for (const u of seed.users) {
    lines.push(`insert into auth.users (id) values (${sqlText(u.id)}) on conflict do nothing;`);
    lines.push(`insert into public.accounts (user_id, display_name) values (${sqlText(u.id)}, ${sqlText(u.name)}) on conflict do nothing;`);
  }
  for (const v of seed.venues) {
    lines.push(
      `insert into venue.venues (id, name, timezone, currency) values (${sqlText(v.id)}, ${sqlText(v.name)}, 'America/Toronto', ${sqlText(v.currency ?? "CAD")});`,
    );
    for (const s of v.staff) lines.push(`insert into venue.staff (venue_id, user_id, role) values (${sqlText(v.id)}, ${sqlText(s.userId)}, ${sqlText(s.role)});`);
  }
  for (const e of seed.events ?? []) {
    const state = JSON.stringify({ id: e.id, name: e.name, date: "2027-02-06", entryFee: 30 });
    lines.push(`insert into public.tournaments (id, state) values (${sqlText(e.id)}, ${sqlText(state)}::jsonb);`);
    lines.push(`insert into public.tournament_keys (id, key_hash) values (${sqlText(e.id)}, ${sqlText(e.keyHash)});`);
  }
  return lines.join("\n");
}
