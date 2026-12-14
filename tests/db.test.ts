// Runs the real database script on a real Postgres engine (PGlite, Postgres
// compiled to run in Node) and checks the rules the app depends on: who can
// read, who can write, and that a save based on an older version is refused.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { PROBE } from "../lib/health.ts";

const MIGRATION = readFileSync(new URL("../supabase/migrations/0001_tournaments.sql", import.meta.url), "utf8");
const KEY = "k".repeat(24);
const OTHER_KEY = "x".repeat(24);

/** A database set up the way Supabase sets one up: the roles, the realtime publication, open default grants. */
async function freshDatabase(before = ""): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create publication supabase_realtime;
    alter default privileges in schema public grant all on tables to anon, authenticated;
  `);
  if (before) await db.exec(before);
  await db.exec(MIGRATION);
  return db;
}

type SaveResult = { status: "saved" | "stale"; rev: number };

async function save(db: PGlite, id: string, key: string, state: object, priv: object | null, baseRev: number | null) {
  const { rows } = await db.query<{ r: SaveResult }>("select public.save_tournament($1, $2, $3, $4, $5) as r", [
    id,
    key,
    JSON.stringify(state),
    priv && JSON.stringify(priv),
    baseRev,
  ]);
  return rows[0].r;
}

const publicRow = async (db: PGlite, id: string) =>
  (await db.query<{ state: { n?: string }; rev: number }>("select state, rev from public.tournaments where id = $1", [id])).rows[0];

async function refuses(run: () => Promise<unknown>, message: RegExp) {
  await assert.rejects(run, (e: Error) => message.test(e.message));
}

test("the script can be run twice", async () => {
  const db = await freshDatabase();
  await db.exec(MIGRATION);
  await db.close();
});

test("a save based on an older version is refused, so no device overwrites another", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "event001";

  assert.deepEqual(await save(db, id, KEY, { id, n: "created" }, { id, secret: 1 }, 0), { status: "saved", rev: 1 });
  // The phone, which has seen revision 1, saves again.
  assert.deepEqual(await save(db, id, KEY, { id, n: "phone" }, { id, secret: 2 }, 1), { status: "saved", rev: 2 });
  // The laptop still thinks revision 1 is current. Its save must not land.
  assert.deepEqual(await save(db, id, KEY, { id, n: "laptop" }, { id, secret: 3 }, 1), { status: "stale", rev: 2 });
  const row = await publicRow(db, id);
  assert.equal(row.state.n, "phone");
  assert.equal(row.rev, 2);
  // Once the laptop has caught up to revision 2, its save goes through.
  assert.deepEqual(await save(db, id, KEY, { id, n: "laptop" }, { id, secret: 3 }, 2), { status: "saved", rev: 3 });
  // A refused save changes neither the public nor the private copy.
  await save(db, id, KEY, { id, n: "late" }, { id, secret: 99 }, 1);
  const loaded = (await db.query<{ e: { private: { secret: number }; rev: number } }>("select public.load_event($1, $2) as e", [id, KEY])).rows[0].e;
  assert.deepEqual([loaded.private.secret, loaded.rev], [3, 3]);
  await db.close();
});

test("the key is checked, and bad input is refused", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "event002";
  await save(db, id, KEY, { id }, { id, secret: "phone number" }, 0);

  await refuses(() => save(db, id, OTHER_KEY, { id, n: "hijack" }, null, 1), /wrong key/);
  await refuses(() => db.query("select public.load_private($1, $2)", [id, OTHER_KEY]), /wrong key/);
  await refuses(() => db.query("select public.load_event($1, $2)", [id, OTHER_KEY]), /wrong key/);
  await refuses(() => save(db, id, KEY, { id: "other" }, null, 1), /bad state/);
  await refuses(() => save(db, "BAD ID", KEY, { id: "BAD ID" }, null, 0), /bad id or key/);
  await refuses(() => save(db, "event003", "short", { id: "event003" }, null, 0), /bad id or key/);
  assert.equal((await publicRow(db, id)).rev, 1, "nothing above changed the event");
  await db.close();
});

// #156: in SQL a comparison with null is null, not true or false, and a plpgsql
// `if` on null does not raise, so a null key once skipped every key check.

/** save_tournament with any argument left null, as anyone can send it over the API. */
const saveRaw = (db: PGlite, id: string | null, key: string | null, state: object | null, priv: object | null, baseRev: number | null) =>
  db.query("select public.save_tournament($1, $2, $3, $4, $5)", [id, key, state && JSON.stringify(state), priv && JSON.stringify(priv), baseRev]);

/** Every stored event and key row, read as the database's owner. */
async function everything(db: PGlite) {
  await db.exec("reset role");
  const { rows } = await db.query<{ all: unknown }>(`
    select jsonb_build_object(
      'tournaments', (select jsonb_agg(t order by t.id) from public.tournaments t),
      'keys', (select jsonb_agg(k order by k.id) from public.tournament_keys k)
    ) as all`);
  await db.exec("set role anon");
  return rows[0].all;
}

test("a save with a missing key, id or state is refused and changes nothing, for an existing event and a new one", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "event156";
  const fresh = "new00156";
  await save(db, id, KEY, { id, n: "director" }, { id, secret: "phones" }, 0);
  const before = await everything(db);

  for (const target of [id, fresh]) {
    const state = { id: target, n: "hijack", updatedAt: 99999999999999 };
    for (const baseRev of [1, null]) {
      await refuses(() => saveRaw(db, target, null, state, { id: target, secret: "gone" }, baseRev), /bad id or key/);
      await refuses(() => saveRaw(db, target, null, state, null, baseRev), /bad id or key/);
      await refuses(() => saveRaw(db, null, KEY, state, null, baseRev), /bad id or key/);
      await refuses(() => saveRaw(db, null, null, null, null, baseRev), /bad id or key/);
      await refuses(() => saveRaw(db, target, KEY, null, null, baseRev), /bad state/);
      await refuses(() => saveRaw(db, target, KEY, null, { id: target, secret: "gone" }, baseRev), /bad state/);
    }
    // The four-argument call older app versions make.
    await refuses(
      () => db.query("select public.save_tournament($1, $2, $3, $4)", [target, null, JSON.stringify(state), null]),
      /bad id or key/,
    );
  }

  assert.deepEqual(await everything(db), before, "nothing above changed any row");
  const loaded = (await db.query<{ e: { private: { secret: string }; state: { n: string }; rev: number } }>("select public.load_event($1, $2) as e", [id, KEY]))
    .rows[0].e;
  assert.deepEqual([loaded.state.n, loaded.private.secret, loaded.rev], ["director", "phones", 1]);
  // The director's own key still saves.
  assert.deepEqual(await save(db, id, KEY, { id, n: "director again" }, { id, secret: "phones" }, 1), { status: "saved", rev: 2 });
  await db.close();
});

test("the uptime probe can never be registered, so load_event always refuses it", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  await refuses(() => save(db, PROBE.p_id, PROBE.p_key, { id: PROBE.p_id }, null, 0), /bad id or key/);
  await refuses(() => db.query("select public.load_event($1, $2)", [PROBE.p_id, PROBE.p_key]), /wrong key/);
  await db.close();
});

test("the public can read the public copy and nothing else", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "event004";
  await save(db, id, KEY, { id, n: "public" }, { id, secret: "private" }, 0);

  assert.equal((await publicRow(db, id)).state.n, "public");
  // Direct writes are blocked. Depending on the engine this is an error or zero rows changed.
  await db.query("update public.tournaments set state = '{}'").catch(() => {});
  await db.query("delete from public.tournaments").catch(() => {});
  await db.query("insert into public.tournaments (id, state) values ('sneaky01', '{}')").catch(() => {});
  assert.equal((await publicRow(db, id)).state.n, "public");
  assert.equal(await publicRow(db, "sneaky01"), undefined);
  // The table holding keys and private copies cannot be read at all.
  await refuses(() => db.query("select * from public.tournament_keys"), /permission denied/);
  await db.close();
});

test("app versions from before revisions still save, with the newer clock winning", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "event005";
  // Four arguments, as the older app sends.
  const legacy = async (state: object) =>
    (await db.query<{ r: SaveResult }>("select public.save_tournament($1, $2, $3, $4) as r", [id, KEY, JSON.stringify(state), null])).rows[0].r;

  assert.equal((await legacy({ id, updatedAt: 200, n: "new" })).status, "saved");
  assert.equal((await legacy({ id, updatedAt: 100, n: "old" })).status, "stale");
  assert.equal((await publicRow(db, id)).state.n, "new");
  assert.equal((await legacy({ id, updatedAt: 300, n: "newer" })).status, "saved");
  assert.equal((await publicRow(db, id)).rev, 2);
  await db.close();
});

test("a database set up by the earlier script upgrades in place and keeps its events", async () => {
  // The tables and four-argument function as they were before revisions.
  const earlier = `
    create table public.tournaments (id text primary key, state jsonb not null, updated_at timestamptz not null default now());
    create table public.tournament_keys (id text primary key references public.tournaments (id) on delete cascade, key_hash text not null, private jsonb);
    create function public.save_tournament(p_id text, p_key text, p_state jsonb, p_private jsonb default null)
      returns void language plpgsql security definer set search_path = public as $$ begin
        insert into public.tournaments (id, state) values (p_id, p_state);
        insert into public.tournament_keys (id, key_hash, private) values (p_id, encode(sha256(convert_to(p_key, 'UTF8')), 'hex'), p_private);
      end; $$;
    select public.save_tournament('old00001', '${KEY}', '{"id":"old00001","n":"from before"}', '{"id":"old00001","secret":"kept"}');
  `;
  const db = await freshDatabase(earlier);
  await db.exec("set role anon");
  const row = await publicRow(db, "old00001");
  assert.deepEqual([row.state.n, row.rev], ["from before", 0]);
  // An app that has never seen a revision for this event starts from 0, which matches.
  assert.deepEqual(await save(db, "old00001", KEY, { id: "old00001", n: "carried on" }, { id: "old00001", secret: "kept" }, 0), { status: "saved", rev: 1 });
  await db.close();
});
