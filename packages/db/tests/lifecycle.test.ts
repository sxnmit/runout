// Deleting an event and cancelling one (0010_event_lifecycle.sql), on a real
// Postgres engine (PGlite), as the app's public role unless a step says
// otherwise: what a delete takes with it, who may delete, that a deleted event
// never comes back, and that a cancelled event takes no sign-ups.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { addPlayer, createTournament, toPublic, type Tournament } from "@runout/domain/engine";
import { cancelEvent, reopenEvent } from "@runout/domain/lifecycle";
import { createTeamEvent, toPublic as toPublicTeam } from "@runout/domain/teams";
import { MIGRATION, freshDatabase } from "../src/local.ts";

const KEY = "k".repeat(24);
const OTHER_KEY = "x".repeat(24);

function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

async function refuses(run: () => Promise<unknown>, message: RegExp) {
  await assert.rejects(run, (e: Error) => message.test(e.message));
}

type Saved = { status: "saved" | "stale"; rev: number };

/** Saves the director's copy and its public copy, as the app does. */
async function save(db: PGlite, t: Tournament, baseRev: number | null, key = KEY) {
  const { rows } = await db.query<{ r: Saved }>("select public.save_tournament($1, $2, $3, $4, $5) as r", [
    t.id,
    key,
    JSON.stringify(toPublic(t)),
    JSON.stringify(t),
    baseRev,
  ]);
  return rows[0].r;
}

const remove = async (db: PGlite, id: string, key = KEY) =>
  (await db.query<{ r: { status: string } }>("select public.delete_event($1, $2) as r", [id, key])).rows[0].r;

const deleted = async (db: PGlite, id: string) => (await db.query<{ d: boolean }>("select public.event_deleted($1) as d", [id])).rows[0].d;

const join = async (db: PGlite, id: string, name: string, phone: string, email: string | null = null) =>
  (await db.query<{ r: { status: string } }>("select public.register_player($1, $2, $3, $4) as r", [id, name, phone, email])).rows[0].r;

/** A lives event with two typed-in players, saved, with sign-ups open. */
async function liveEvent(db: PGlite, seed: number, cap: number | null = null) {
  const rng = seeded(seed);
  let t = createTournament({ name: `Event ${seed}`, date: "2026-12-17" }, rng);
  t = addPlayer(t, { name: "Typed One", lives: 2 }, rng);
  t = addPlayer(t, { name: "Typed Two", lives: 2 }, rng);
  assert.equal((await save(db, t, 0)).status, "saved");
  await db.query("select public.set_signup($1, $2, true, $3)", [t.id, KEY, cap]);
  return t;
}

/** Runs `read` as the database's owner, who can see the closed tables, then goes back to the public role. */
async function asOwner<T>(db: PGlite, read: () => Promise<T>): Promise<T> {
  await db.exec("reset role");
  try {
    return await read();
  } finally {
    await db.exec("set role anon");
  }
}

/** How many rows each table holds for one event, read as the owner. */
const rowsFor = (db: PGlite, id: string) =>
  asOwner(db, async () => {
    const n = async (sql: string) => (await db.query<{ n: number }>(sql, [id])).rows[0].n;
    return {
      tournaments: await n("select count(*)::int as n from public.tournaments where id = $1"),
      keys: await n("select count(*)::int as n from public.tournament_keys where id = $1"),
      settings: await n("select count(*)::int as n from public.signup_settings where event_id = $1"),
      registrations: await n("select count(*)::int as n from public.registrations where event_id = $1"),
      typedIn: await n("select count(*)::int as n from public.players where only_in_event = $1"),
      matches: await n("select count(*)::int as n from public.matches where event_id = $1"),
      games: await n("select count(*)::int as n from public.games g join public.matches m on m.id = g.match_id where m.event_id = $1"),
    };
  });

const NONE = { tournaments: 0, keys: 0, settings: 0, registrations: 0, typedIn: 0, matches: 0, games: 0 };

test("a delete removes the event and everything hanging off it, in one go, and nobody else's data", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const t = await liveEvent(db, 1);
  const other = await liveEvent(db, 2);
  await join(db, t.id, "Only Here", "416-555-0101", "only@example.com");
  await join(db, t.id, "Both Places", "416-555-0102");
  await join(db, other.id, "Both Places", "416-555-0102");

  // A match and a rack between the two sign-ups, written as the owner the way P2-2's save will.
  await asOwner(db, async () => {
    const ids = (await db.query<{ player_id: string }>("select player_id from public.registrations where event_id = $1 and source = 'signup' order by created_at", [t.id])).rows;
    const { rows } = await db.query<{ id: string }>(
      "insert into public.matches (event_id, json_id, round, player_a, player_b) values ($1, 'm1', 1, $2, $3) returning id",
      [t.id, ids[0].player_id, ids[1].player_id],
    );
    await db.query("insert into public.games (match_id, number, winner) values ($1, 1, $2)", [rows[0].id, ids[0].player_id]);
  });

  const before = await rowsFor(db, t.id);
  assert.deepEqual(before, { tournaments: 1, keys: 1, settings: 1, registrations: 4, typedIn: 2, matches: 1, games: 1 });
  const otherBefore = await rowsFor(db, other.id);

  assert.deepEqual(await remove(db, t.id), { status: "deleted" });
  assert.deepEqual(await rowsFor(db, t.id), NONE);
  assert.equal(await deleted(db, t.id), true);
  assert.equal(await deleted(db, other.id), false);

  // The person who only signed up here is gone, phone and email with them. The one on the other event stays.
  const people = await asOwner(db, async () => (await db.query<{ name: string; phone: string | null }>("select name, phone from public.players where only_in_event is null order by name")).rows);
  assert.deepEqual(people, [{ name: "Both Places", phone: "416-555-0102" }]);
  assert.deepEqual(await rowsFor(db, other.id), otherBefore);
  assert.deepEqual(
    (await db.query<{ i: { confirmed: string[] } }>("select public.signup_info($1) as i", [other.id])).rows[0].i.confirmed,
    ["Both Places"],
  );

  // The public copy is gone, and sign-up says so in its own words.
  assert.equal((await db.query("select 1 from public.tournaments where id = $1", [t.id])).rows.length, 0);
  assert.equal((await db.query<{ i: unknown }>("select public.signup_info($1) as i", [t.id])).rows[0].i, null);
  await refuses(() => join(db, t.id, "Too Late", "416-555-0199"), /sign-ups are not open for this event/);
  await db.close();
});

test("a delete goes through when players typed in by the director won or broke a recorded rack", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const t = await liveEvent(db, 12);
  await join(db, t.id, "Signed Up", "416-555-0111");

  // Racks between the two typed-in players, and one against a sign-up, as P2-2's save will write them.
  await asOwner(db, async () => {
    const typed = (await db.query<{ id: string }>("select id from public.players where only_in_event = $1 order by name", [t.id])).rows;
    const signup = (await db.query<{ player_id: string }>("select player_id from public.registrations where event_id = $1 and source = 'signup'", [t.id])).rows[0];
    const match = async (jsonId: string, a: string, b: string) =>
      (
        await db.query<{ id: string }>("insert into public.matches (event_id, json_id, round, player_a, player_b) values ($1, $2, 1, $3, $4) returning id", [
          t.id,
          jsonId,
          a,
          b,
        ])
      ).rows[0].id;
    const m1 = await match("m1", typed[0].id, typed[1].id);
    await db.query("insert into public.games (match_id, number, winner, breaker) values ($1, 1, $2, $3)", [m1, typed[0].id, typed[1].id]);
    await db.query("insert into public.games (match_id, number, breaker) values ($1, 2, $2)", [m1, typed[0].id]);
    const m2 = await match("m2", typed[1].id, signup.player_id);
    await db.query("insert into public.games (match_id, number, winner, breaker) values ($1, 1, $2, $3)", [m2, signup.player_id, typed[1].id]);
  });
  assert.deepEqual(await rowsFor(db, t.id), { tournaments: 1, keys: 1, settings: 1, registrations: 3, typedIn: 2, matches: 2, games: 3 });

  assert.deepEqual(await remove(db, t.id), { status: "deleted" });
  assert.deepEqual(await rowsFor(db, t.id), NONE);
  const left = await asOwner(db, async () => (await db.query<{ n: number }>("select count(*)::int as n from public.players")).rows[0].n);
  assert.equal(left, 0);
  await db.close();
});

test("a sign-up whose person was removed by a delete a moment before adds them again instead of failing", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const t = await liveEvent(db, 13);
  const other = await liveEvent(db, 14);
  // What register_player inserts when the person it found by phone was deleted in between: a
  // player id that no longer exists. Written as the owner, since one connection cannot interleave
  // two calls; the real race is in postgres.test.ts.
  const people = await asOwner(db, async () => {
    const add = (id: string) =>
      db.query(
        "insert into public.registrations (event_id, player_id, name, phone, email, status) values ($1, gen_random_uuid(), 'Late Larry', '416-555-0121', 'larry@example.com', 'confirmed')",
        [id],
      );
    await add(t.id);
    // The same phone again, for another event: found again, not added twice.
    await add(other.id);
    return (
      await db.query<{ name: string; phone: string; email: string; events: number }>(
        "select p.name, p.phone, p.email, count(*)::int as events from public.registrations r join public.players p on p.id = r.player_id where r.source = 'signup' group by p.id",
      )
    ).rows;
  });
  assert.deepEqual(people, [{ name: "Late Larry", phone: "416-555-0121", email: "larry@example.com", events: 2 }]);
  await db.close();
});

test("a team event deletes the same way, contacts and payments with it", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const e = { ...createTeamEvent({ name: "Triple Threat" }, seeded(3)), teams: [] };
  const priv = { ...e, teams: [{ id: "t1", name: "Breakers", players: [], captain: "Pat", contact: "416-555-0100", notes: "", paid: 100, withdrawn: false, createdAt: 1 }] };
  await db.query("select public.save_tournament($1, $2, $3, $4, 0)", [e.id, KEY, JSON.stringify(toPublicTeam(e)), JSON.stringify(priv)]);
  assert.deepEqual(await remove(db, e.id), { status: "deleted" });
  const left = await asOwner(db, async () => (await db.query("select private from public.tournament_keys where id = $1", [e.id])).rows);
  assert.deepEqual(left, []);
  await db.close();
});

test("with team sign-ups (0226), a delete takes the event's team sign-up settings with it", async () => {
  // 0226 makes this table (it was 0009 until Dec 24; 0010 looks it up by
  // name), so the branch of delete_event that locks it (see postgres.test.ts
  // for the race it prevents) runs here. The create below is a no-op now.
  const db = await freshDatabase();
  await db.exec("set role anon");
  const t = await liveEvent(db, 13);
  const teamRows = () => asOwner(db, async () => (await db.query<{ n: number }>("select count(*)::int as n from public.team_signup_settings where event_id = $1", [t.id])).rows[0].n);
  await asOwner(db, async () => {
    await db.exec(`create table if not exists public.team_signup_settings (
      event_id text primary key references public.tournaments (id) on delete cascade,
      open boolean not null default false
    )`);
    await db.query("insert into public.team_signup_settings (event_id, open) values ($1, true)", [t.id]);
  });
  assert.equal(await teamRows(), 1);
  assert.deepEqual(await remove(db, t.id), { status: "deleted" });
  assert.equal(await teamRows(), 0);
  assert.deepEqual(await rowsFor(db, t.id), NONE);
  await db.close();
});

test("a save whose event row is gone while its key is still there is told the event was deleted (0001)", async () => {
  // That is what a save sees when it waited on a delete's lock: the key row was
  // there when it checked the key, the event row is gone once the lock is free.
  // postgres.test.ts races the real thing; PGlite has one connection, so this
  // makes the moment by hand. session_replication_role = replica turns off the
  // foreign keys for one statement, so the event row goes and its key stays.
  const db = await freshDatabase();
  await db.exec("set role anon");
  const t = await liveEvent(db, 14);
  await asOwner(db, async () => {
    await db.exec("set session_replication_role = replica");
    try {
      await db.query("delete from public.tournaments where id = $1", [t.id]);
    } finally {
      await db.exec("set session_replication_role = origin");
    }
  });
  const left = await rowsFor(db, t.id);
  assert.equal(left.tournaments, 0);
  assert.equal(left.keys, 1, "the key row stays, as it does while the save waits");
  assert.equal(await deleted(db, t.id), false, "so the refusal comes from save_tournament, not the deleted-events trigger");

  await refuses(() => save(db, { ...t, name: "Late edit" }, 1), /this event was deleted/);
  await refuses(() => save(db, { ...t, name: "Late edit" }, null), /this event was deleted/);
  await refuses(() => save(db, t, 1, OTHER_KEY), /wrong key/);
  assert.equal((await rowsFor(db, t.id)).tournaments, 0, "nothing was saved");
  await db.close();
});

test("only the director's key deletes, and a wrong key or a bad id leaves everything as it was", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const t = await liveEvent(db, 4);
  await join(db, t.id, "Ann", "416-555-0101");
  const before = await rowsFor(db, t.id);

  await refuses(() => remove(db, t.id, OTHER_KEY), /wrong key/);
  await refuses(() => remove(db, t.id, ""), /wrong key/);
  await refuses(() => db.query("select public.delete_event($1, null)", [t.id]), /wrong key/);
  await refuses(() => remove(db, "nosuch01"), /no such event/);
  await refuses(() => remove(db, "BAD ID"), /no such event/);
  assert.deepEqual(await rowsFor(db, t.id), before);
  assert.equal(await deleted(db, t.id), false);

  // The public role cannot reach around the function.
  await refuses(() => db.query("select * from public.deleted_events"), /permission denied/);
  await refuses(() => db.query("insert into public.deleted_events (id) values ($1)", [t.id]), /permission denied/);
  await db.query("delete from public.tournaments where id = $1", [t.id]).catch(() => {});
  assert.deepEqual(await rowsFor(db, t.id), before);
  await refuses(() => db.query("select public.refuse_deleted_event()"), /permission denied|trigger functions can only be called as triggers/);
  await db.close();
});

test("deleting twice is not an error, so a retry after a lost answer is safe", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const t = await liveEvent(db, 5);
  assert.deepEqual(await remove(db, t.id), { status: "deleted" });
  assert.deepEqual(await remove(db, t.id), { status: "deleted" });
  assert.deepEqual(await remove(db, t.id, OTHER_KEY), { status: "deleted" }, "nothing is left that a key could protect");
  await db.close();
});

test("a phone that was offline during the delete cannot publish the event again", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const t = await liveEvent(db, 6);
  await remove(db, t.id);

  // The stale phone saves on top of the revision it knew, then as if new.
  await refuses(() => save(db, { ...t, name: "Back again" }, 1), /this event was deleted/);
  await refuses(() => save(db, { ...t, name: "Back again" }, 0), /this event was deleted/);
  await refuses(() => save(db, t, null), /this event was deleted/);
  assert.deepEqual(await rowsFor(db, t.id), NONE);
  await db.close();
});

test("a cancelled event takes no sign-ups until it is reopened, and the director can still tidy the list", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  let t = await liveEvent(db, 7, 1);
  await join(db, t.id, "Ann", "416-555-0101");
  await join(db, t.id, "Ben", "416-555-0102");
  await join(db, t.id, "Cy", "416-555-0103");

  t = cancelEvent(t, "Snow");
  assert.equal((await save(db, t, 1)).status, "saved");
  await refuses(() => join(db, t.id, "Dee", "416-555-0104"), /this event was cancelled/);

  const list = async () =>
    (await db.query<{ e: { registrations: { id: string; name: string; status: string }[] } }>("select public.load_registrations($1, $2) as e", [t.id, KEY])).rows[0].e
      .registrations;
  const [ann] = await list();
  // Withdrawing works, and moves Ben up from the waiting list.
  await db.query("select public.set_registration_status($1, $2, $3, 'withdrawn')", [t.id, KEY, ann.id]);
  assert.deepEqual((await list()).map((r) => [r.name, r.status]), [["Ann", "withdrawn"], ["Ben", "confirmed"], ["Cy", "waitlisted"]]);
  // Coming back after withdrawing is a new place on the list, so it waits for the reopen too.
  await refuses(() => join(db, t.id, "Ann", "416-555-0101"), /this event was cancelled/);
  await refuses(() => db.query("select public.set_registration_status($1, $2, $3, 'confirmed')", [t.id, KEY, ann.id]), /this event was cancelled/);

  t = reopenEvent(t);
  assert.equal((await save(db, t, 2)).status, "saved");
  assert.deepEqual(await join(db, t.id, "Dee", "416-555-0104"), { status: "waitlisted" });
  assert.deepEqual(await join(db, t.id, "Ann", "416-555-0101"), { status: "waitlisted" });
  await db.close();
});

test("players the director types in are still saved while the event is cancelled", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  let t = await liveEvent(db, 8);
  t = cancelEvent(t, "");
  assert.equal((await save(db, t, 1)).status, "saved");
  const errors = await asOwner(db, async () => (await db.query<{ e: string | null }>("select rows_error as e from public.tournament_keys where id = $1", [t.id])).rows[0].e);
  assert.equal(errors, null, "the typed-in rows were written without a refusal");
  await db.close();
});

// PGlite has one connection, so these calls run one after another: this checks
// the outcomes a sign-up can have around a delete, not real concurrency. The
// race itself (and the lock order that keeps it free of deadlocks) is tested
// on a real Postgres server in postgres.test.ts.
test("sign-ups before a delete go with it, and sign-ups after it are refused", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const t = await liveEvent(db, 9, 16);
  const calls = Array.from({ length: 40 }, (_, i) =>
    i === 20 ? remove(db, t.id).then(() => "deleted") : join(db, t.id, `P${i}`, `416-555-${String(1000 + i)}`).then((r) => r.status, (e: Error) => e.message),
  );
  const results = await Promise.all(calls);
  assert.ok(results.includes("deleted"));
  assert.ok(results.every((r) => ["confirmed", "waitlisted", "deleted", "sign-ups are not open for this event"].includes(r)), results.join(", "));
  assert.deepEqual(await rowsFor(db, t.id), NONE);
  const left = await asOwner(db, async () => (await db.query<{ n: number }>("select count(*)::int as n from public.players")).rows[0].n);
  assert.equal(left, 0, "nobody who signed up only for the deleted event is kept");
  await db.close();
});

test("the script runs again without losing what it keeps", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const gone = await liveEvent(db, 10);
  await remove(db, gone.id);
  const t = cancelEvent(await liveEvent(db, 11), "");
  await save(db, t, 1);

  await db.exec("reset role");
  await db.exec(MIGRATION);
  await db.exec("set role anon");

  assert.equal(await deleted(db, gone.id), true);
  await refuses(() => save(db, gone, 0), /this event was deleted/);
  await refuses(() => join(db, t.id, "Ann", "416-555-0101"), /this event was cancelled/);
  await db.close();
});

test("0010's register_player and set_registration_status are 0002's plus one event lock each", () => {
  const read = (file: string) => readFileSync(new URL(`../supabase/migrations/${file}`, import.meta.url), "utf8");
  /** The whole create statement of `name`, without comment lines. */
  const body = (sql: string, name: string) => {
    const start = sql.indexOf(`create or replace function public.${name}(`);
    assert.ok(start >= 0, `${name} not found`);
    const end = sql.indexOf("\n$$;", start);
    return sql
      .slice(start, end + 4)
      .split("\n")
      .filter((line) => !/^\s*--/.test(line))
      .join("\n");
  };
  const old = read("0002_signups.sql");
  const now = read("0010_event_lifecycle.sql");
  const register = body(now, "register_player");
  assert.match(register, /from public\.tournaments where id = p_event_id for share;/);
  assert.equal(register.replace(" where id = p_event_id for share;", " where id = p_event_id;"), body(old, "register_player"));
  const status = body(now, "set_registration_status");
  const lock = "\n  perform 1 from public.tournaments where id = p_id for share;";
  assert.ok(status.includes(`for update;${lock}\n  update public.registrations`), "the event lock sits between the settings lock and the update");
  assert.equal(status.replace(lock, ""), body(old, "set_registration_status"));
});
