// Runs the real database script on a real Postgres engine (PGlite, Postgres
// compiled to run in Node) and checks the rules the app depends on: who can
// read, who can write, and that a save based on an older version is refused.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

// Every script, in the order they are run.
const MIGRATION = ["0001_tournaments.sql", "0002_signups.sql"]
  .map((file) => readFileSync(new URL(`../supabase/migrations/${file}`, import.meta.url), "utf8"))
  .join("\n");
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

// ---------------------------------------------------------------------------
// Player sign-up
// ---------------------------------------------------------------------------

type Registration = { id: string; name: string; contact: string; fargoId: string | null; fargoRating: number | null; skill: number | null; status: string };
type Info = { open: boolean; cap: number | null; name: string; started: boolean; confirmed: string[]; waitlisted: number } | null;

/** An event that exists and takes sign-ups, with the director's key. */
async function signupEvent(db: PGlite, id: string, cap: number | null, open = true, state: object = {}) {
  await save(db, id, KEY, { id, name: "Thursday", date: "2026-12-10", entryFee: 30, status: "setup", ...state }, { id }, 0);
  await db.query("select public.set_signup($1, $2, $3, $4)", [id, KEY, open, cap]);
}

const join = async (db: PGlite, id: string, name: string, contact: string, extra: { rating?: number; skill?: number; fargoId?: string } = {}) =>
  (
    await db.query<{ r: { status: string; already: boolean } }>("select public.register_player($1, $2, $3, $4, $5, $6) as r", [
      id,
      name,
      contact,
      extra.rating ?? null,
      extra.skill ?? null,
      extra.fargoId ?? null,
    ])
  ).rows[0].r;

const info = async (db: PGlite, id: string) => (await db.query<{ i: Info }>("select public.signup_info($1) as i", [id])).rows[0].i;
const registrations = async (db: PGlite, id: string) =>
  (await db.query<{ e: { open: boolean; cap: number | null; registrations: Registration[] } }>("select public.load_registrations($1, $2) as e", [id, KEY])).rows[0].e.registrations;
const setStatus = (db: PGlite, id: string, registrationId: string, status: string) =>
  db.query("select public.set_registration_status($1, $2, $3, $4)", [id, KEY, registrationId, status]);

test("sign-ups fill the spots, then the waiting list, and nobody jumps the line", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "signup01";
  await signupEvent(db, id, 2);

  assert.deepEqual(await join(db, id, "Ann", "ann@example.com"), { status: "confirmed", already: false });
  assert.deepEqual(await join(db, id, "Ben", "416-555-0102"), { status: "confirmed", already: false });
  assert.deepEqual(await join(db, id, "Cat", "cat@example.com"), { status: "waitlisted", already: false });
  assert.deepEqual(await join(db, id, "Dan", "dan@example.com"), { status: "waitlisted", already: false });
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

test("the same person is found again by contact, however they type it", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "signup02";
  await signupEvent(db, id, null);

  await join(db, id, "Ben", "(416) 555-0102");
  assert.deepEqual(await join(db, id, "Benny", "+1 416 555 0102"), { status: "confirmed", already: true });
  await join(db, id, "Ann", "Ann@Example.com");
  assert.equal((await join(db, id, "Ann", " ann@example.com ")).already, true);
  assert.equal((await registrations(db, id)).length, 2);

  // The same player signing up for a second event is one player, not two.
  const other = "signup03";
  await signupEvent(db, other, null);
  await join(db, other, "Ben", "4165550102");
  // The public role cannot read the table, so count as the database's owner.
  await db.exec("reset role");
  const count = await db.query<{ n: number }>("select count(*)::int as n from public.players");
  assert.equal(count.rows[0].n, 2);
  await db.close();
});

test("someone typing another player's contact cannot change their details", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "signup04";
  await signupEvent(db, id, null);

  await join(db, id, "Ann", "ann@example.com", { fargoId: "111" });
  await join(db, id, "Not Ann", "ann@example.com", { fargoId: "999" });
  const [row] = await registrations(db, id);
  assert.deepEqual([row.name, row.fargoId], ["Ann", "111"]);

  // A Fargo ID is filled in when the player had none.
  await join(db, id, "Ben", "ben@example.com");
  await join(db, id, "Ben", "ben@example.com", { fargoId: "222" });
  assert.equal((await registrations(db, id)).find((e) => e.name === "Ben")?.fargoId, "222");
  await db.close();
});

test("someone who withdrew goes to the back of the line when they come back", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "signup05";
  await signupEvent(db, id, 1);

  await join(db, id, "Ann", "ann@example.com");
  await join(db, id, "Ben", "ben@example.com");
  const [ann] = await registrations(db, id);
  await setStatus(db, id, ann.id, "withdrawn");
  assert.deepEqual(await join(db, id, "Ann", "ann@example.com", { rating: 540, skill: 4 }), { status: "waitlisted", already: false });
  const back = (await registrations(db, id)).find((e) => e.name === "Ann")!;
  assert.deepEqual([back.fargoRating, back.skill, back.status], [540, 4, "waitlisted"]);
  await db.close();
});

test("sign-ups are refused when closed, started, missing or invalid", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  await signupEvent(db, "signup06", null, false);
  await refuses(() => join(db, "signup06", "Ann", "ann@example.com"), /closed/);

  await signupEvent(db, "signup07", null, true, { status: "running" });
  await refuses(() => join(db, "signup07", "Ann", "ann@example.com"), /already started/);

  await save(db, "plain001", KEY, { id: "plain001" }, null, 0);
  await refuses(() => join(db, "plain001", "Ann", "ann@example.com"), /not open/);
  await refuses(() => join(db, "nothere1", "Ann", "ann@example.com"), /not open/);
  await refuses(() => join(db, "BAD ID", "Ann", "ann@example.com"), /no such event/);

  await signupEvent(db, "signup08", null);
  await refuses(() => join(db, "signup08", "  ", "ann@example.com"), /name/);
  await refuses(() => join(db, "signup08", "x".repeat(61), "ann@example.com"), /name/);
  await refuses(() => join(db, "signup08", "Ann", "call me"), /phone number or email/);
  await refuses(() => join(db, "signup08", "Ann", "555-0199"), /phone number or email/);
  await refuses(() => join(db, "signup08", "Ann", "ann@example.com", { rating: 54 }), /100 to 999/);
  await refuses(() => join(db, "signup08", "Ann", "ann@example.com", { skill: 12 }), /1 to 9/);
  await refuses(() => join(db, "signup08", "Ann", "ann@example.com", { fargoId: "ab1" }), /digits only/);
  assert.equal((await registrations(db, "signup08")).length, 0, "nothing above left a sign-up behind");
  await db.close();
});

test("the public sees names only, and the director's functions need the key", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "signup09";
  await signupEvent(db, id, 8);
  await join(db, id, "Ann", "ann-private@example.com", { fargoId: "4242" });

  const shown = JSON.stringify(await info(db, id));
  assert.ok(shown.includes("Ann"));
  assert.ok(!shown.includes("ann-private") && !shown.includes("4242"), "no contact or Fargo ID in the public summary");
  assert.equal(await info(db, "nothere1"), null);

  // The director sees contact details.
  assert.equal((await registrations(db, id))[0].contact, "ann-private@example.com");

  const [ann] = await registrations(db, id);
  await refuses(() => db.query("select public.load_registrations($1, $2)", [id, OTHER_KEY]), /wrong key/);
  await refuses(() => db.query("select public.set_signup($1, $2, true, 3)", [id, OTHER_KEY]), /wrong key/);
  await refuses(() => db.query("select public.set_registration_status($1, $2, $3, 'withdrawn')", [id, OTHER_KEY, ann.id]), /wrong key/);
  await refuses(() => db.query("select public.set_signup($1, null, true, 3)", [id]), /wrong key/);

  // The tables themselves cannot be read or written at all.
  await refuses(() => db.query("select * from public.players"), /permission denied/);
  await refuses(() => db.query("select * from public.registrations"), /permission denied/);
  await refuses(() => db.query("select * from public.signup_settings"), /permission denied/);
  await refuses(() => db.query("update public.registrations set status = 'confirmed'"), /permission denied/);
  await refuses(() => db.query("select public.contact_key('a@b.co')"), /permission denied/);
  await db.close();
});

test("director checks: bad spots, bad status, wrong event, and team events", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "signup10";
  await signupEvent(db, id, 4);
  await join(db, id, "Ann", "ann@example.com");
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
  await refuses(() => join(db, id, "Ben", "ben@example.com"), /closed/);
  assert.equal((await registrations(db, id)).length, 1);
  await db.close();
});

test("two people signing up for the last spot never both get it", async () => {
  const db = await freshDatabase();
  await db.exec("set role anon");
  const id = "signup12";
  await signupEvent(db, id, 3);

  const results = await Promise.all(Array.from({ length: 8 }, (_, i) => join(db, id, `P${i}`, `p${i}@example.com`)));
  assert.equal(results.filter((r) => r.status === "confirmed").length, 3);
  assert.equal(results.filter((r) => r.status === "waitlisted").length, 5);
  await db.close();
});
