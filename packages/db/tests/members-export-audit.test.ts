// Migration 0244 on PGlite: the audit entry for a hall's member list download.
// Only an owner or a manager of that hall can have one written; the entry holds
// the account, the hall's id and the row count, nothing else; only the server's
// login may call it; and the file runs again safely, keeping every other block's
// audit actions. The route over it: packages/api/tests/members-export-routes.test.ts.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { freshDatabase } from "../src/local.ts";

const OWNER = "00000000-0000-4000-8000-0000000000d1";
const MANAGER = "00000000-0000-4000-8000-0000000000d2";
const STAFF = "00000000-0000-4000-8000-0000000000d3";
const PLAYER = "00000000-0000-4000-8000-00000000000a";
const OTHER_OWNER = "00000000-0000-4000-8000-0000000000d4";
const SHY = "20000000-0000-4000-8000-000000000001";
const OTHER = "20000000-0000-4000-8000-000000000002";
const M0244 = readFileSync(new URL("../supabase/migrations/0244_members_export_audit.sql", import.meta.url), "utf8");

async function database() {
  const db = await freshDatabase();
  await db.exec(`
    insert into auth.users (id) values ('${OWNER}'), ('${MANAGER}'), ('${STAFF}'), ('${PLAYER}'), ('${OTHER_OWNER}');
    insert into venue.venues (id, name, timezone, currency) values ('${SHY}', 'Shy Lounge', 'America/Toronto', 'CAD'), ('${OTHER}', 'Other Hall', 'America/Toronto', 'CAD');
    insert into venue.staff (venue_id, user_id, role) values
      ('${SHY}', '${OWNER}', 'owner'), ('${SHY}', '${MANAGER}', 'manager'), ('${SHY}', '${STAFF}', 'staff'), ('${OTHER}', '${OTHER_OWNER}', 'owner');
  `);
  return db;
}

/** Calls the function as the server's login, the way the deployed server does. */
async function asServer(db: PGlite, actor: string | null, venue: string | null, rows: number | null) {
  await db.exec("set role runout_server");
  try {
    await db.query("select public.server_venue_members_exported($1::uuid, $2::uuid, $3::int)", [actor, venue, rows]);
    return "ok";
  } catch (e) {
    return (e as { code?: string }).code ?? "error";
  } finally {
    await db.exec("reset role");
  }
}

const entries = async (db: PGlite) =>
  (await db.query<{ actor: string | null; subject: string | null; detail: Record<string, unknown> }>(
    "select actor::text as actor, subject::text as subject, detail from public.audit_log where action = 'venue.members_exported' order by id",
  )).rows;

test("an owner or a manager of the hall: one entry with the account, the hall's id and the row count only", async () => {
  const db = await database();
  assert.equal(await asServer(db, OWNER, SHY, 12), "ok");
  assert.equal(await asServer(db, MANAGER, SHY, 0), "ok");
  assert.deepEqual(await entries(db), [
    { actor: OWNER, subject: null, detail: { venueId: SHY, rows: 12 } },
    { actor: MANAGER, subject: null, detail: { venueId: SHY, rows: 0 } },
  ]);
});

test("anyone else is refused (42501) and nothing is written: plain staff, a player, another hall's owner, no such hall", async () => {
  const db = await database();
  for (const [actor, venue] of [
    [STAFF, SHY],
    [PLAYER, SHY],
    [OTHER_OWNER, SHY],
    [OWNER, OTHER],
    [OWNER, "20000000-0000-4000-8000-0000000000ff"],
  ]) {
    assert.equal(await asServer(db, actor, venue, 3), "42501", `${actor} at ${venue}`);
  }
  for (const [actor, venue, rows] of [
    [null, SHY, 1],
    [OWNER, null, 1],
    [OWNER, SHY, null],
    [OWNER, SHY, -1],
  ] as const) {
    assert.equal(await asServer(db, actor, venue, rows), "22023", `${actor} ${venue} ${rows}`);
  }
  assert.deepEqual(await entries(db), []);
  // A role taken away counts at once.
  await db.exec(`delete from venue.staff where user_id = '${MANAGER}'`);
  assert.equal(await asServer(db, MANAGER, SHY, 1), "42501");
  assert.deepEqual(await entries(db), []);
});

test("only the server's login may call it; it runs as its owner with an empty search path", async () => {
  const db = await database();
  for (const role of ["anon", "authenticated"]) {
    const { rows } = await db.query<{ ok: boolean }>(`select has_function_privilege('${role}', 'public.server_venue_members_exported(uuid, uuid, integer)', 'execute') as ok`);
    assert.equal(rows[0].ok, false, role);
  }
  const server = await db.query<{ ok: boolean }>("select has_function_privilege('runout_server', 'public.server_venue_members_exported(uuid, uuid, integer)', 'execute') as ok");
  assert.equal(server.rows[0].ok, true);
  const { rows } = await db.query<{ definer: boolean; config: string[] | null }>(
    "select prosecdef as definer, proconfig as config from pg_proc where oid = 'public.server_venue_members_exported(uuid, uuid, integer)'::regprocedure",
  );
  assert.deepEqual(rows[0], { definer: true, config: ['search_path=""'] });
  // The server's login still can't write the audit log itself.
  await db.exec("set role runout_server");
  await assert.rejects(db.query(`insert into public.audit_log (actor, action) values ('${OWNER}', 'venue.members_exported')`));
  await db.exec("reset role");
});

test("0244 runs again safely and keeps the other blocks' audit actions", async () => {
  const db = await database();
  assert.equal(await asServer(db, OWNER, SHY, 2), "ok");
  await db.exec(M0244);
  await db.exec(M0244);
  const { rows } = await db.query<{ def: string }>(
    "select pg_get_constraintdef(oid) as def from pg_constraint where conrelid = 'public.audit_log'::regclass and conname = 'audit_log_action_check'",
  );
  for (const action of ["venue.members_exported", "player.claimed", "player.linked", "signup.updated", "account.email_change_requested", "access.claimed", "venue.joined"]) {
    assert.ok(rows[0].def.includes(`'${action}'`), action);
  }
  assert.equal((await entries(db)).length, 1, "the entry survives a re-run");
  assert.equal(await asServer(db, MANAGER, SHY, 1), "ok");
  // Any other action is still refused.
  await assert.rejects(db.query(`insert into public.audit_log (actor, action) values ('${OWNER}', 'venue.members_dumped')`));
});
