// A player cancels their own sign-up with the private code their device got
// when they signed up (0011_signup_codes.sql), on a real Postgres engine.
// Everything runs as the app's public role unless a step says otherwise.

import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { createTournament, toPublic } from "@runout/domain/engine";
import { addRegistrations, type Registration } from "@runout/domain/signup";
import { MIGRATION, freshDatabase, migrationScript } from "../src/local.ts";

const KEY = "k".repeat(24);
const CODE = /^[0-9a-f]{32}$/;

type Reply = { status: "confirmed" | "waitlisted" | "listed"; code?: string };
type Mine = { name: string; status: string; withdrawnBy: string | null } | null;
type Info = { confirmed: string[]; waitlisted: number };

async function event(db: PGlite, id: string, cap: number | null, state: object = {}) {
  await db.query("select public.save_tournament($1, $2, $3, $4, $5)", [
    id,
    KEY,
    JSON.stringify({ id, name: "Thursday", date: "2026-12-17", entryFee: 30, status: "setup", ...state }),
    JSON.stringify({ id }),
    0,
  ]);
  await db.query("select public.set_signup($1, $2, true, $3)", [id, KEY, cap]);
}

const signUp = async (db: PGlite, id: string, name: string, phone: string) =>
  (await db.query<{ r: Reply }>("select public.sign_up($1, $2, $3) as r", [id, name, phone])).rows[0].r;

/** Signs up and returns the code, failing the test when there is none. */
async function codeFor(db: PGlite, id: string, name: string, phone: string) {
  const reply = await signUp(db, id, name, phone);
  assert.match(reply.code ?? "", CODE, `${name} gets a code`);
  return reply.code ?? "";
}

const mine = async (db: PGlite, id: string, code: string | null) =>
  (await db.query<{ m: Mine }>("select public.my_signup($1, $2) as m", [id, code])).rows[0].m;
const cancel = async (db: PGlite, id: string, code: string | null) =>
  (await db.query<{ m: Mine }>("select public.cancel_signup($1, $2) as m", [id, code])).rows[0].m;
const info = async (db: PGlite, id: string) => {
  const i = (await db.query<{ i: Info }>("select public.signup_info($1) as i", [id])).rows[0].i;
  return [i.confirmed, i.waitlisted];
};
const list = async (db: PGlite, id: string) =>
  (await db.query<{ e: { registrations: Registration[] } }>("select public.load_registrations($1, $2) as e", [id, KEY])).rows[0].e.registrations;
const byName = async (db: PGlite, id: string, name: string) => {
  const r = (await list(db, id)).find((x) => x.name === name);
  assert.ok(r, `${name} is on the director's list`);
  return r;
};

async function refuses(run: () => Promise<unknown>, message: RegExp) {
  await assert.rejects(run, (e: Error) => message.test(e.message));
}

async function anon() {
  const db = await freshDatabase();
  await db.exec("set role anon");
  return db;
}

test("a sign-up gets a private code, and the code shows that sign-up and no other", async () => {
  const db = await anon();
  await event(db, "codes001", 1);
  await event(db, "codes002", 1);
  const ann = await codeFor(db, "codes001", "Ann", "416-555-0101");
  const ben = await codeFor(db, "codes001", "Ben", "416-555-0102");
  assert.notEqual(ann, ben);

  assert.deepEqual(await mine(db, "codes001", ann), { name: "Ann", status: "confirmed", withdrawnBy: null });
  assert.deepEqual(await mine(db, "codes001", ben), { name: "Ben", status: "waitlisted", withdrawnBy: null });
  // The code belongs to its event: the same code on another event finds nothing.
  assert.equal(await mine(db, "codes002", ann), null);
  await db.close();
});

test("a phone already on the list gets no code, so typing someone's number never hands out theirs", async () => {
  const db = await anon();
  await event(db, "codes003", 4);
  await codeFor(db, "codes003", "Ann", "416-555-0101");
  assert.deepEqual(await signUp(db, "codes003", "Not Ann", "(416) 555-0101"), { status: "listed" });
  await db.close();
});

test("cancelling moves the oldest waiting sign-up up, exactly as the director's Remove does", async () => {
  const db = await anon();
  await event(db, "codes004", 2);
  const ann = await codeFor(db, "codes004", "Ann", "416-555-0101");
  await codeFor(db, "codes004", "Ben", "416-555-0102");
  await codeFor(db, "codes004", "Cat", "416-555-0103");
  await codeFor(db, "codes004", "Dan", "416-555-0104");

  const before = Date.now();
  assert.deepEqual(await cancel(db, "codes004", ann), { name: "Ann", status: "withdrawn", withdrawnBy: "player" });
  assert.deepEqual(await info(db, "codes004"), [["Ben", "Cat"], 1]);

  // The director sees that Ann cancelled, and when.
  const gone = await byName(db, "codes004", "Ann");
  assert.equal(gone.status, "withdrawn");
  assert.ok(gone.cancelledAt != null && gone.cancelledAt >= before - 1000 && gone.cancelledAt <= Date.now() + 1000, "cancelledAt is now");

  // A director's Remove is not a cancel: no cancelledAt, and the line moves the same way.
  const ben = await byName(db, "codes004", "Ben");
  await db.query("select public.set_registration_status($1, $2, $3, 'withdrawn')", ["codes004", KEY, ben.id]);
  assert.equal((await byName(db, "codes004", "Ben")).cancelledAt, null);
  assert.deepEqual(await info(db, "codes004"), [["Cat", "Dan"], 0]);
  await db.close();
});

test("a wrong, missing or malformed code changes nothing and gets the same plain answer", async () => {
  const db = await anon();
  await event(db, "codes005", 1);
  await event(db, "codes006", 1);
  const ann = await codeFor(db, "codes005", "Ann", "416-555-0101");
  await codeFor(db, "codes005", "Ben", "416-555-0102");
  const elsewhere = await codeFor(db, "codes006", "Cat", "416-555-0103");

  const wrong = [
    "0".repeat(32),
    ann.replace(/.$/, (c) => (c === "0" ? "1" : "0")),
    ann.toUpperCase(),
    ` ${ann}`,
    "",
    null,
    elsewhere,
    "416-555-0101",
  ];
  for (const code of wrong) {
    await refuses(() => cancel(db, "codes005", code), /^this sign-up link does not work\. Ask the host$/);
    assert.equal(await mine(db, "codes005", code), null);
  }
  // An event that does not exist answers the same as a wrong code.
  await refuses(() => cancel(db, "nosuch01", ann), /^this sign-up link does not work\. Ask the host$/);
  assert.deepEqual(await info(db, "codes005"), [["Ann"], 1]);
  assert.deepEqual(await info(db, "codes006"), [["Cat"], 0]);
  await db.close();
});

// PGlite has one connection, so these run one after another. On Supabase the
// settings row lock in cancel_signup is what makes them take turns.
test("two cancels at once withdraw once and bring in one person", async () => {
  const db = await anon();
  await event(db, "codes007", 1);
  const ann = await codeFor(db, "codes007", "Ann", "416-555-0101");
  await codeFor(db, "codes007", "Ben", "416-555-0102");
  await codeFor(db, "codes007", "Cat", "416-555-0103");

  const replies = await Promise.all([cancel(db, "codes007", ann), cancel(db, "codes007", ann), cancel(db, "codes007", ann)]);
  for (const r of replies) assert.deepEqual(r, { name: "Ann", status: "withdrawn", withdrawnBy: "player" });
  assert.deepEqual(await info(db, "codes007"), [["Ben"], 1]);
  await db.close();
});

test("a cancel after the start is refused in plain words, and the spot stays", async () => {
  const db = await anon();
  await event(db, "codes008", 2);
  const ann = await codeFor(db, "codes008", "Ann", "416-555-0101");
  await db.query("select public.save_tournament($1, $2, $3, $4, $5)", [
    "codes008",
    KEY,
    JSON.stringify({ id: "codes008", name: "Thursday", status: "running" }),
    JSON.stringify({ id: "codes008" }),
    1,
  ]);
  await refuses(() => cancel(db, "codes008", ann), /^the tournament has started\. Ask the host$/);
  assert.deepEqual(await mine(db, "codes008", ann), { name: "Ann", status: "confirmed", withdrawnBy: null });
  await db.close();
});

test("a cancel on a cancelled event moves the next person up, and after a reopen nobody new gets ahead of them", async () => {
  const db = await anon();
  await event(db, "codes016", 1);
  const ann = await codeFor(db, "codes016", "Ann", "416-555-0101");
  await codeFor(db, "codes016", "Ben", "416-555-0102");
  const save = (state: object, version: number) =>
    db.query("select public.save_tournament($1, $2, $3, $4, $5)", [
      "codes016",
      KEY,
      JSON.stringify({ id: "codes016", name: "Thursday", status: "setup", ...state }),
      JSON.stringify({ id: "codes016" }),
      version,
    ]);
  // The director calls the night off (#82): a `cancelled` field in the published copy.
  await save({ cancelled: { at: 1, reason: "Snow" } }, 1);
  assert.deepEqual(await cancel(db, "codes016", ann), { name: "Ann", status: "withdrawn", withdrawnBy: "player" });
  // Ben moves up now, as he would for a director's Remove. Reopening promotes
  // nobody, so this is his only chance to take the spot before someone new.
  assert.deepEqual(await info(db, "codes016"), [["Ben"], 0]);
  assert.equal((await byName(db, "codes016", "Ben")).status, "confirmed");

  // The director reopens: a plain save without the field.
  await save({}, 2);
  const dee = await signUp(db, "codes016", "Dee", "416-555-0104");
  assert.equal(dee.status, "waitlisted", "Dee waits behind Ben, who was first in line");
  assert.deepEqual(await info(db, "codes016"), [["Ben"], 1]);
  await db.close();
});

test("cancelling after the director removed you changes nothing and says you are off the list", async () => {
  const db = await anon();
  await event(db, "codes009", 1);
  const ann = await codeFor(db, "codes009", "Ann", "416-555-0101");
  await codeFor(db, "codes009", "Ben", "416-555-0102");
  const row = await byName(db, "codes009", "Ann");
  await db.query("select public.set_registration_status($1, $2, $3, 'withdrawn')", ["codes009", KEY, row.id]);
  assert.deepEqual(await info(db, "codes009"), [["Ben"], 0]);

  assert.deepEqual(await cancel(db, "codes009", ann), { name: "Ann", status: "withdrawn", withdrawnBy: "director" });
  assert.equal((await byName(db, "codes009", "Ann")).cancelledAt, null, "still shown as the director's removal");
  assert.deepEqual(await info(db, "codes009"), [["Ben"], 0]);
  await db.close();
});

test("signing up again after cancelling goes to the back of the line with a new code, and the old one stops working", async () => {
  const db = await anon();
  await event(db, "codes010", 1);
  const first = await codeFor(db, "codes010", "Ann", "416-555-0101");
  await codeFor(db, "codes010", "Ben", "416-555-0102");
  await cancel(db, "codes010", first);
  assert.deepEqual(await info(db, "codes010"), [["Ben"], 0]);

  const again = await signUp(db, "codes010", "Ann", "416 555 0101");
  assert.equal(again.status, "waitlisted");
  assert.match(again.code ?? "", CODE);
  assert.notEqual(again.code, first);
  assert.equal(await mine(db, "codes010", first), null, "the old link no longer works");
  await refuses(() => cancel(db, "codes010", first), /does not work/);
  assert.deepEqual(await mine(db, "codes010", again.code ?? ""), { name: "Ann", status: "waitlisted", withdrawnBy: null });
  // Back on the list, the old cancel no longer shows against her.
  assert.equal((await byName(db, "codes010", "Ann")).cancelledAt, null);
  await db.close();
});

test("a director who brings a cancelled sign-up back clears the cancel", async () => {
  const db = await anon();
  await event(db, "codes011", 2);
  const ann = await codeFor(db, "codes011", "Ann", "416-555-0101");
  await cancel(db, "codes011", ann);
  const row = await byName(db, "codes011", "Ann");
  assert.ok(row.cancelledAt != null);
  await db.query("select public.set_registration_status($1, $2, $3, 'confirmed')", ["codes011", KEY, row.id]);
  assert.deepEqual([(await byName(db, "codes011", "Ann")).status, (await byName(db, "codes011", "Ann")).cancelledAt], ["confirmed", null]);
  assert.deepEqual(await mine(db, "codes011", ann), { name: "Ann", status: "confirmed", withdrawnBy: null });
  await db.close();
});

test("signing up again on any path drops the old code; a director's Restore keeps it", async () => {
  const db = await anon();
  await event(db, "codes030", 2);
  const ann = await codeFor(db, "codes030", "Ann", "416-555-0101");
  const ben = await codeFor(db, "codes030", "Ben", "416-555-0102");
  // The server's role writes what the slice 3B and 4 routes write. It has no grant on signup_codes.
  await db.exec("reset role; set role runout_server");
  await refuses(() => db.query("select count(*) from public.signup_codes"), /permission denied/);
  // Ann cancels, then signs up again through the route (its rejoin: status and a new time in line).
  await db.exec("reset role; set role anon");
  await cancel(db, "codes030", ann);
  const annId = (await byName(db, "codes030", "Ann")).id;
  await db.exec("reset role; set role runout_server");
  await db.query("update public.registrations set status = 'confirmed', created_at = clock_timestamp() where id = $1 and status = 'withdrawn'", [annId]);
  await db.exec("reset role; set role anon");
  assert.equal(await mine(db, "codes030", ann), null, "the old link no longer opens the new spot");
  await refuses(() => cancel(db, "codes030", ann), /does not work/);
  // Ben is removed and restored by the director's route (status only): his place and his link stay.
  const benId = (await byName(db, "codes030", "Ben")).id;
  await db.exec("reset role; set role runout_server");
  await db.query("update public.registrations set status = 'withdrawn' where id = $1", [benId]);
  await db.query("update public.registrations set status = 'waitlisted' where id = $1", [benId]);
  await db.exec("reset role; set role anon");
  assert.deepEqual(await mine(db, "codes030", ben), { name: "Ben", status: "waitlisted", withdrawnBy: null });
  await db.close();
});

test("a cancel after the director added the player leaves the event as the director saved it", async () => {
  const db = await anon();
  const t0 = createTournament({ name: "Thursday 9-Ball" });
  await db.query("select public.save_tournament($1, $2, $3, $4, $5)", [t0.id, KEY, JSON.stringify(toPublic(t0)), JSON.stringify(t0), 0]);
  await db.query("select public.set_signup($1, $2, true, 2)", [t0.id, KEY]);
  const ann = await codeFor(db, t0.id, "Ann", "416-555-0101");
  const t1 = addRegistrations(t0, await list(db, t0.id));
  await db.query("select public.save_tournament($1, $2, $3, $4, $5)", [t0.id, KEY, JSON.stringify(toPublic(t1)), JSON.stringify(t1), 1]);

  await cancel(db, t0.id, ann);
  const { rows } = await db.query<{ state: { players: { name: string }[] } }>("select state from public.tournaments where id = $1", [t0.id]);
  assert.deepEqual(
    rows[0].state.players.map((p) => p.name),
    ["Ann"],
    "the player list changes only when the director removes her",
  );
  assert.equal((await byName(db, t0.id, "Ann")).status, "withdrawn");
  await db.close();
});

test("the public cannot read the codes or call the helpers, and only a hash of each code is kept", async () => {
  const db = await anon();
  await event(db, "codes012", 2);
  const ann = await codeFor(db, "codes012", "Ann", "416-555-0101");

  await refuses(() => db.query("select * from public.signup_codes"), /permission denied/);
  await refuses(() => db.query("select public.signup_by_code('codes012', $1)", [ann]), /permission denied/);
  await refuses(() => db.query("select withdrawn_by from public.registrations"), /permission denied/);

  await db.exec("reset role");
  const { rows } = await db.query<{ code_hash: string }>("select code_hash from public.signup_codes");
  assert.deepEqual(
    rows.map((r) => r.code_hash),
    [createHash("sha256").update(ann).digest("hex")],
  );
  await db.close();
});

test("an older app's sign-up has no code and the director can still remove it", async () => {
  const db = await anon();
  await event(db, "codes013", 1);
  const reply = (await db.query<{ r: Reply }>("select public.register_player($1, $2, $3) as r", ["codes013", "Ann", "416-555-0101"])).rows[0].r;
  assert.deepEqual(reply, { status: "confirmed" });
  await db.exec("reset role");
  assert.equal((await db.query("select 1 from public.signup_codes")).rows.length, 0);
  await db.exec("set role anon");
  const row = await byName(db, "codes013", "Ann");
  await db.query("select public.set_registration_status($1, $2, $3, 'withdrawn')", ["codes013", KEY, row.id]);
  assert.equal((await byName(db, "codes013", "Ann")).status, "withdrawn");
  await db.close();
});

test("running the scripts again keeps every code working and every cancel on record", async () => {
  const db = await anon();
  await event(db, "codes014", 1);
  const ann = await codeFor(db, "codes014", "Ann", "416-555-0101");
  const ben = await codeFor(db, "codes014", "Ben", "416-555-0102");
  await cancel(db, "codes014", ann);
  const cancelledAt = (await byName(db, "codes014", "Ann")).cancelledAt;

  await db.exec("reset role");
  await db.exec(MIGRATION);
  await db.exec("set role anon");

  assert.equal((await byName(db, "codes014", "Ann")).cancelledAt, cancelledAt);
  assert.deepEqual(await mine(db, "codes014", ben), { name: "Ben", status: "confirmed", withdrawnBy: null });
  await cancel(db, "codes014", ben);
  assert.deepEqual(await info(db, "codes014"), [[], 0]);
  await db.close();
});

test("deleting an event takes its sign-up codes with it", async () => {
  const db = await anon();
  await event(db, "codes015", 1);
  await codeFor(db, "codes015", "Ann", "416-555-0101");
  await db.exec("reset role");
  await db.query("delete from public.tournaments where id = 'codes015'");
  assert.equal((await db.query("select 1 from public.signup_codes")).rows.length, 0);
  await db.close();
});

test("0011 takes the strongest lock on registrations before anything else, and still applies on a first run and a run again", async () => {
  // Applied while sign-ups come in, the script would otherwise take a weaker
  // lock first (the new table's reference) and then wait on a sign-up that is
  // waiting on it: a deadlock (40P01). The race itself was checked on
  // Postgres 16 with sign-ups running while the script applied (PR #137,
  // Dec 17); here, that the lock is the first statement and the script still
  // applies. It is a DO block because a bare LOCK is refused when psql runs
  // the file without a transaction around it.
  const script = readFileSync(new URL("../supabase/migrations/0011_signup_codes.sql", import.meta.url), "utf8");
  const statements = script
    .split("\n")
    .filter((line) => line.trim() !== "" && !line.trim().startsWith("--"))
    .join("\n");
  assert.match(statements, /^do \$lock\$\nbegin\n  lock table public\.registrations in access exclusive mode;/);
  for (const before of [migrationScript(["0011", "0018"]), MIGRATION]) {
    const db = await freshDatabase("", before);
    await db.exec(script);
    assert.equal((await db.query<{ ok: boolean }>("select to_regclass('public.signup_codes') is not null as ok")).rows[0].ok, true);
    await db.close();
  }
});
