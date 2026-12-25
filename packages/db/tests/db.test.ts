// Runs the real database script on a real Postgres engine (PGlite, Postgres
// compiled to run in Node) and checks the rules the app depends on: who can
// read, who can write, and that a save based on an older version is refused.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { addPlayer, createTournament, currentMatches, removePlayer, reportWinner, start, toPublic, type Tournament } from "@runout/domain/engine";
import { addRegistrations, type Registration as SignupRegistration } from "@runout/domain/signup";
import { addTeam, createTeamEvent, toPublic as toPublicTeams } from "@runout/domain/teams";
import { MIGRATION, freshDatabase, migrationOrder } from "../src/local.ts";

const script = (file: string) => readFileSync(new URL(`../supabase/migrations/${file}`, import.meta.url), "utf8");
const KEY = "k".repeat(24);
const OTHER_KEY = "x".repeat(24);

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

// The uptime probe in apps/events/lib/health.ts (PROBE). The values must match it.
// Copied rather than imported, because a package must not depend on an app.
const HEALTH_PROBE = { p_id: "health-check", p_key: "health" };

test("the uptime probe can never be registered, so load_event always refuses it", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  await refuses(() => save(db, HEALTH_PROBE.p_id, HEALTH_PROBE.p_key, { id: HEALTH_PROBE.p_id }, null, 0), /bad id or key/);
  await refuses(() => db.query("select public.load_event($1, $2)", [HEALTH_PROBE.p_id, HEALTH_PROBE.p_key]), /wrong key/);
  await db.close();
});

// #156: in SQL a comparison with null is null, not true or false, and a plpgsql
// `if` on null does not raise. Each guard below once let a null through.

/** save_tournament with any argument left null, as anyone can send it over the API. */
const saveRaw = (db: PGlite, id: string | null, key: string | null, state: object | null, priv: object | null, baseRev: number | null) =>
  db.query("select public.save_tournament($1, $2, $3, $4, $5)", [id, key, state && JSON.stringify(state), priv && JSON.stringify(priv), baseRev]);

/** Every row a save or a sign-up can touch, read as the database's owner. */
async function everything(db: PGlite) {
  await db.exec("reset role");
  const { rows } = await db.query<{ all: unknown }>(`
    select jsonb_build_object(
      'tournaments', (select jsonb_agg(t order by t.id) from public.tournaments t),
      'keys', (select jsonb_agg(k order by k.id) from public.tournament_keys k),
      'players', (select jsonb_agg(p order by p.id) from public.players p),
      'registrations', (select jsonb_agg(r order by r.id) from public.registrations r),
      'settings', (select jsonb_agg(s order by s.event_id) from public.signup_settings s)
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

test("a sign-up for a missing event, or a missing status from the director, is refused and changes nothing", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "signup56";
  await save(db, id, KEY, { id, name: "Thursday", status: "setup" }, { id }, 0);
  await db.query("select public.set_signup($1, $2, true, 4)", [id, KEY]);
  await db.query("select public.register_player($1, 'Ann', '416-555-0101')", [id]);
  const registrationId = (
    await db.query<{ e: { registrations: { id: string }[] } }>("select public.load_registrations($1, $2) as e", [id, KEY])
  ).rows[0].e.registrations[0].id;
  const before = await everything(db);

  await refuses(() => db.query("select public.register_player(null, 'Ben', '416-555-0102')"), /no such event/);
  await refuses(() => db.query("select public.set_registration_status($1, $2, $3, null)", [id, KEY, registrationId]), /bad status/);
  // Without the key, a missing status still stops at the key.
  await refuses(() => db.query("select public.set_registration_status($1, null, $2, null)", [id, registrationId]), /wrong key/);

  assert.deepEqual(await everything(db), before, "nothing above changed any row");
  await db.close();
});

test("the public can read the public copy and nothing else", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "event004";
  await save(db, id, KEY, { id, n: "public" }, { id, secret: "private" }, 0);

  assert.equal((await publicRow(db, id)).state.n, "public");
  // Direct writes are refused outright, not only filtered by row level security.
  await refuses(() => db.query("update public.tournaments set state = '{}'"), /permission denied/);
  await refuses(() => db.query("delete from public.tournaments"), /permission denied/);
  await refuses(() => db.query("insert into public.tournaments (id, state) values ('sneaky01', '{}')"), /permission denied/);
  await refuses(() => db.query("truncate public.tournaments cascade"), /permission denied/);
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

// ---------------------------------------------------------------------------
// Player sign-up
// ---------------------------------------------------------------------------

type Registration = {
  id: string;
  playerId: string;
  name: string;
  phone: string;
  email: string | null;
  fargoId: string | null;
  fargoRating: number | null;
  skill: number | null;
  status: string;
};
type Info = { open: boolean; cap: number | null; name: string; started: boolean; confirmed: string[]; waitlisted: number } | null;

/** An event that exists and takes sign-ups, with the director's key. */
async function signupEvent(db: PGlite, id: string, cap: number | null, open = true, state: object = {}) {
  await save(db, id, KEY, { id, name: "Thursday", date: "2026-12-10", entryFee: 30, status: "setup", ...state }, { id }, 0);
  await db.query("select public.set_signup($1, $2, $3, $4)", [id, KEY, open, cap]);
}

type Extra = { email?: string; rating?: number; skill?: number; fargoId?: string };
const join = async (db: PGlite, id: string, name: string, phone: string, extra: Extra = {}) =>
  (
    await db.query<{ r: { status: string } }>("select public.register_player($1, $2, $3, $4, $5, $6, $7) as r", [
      id,
      name,
      phone,
      extra.email ?? null,
      extra.rating ?? null,
      extra.skill ?? null,
      extra.fargoId ?? null,
    ])
  ).rows[0].r;

const info = async (db: PGlite, id: string) => (await db.query<{ i: Info }>("select public.signup_info($1) as i", [id])).rows[0].i;
const registrations = async (db: PGlite, id: string) =>
  (await db.query<{ e: { open: boolean; cap: number | null; registrations: Registration[] } }>("select public.load_registrations($1, $2) as e", [id, KEY]))
    .rows[0].e.registrations;
const setStatus = (db: PGlite, id: string, registrationId: string, status: string) =>
  db.query("select public.set_registration_status($1, $2, $3, $4)", [id, KEY, registrationId, status]);

/** The players table, read as the database's owner because the public role cannot. */
async function players(db: PGlite) {
  await db.exec("reset role");
  const { rows } = await db.query<{ name: string; phone: string; email: string | null }>(
    "select name, phone, email from public.players order by created_at, id",
  );
  await db.exec("set role anon");
  return rows;
}

test("sign-ups fill the spots, then the waiting list, and nobody jumps the line", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "signup01";
  await signupEvent(db, id, 2);

  assert.deepEqual(await join(db, id, "Ann", "416-555-0101"), { status: "confirmed" });
  assert.deepEqual(await join(db, id, "Ben", "416-555-0102"), { status: "confirmed" });
  assert.deepEqual(await join(db, id, "Cat", "416-555-0103"), { status: "waitlisted" });
  assert.deepEqual(await join(db, id, "Dan", "416-555-0104"), { status: "waitlisted" });
  assert.deepEqual(await info(db, id).then((i) => [i?.confirmed, i?.waitlisted]), [["Ann", "Ben"], 2]);

  // Removing a confirmed player brings in the person who has waited longest.
  const [ann] = await registrations(db, id);
  await setStatus(db, id, ann.id, "withdrawn");
  assert.deepEqual(await info(db, id).then((i) => [i?.confirmed, i?.waitlisted]), [["Ben", "Cat"], 1]);

  // Raising the number of spots does the same.
  await db.query("select public.set_signup($1, $2, true, 5)", [id, KEY]);
  assert.deepEqual(await info(db, id).then((i) => [i?.confirmed, i?.waitlisted]), [["Ben", "Cat", "Dan"], 0]);
  await db.close();
});

test("a returning player is found by phone, however it is typed", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "signup02";
  await signupEvent(db, id, null);

  await join(db, id, "Ben", "(416) 555-0102");
  assert.deepEqual(await join(db, id, "Benny", "+1 416 555 0102"), { status: "listed" });
  assert.equal((await join(db, id, "Ben", "416.555.0102")).status, "listed");
  assert.equal((await join(db, id, "Ben", "14165550102")).status, "listed");
  await join(db, id, "Ann", "+44 20 7946 0958");
  assert.equal((await join(db, id, "Ann", "442079460958")).status, "listed");
  assert.equal((await registrations(db, id)).length, 2);

  // The same player signing up for a second event lands on the same player row.
  const other = "signup03";
  await signupEvent(db, other, null);
  await join(db, other, "Ben", "4165550102", { email: "ben@example.com" });
  assert.equal((await players(db)).length, 2);
  const [first] = await registrations(db, id);
  const [second] = await registrations(db, other);
  assert.equal(first.playerId, second.playerId);
  await db.close();
});

test("the database reads a phone the same way the app does", async () => {
  // Same cases as phoneKey in packages/domain/tests/signup.test.ts.
  const db = await freshDatabase();
  const cases: [string, string][] = [
    ["(416) 555-0102", "4165550102"],
    ["+1 416 555 0102", "4165550102"],
    ["1-416-555-0102", "4165550102"],
    ["416.555.0102", "4165550102"],
    ["+44 20 7946 0958", "442079460958"],
    ["+1 (416) 555-0102 ", "4165550102"],
  ];
  for (const [typed, key] of cases) {
    const { rows } = await db.query<{ k: string }>("select public.phone_key($1) as k", [typed]);
    assert.equal(rows[0].k, key, typed);
  }
  await db.close();
});

test("someone typing another player's phone cannot change their details", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "signup04";
  await signupEvent(db, id, null);

  await join(db, id, "Ann", "416-555-0101", { email: "ann@example.com", fargoId: "111" });
  await join(db, id, "Not Ann", "4165550101", { email: "someone-else@example.com", fargoId: "999" });
  // A second event: the impostor gets a registration of their own, but Ann's player row is untouched.
  const other = "signup14";
  await signupEvent(db, other, null);
  await join(db, other, "Not Ann", "(416) 555-0101", { email: "someone-else@example.com", fargoId: "999" });
  assert.deepEqual(await players(db), [{ name: "Ann", phone: "416-555-0101", email: "ann@example.com" }]);
  const [row] = await registrations(db, id);
  assert.deepEqual([row.name, row.email, row.fargoId], ["Ann", "ann@example.com", "111"]);
  // The director of the second event sees what the impostor typed, as typed for that event only.
  const [typed] = await registrations(db, other);
  assert.deepEqual([typed.name, typed.email, typed.fargoId], ["Not Ann", "someone-else@example.com", "999"]);
  await db.close();
});

test("a Fargo ID is kept on the registration, never written onto someone else's player", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  await signupEvent(db, "signup18", null);
  await signupEvent(db, "signup19", null);
  // Ben signs up without a Fargo ID. A stranger then uses Ben's phone with one, for another event.
  await join(db, "signup18", "Ben", "416-555-0102");
  await join(db, "signup19", "Ben", "4165550102", { fargoId: "222" });
  assert.equal((await registrations(db, "signup18"))[0].fargoId, null, "Ben's sign-up does not gain the stranger's Fargo ID");
  assert.equal((await registrations(db, "signup19"))[0].fargoId, "222");
  // A later sign-up by Ben does not pick it up either: each registration has only what was typed for it.
  await signupEvent(db, "signup20", null);
  await join(db, "signup20", "Ben", "416-555-0102");
  assert.equal((await registrations(db, "signup20"))[0].fargoId, null);
  await db.close();
});

test("each registration keeps the phone and email typed for it", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  await signupEvent(db, "signup15", null);
  await signupEvent(db, "signup16", null);
  await join(db, "signup15", "Ann", "416-555-0101");
  await join(db, "signup16", "Ann", "+1 416 555 0101", { email: "ann@example.com" });
  assert.deepEqual(
    (await registrations(db, "signup15")).map((e) => [e.phone, e.email]),
    [["416-555-0101", null]],
  );
  assert.deepEqual(
    (await registrations(db, "signup16")).map((e) => [e.phone, e.email]),
    [["+1 416 555 0101", "ann@example.com"]],
  );
  await db.close();
});

test("someone who withdrew goes to the back of the line when they come back", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "signup05";
  await signupEvent(db, id, 1);

  await join(db, id, "Ann", "416-555-0101");
  await join(db, id, "Ben", "416-555-0102");
  const [ann] = await registrations(db, id);
  await setStatus(db, id, ann.id, "withdrawn");
  assert.deepEqual(await join(db, id, "Ann", "416 555 0101", { rating: 540, skill: 4, email: "ann@example.com", fargoId: "777" }), {
    status: "waitlisted",
  });
  const back = (await registrations(db, id)).find((e) => e.name === "Ann");
  assert.deepEqual(
    [back?.fargoRating, back?.skill, back?.status, back?.phone, back?.email, back?.fargoId],
    [540, 4, "waitlisted", "416 555 0101", "ann@example.com", "777"],
  );
  await db.close();
});

test("sign-ups are refused when closed, started, missing or invalid", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const phone = "416-555-0101";
  await signupEvent(db, "signup06", null, false);
  await refuses(() => join(db, "signup06", "Ann", phone), /closed/);

  await signupEvent(db, "signup07", null, true, { status: "running" });
  await refuses(() => join(db, "signup07", "Ann", phone), /already started/);

  await save(db, "plain001", KEY, { id: "plain001" }, null, 0);
  await refuses(() => join(db, "plain001", "Ann", phone), /not open/);
  await refuses(() => join(db, "nothere1", "Ann", phone), /not open/);
  await refuses(() => join(db, "BAD ID", "Ann", phone), /no such event/);

  await signupEvent(db, "signup08", null);
  await refuses(() => join(db, "signup08", "  ", phone), /name/);
  await refuses(() => join(db, "signup08", "x".repeat(61), phone), /name/);
  // The phone is required; an email does not stand in for it.
  await refuses(() => join(db, "signup08", "Ann", ""), /phone number/);
  await refuses(() => join(db, "signup08", "Ann", "ann@example.com"), /phone number/);
  await refuses(() => join(db, "signup08", "Ann", "call me"), /phone number/);
  await refuses(() => join(db, "signup08", "Ann", "555-0199"), /phone number/);
  await refuses(() => join(db, "signup08", "Ann", "1".repeat(16)), /phone number/);
  await refuses(() => join(db, "signup08", "Ann", `416${" ".repeat(30)}5550101`), /phone number/);
  // Only plain spaces count as spacing, the same as isPhone in packages/domain/src/signup.ts.
  await refuses(() => join(db, "signup08", "Ann", "416\u00a0555\u00a00101"), /phone number/);
  await refuses(() => join(db, "signup08", "Ann", "416-555-0101\n"), /phone number/);
  await refuses(() => join(db, "signup08", "Ann", phone, { email: "not an email" }), /email/);
  await refuses(() => join(db, "signup08", "Ann", phone, { email: `${"a".repeat(120)}@example.com` }), /email/);
  await refuses(() => join(db, "signup08", "Ann", phone, { rating: 54 }), /100 to 999/);
  await refuses(() => join(db, "signup08", "Ann", phone, { skill: 12 }), /1 to 9/);
  await refuses(() => join(db, "signup08", "Ann", phone, { fargoId: "ab1" }), /digits only/);
  assert.equal((await registrations(db, "signup08")).length, 0, "nothing above left a sign-up behind");
  assert.equal((await players(db)).length, 0, "nor a player");
  await db.close();
});

test("the public sees names only, and the director's functions need the key", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "signup09";
  await signupEvent(db, id, 8);
  await join(db, id, "Ann", "(416) 555-0199", { email: "ann-private@example.com", fargoId: "4242" });

  const shown = JSON.stringify(await info(db, id));
  assert.ok(shown.includes("Ann"));
  for (const secret of ["555", "0199", "ann-private", "4242"]) {
    assert.ok(!shown.includes(secret), `the public summary leaks ${secret}`);
  }
  assert.equal(await info(db, "nothere1"), null);
  // Neither does the event's public copy, nor the summary set_signup returns.
  assert.ok(!JSON.stringify(await publicRow(db, id)).includes("0199"));
  const summary = (await db.query<{ s: unknown }>("select public.set_signup($1, $2, true, 8) as s", [id, KEY])).rows[0].s;
  assert.ok(!JSON.stringify(summary).includes("0199"));

  // The director sees phone, email and Fargo ID.
  const [ann] = await registrations(db, id);
  assert.deepEqual([ann.phone, ann.email, ann.fargoId], ["(416) 555-0199", "ann-private@example.com", "4242"]);

  await refuses(() => db.query("select public.load_registrations($1, $2)", [id, OTHER_KEY]), /wrong key/);
  await refuses(() => db.query("select public.set_signup($1, $2, true, 3)", [id, OTHER_KEY]), /wrong key/);
  await refuses(() => db.query("select public.set_registration_status($1, $2, $3, 'withdrawn')", [id, OTHER_KEY, ann.id]), /wrong key/);
  await refuses(() => db.query("select public.set_signup($1, null, true, 3)", [id]), /wrong key/);

  // The tables themselves cannot be read or written at all.
  await refuses(() => db.query("select * from public.players"), /permission denied/);
  await refuses(() => db.query("select * from public.registrations"), /permission denied/);
  await refuses(() => db.query("select * from public.signup_settings"), /permission denied/);
  await refuses(() => db.query("update public.registrations set status = 'confirmed'"), /permission denied/);
  await refuses(() => db.query("insert into public.players (name, phone, phone_key) values ('x', '1', '1')"), /permission denied/);
  await refuses(() => db.query("select public.phone_key('416-555-0101')"), /permission denied/);
  await refuses(() => db.query("select public.promote_waitlist($1)", [id]), /permission denied/);
  await refuses(() => db.query("select public.require_director($1, $2)", [id, KEY]), /permission denied/);
  await db.close();
});

test("director checks: bad spots, bad status, wrong event, and team events", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "signup10";
  await signupEvent(db, id, 4);
  await join(db, id, "Ann", "416-555-0101");
  const [ann] = await registrations(db, id);

  await refuses(() => db.query("select public.set_signup($1, $2, true, 0)", [id, KEY]), /between 1 and 200/);
  await refuses(() => db.query("select public.set_signup($1, $2, true, 201)", [id, KEY]), /between 1 and 200/);
  await refuses(() => setStatus(db, id, ann.id, "banned"), /bad status/);

  // A registration only answers to the event it belongs to.
  const other = "signup11";
  await signupEvent(db, other, 4);
  await refuses(() => setStatus(db, other, ann.id, "withdrawn"), /no such registration/);
  assert.equal((await registrations(db, id))[0].status, "confirmed");

  await save(db, "teamevt1", KEY, { id: "teamevt1", kind: "team", name: "Teams" }, null, 0);
  await refuses(() => db.query("select public.set_signup('teamevt1', $1, true, 3)", [KEY]), /single-player/);

  // Closing sign-ups stops new people but keeps the list.
  await db.query("select public.set_signup($1, $2, false, 4)", [id, KEY]);
  await refuses(() => join(db, id, "Ben", "416-555-0102"), /closed/);
  assert.equal((await registrations(db, id)).length, 1);
  await db.close();
});

// PGlite has one connection and runs these calls one after another, so this
// checks that sign-ups are counted in order against the cap, not that two
// connections take turns. The settings row lock in register_player is what
// makes that hold on Supabase, where calls do run at the same time.
test("sign-ups sent together are counted in order, and never overfill the spots", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "signup12";
  await signupEvent(db, id, 3);

  const results = await Promise.all(Array.from({ length: 8 }, (_, i) => join(db, id, `P${i}`, `416-555-010${i}`)));
  assert.equal(results.filter((r) => r.status === "confirmed").length, 3);
  assert.equal(results.filter((r) => r.status === "waitlisted").length, 5);
  await db.close();
});

test("running the scripts again keeps every player, registration and setting", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "signup17";
  await signupEvent(db, id, 1);
  await join(db, id, "Ann", "416-555-0101", { email: "ann@example.com" });
  await join(db, id, "Ben", "416-555-0102");

  await db.exec("reset role");
  await db.exec(MIGRATION);
  await db.exec("set role anon");

  assert.deepEqual(await info(db, id).then((i) => [i?.open, i?.cap, i?.confirmed, i?.waitlisted]), [true, 1, ["Ann"], 1]);
  assert.deepEqual(
    (await registrations(db, id)).map((e) => [e.name, e.phone, e.email, e.status]),
    [
      ["Ann", "416-555-0101", "ann@example.com", "confirmed"],
      ["Ben", "416-555-0102", null, "waitlisted"],
    ],
  );
  // Still found by phone, and the tables are still closed to the public.
  assert.equal((await join(db, id, "Ann", "4165550101")).status, "listed");
  await refuses(() => db.query("select * from public.players"), /permission denied/);
  await db.close();
});

test("a phone already on the list gets the same answer whether that person has a spot or is waiting", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "signup21";
  await signupEvent(db, id, 1);
  await join(db, id, "Ann", "416-555-0101");
  await join(db, id, "Ben", "416-555-0102");
  // A stranger trying each number learns that it is on the list, and nothing about the spot.
  assert.deepEqual(await join(db, id, "Who", "4165550101"), { status: "listed" });
  assert.deepEqual(await join(db, id, "Who", "4165550102"), { status: "listed" });
  assert.deepEqual(
    (await registrations(db, id)).map((e) => [e.name, e.status]),
    [
      ["Ann", "confirmed"],
      ["Ben", "waitlisted"],
    ],
  );
  await db.close();
});

test("the public role can run the app's functions and no others", async () => {
  const db = await freshDatabase();
  const { rows } = await db.query<{ name: string }>(`
    select p.proname as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute')
     order by 1`);
  assert.deepEqual(
    rows.map((r) => r.name),
    [
      "cancel_signup",
      "delete_event",
      // 0230: a director corrects a team request (needs the key, like the other team sign-up functions).
      "edit_team_request",
      "event_deleted",
      "load_event",
      "load_private",
      "load_registrations",
      "load_team_requests",
      "my_signup",
      "register_player",
      "register_team",
      "save_tournament",
      "set_registration_status",
      "set_signup",
      "set_team_request_status",
      "set_team_signup",
      "sign_up",
      "signup_info",
      "team_signup_info",
    ],
  );
  // Running the scripts again does not hand the helpers back.
  await db.exec(MIGRATION);
  await db.exec("set role anon");
  await refuses(() => db.query("select public.promote_waitlist('signup01')"), /permission denied/);
  await db.close();
});

test("the public role can read the public tables and views and touch nothing else", async () => {
  // Supabase hands anon and authenticated every new table and view in public, so one that forgets its revoke shows up here.
  const db = await freshDatabase();
  const sweep = (role: string) => `
    select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'p', 'f')
       and (has_table_privilege('${role}', c.oid, 'select, insert, update, delete, truncate, references, trigger')
            or has_any_column_privilege('${role}', c.oid, 'select, insert, update, references'))
     order by 1`;
  const writable = (role: string) => `
    select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'p', 'f')
       and (has_table_privilege('${role}', c.oid, 'insert, update, delete, truncate, references, trigger')
            or has_any_column_privilege('${role}', c.oid, 'insert, update, references'))
     order by 1`;
  for (let run = 0; run < 2; run++) {
    for (const role of ["anon", "authenticated"]) {
      // A signed-in person also reads their own account rows (0100 grants authenticated select only; row security keeps it to their own).
      const readable = role === "authenticated" ? ["account_consents", "account_players", "account_roles", "accounts"] : [];
      assert.deepEqual((await db.query<{ name: string }>(sweep(role))).rows.map((r) => r.name), [...readable, "public_games", "public_matches", "tournaments"], role);
      // tournaments is read-only, like the views.
      assert.deepEqual((await db.query<{ name: string }>(writable(role))).rows.map((r) => r.name), [], role);
    }
    // Running the scripts again does not hand anything back.
    await db.exec(MIGRATION);
  }
  await db.close();
});

test("with the table read-only, the public and signed-in roles still run every app function end to end", async () => {
  // Every function anon may run (the list in "the public role can run the app's functions and no others"),
  // as each role, after 0008 has taken back everything on tournaments but select.
  const db = await freshDatabase();
  for (const [n, role] of ["anon", "authenticated"].entries()) {
    await db.exec(`set role ${role}`);
    const t = typedIn(seeded(300 + n));
    assert.deepEqual(await saveEvent(db, t, 0), { status: "saved", rev: 1 }, role);
    assert.equal((await publicRow(db, t.id)).rev, 1, role);
    await db.query("select public.set_signup($1, $2, true, 2)", [t.id, KEY]);
    assert.deepEqual(await join(db, t.id, "Sam R.", "416-555-0105"), { status: "confirmed" }, role);
    assert.deepEqual(await join(db, t.id, "Ana B.", "416-555-0106"), { status: "confirmed" }, role);
    assert.deepEqual(await join(db, t.id, "Lee C.", "416-555-0107"), { status: "waitlisted" }, role);
    assert.deepEqual(await info(db, t.id).then((i) => [i?.open, i?.cap, i?.confirmed, i?.waitlisted]), [true, 2, ["Sam R.", "Ana B."], 1], role);
    const [sam] = await registrations(db, t.id);
    await setStatus(db, t.id, sam.id, "withdrawn");
    assert.deepEqual(await info(db, t.id).then((i) => i?.confirmed), ["Ana B.", "Lee C."], role);
    // The director adds the sign-ups and saves: the save's trigger still writes the rows.
    const next = addRegistrations(t, await signupList(db, t.id));
    assert.equal((await saveEvent(db, next, 1)).status, "saved", role);
    assert.deepEqual(await rowsState(db, t.id), { rows_rev: 2, rows_error: null }, role);
    await assertRowsMatch(db, next);
    await db.exec(`set role ${role}`);
    const loaded = (await db.query<{ e: { private: Tournament; rev: number } }>("select public.load_event($1, $2) as e", [t.id, KEY])).rows[0].e;
    assert.deepEqual([loaded.rev, loaded.private.players.length], [2, next.players.length], role);
    const priv = (await db.query<{ p: Tournament }>("select public.load_private($1, $2) as p", [t.id, KEY])).rows[0].p;
    assert.equal(priv.players.length, next.players.length, role);
    await db.query("select * from public.public_matches where event_id = $1", [t.id]);
    await db.query("select * from public.public_games");
    // The table itself: read, never written.
    await refuses(() => db.query("update public.tournaments set state = '{}'"), /permission denied/);
    await refuses(() => db.query("insert into public.tournaments (id, state) values ('sneaky02', '{}')"), /permission denied/);
    await refuses(() => db.query("delete from public.tournaments"), /permission denied/);
    await db.exec("reset role");
  }
  await db.close();
});

test("a database with the earlier sign-up tables from PR #17 is stopped with a clear message", async () => {
  // The players and entries tables as PR #17's version of this script made them.
  const earlier = `
    create table public.tournaments (id text primary key, state jsonb not null, updated_at timestamptz not null default now());
    create table public.players (id uuid primary key default gen_random_uuid(), name text not null, contact text not null, contact_key text not null unique, fargo_id text, created_at timestamptz not null default now());
    create table public.entries (id uuid primary key default gen_random_uuid(), event_id text not null references public.tournaments (id), player_id uuid not null references public.players (id), name text not null, status text not null);
    insert into public.players (name, contact, contact_key) values ('Ann', '416-555-0101', '4165550101');
  `;
  await refuses(() => freshDatabase(earlier), /earlier sign-up script and has no phone_key column/);
});

test("a registrations table made before the Fargo ID moved onto it gains the column and keeps its rows", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  await signupEvent(db, "signup22", null);
  await join(db, "signup22", "Ann", "416-555-0101");
  await db.exec("reset role");
  await db.exec("alter table public.registrations drop column fargo_id");
  await db.exec(MIGRATION);
  await db.exec("set role anon");
  assert.deepEqual(
    (await registrations(db, "signup22")).map((e) => [e.name, e.fargoId]),
    [["Ann", null]],
  );
  await db.close();
});

test("migrations run in number order, and a repeated, skipped or misnamed file stops the run by name", () => {
  assert.deepEqual(migrationOrder(["0002_signups.sql", ".DS_Store", "0001_tournaments.sql"]), ["0001_tournaments.sql", "0002_signups.sql"]);
  assert.throws(() => migrationOrder(["0001_tournaments.sql", "0002_signups.sql", "0002_rows.sql"]), /0002 is used twice: 0002_rows\.sql, 0002_signups\.sql/);
  assert.throws(() => migrationOrder(["0001_tournaments.sql", "0003_rows.sql"]), /0002 is missing: after 0001_tournaments\.sql comes 0003_rows\.sql/);
  assert.throws(() => migrationOrder(["0002_signups.sql"]), /0001 is missing: after the start comes 0002_signups\.sql/);
  assert.throws(() => migrationOrder(["0001_tournaments.sql", "0002-Signups.sql", "notes.md"]), /must be named like.*: 0002-Signups\.sql, notes\.md/);
});

// ---------------------------------------------------------------------------
// Player and registration rows written on each save
// ---------------------------------------------------------------------------

/** The same players the browser tests type in (apps/events/e2e/lives.spec.ts), one of them unrated. */
const TYPED: { name: string; rating: number | null }[] = [
  { name: "Marcus T.", rating: 650 },
  { name: "Priya S.", rating: 560 },
  { name: "Dev K.", rating: 500 },
  { name: "Jo L.", rating: 420 },
  { name: "Alex W.", rating: null },
];

function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

type EventRow = {
  id: string;
  entry_id: string | null;
  source: string;
  status: string;
  name: string;
  fargo_rating: number | null;
  phone: string | null;
  player_id: string;
  player_name: string;
  player_phone: string | null;
  only_in_event: string | null;
};

/** One event's registrations with their players, read as the database's owner. */
async function eventRows(db: PGlite, id: string): Promise<EventRow[]> {
  await db.exec("reset role");
  const { rows } = await db.query<EventRow>(
    `select r.id, r.entry_id, r.source, r.status, r.name, r.fargo_rating, r.phone, r.player_id,
            p.name as player_name, p.phone as player_phone, p.only_in_event
       from public.registrations r join public.players p on p.id = r.player_id
      where r.event_id = $1 order by r.created_at, r.id`,
    [id],
  );
  await db.exec("set role anon");
  return rows;
}

/** Saves a tournament the way the app does: the public copy, and the full copy as the private one. */
async function saveEvent(db: PGlite, t: Tournament, baseRev: number) {
  return save(db, t.id, KEY, toPublic(t), t, baseRev);
}

/**
 * Every player in the JSON has exactly one registration pointing at them, and
 * a players row. Typed-in players have a player of their own in this event with
 * no phone; players from a sign-up keep that sign-up. Anyone else typed in
 * earlier is withdrawn.
 */
async function assertRowsMatch(db: PGlite, t: Tournament) {
  const rows = await eventRows(db, t.id);
  for (const p of t.players) {
    const mine = rows.filter((r) => r.entry_id === p.id);
    assert.equal(mine.length, 1, `${p.name} has one registration`);
    const [r] = mine;
    if (p.registrationId) {
      assert.deepEqual([r.id, r.source], [p.registrationId, "signup"], `${p.name} keeps their sign-up`);
      assert.ok(r.player_phone, `${p.name} is the player found by phone`);
    } else {
      assert.deepEqual(
        [r.source, r.status, r.name, r.fargo_rating, r.phone, r.player_name, r.player_phone, r.only_in_event],
        ["director", "confirmed", p.name, p.rating, null, p.name, null, t.id],
        `${p.name} matches the JSON`,
      );
    }
  }
  const listed = new Set(t.players.map((p) => p.id));
  for (const r of rows.filter((r) => r.source === "director" && !listed.has(r.entry_id ?? ""))) {
    assert.equal(r.status, "withdrawn", `${r.name} is off the list and withdrawn`);
  }
  assert.equal(new Set(rows.map((r) => r.player_id)).size, rows.length, "no player is registered twice");
}

/** The director's sign-up list, in the shape the app passes to addRegistrations. */
const signupList = async (db: PGlite, id: string) =>
  (await db.query<{ e: { registrations: SignupRegistration[] } }>("select public.load_registrations($1, $2) as e", [id, KEY])).rows[0].e
    .registrations;

/** How the last save's rows went, read as the database's owner. */
async function rowsState(db: PGlite, id: string) {
  await db.exec("reset role");
  const { rows } = await db.query<{ rows_rev: number | null; rows_error: string | null }>(
    "select rows_rev, rows_error from public.tournament_keys where id = $1",
    [id],
  );
  await db.exec("set role anon");
  return rows[0];
}

const typedIn = (rng: () => number, names = TYPED) =>
  names.reduce((t, p) => addPlayer(t, { name: p.name, rating: p.rating }, rng), createTournament({ name: "Thursday 9-Ball" }, rng));

test("every player in a saved event gets a player row and a registration row that match the JSON, on every save", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const rng = seeded(7);
  let t = typedIn(rng);
  let rev = 0;
  const keep = async (next: Tournament) => {
    t = next;
    const r = await saveEvent(db, t, rev);
    assert.equal(r.status, "saved");
    rev = r.rev;
    await assertRowsMatch(db, t);
  };
  await keep(t);

  // Two people sign up and the director adds them from the sign-up list.
  await db.query("select public.set_signup($1, $2, true, null)", [t.id, KEY]);
  await join(db, t.id, "Sam R.", "416-555-0105", { rating: 380 });
  await join(db, t.id, "Nina P.", "416-555-0106");
  const signups = await signupList(db, t.id);
  await keep(addRegistrations(t, signups));

  // The night runs to the end, with a late player, saved after every result.
  await keep(start(t, rng));
  await keep(addPlayer(t, { name: "Late Larry", rating: 455 }, rng));
  for (let i = 0; t.status === "running" && i < 200; i++) {
    const m = currentMatches(t).find((x) => !x.winner && x.table != null);
    if (!m) break;
    await keep(reportWinner(t, m.id, m.a, rng));
  }
  assert.equal(t.status, "done");

  // Eight players, eight registrations, two of them the sign-ups: nothing was written twice.
  const rows = await eventRows(db, t.id);
  assert.equal(rows.length, 8);
  assert.deepEqual(
    rows.filter((r) => r.source === "signup").map((r) => [r.name, r.status]),
    [
      ["Sam R.", "confirmed"],
      ["Nina P.", "confirmed"],
    ],
  );
  await db.close();
});

test("saving the same event again, or a save that is refused, writes nothing new", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const t = typedIn(seeded(3));
  await saveEvent(db, t, 0);
  const before = await eventRows(db, t.id);
  await saveEvent(db, t, 1);
  await saveEvent(db, t, 2);
  assert.deepEqual(await eventRows(db, t.id), before);
  assert.equal((await players(db)).length, TYPED.length);

  // A laptop still on revision 1 adds someone. Its save is refused, and so are its rows.
  const stale = addPlayer(t, { name: "Never Saved", rating: null });
  assert.equal((await saveEvent(db, stale, 1)).status, "stale");
  assert.deepEqual(await eventRows(db, t.id), before);
  await db.close();
});

test("a player taken off the list keeps their registration, withdrawn, and an undo brings it back", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const rng = seeded(11);
  const t = typedIn(rng);
  await db.query("select public.save_tournament($1, $2, $3, $4, 0)", [t.id, KEY, JSON.stringify(toPublic(t)), JSON.stringify(t)]);
  await db.query("select public.set_signup($1, $2, true, null)", [t.id, KEY]);
  await join(db, t.id, "Sam R.", "416-555-0105");
  const signups = await signupList(db, t.id);
  const withSam = addRegistrations(t, signups);
  await saveEvent(db, withSam, 1);
  const jo = withSam.players.find((p) => p.name === "Jo L.");
  const sam = withSam.players.find((p) => p.name === "Sam R.");
  assert.ok(jo && sam);
  const joRow = (await eventRows(db, t.id)).find((r) => r.entry_id === jo.id);

  const without = removePlayer(removePlayer(withSam, jo.id), sam.id);
  await saveEvent(db, without, 2);
  await assertRowsMatch(db, without);
  const after = await eventRows(db, t.id);
  assert.deepEqual(
    after.filter((r) => r.name === "Jo L.").map((r) => [r.id, r.status, r.entry_id]),
    [[joRow?.id, "withdrawn", jo.id]],
    "Jo's registration is still there, withdrawn",
  );
  // Sam's sign-up is only unlinked. It still holds a spot, and the director's
  // sign-up list offers to add Sam again, as it did before saves wrote rows.
  assert.deepEqual(
    after.filter((r) => r.name === "Sam R.").map((r) => [r.status, r.entry_id]),
    [["confirmed", null]],
  );
  assert.deepEqual(
    (await registrations(db, t.id)).map((r) => [r.name, r.status]),
    [["Sam R.", "confirmed"]],
  );

  // Undo puts both back with the same ids, and the same rows come back.
  await saveEvent(db, withSam, 3);
  await assertRowsMatch(db, withSam);
  assert.equal((await eventRows(db, t.id)).find((r) => r.entry_id === jo.id)?.id, joRow?.id);
  assert.equal((await eventRows(db, t.id)).length, TYPED.length + 1);
  await db.close();
});

test("players typed in without a phone are never merged with anyone by name", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const rng = seeded(5);
  const twoAlexes = typedIn(rng, [
    { name: "Alex W.", rating: null },
    { name: "Alex W.", rating: 500 },
  ]);
  const elsewhere = typedIn(rng, [{ name: "Alex W.", rating: null }]);
  await saveEvent(db, twoAlexes, 0);
  await saveEvent(db, elsewhere, 0);
  // An Alex W. who signs up with a phone is someone else again.
  await db.query("select public.set_signup($1, $2, true, null)", [elsewhere.id, KEY]);
  await join(db, elsewhere.id, "Alex W.", "416-555-0110");

  const all = [...(await eventRows(db, twoAlexes.id)), ...(await eventRows(db, elsewhere.id))];
  assert.equal(all.length, 4);
  assert.equal(new Set(all.map((r) => r.player_id)).size, 4, "four people, four players");
  assert.deepEqual(
    all.map((r) => [r.source, r.only_in_event, r.player_phone]),
    [
      ["director", twoAlexes.id, null],
      ["director", twoAlexes.id, null],
      ["director", elsewhere.id, null],
      ["signup", null, "416-555-0110"],
    ],
  );
  await db.close();
});

test("typed-in players are not sign-ups: no sign-up spot, not on the sign-up page, not in the sign-up list", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const t = typedIn(seeded(9));
  await saveEvent(db, t, 0);
  await db.query("select public.set_signup($1, $2, true, 1)", [t.id, KEY]);

  // Five typed-in players, one sign-up spot: the first sign-up still gets it.
  assert.deepEqual(await join(db, t.id, "Ann", "416-555-0101"), { status: "confirmed" });
  assert.deepEqual(await join(db, t.id, "Ben", "416-555-0102"), { status: "waitlisted" });
  assert.deepEqual(await info(db, t.id).then((i) => [i?.confirmed, i?.waitlisted]), [["Ann"], 1]);
  assert.deepEqual(
    (await registrations(db, t.id)).map((r) => r.name),
    ["Ann", "Ben"],
  );
  // Withdrawing Ann moves Ben up, counted against sign-ups only.
  const [ann] = await registrations(db, t.id);
  await setStatus(db, t.id, ann.id, "withdrawn");
  assert.deepEqual(await info(db, t.id).then((i) => i?.confirmed), ["Ben"]);
  // A typed-in player's registration cannot be moved from the sign-up list.
  const typed = (await eventRows(db, t.id)).find((r) => r.source === "director");
  await refuses(() => setStatus(db, t.id, typed?.id ?? "", "withdrawn"), /no such registration/);
  await db.close();
});

test("a failure writing the rows does not fail the save, and the next save catches up", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const rng = seeded(13);
  const t = typedIn(rng);
  await saveEvent(db, t, 0);
  const before = await eventRows(db, t.id);

  // Something in the database refuses one of the rows.
  await db.exec("reset role");
  await db.exec("alter table public.registrations add constraint test_refuses check (name <> 'Breaks The Rows')");
  await db.exec("set role anon");
  const next = addPlayer(addPlayer(t, { name: "Fine Player", rating: 500 }, rng), { name: "Breaks The Rows", rating: null }, rng);
  assert.deepEqual(await saveEvent(db, next, 1), { status: "saved", rev: 2 });
  const stored = (await db.query<{ e: { private: Tournament; rev: number } }>("select public.load_event($1, $2) as e", [t.id, KEY])).rows[0].e;
  assert.deepEqual([stored.private.players.length, stored.rev], [7, 2], "the save itself went through");
  // None of this save's rows were written, not even the ones that were fine.
  assert.deepEqual(await eventRows(db, t.id), before);
  // The failure is kept where the owner can find it, against the revision it was for.
  const failed = await rowsState(db, t.id);
  assert.equal(failed.rows_rev, 2);
  assert.match(failed.rows_error ?? "", /^23514 .*test_refuses/);

  await db.exec("reset role");
  await db.exec("alter table public.registrations drop constraint test_refuses");
  await db.exec("set role anon");
  assert.equal((await saveEvent(db, next, 2)).status, "saved");
  await assertRowsMatch(db, next);
  assert.deepEqual(await rowsState(db, t.id), { rows_rev: 3, rows_error: null });
  await db.close();
});

test("older app versions get rows from the public copy they save, and team events get none", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  // From before private copies, the app saved the whole tournament as the public copy, with four arguments.
  const t = typedIn(seeded(17));
  await db.query("select public.save_tournament($1, $2, $3, $4)", [t.id, KEY, JSON.stringify(t), null]);
  await assertRowsMatch(db, t);

  let e = createTeamEvent({ name: "Teams" }, seeded(19));
  e = addTeam(e, { name: "Break Masters", captain: "Kim", contact: "416-555-0120", players: [{ name: "Kim", sl: 5 }, { name: "Lee", sl: 5 }, { name: "Max", sl: 4 }] });
  assert.equal((await save(db, e.id, KEY, toPublicTeams(e), e, 0)).status, "saved");
  assert.deepEqual(await eventRows(db, e.id), []);
  await db.close();
});

test("the rows stay private, and the function that writes them cannot be called by the public", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const t = typedIn(seeded(23));
  await saveEvent(db, t, 0);
  await refuses(() => db.query("select public.write_event_rows($1, $2)", [t.id, JSON.stringify(t)]), /permission denied/);
  await refuses(() => db.query("select * from public.registrations"), /permission denied/);
  await refuses(() => db.query("select * from public.players"), /permission denied/);
  // Typed-in players never reach the public sign-up page, and the director's
  // copy says nothing about how the rows went.
  await db.query("select public.set_signup($1, $2, true, 8)", [t.id, KEY]);
  assert.deepEqual(await info(db, t.id).then((i) => [i?.confirmed, i?.waitlisted]), [[], 0]);
  const loaded = (await db.query<{ e: object }>("select public.load_event($1, $2) as e", [t.id, KEY])).rows[0].e;
  assert.deepEqual(Object.keys(loaded).sort(), ["private", "rev", "state"]);
  // An event deleted by its owner takes its rows and its typed-in players with it.
  await db.exec("reset role");
  await db.query("delete from public.tournaments where id = $1", [t.id]);
  assert.equal((await db.query("select 1 from public.players")).rows.length, 0);
  await db.close();
});

/** 0002 as it was before it had the source column, which is what staging runs today. */
const olderSignups = () =>
  script("0002_signups.sql")
    .replace(/alter table public\.registrations add column if not exists source [^\n]*\n/, "")
    .replace(/ and (e\.)?source = 'signup'/g, "");

test("a database that already has sign-ups upgrades in place, keeps them as sign-ups, and links them on the next save", async () => {
  assert.ok(!olderSignups().includes("source"), "the older 0002 has no source column");
  const t = typedIn(seeded(29));
  const earlier = `
    ${script("0001_tournaments.sql")}
    ${olderSignups()}
    select public.save_tournament('${t.id}', '${KEY}', '${JSON.stringify(toPublic(t))}', '${JSON.stringify(t)}', 0);
    select public.set_signup('${t.id}', '${KEY}', true, 4);
    select public.register_player('${t.id}', 'Sam R.', '416-555-0105');
  `;
  const db = await freshDatabase(earlier);
  await db.exec("set role anon");
  const signups = await signupList(db, t.id);
  assert.deepEqual(
    signups.map((r) => [r.name, r.phone, r.status]),
    [["Sam R.", "416-555-0105", "confirmed"]],
  );
  // Nothing was written for the event until it is saved again.
  assert.equal((await eventRows(db, t.id)).filter((r) => r.source === "director").length, 0);
  const next = addRegistrations(t, signups);
  assert.equal((await saveEvent(db, next, 1)).status, "saved");
  await assertRowsMatch(db, next);
  await db.close();
});

test("0003 on a database still on the older 0002 stops with a clear message, before changing anything", async () => {
  const db = new PGlite();
  await db.exec("create role anon nologin; create role authenticated nologin; create publication supabase_realtime;");
  await db.exec(script("0001_tournaments.sql"));
  await db.exec(olderSignups());
  await refuses(() => db.exec(script("0003_save_rows.sql")), /Run 0002_signups\.sql again first/);
  const { rows } = await db.query("select 1 from information_schema.columns where table_name = 'players' and column_name = 'only_in_event'");
  assert.equal(rows.length, 0);
  await db.close();
});

test("the script can be run twice, keeping saved events, sign-ups and their rows", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const t = typedIn(seeded(31));
  await saveEvent(db, t, 0);
  await db.query("select public.set_signup($1, $2, true, 2)", [t.id, KEY]);
  await join(db, t.id, "Sam R.", "416-555-0105");
  const next = addRegistrations(t, await signupList(db, t.id));
  await saveEvent(db, next, 1);
  const before = await eventRows(db, t.id);

  await db.exec("reset role");
  await db.exec(MIGRATION);
  await db.exec("set role anon");

  assert.deepEqual(await eventRows(db, t.id), before);
  assert.deepEqual(await info(db, t.id).then((i) => [i?.open, i?.cap, i?.confirmed, i?.waitlisted]), [true, 2, ["Sam R."], 0]);
  assert.equal((await saveEvent(db, next, 2)).status, "saved");
  await assertRowsMatch(db, next);
  await db.close();
});

test("running 0002 again on its own, after every script, keeps typed-in players out of sign-ups", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const t = typedIn(seeded(37));
  await saveEvent(db, t, 0);
  await db.query("select public.set_signup($1, $2, true, 1)", [t.id, KEY]);

  await db.exec("reset role");
  await db.exec(script("0002_signups.sql"));
  await db.exec("set role anon");

  // Five typed-in players, one sign-up spot: the first sign-up still gets it.
  assert.deepEqual(await join(db, t.id, "Ann", "416-555-0101"), { status: "confirmed" });
  assert.deepEqual(await join(db, t.id, "Ben", "416-555-0102"), { status: "waitlisted" });
  assert.deepEqual(await info(db, t.id).then((i) => [i?.confirmed, i?.waitlisted]), [["Ann"], 1]);
  assert.deepEqual(
    (await registrations(db, t.id)).map((r) => r.name),
    ["Ann", "Ben"],
  );
  const [ann] = await registrations(db, t.id);
  await setStatus(db, t.id, ann.id, "withdrawn");
  assert.deepEqual(await info(db, t.id).then((i) => i?.confirmed), ["Ben"]);
  const typed = (await eventRows(db, t.id)).find((r) => r.source === "director");
  await refuses(() => setStatus(db, t.id, typed?.id ?? "", "withdrawn"), /no such registration/);
  // Saves still write the rows.
  assert.equal((await saveEvent(db, t, 1)).status, "saved");
  await assertRowsMatch(db, t);
  await db.close();
});

test("a row write that gives up waiting on a lock does not fail the save", async () => {
  const db = await freshDatabase();
  // The public key's statements stop after 3s, which no handler can catch, so
  // a row write waiting on a lock must give up first, with an error that is caught.
  const { rows } = await db.query<{ config: string[] | null }>("select proconfig as config from pg_proc where proname = 'write_event_rows'");
  assert.deepEqual(rows[0].config, ["search_path=public", "lock_timeout=300ms"]);
  // PGlite runs a single connection, so no other session can hold a lock here.
  // Stand in for the wait with the error lock_timeout raises (55P03).
  await db.exec(`
    create or replace function public.write_event_rows(p_event_id text, p_doc jsonb) returns void
    language plpgsql as $$
    begin
      raise exception 'canceling statement due to lock timeout' using errcode = 'lock_not_available';
    end;
    $$;
  `);
  await db.exec("set role anon");
  const t = typedIn(seeded(41));
  assert.deepEqual(await saveEvent(db, t, 0), { status: "saved", rev: 1 });
  assert.deepEqual(await eventRows(db, t.id), []);
  assert.match((await rowsState(db, t.id)).rows_error ?? "", /^55P03 /);

  // Running the scripts again puts the real function back, and the next save catches up.
  await db.exec("reset role");
  await db.exec(MIGRATION);
  await db.exec("set role anon");
  assert.equal((await saveEvent(db, t, 1)).status, "saved");
  await assertRowsMatch(db, t);
  assert.deepEqual(await rowsState(db, t.id), { rows_rev: 2, rows_error: null });
  await db.close();
});

test("saves with and without the sign-up link, one after another, keep one live row per player", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const t = typedIn(seeded(43));
  let rev = (await saveEvent(db, t, 0)).rev;
  await db.query("select public.set_signup($1, $2, true, null)", [t.id, KEY]);
  await join(db, t.id, "Sam R.", "416-555-0105");
  const withSam = addRegistrations(t, await signupList(db, t.id));
  const sam = withSam.players.find((p) => p.name === "Sam R.");
  assert.ok(sam?.registrationId);
  // An app from before private copies saves the whole event as the public
  // copy, with no private copy, and knows nothing of registrationId.
  const unlinked: Tournament = {
    ...withSam,
    players: withSam.players.map((p) => {
      const copy = { ...p };
      delete copy.registrationId;
      return copy;
    }),
  };
  const olderAppSaves = async () => {
    const { rows } = await db.query<{ r: SaveResult }>("select public.save_tournament($1, $2, $3, $4) as r", [
      t.id,
      KEY,
      JSON.stringify(unlinked),
      null,
    ]);
    assert.equal(rows[0].r.status, "saved");
    rev = rows[0].r.rev;
  };
  const currentAppSaves = async () => {
    const r = await saveEvent(db, withSam, rev);
    assert.equal(r.status, "saved");
    rev = r.rev;
  };
  const samRows = async () =>
    (await eventRows(db, t.id)).filter((r) => r.name === "Sam R.").map((r) => [r.source, r.status, r.entry_id === sam.id]);

  await currentAppSaves();
  assert.deepEqual(await samRows(), [["signup", "confirmed", true]]);

  // Without the link Sam looks typed in: the sign-up is unlinked, still holding
  // its spot, and a typed-in row takes the entry.
  await olderAppSaves();
  assert.deepEqual(await samRows(), [
    ["signup", "confirmed", false],
    ["director", "confirmed", true],
  ]);
  await assertRowsMatch(db, unlinked);

  // With the link back, the typed-in row gives up the entry and is withdrawn.
  await currentAppSaves();
  assert.deepEqual(await samRows(), [
    ["signup", "confirmed", true],
    ["director", "withdrawn", false],
  ]);
  await assertRowsMatch(db, withSam);

  // Each round trip leaves one more withdrawn row, with a players row of its own
  // that is on no list. Like every withdrawn typed-in player they are kept, not
  // deleted, and go when the event is deleted.
  await olderAppSaves();
  await currentAppSaves();
  assert.deepEqual(await samRows(), [
    ["signup", "confirmed", true],
    ["director", "withdrawn", false],
    ["director", "withdrawn", false],
  ]);
  await assertRowsMatch(db, withSam);
  assert.equal((await eventRows(db, t.id)).filter((r) => r.player_name === "Sam R." && r.only_in_event === t.id).length, 2);
  // The sign-up page counts Sam once throughout.
  assert.deepEqual(await info(db, t.id).then((i) => i?.confirmed), ["Sam R."]);
  await db.close();
});

test("a player list longer than an event can take sign-ups for writes no rows", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "big00001";
  const doc = (n: number) => ({ id, players: Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `Player ${i}` })) });
  assert.equal((await save(db, id, KEY, { id }, doc(400), 0)).status, "saved");
  assert.equal((await eventRows(db, id)).length, 400);
  // One more and the save still goes through, but the rows are left as they were.
  assert.equal((await save(db, id, KEY, { id }, doc(401), 1)).status, "saved");
  const rows = await eventRows(db, id);
  assert.equal(rows.length, 400);
  assert.ok(rows.every((r) => r.status === "confirmed"));
  await db.close();
});

// ---------------------------------------------------------------------------
// Matches and games
// ---------------------------------------------------------------------------

/** A saved event with its typed-in players' rows, and each player's id by name, read as the owner. */
async function eventWithPlayers(db: PGlite, seed: number) {
  const t = typedIn(seeded(seed));
  await saveEvent(db, t, 0);
  const rows = await eventRows(db, t.id);
  const id = (name: string) => {
    const row = rows.find((r) => r.name === name);
    assert.ok(row, `${name} has a registration`);
    return row.player_id;
  };
  await db.exec("reset role");
  return { t, id };
}

type MatchInsert = { round?: number; race?: number | null; table?: number | null; winner?: string | null; started?: string; finished?: string };

/** Adds a match as the database's owner, the way the save will (P2-2), and returns its row id. */
async function addMatch(db: PGlite, eventId: string, jsonId: string, a: string, b: string, m: MatchInsert = {}) {
  const { rows } = await db.query<{ id: string }>(
    `insert into public.matches (event_id, json_id, round, race, table_number, player_a, player_b, winner, started_at, finished_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id`,
    [eventId, jsonId, m.round ?? 1, m.race ?? null, m.table ?? null, a, b, m.winner ?? null, m.started ?? null, m.finished ?? null],
  );
  return rows[0].id;
}

type GameInsert = { winner?: string | null; breaker?: string | null; breakAndRun?: boolean; scratchOnBreak?: boolean; scratchOnMoneyBall?: boolean };

async function addGame(db: PGlite, matchId: string, number: number, g: GameInsert = {}) {
  await db.query(
    `insert into public.games (match_id, number, winner, breaker, break_and_run, scratch_on_break, scratch_on_money_ball)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [matchId, number, g.winner ?? null, g.breaker ?? null, g.breakAndRun ?? false, g.scratchOnBreak ?? false, g.scratchOnMoneyBall ?? false],
  );
}

const count = async (db: PGlite, table: string) => (await db.query<{ n: number }>(`select count(*)::int as n from public.${table}`)).rows[0].n;

test("matches and games are closed to the public, and the public views show names and sides, never player ids", async () => {
  const db = await freshDatabase();
  const { t, id } = await eventWithPlayers(db, 47);
  const match = await addMatch(db, t.id, "m1", id("Marcus T."), id("Priya S."), {
    race: 5,
    table: 3,
    winner: id("Priya S."),
    started: "2026-12-10T20:00:00Z",
    finished: "2026-12-10T20:40:00Z",
  });
  await addGame(db, match, 1, { winner: id("Priya S."), breaker: id("Priya S."), breakAndRun: true });
  await addGame(db, match, 2, { winner: id("Marcus T."), breaker: id("Marcus T."), scratchOnMoneyBall: false });
  await addGame(db, match, 3, { winner: id("Priya S."), breaker: id("Marcus T."), scratchOnBreak: true });

  await db.exec("set role anon");
  await refuses(() => db.query("select * from public.matches"), /permission denied/);
  await refuses(() => db.query("select * from public.games"), /permission denied/);

  const matches = (await db.query<Record<string, unknown>>("select * from public.public_matches where event_id = $1", [t.id])).rows;
  assert.deepEqual(matches, [
    {
      id: match,
      event_id: t.id,
      json_id: "m1",
      round: 1,
      race: 5,
      table_number: 3,
      player_a_name: "Marcus T.",
      player_b_name: "Priya S.",
      winner: "b",
      started_at: new Date("2026-12-10T20:00:00Z"),
      finished_at: new Date("2026-12-10T20:40:00Z"),
    },
  ]);
  const games = (await db.query<Record<string, unknown>>("select * from public.public_games where match_id = $1 order by number", [match])).rows;
  assert.deepEqual(
    games.map((g) => [g.number, g.winner, g.breaker, g.break_and_run, g.scratch_on_break, g.scratch_on_money_ball]),
    [
      [1, "b", "b", true, false, false],
      [2, "a", "a", false, false, false],
      [3, "b", "a", false, true, false],
    ],
  );
  assert.deepEqual(Object.keys(games[0]).sort(), ["break_and_run", "breaker", "match_id", "number", "scratch_on_break", "scratch_on_money_ball", "winner"]);

  // The views are for reading only: no grant to change them, and joins Postgres cannot write through.
  await refuses(() => db.query("delete from public.public_games"), /permission denied|cannot delete from view/);
  await refuses(() => db.query("update public.public_matches set winner = 'a'"), /permission denied|cannot update view/);
  await refuses(() => db.query("insert into public.matches (event_id, json_id, round, player_a, player_b) values ($1, 'x', 1, $2, $3)", [t.id, id("Dev K."), id("Jo L.")]), /permission denied/);
  await db.close();
});

test("a match only names two different players registered in its event, and its winner is one of them", async () => {
  const db = await freshDatabase();
  const one = await eventWithPlayers(db, 53);
  const other = await eventWithPlayers(db, 59);
  const [marcus, priya, dev] = [one.id("Marcus T."), one.id("Priya S."), one.id("Dev K.")];

  await refuses(() => addMatch(db, one.t.id, "m1", marcus, other.id("Priya S.")), /matches_player_b_registered/);
  await refuses(() => addMatch(db, one.t.id, "m1", marcus, marcus), /matches_two_players/);
  await refuses(() => addMatch(db, one.t.id, "m1", marcus, priya, { winner: dev }), /matches_winner_played/);
  await refuses(
    () => addMatch(db, one.t.id, "m1", marcus, priya, { started: "2026-12-10T21:00:00Z", finished: "2026-12-10T20:00:00Z" }),
    /matches_finished_after_start/,
  );
  await refuses(() => addMatch(db, one.t.id, "m1", marcus, priya, { round: 0 }), /check constraint/);
  await addMatch(db, one.t.id, "m1", marcus, priya);
  // One row per match in the JSON, so the save can find it again.
  await refuses(() => addMatch(db, one.t.id, "m1", marcus, dev), /duplicate key/);
  // The same JSON id in another event is another match.
  await addMatch(db, other.t.id, "m1", other.id("Marcus T."), other.id("Priya S."));
  assert.equal(await count(db, "matches"), 2);
  await db.close();
});

test("a game's breaker and winner play in its match, and a break-and-run is a clean rack won by the breaker", async () => {
  const db = await freshDatabase();
  const { t, id } = await eventWithPlayers(db, 61);
  const [marcus, priya, dev] = [id("Marcus T."), id("Priya S."), id("Dev K.")];
  const match = await addMatch(db, t.id, "m1", marcus, priya);

  await refuses(() => addGame(db, match, 1, { winner: dev }), /winner of a game must be one of the two players/);
  await refuses(() => addGame(db, match, 1, { breaker: dev }), /breaker of a game must be one of the two players/);
  await refuses(() => addGame(db, match, 1, { winner: priya, breaker: marcus, breakAndRun: true }), /games_break_and_run_by_breaker/);
  await refuses(() => addGame(db, match, 1, { winner: marcus, breaker: marcus, breakAndRun: true, scratchOnBreak: true }), /games_break_and_run_clean/);
  await refuses(() => addGame(db, "00000000-0000-0000-0000-000000000000", 1, { winner: marcus }), /foreign key/);

  // A rack still being played has no winner yet.
  await addGame(db, match, 1, { breaker: marcus });
  await refuses(() => addGame(db, match, 1, { winner: marcus }), /duplicate key/);
  await refuses(() => db.query("update public.games set winner = $1 where match_id = $2", [dev, match]), /winner of a game must be one/);
  await db.query("update public.games set winner = $1 where match_id = $2", [priya, match]);
  assert.equal(await count(db, "games"), 1);
  await db.close();
});

test("the public views show the name typed for this event, and a deleted event takes its matches and games with it", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "match001";
  await signupEvent(db, id, null);
  await join(db, id, "Sam R.", "416-555-0105");
  await join(db, id, "Nina P.", "416-555-0106");
  const elsewhere = "match002";
  await signupEvent(db, elsewhere, null);
  // Sam signs up for another event under another name: same player row, a name of its own there.
  await join(db, elsewhere, "Sammy", "4165550105");
  await join(db, elsewhere, "Nina P.", "416-555-0106");

  await db.exec("reset role");
  const ids = async (event: string) =>
    (await db.query<{ name: string; player_id: string }>("select name, player_id from public.registrations where event_id = $1 order by created_at", [event])).rows.map(
      (r) => r.player_id,
    );
  const [sam, nina] = await ids(id);
  assert.deepEqual(await ids(elsewhere), [sam, nina], "one player row each across both events");
  const here = await addMatch(db, id, "m1", sam, nina, { winner: sam });
  await addGame(db, here, 1, { winner: sam, breaker: nina });
  await addMatch(db, elsewhere, "m1", nina, sam);

  await db.exec("set role anon");
  const names = async (event: string) =>
    (await db.query<{ a: string; b: string }>("select player_a_name as a, player_b_name as b from public.public_matches where event_id = $1", [event])).rows;
  assert.deepEqual(await names(id), [{ a: "Sam R.", b: "Nina P." }]);
  assert.deepEqual(await names(elsewhere), [{ a: "Nina P.", b: "Sammy" }]);

  await db.exec("reset role");
  await db.query("delete from public.tournaments where id = $1", [id]);
  assert.deepEqual([await count(db, "matches"), await count(db, "games")], [1, 0]);
  // The other event's match and both players are still there.
  assert.equal((await db.query("select 1 from public.players")).rows.length, 2);
  await db.close();
});

test("running the scripts again keeps matches and games, and saving an event writes none yet", async () => {
  const db = await freshDatabase();
  const { t, id } = await eventWithPlayers(db, 67);
  const match = await addMatch(db, t.id, "m1", id("Jo L."), id("Alex W."), { table: 1 });
  await addGame(db, match, 1, { winner: id("Jo L."), breaker: id("Alex W.") });
  const before = (await db.query("select * from public.public_games")).rows;

  await db.exec(MIGRATION);
  assert.deepEqual((await db.query("select * from public.public_games")).rows, before);
  assert.deepEqual([await count(db, "matches"), await count(db, "games")], [1, 1]);
  await db.exec("set role anon");
  await refuses(() => db.query("select * from public.matches"), /permission denied/);
  assert.equal((await db.query("select * from public.public_matches")).rows.length, 1);

  // Writing match rows on save is P2-2. Until then a running event's save leaves these tables alone.
  const running = start(t, seeded(71));
  assert.ok(running.matches.length > 0);
  assert.equal((await saveEvent(db, running, 1)).status, "saved");
  await db.exec("reset role");
  assert.deepEqual([await count(db, "matches"), await count(db, "games")], [1, 1]);
  await db.close();
});
