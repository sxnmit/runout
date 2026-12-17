// The same-name rule (#166) on the server routes, through handle() against
// PGlite built from the real migrations, as runout_server: the save route
// refuses a copy that adds a player whose name is already on the list, and
// the public sign-up refuses a name a confirmed sign-up already has. The rule
// itself is packages/domain/src/names.ts; these tests check the routes read
// what it needs (the stored players, the confirmed names) and answer with it.

import test from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { addPlayer, createTournament, start, type Tournament } from "@runout/domain/engine";
import { sameNameSaveMessage } from "@runout/domain/save";
import { checkIn, HIDDEN_CHARACTER_MESSAGE, sameNameRefusal, type Registration, type SignupInput } from "@runout/domain/signup";
import { NOTE_HIDDEN_MESSAGE, SameNameError, sameNameMessage } from "@runout/domain/names";
import { freshDatabase, pgliteStore } from "@runout/db/local";
import { handle, type Deps } from "../src/server/index.ts";
import type { ApiError } from "../src/contract.ts";
import { addPlayer as addPlayerAction, addRegistrations, createEvent, loadRegistrations, registerPlayer, setSignup } from "../src/index.ts";
import { localDb } from "../src/testing.ts";

const LIMITS_SECRET = "test-only limits secret, 32 chars or more";
const KEY = "k".repeat(24);

type Sent = { status: number; body: { data?: { rev?: number; status?: string }; error?: ApiError } };

let n = 7;
const rng = () => ((n = (n * 1664525 + 1013904223) % 4294967296) / 4294967296);

async function setup() {
  const pg = await freshDatabase();
  const deps: Deps = { store: pgliteStore(pg), limits: { secret: LIMITS_SECRET } };
  let caller = 0;
  const send = async (method: string, path: string, body: unknown, headers: Record<string, string> = {}): Promise<Sent> => {
    const response = await handle(
      new Request(`http://localhost${path}`, {
        method,
        headers: { "content-type": "application/json", "x-real-ip": `203.0.113.${++caller}`, ...headers },
        body: JSON.stringify(body),
      }),
      deps,
    );
    return { status: response.status, body: await response.json() };
  };
  const save = (t: Tournament, baseRev: number) => send("PUT", `/api/v1/events/${t.id}`, { event: t, baseRev }, { authorization: `Bearer ${KEY}` });
  const join = (id: string, p: SignupInput) => send("POST", `/api/v1/events/${id}/signups`, p);
  const storedNames = async (id: string) =>
    (await pg.query<{ names: string[] }>("select coalesce(jsonb_path_query_array(private, '$.players[*].name'), '[]') as names from public.tournament_keys where id = $1", [id])).rows[0]?.names;
  return { pg, save, join, storedNames };
}

const withPlayers = (...names: string[]) => names.reduce((t, name) => addPlayer(t, { name }, rng), createTournament({ name: "Thursday 9-Ball" }, rng));
/** What an older app, or a request made by hand, could send: a player pushed in with no check. */
const pushed = (t: Tournament, id: string, name: string): Tournament => ({ ...t, players: [...t.players, { ...t.players[0], id, name }] });

test("a save that adds a player whose name is already on the list is 400 invalid, names the field, and writes nothing", async () => {
  const { pg, save, storedNames } = await setup();
  const t = withPlayers("Alex Testplayer", "Bo Diaz");
  assert.equal((await save(t, 0)).status, 200);
  for (const [i, name] of ["Alex Testplayer", "alex  TESTPLAYER", "Alex\u200b Testplayer", "\u0410lex Testplayer", "\uff21lex Testplayer"].entries()) {
    const sent = await save(pushed(t, `dup${i}`, name), 1);
    assert.equal(sent.status, 400, JSON.stringify(name));
    assert.equal(sent.body.error?.code, "invalid");
    assert.equal(sent.body.error?.message, sameNameSaveMessage("Alex Testplayer"));
    assert.deepEqual(sent.body.error?.fields, [{ path: "event.players", message: sameNameSaveMessage("Alex Testplayer") }]);
  }
  assert.deepEqual(await storedNames(t.id), ["Alex Testplayer", "Bo Diaz"], "nothing was written");
  const noted = await save(addPlayer(t, { name: "Alex Testplayer", note: "blue shirt" }, rng), 1);
  assert.deepEqual(noted.body, { data: { rev: 2 } }, "with a note it saves");
  assert.deepEqual(await storedNames(t.id), ["Alex Testplayer", "Bo Diaz", "Alex Testplayer (blue shirt)"]);
  await pg.close();
});

test("the first save of an event with two players of the same name is refused", async () => {
  const { pg, save } = await setup();
  const sent = await save(pushed(withPlayers("Ann Lee"), "x1", "ann lee"), 0);
  assert.equal(sent.status, 400);
  assert.equal(sent.body.error?.message, sameNameSaveMessage("Ann Lee"));
  assert.equal((await pg.query("select 1 from public.tournaments")).rows.length, 0);
  await pg.close();
});

test("an event already stored with two players of the same name still saves (the old function stored it)", async () => {
  const { pg, save, storedNames } = await setup();
  const t = pushed(withPlayers("Ann Lee"), "x1", "Ann Lee");
  // Stored the old way, as events saved before the rule were.
  await pg.exec("set role anon");
  await pg.query("select public.save_tournament($1, $2, $3, $4, 0)", [t.id, KEY, JSON.stringify({ id: t.id, status: "setup" }), JSON.stringify(t)]);
  await pg.exec("reset role");
  assert.deepEqual((await save({ ...t, name: "Renamed night" }, 1)).body, { data: { rev: 2 } });
  assert.deepEqual(await storedNames(t.id), ["Ann Lee", "Ann Lee"]);
  const third = await save(pushed(t, "x2", "ANN LEE"), 2);
  assert.equal(third.status, 400, "a third is still refused");
  await pg.close();
});

test("a stale save is answered stale, not invalid, even when it adds a same name", async () => {
  const { pg, save } = await setup();
  const t = withPlayers("Ann Lee");
  await save(t, 0);
  await save({ ...t, name: "Again" }, 1);
  const sent = await save(pushed(t, "x1", "Ann Lee"), 1);
  assert.equal(sent.status, 409);
  assert.equal(sent.body.error?.code, "stale");
  await pg.close();
});

test("a started event takes a same-name late add from an older tab, and every save after it, so the director is never locked out", async () => {
  const { pg, save, storedNames } = await setup();
  const t = withPlayers("Ann Lee", "Bo Diaz");
  assert.equal((await save(t, 0)).status, 200);
  const running = start(t, rng);
  assert.deepEqual((await save(running, 1)).body, { data: { rev: 2 } });
  // An older app adds "ann lee" as a late player with no check.
  const late = pushed(running, "late1", "ann lee");
  assert.deepEqual((await save(late, 2)).body, { data: { rev: 3 } }, "the late add saves");
  assert.deepEqual((await save({ ...late, name: "Thursday 9-Ball, round 1" }, 3)).body, { data: { rev: 4 } }, "and so does the next save");
  assert.deepEqual(await storedNames(t.id), ["Ann Lee", "Bo Diaz", "ann lee"]);
  await pg.close();
});

test("a refused setup copy is still refused when the same save starts it, and nothing is written", async () => {
  const { pg, save, storedNames } = await setup();
  const t = withPlayers("Ann Lee", "Bo Diaz");
  assert.equal((await save(t, 0)).status, 200);
  const refused = pushed(t, "dup1", "ann lee");
  assert.equal((await save(refused, 1)).status, 400, "in setup it is refused");
  for (const [how, sentCopy] of [["started", start(refused, rng)], ["marked done", { ...refused, status: "done" } as Tournament]] as const) {
    const sent = await save(sentCopy, 1);
    assert.equal(sent.status, 400, how);
    assert.equal(sent.body.error?.message, sameNameSaveMessage("Ann Lee"));
  }
  const first = await save(start(pushed(withPlayers("Cy Park"), "x1", "CY PARK"), rng), 0);
  assert.equal(first.status, 400, "a first save that is already running is checked too");
  assert.deepEqual(await storedNames(t.id), ["Ann Lee", "Bo Diaz"], "nothing was written");
  assert.deepEqual((await save(start(t, rng), 1)).body, { data: { rev: 2 } }, "starting with no same name saves");
  await pg.close();
});

test("a sent status other than running or done never skips the check", async () => {
  const { pg, save, storedNames } = await setup();
  const t = withPlayers("Ann Lee", "Bo Diaz");
  assert.equal((await save(t, 0)).status, 200);
  const refused = pushed(t, "dup1", "ann lee");
  for (const status of ["Setup", "setup ", "paused", "", null, 0]) {
    const sent = await save({ ...refused, status } as unknown as Tournament, 1);
    assert.equal(sent.status, 400, `sent status ${JSON.stringify(status)}`);
    assert.equal(sent.body.error?.message, sameNameSaveMessage("Ann Lee"), JSON.stringify(status));
  }
  const { status: _gone, ...noStatus } = refused;
  assert.equal((await save(noStatus as unknown as Tournament, 1)).status, 400, "no status at all");
  assert.deepEqual(await storedNames(t.id), ["Ann Lee", "Bo Diaz"], "nothing was written");
  await pg.close();
});

test("a copy stored with an odd status is checked: only a stored running or finished copy skips it", async () => {
  const { pg, save, storedNames } = await setup();
  const t = withPlayers("Ann Lee", "Bo Diaz");
  // Stored the old way with a status the engine never makes, as a hand-made save could leave it.
  await pg.exec("set role anon");
  const odd = { ...t, status: "paused" };
  await pg.query("select public.save_tournament($1, $2, $3, $4, 0)", [t.id, KEY, JSON.stringify({ id: t.id, status: "paused" }), JSON.stringify(odd)]);
  await pg.exec("reset role");
  const sent = await save(start(pushed(t, "dup1", "ann lee"), rng), 1);
  assert.equal(sent.status, 400, "a stored 'paused' copy is not a started one");
  assert.deepEqual(await storedNames(t.id), ["Ann Lee", "Bo Diaz"]);
  await pg.close();
});

// ---------------------------------------------------------------------------
// The public sign-up
// ---------------------------------------------------------------------------

const player = (name: string, phone: string): SignupInput => ({ name, phone, email: "", fargoRating: null, skill: null, fargoId: "" });

async function signupEvent(pg: PGlite, id: string) {
  await pg.exec("set role anon");
  const pub = { id, name: "Thursday 9-Ball", date: "2026-12-17", entryFee: 30, status: "setup", updatedAt: 1 };
  await pg.query("select public.save_tournament($1, $2, $3, $4, 0)", [id, KEY, JSON.stringify(pub), JSON.stringify(pub)]);
  await pg.query("select public.set_signup($1, $2, $3, $4)", [id, KEY, true, 2]);
  await pg.exec("reset role");
}

const names = async (pg: PGlite, id: string) =>
  (await pg.query<{ name: string; status: string }>("select name, status from public.registrations where event_id = $1 order by created_at, id", [id])).rows;

test("a sign-up with a confirmed player's name from another phone is 400 invalid, asking for an initial, and nothing is written", async () => {
  const { pg, join } = await setup();
  await signupEvent(pg, "same0001");
  assert.equal((await join("same0001", player("Ann Lee", "416-555-0101"))).body.data?.status, "confirmed");
  for (const name of ["ann lee", "  ANN   LEE ", "\uff21nn Lee", "\u0410nn Lee"]) {
    const sent = await join("same0001", player(name, "416-555-0102"));
    assert.equal(sent.status, 400, JSON.stringify(name));
    assert.equal(sent.body.error?.code, "invalid");
    assert.equal(sent.body.error?.message, sameNameRefusal("Ann Lee"));
  }
  assert.equal((await join("same0001", player("Ann\u200b Lee", "416-555-0102"))).body.error?.message, HIDDEN_CHARACTER_MESSAGE, "a hidden character is refused as before");
  assert.deepEqual(await names(pg, "same0001"), [{ name: "Ann Lee", status: "confirmed" }]);
  // A blank-drawing character in place of the space (#159 lets it through) reads as the space.
  const blanks = ["Ann\u2800Lee", "Ann\u3164Lee", "Ann\uffa0Lee", "Ann\u115fLee", "Ann\u1160Lee", "Ann\u2800\u2800Lee"];
  for (const name of ["Ann Lee\u2800", "Ann Lee\u{e0041}", "Ann Lee\u{e0100}", "Ann Lee\ufff9", "Ann\u{1bca0} Lee", ...blanks]) {
    const sent = await join("same0001", player(name, "416-555-0102"));
    assert.equal(sent.status, 400, JSON.stringify(name));
    assert.equal(sent.body.error?.message, sameNameRefusal("Ann Lee"), `${JSON.stringify(name)}: a hidden character the public form lets through is still compared without it`);
  }
  assert.deepEqual(await names(pg, "same0001"), [{ name: "Ann Lee", status: "confirmed" }]);
  assert.equal((await join("same0001", player("Ann Lee B", "416-555-0102"))).body.data?.status, "confirmed", "an initial tells them apart");
  await pg.close();
});

test("the same phone with the same name is still just listed, and a waitlisted name is never matched", async () => {
  const { pg, join } = await setup();
  await signupEvent(pg, "same0002");
  await join("same0002", player("Ann Lee", "416-555-0101"));
  await join("same0002", player("Bo Diaz", "416-555-0102"));
  assert.equal((await join("same0002", player("Cy Park", "416-555-0103"))).body.data?.status, "waitlisted");
  assert.equal((await join("same0002", player("Ann Lee", "+1 416 555 0101"))).body.data?.status, "listed");
  // Waitlisted names are not on the public page, so a refusal over one would tell a stranger it is there.
  assert.equal((await join("same0002", player("cy park", "416-555-0104"))).body.data?.status, "waitlisted");
  await pg.close();
});

// ---------------------------------------------------------------------------
// The actions MCP's add_player and add_registrations call (@runout/api)
// ---------------------------------------------------------------------------

test("add_player refuses a name already on the list and takes it with a note; add_registrations needs a note for a clash", async () => {
  const { db, pg } = await localDb();
  const created = await createEvent(db, { name: "Thursday 9-Ball" });
  assert.ok(created.ok);
  const ref = { id: created.value.event.id, key: created.value.key };
  assert.ok((await addPlayerAction(db, { ...ref, name: "Ann Lee" })).ok);
  const again = await addPlayerAction(db, { ...ref, name: "ANN  lee" });
  assert.deepEqual(again.ok ? null : [again.reason, again.error], ["refused", sameNameMessage("Ann Lee")]);
  const noted = await addPlayerAction(db, { ...ref, name: "Ann Lee", note: "junior" });
  assert.deepEqual(noted.ok && noted.value.event.players.map((p) => p.name), ["Ann Lee", "Ann Lee (junior)"]);
  const tooLong = await addPlayerAction(db, { ...ref, name: "Ann Lee", note: "x".repeat(60) });
  assert.equal(tooLong.ok ? null : tooLong.reason, "invalid");
  for (const note of ["\u200b", "\u2800", "\u202ejr"]) {
    const hidden = await addPlayerAction(db, { ...ref, name: "Ann Lee", note });
    assert.deepEqual(hidden.ok ? null : hidden.error, NOTE_HIDDEN_MESSAGE, JSON.stringify(note));
  }

  assert.ok((await setSignup(db, { ...ref, open: true, cap: null })).ok);
  assert.ok((await registerPlayer(db, { id: ref.id, player: player("Bo Diaz", "416-555-0102") })).ok);
  assert.ok((await registerPlayer(db, { id: ref.id, player: player("ann lee", "416-555-0103") })).ok, "the old function takes any name");
  const held = await addRegistrations(db, ref);
  assert.deepEqual(held.ok ? null : held.reason, "refused", "nothing is added while one clashes");
  const list = await loadRegistrations(db, ref);
  assert.ok(list.ok);
  const ann = list.value.registrations.find((r) => r.name === "ann lee")!;
  const added = await addRegistrations(db, { ...ref, notes: { [ann.id]: "online" } });
  assert.deepEqual(added.ok && added.value.event.players.map((p) => p.name), ["Ann Lee", "Ann Lee (junior)", "Bo Diaz", "ann lee (online)"]);
  await pg.close();
});

// Check-in at the door (#264) with same names (#278): the door's add goes through the same
// save route, so the server's rule under the event lock holds for it too. Found by the
// Dec 17 merge rehearsal: the check-in view had no note field.
const signUp = (id: string, name: string): Registration => ({
  id,
  playerId: `p-${id}`,
  name,
  phone: "416-555-0100",
  email: null,
  fargoId: null,
  fargoRating: null,
  skill: null,
  status: "confirmed",
  at: 1,
});

test("check-in at the door: a same name needs a note, saves with one, and two doors at once can't both add it", async () => {
  const { pg, save, storedNames } = await setup();
  const t = withPlayers("Ann Lee");
  assert.equal((await save(t, 0)).status, 200);
  const second = signUp("r2", "ann lee");
  // The rule refuses on the device before anything is sent.
  assert.throws(() => checkIn(t, second), SameNameError);
  // A copy that got the name in anyway (an older app) is refused by the server, under the lock.
  const pushedCopy = pushed(t, "x1", "ann lee");
  assert.equal((await save(pushedCopy, 1)).status, 400);
  // With the note the door asks for, it saves.
  const noted = checkIn(t, second, "online");
  assert.deepEqual((await save(noted, 1)).body, { data: { rev: 2 } });
  assert.deepEqual(await storedNames(t.id), ["Ann Lee", "ann lee (online)"]);

  // Two doors check in two different sign-ups named Bo Diaz from the same copy. Each copy
  // alone is fine; the second save is answered stale, and on the fresh copy its check-in
  // needs a note.
  const base = noted;
  const doorA = checkIn(base, signUp("r3", "Bo Diaz"));
  const doorB = checkIn(base, signUp("r4", "BO  DIAZ"));
  const [a, b] = await Promise.all([save(doorA, 2), save(doorB, 2)]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409]);
  const fresh = a.status === 200 ? doorA : doorB;
  const late = a.status === 200 ? signUp("r4", "BO  DIAZ") : signUp("r3", "Bo Diaz");
  assert.throws(() => checkIn(fresh, late), SameNameError);
  assert.equal((await save(checkIn(fresh, late, "second door"), 3)).status, 200);
  const names = await storedNames(t.id);
  assert.equal(names.length, 4);
  assert.equal(names.filter((n: string) => /^bo diaz$/i.test(n.replace(/\s+/g, " "))).length, 1, "one bare Bo Diaz");
  await pg.close();
});
