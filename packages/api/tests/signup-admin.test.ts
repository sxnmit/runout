// The director's side of sign-ups through the server (logic migration slice
// 4): the list with contact details, opening and closing with the cap, and
// confirm, waitlist or remove with promotion. Called through handle() against
// PGlite built from the real migrations, as runout_server. Players sign up
// the old way (register_player as the public role), which slice 3B's parity
// tests show writes the same rows as the route. Parity tests run one evening
// through set_signup, load_registrations and set_registration_status (through
// @runout/api's actions) and through the routes, on two databases.

import test from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { freshDatabase, pgliteStore } from "@runout/db/local";
import { StoreUnavailable, type Store } from "@runout/db/server";
import type { Registration, RegistrationStatus } from "@runout/domain/signup";
import { handle, type Deps, type ErrorReport, type RequestLog } from "../src/server/index.ts";
import type { ApiError, SignupAdminReply, SignupSummary } from "../src/contract.ts";
import { loadRegistrations, setRegistrationStatus, setSignup, type Result } from "../src/index.ts";
import { asDb } from "../src/testing.ts";

const LIMITS_SECRET = "test-only limits secret, 32 chars or more";
const KEY = "k".repeat(24);
const OTHER_KEY = "o".repeat(24);
const WRONG = "w".repeat(24);
const DIRECTOR = "203.0.113.7";

type Sent = { status: number; headers: Headers; body: { data?: unknown; error?: ApiError } };

/** Runs `run` as the public role, the way the web app reaches the old functions. */
async function asAnon<T>(pg: PGlite, run: () => Promise<T>): Promise<T> {
  await pg.exec("set role anon");
  try {
    return await run();
  } finally {
    await pg.exec("reset role");
  }
}

/** An event saved by its director, the old way, with sign-ups opened the old way unless `cap` is "none". */
async function event(pg: PGlite, id: string, cap: number | null | "none", { key = KEY, state = {} as object } = {}) {
  await asAnon(pg, async () => {
    const pub = { id, name: "Thursday 9-Ball", date: "2026-12-17", entryFee: 30, status: "setup", updatedAt: 1, ...state };
    await pg.query("select public.save_tournament($1, $2, $3, $4, 0)", [id, key, JSON.stringify(pub), JSON.stringify({ ...pub, secret: "director only" })]);
    if (cap !== "none") await pg.query("select public.set_signup($1, $2, true, $3)", [id, key, cap]);
  });
}

/** A player signs up the old way (register_player), with contact details. Returns the registration id. */
async function signUp(pg: PGlite, id: string, name: string, phone: string) {
  await asAnon(pg, () =>
    pg.query("select public.register_player($1, $2, $3, $4, 640, 5, '12410')", [id, name, phone, `${name.toLowerCase()}@example.com`]),
  );
  const { rows } = await pg.query<{ id: string }>("select r.id from public.registrations r where r.event_id = $1 and r.phone = $2 and r.source = 'signup'", [id, phone]);
  return rows[0].id;
}

/** The event's sign-ups as name and status, in line order. */
const statuses = async (pg: PGlite, id: string) =>
  (
    await pg.query<{ name: string; status: string }>(
      "select name, status from public.registrations where event_id = $1 and source = 'signup' order by created_at, id",
      [id],
    )
  ).rows.map((r) => `${r.name}:${r.status}`);

async function setup(opts: { store?: (pg: PGlite) => Store | null; limits?: Deps["limits"] } = {}) {
  const pg = await freshDatabase();
  let clock = Date.parse("2026-12-17T23:02:00Z");
  const logs: RequestLog[] = [];
  const reports: ErrorReport[] = [];
  const deps: Deps = {
    store: opts.store ? opts.store(pg) : pgliteStore(pg),
    limits: opts.limits === undefined ? { secret: LIMITS_SECRET } : opts.limits,
    now: () => clock,
    log: (l) => logs.push(l),
    report: (r) => reports.push(r),
  };
  const send = async (
    method: string,
    path: string,
    { key = KEY as string | null, body, from = DIRECTOR, type = "application/json" }: { key?: string | null; body?: unknown; from?: string; type?: string } = {},
  ): Promise<Sent> => {
    const headers: Record<string, string> = { "x-real-ip": from };
    if (key !== null) headers.authorization = `Bearer ${key}`;
    if (body !== undefined) headers["content-type"] = type;
    const response = await handle(
      new Request(`http://localhost${path}`, { method, headers, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) }),
      deps,
    );
    return { status: response.status, headers: response.headers, body: await response.json() };
  };
  const list = (id: string, o: { key?: string | null; from?: string } = {}) => send("GET", `/api/v1/events/${id}/signups`, o);
  const settings = (id: string, open: boolean, cap: number | null, o: { key?: string | null; from?: string } = {}) =>
    send("PUT", `/api/v1/events/${id}/signup-settings`, { ...o, body: { open, cap } });
  const status = (id: string, registrationId: string, s: RegistrationStatus, o: { key?: string | null; from?: string } = {}) =>
    send("PATCH", `/api/v1/events/${id}/signups/${registrationId}`, { ...o, body: { status: s } });
  const tick = (ms: number) => void (clock += ms);
  return { pg, send, list, settings, status, tick, logs, reports, deps };
}

function refused(sent: Sent, status: number, code: string, message?: string) {
  assert.equal(sent.status, status, JSON.stringify(sent.body));
  assert.equal(sent.body.error?.code, code);
  if (message !== undefined) assert.equal(sent.body.error?.message, message);
  assert.equal(sent.headers.get("cache-control"), "no-store");
  assert.ok(sent.headers.get("x-request-id"));
}

/** Anything that names a player in the test data: none of it may leave in a refusal, a log line or an error report. */
const CONTACTS = ["555", "example.com", "12410", "Ann", "Ben"];
const holdsNoContact = (x: unknown, what: string) => {
  // The request id is random, so it can hold "555" by chance; it never carries a contact.
  const text = JSON.stringify(x, (k, v) => (k === "requestId" ? undefined : v));
  for (const secret of CONTACTS) assert.ok(!text.includes(secret), `${what} holds ${secret}`);
};

// ---------------------------------------------------------------------------
// The list, with contact details
// ---------------------------------------------------------------------------

test("the director's list has every sign-up with phone, email and Fargo ID, in line order, exactly as load_registrations; never cached", async () => {
  const { pg, list } = await setup();
  await event(pg, "list0001", 1);
  await signUp(pg, "list0001", "Ann", "416-555-0101");
  await signUp(pg, "list0001", "Ben", "416-555-0102");
  const sent = await list("list0001");
  assert.equal(sent.status, 200);
  assert.equal(sent.headers.get("cache-control"), "no-store");
  const data = sent.body.data as SignupAdminReply;
  assert.equal(data.open, true);
  assert.equal(data.cap, 1);
  assert.deepEqual(
    data.registrations.map((r) => [r.name, r.phone, r.email, r.fargoId, r.fargoRating, r.skill, r.status]),
    [
      ["Ann", "416-555-0101", "ann@example.com", "12410", 640, 5, "confirmed"],
      ["Ben", "416-555-0102", "ben@example.com", "12410", 640, 5, "waitlisted"],
    ],
  );
  const old = await asAnon(pg, async () => loadRegistrations(asDb(pg), { id: "list0001", key: KEY }));
  assert.deepEqual(data, (old as Extract<Result<SignupAdminReply>, { ok: true }>).value, "field for field, load_registrations' answer");
  assert.ok(data.registrations.every((r) => Number.isInteger(r.at) && r.at > 1_700_000_000_000), "when each joined, in milliseconds");
  await pg.close();
});

test("the list says when a player cancelled their own sign-up, exactly as load_registrations; a director's Remove has no time", async () => {
  const { pg, list, status } = await setup();
  await event(pg, "list0009", 2);
  const code = await asAnon(pg, async () =>
    (await pg.query<{ r: { code: string } }>("select public.sign_up('list0009', 'Ann', '416-555-0101') as r")).rows[0].r.code,
  );
  const ben = await signUp(pg, "list0009", "Ben", "416-555-0102");
  await asAnon(pg, () => pg.query("select public.cancel_signup('list0009', $1)", [code]));
  assert.equal((await status("list0009", ben, "withdrawn")).status, 200);
  const data = (await list("list0009")).body.data as SignupAdminReply;
  const byName = new Map(data.registrations.map((r) => [r.name, r]));
  assert.ok(Number.isInteger(byName.get("Ann")?.cancelledAt), "Ann cancelled herself");
  assert.equal(byName.get("Ben")?.cancelledAt, null, "the director removed Ben");
  const old = await asAnon(pg, async () => loadRegistrations(asDb(pg), { id: "list0009", key: KEY }));
  assert.deepEqual(data, (old as Extract<Result<SignupAdminReply>, { ok: true }>).value, "field for field, load_registrations' answer");
  await pg.close();
});

test("contact details only with the right key: a wrong key, no key and an unknown event get nothing but the refusal", async () => {
  const { pg, list, reports, logs } = await setup();
  await event(pg, "list0002", 4);
  await signUp(pg, "list0002", "Ann", "416-555-0101");
  const wrong = await list("list0002", { key: WRONG });
  refused(wrong, 403, "wrong-key", "That is not the director key for this event.");
  const none = await list("list0002", { key: null });
  refused(none, 401, "no-key");
  const unknown = await list("nothere1");
  refused(unknown, 403, "wrong-key", "That is not the director key for this event.");
  assert.deepEqual(unknown.body.error?.message, wrong.body.error?.message, "an unknown event and a wrong key look the same");
  const another = await list("list0002", { key: "k".repeat(23) + "x" });
  refused(another, 403, "wrong-key");
  for (const sent of [wrong, none, unknown, another]) holdsNoContact(sent.body, "a refusal");
  assert.deepEqual(reports, []);
  holdsNoContact(logs, "the request log");
  await pg.close();
});

test("an event that never took sign-ups lists as closed, no cap and nobody, as load_registrations answered; a malformed id is 400", async () => {
  const { pg, list } = await setup();
  await event(pg, "list0003", "none");
  const sent = await list("list0003");
  assert.deepEqual(sent.body, { data: { open: false, cap: null, registrations: [] } });
  refused(await list("NOT-AN-ID"), 400, "invalid", "That is not an event id.");
  await pg.close();
});

test("the list holds sign-ups only, never a player the director typed in", async () => {
  const { pg, list } = await setup();
  await event(pg, "list0004", null);
  await signUp(pg, "list0004", "Ann", "416-555-0101");
  await asAnon(pg, () =>
    pg.query("select public.save_tournament($1, $2, $3, $4, 1)", [
      "list0004",
      KEY,
      JSON.stringify({ id: "list0004", status: "setup", updatedAt: 3 }),
      JSON.stringify({ id: "list0004", players: [{ id: "p1", name: "Typed In" }] }),
    ]),
  );
  const typed = await pg.query("select 1 from public.registrations where event_id = 'list0004' and source = 'director'");
  assert.equal(typed.rows.length, 1, "the typed-in player is a registration row");
  const data = (await list("list0004")).body.data as SignupAdminReply;
  assert.deepEqual(data.registrations.map((r) => r.name), ["Ann"]);
  await pg.close();
});

// ---------------------------------------------------------------------------
// Opening, closing and the cap
// ---------------------------------------------------------------------------

test("opening sign-ups for the first time makes the settings and answers the public summary, as set_signup did", async () => {
  const { pg, settings } = await setup();
  await event(pg, "open0001", "none");
  const sent = await settings("open0001", true, 8);
  assert.equal(sent.status, 200);
  assert.equal(sent.headers.get("cache-control"), "no-store");
  const data = sent.body.data as SignupSummary;
  assert.deepEqual(data, { open: true, cap: 8, name: "Thursday 9-Ball", date: "2026-12-17", entryFee: 30, started: false, confirmed: [], waitlisted: 0 });
  assert.deepEqual(data, (await pg.query<{ i: unknown }>("select public.signup_info($1) as i", ["open0001"])).rows[0].i);
  assert.deepEqual((await pg.query("select open, cap from public.signup_settings where event_id = 'open0001'")).rows, [{ open: true, cap: 8 }]);
  await pg.close();
});

test("closing keeps everyone where they are; reopening with no limit lets everyone waiting in", async () => {
  const { pg, settings } = await setup();
  await event(pg, "open0002", 1);
  await signUp(pg, "open0002", "Ann", "416-555-0101");
  await signUp(pg, "open0002", "Ben", "416-555-0102");
  assert.equal(((await settings("open0002", false, 1)).body.data as SignupSummary).open, false);
  assert.deepEqual(await statuses(pg, "open0002"), ["Ann:confirmed", "Ben:waitlisted"]);
  const reopened = (await settings("open0002", true, null)).body.data as SignupSummary;
  assert.deepEqual([reopened.open, reopened.cap, reopened.confirmed, reopened.waitlisted], [true, null, ["Ann", "Ben"], 0]);
  await pg.close();
});

test("raising the cap lets the oldest off the waiting list; lowering it moves nobody back", async () => {
  const { pg, settings } = await setup();
  await event(pg, "cap00001", 1);
  for (const [name, phone] of [["Ann", "416-555-0101"], ["Ben", "416-555-0102"], ["Cy", "416-555-0103"], ["Di", "416-555-0104"]]) await signUp(pg, "cap00001", name, phone);
  assert.deepEqual(await statuses(pg, "cap00001"), ["Ann:confirmed", "Ben:waitlisted", "Cy:waitlisted", "Di:waitlisted"]);
  const raised = (await settings("cap00001", true, 3)).body.data as SignupSummary;
  assert.deepEqual([raised.confirmed, raised.waitlisted], [["Ann", "Ben", "Cy"], 1]);
  assert.deepEqual(await statuses(pg, "cap00001"), ["Ann:confirmed", "Ben:confirmed", "Cy:confirmed", "Di:waitlisted"]);
  const lowered = (await settings("cap00001", true, 1)).body.data as SignupSummary;
  assert.deepEqual([lowered.cap, lowered.confirmed, lowered.waitlisted], [1, ["Ann", "Ben", "Cy"], 1], "those in keep their spots");
  assert.deepEqual(await statuses(pg, "cap00001"), ["Ann:confirmed", "Ben:confirmed", "Cy:confirmed", "Di:waitlisted"]);
  await pg.close();
});

test("a team event is refused in set_signup's words, and nothing is written", async () => {
  const { pg, settings, list } = await setup();
  await event(pg, "team0001", "none", { state: { kind: "team" } });
  refused(await settings("team0001", true, 8), 422, "refused", "Sign-ups are for single-player events.");
  assert.equal((await pg.query("select 1 from public.signup_settings where event_id = 'team0001'")).rows.length, 0);
  const old = await asAnon(pg, () => setSignup(asDb(pg), { id: "team0001", key: KEY, open: true, cap: 8 }));
  assert.deepEqual(old, { ok: false, reason: "refused", error: "Sign-ups are for single-player events." }, "the same words as the old path");
  // The list was never refused for a team event, and is not now.
  assert.deepEqual((await list("team0001")).body, { data: { open: false, cap: null, registrations: [] } });
  await pg.close();
});

test("settings that are not open-and-cap are refused before the database, in the director's words", async () => {
  const { pg, send, settings, reports } = await setup();
  await event(pg, "bad00001", 4);
  const put = (body: unknown, type?: string) => send("PUT", "/api/v1/events/bad00001/signup-settings", { body, type });
  for (const cap of [0, 201, 1.5, "8", -3]) refused(await put({ open: true, cap }), 400, "invalid", "Spots must be between 1 and 200, or no limit.");
  refused(await put({ cap: 8 }), 400, "invalid", "Say whether sign-ups are open.");
  refused(await put({ open: "yes", cap: 8 }), 400, "invalid", "Say whether sign-ups are open.");
  refused(await put({ open: true }), 400, "invalid", "Spots must be between 1 and 200, or no limit.");
  refused(await put({ open: true, cap: 8, deposit: true }), 400, "invalid");
  refused(await put("{not json"), 400, "invalid", "The request is not valid JSON. Nothing was changed.");
  refused(await put({ open: true, cap: 8 }, "text/plain"), 415, "unsupported-media-type", "A change has to be sent as JSON. Nothing was changed.");
  refused(await put(JSON.stringify({ open: true, cap: 8, pad: "x".repeat(2000) })), 413, "too-large", "That change is too big. Nothing was changed.");
  refused(await settings("bad00001", true, 8, { key: null }), 401, "no-key");
  assert.deepEqual((await pg.query("select open, cap from public.signup_settings where event_id = 'bad00001'")).rows, [{ open: true, cap: 4 }], "nothing changed");
  assert.deepEqual(reports, []);
  await pg.close();
});

test("a wrong key changes nothing, and is answered without waiting on the event's lock", async () => {
  const { pg, settings } = await setup();
  await event(pg, "wkey0001", 4);
  refused(await settings("wkey0001", false, 1, { key: WRONG }), 403, "wrong-key");
  refused(await settings("nothere1", true, 1), 403, "wrong-key", "That is not the director key for this event.");
  assert.deepEqual((await pg.query("select open, cap from public.signup_settings where event_id = 'wkey0001'")).rows, [{ open: true, cap: 4 }]);
  await pg.close();
});

// ---------------------------------------------------------------------------
// Confirm, waitlist, remove
// ---------------------------------------------------------------------------

test("removing a confirmed player brings in the next one waiting, oldest first, and only one", async () => {
  const { pg, status } = await setup();
  await event(pg, "stat0001", 2);
  const ann = await signUp(pg, "stat0001", "Ann", "416-555-0101");
  await signUp(pg, "stat0001", "Ben", "416-555-0102");
  await signUp(pg, "stat0001", "Cy", "416-555-0103");
  await signUp(pg, "stat0001", "Di", "416-555-0104");
  const sent = await status("stat0001", ann, "withdrawn");
  assert.equal(sent.status, 200);
  assert.deepEqual(sent.body, { data: null });
  assert.equal(sent.headers.get("cache-control"), "no-store");
  assert.deepEqual(await statuses(pg, "stat0001"), ["Ann:withdrawn", "Ben:confirmed", "Cy:confirmed", "Di:waitlisted"]);
  await pg.close();
});

test("confirming a waiting player past the cap is the director's call; nobody else moves", async () => {
  const { pg, status } = await setup();
  await event(pg, "stat0002", 1);
  await signUp(pg, "stat0002", "Ann", "416-555-0101");
  await signUp(pg, "stat0002", "Ben", "416-555-0102");
  const cy = await signUp(pg, "stat0002", "Cy", "416-555-0103");
  assert.equal((await status("stat0002", cy, "confirmed")).status, 200);
  assert.deepEqual(await statuses(pg, "stat0002"), ["Ann:confirmed", "Ben:waitlisted", "Cy:confirmed"]);
  await pg.close();
});

test("removing a waiting player brings in nobody; restoring a removed player puts them back where they first joined", async () => {
  const { pg, status } = await setup();
  await event(pg, "stat0003", 1);
  await signUp(pg, "stat0003", "Ann", "416-555-0101");
  const ben = await signUp(pg, "stat0003", "Ben", "416-555-0102");
  await signUp(pg, "stat0003", "Cy", "416-555-0103");
  await status("stat0003", ben, "withdrawn");
  assert.deepEqual(await statuses(pg, "stat0003"), ["Ann:confirmed", "Ben:withdrawn", "Cy:waitlisted"]);
  // Restored to the waiting list: first in line again, ahead of Cy, who signed up after.
  await status("stat0003", ben, "waitlisted");
  assert.deepEqual(await statuses(pg, "stat0003"), ["Ann:confirmed", "Ben:waitlisted", "Cy:waitlisted"]);
  const list = await pg.query<{ name: string }>("select name from public.registrations where event_id = 'stat0003' and status = 'waitlisted' order by created_at, id");
  assert.deepEqual(list.rows.map((r) => r.name), ["Ben", "Cy"]);
  await pg.close();
});

test("restoring a removed player when a spot is free confirms them at once, as promote_waitlist did", async () => {
  const { pg, status } = await setup();
  await event(pg, "stat0004", 2);
  const ann = await signUp(pg, "stat0004", "Ann", "416-555-0101");
  await signUp(pg, "stat0004", "Ben", "416-555-0102");
  await status("stat0004", ann, "withdrawn");
  await status("stat0004", ann, "waitlisted");
  assert.deepEqual(await statuses(pg, "stat0004"), ["Ann:confirmed", "Ben:confirmed"]);
  await pg.close();
});

test("moving a confirmed player to the waiting list frees their spot, and the oldest waiting takes it, which can be them (as set_registration_status)", async () => {
  const { pg, status } = await setup();
  await event(pg, "stat0005", 2);
  const ann = await signUp(pg, "stat0005", "Ann", "416-555-0101");
  await signUp(pg, "stat0005", "Ben", "416-555-0102");
  await signUp(pg, "stat0005", "Cy", "416-555-0103");
  await status("stat0005", ann, "waitlisted");
  assert.deepEqual(await statuses(pg, "stat0005"), ["Ann:confirmed", "Ben:confirmed", "Cy:waitlisted"], "Ann joined first, so the free spot is hers again");
  await pg.close();
});

test("a registration id from another event is 404, names registrationId, and changes nothing on either event", async () => {
  const { pg, status } = await setup();
  await event(pg, "mine0001", 1);
  await event(pg, "else0001", 1, { key: OTHER_KEY });
  await signUp(pg, "mine0001", "Ann", "416-555-0101");
  const theirs = await signUp(pg, "else0001", "Ben", "416-555-0102");
  await signUp(pg, "else0001", "Cy", "416-555-0103");
  const sent = await status("mine0001", theirs, "withdrawn");
  refused(sent, 404, "not-found", "There is no such sign-up for this event.");
  assert.deepEqual(sent.body.error?.fields, [{ path: "registrationId", message: "There is no such sign-up for this event." }]);
  assert.deepEqual(await statuses(pg, "else0001"), ["Ben:confirmed", "Cy:waitlisted"]);
  assert.deepEqual(await statuses(pg, "mine0001"), ["Ann:confirmed"]);
  // Their own key on their own event still can.
  assert.equal((await status("else0001", theirs, "withdrawn", { key: OTHER_KEY })).status, 200);
  assert.deepEqual(await statuses(pg, "else0001"), ["Ben:withdrawn", "Cy:confirmed"]);
  await pg.close();
});

test("an id that is no sign-up (unknown, malformed, or a player the director typed in) is 404; a wrong key is 403 before any id is looked at, malformed ones included", async () => {
  const { pg, status, send } = await setup();
  await event(pg, "mine0002", 2);
  const ann = await signUp(pg, "mine0002", "Ann", "416-555-0101");
  await asAnon(pg, () =>
    pg.query("select public.save_tournament($1, $2, $3, $4, 1)", [
      "mine0002",
      KEY,
      JSON.stringify({ id: "mine0002", status: "setup", updatedAt: 3 }),
      JSON.stringify({ id: "mine0002", players: [{ id: "p1", name: "Typed In" }] }),
    ]),
  );
  const typed = (await pg.query<{ id: string }>("select id from public.registrations where event_id = 'mine0002' and source = 'director'")).rows[0].id;
  for (const id of [typed, "00000000-0000-4000-8000-000000000000", "not-a-uuid"]) {
    const sent = await status("mine0002", id, "withdrawn");
    refused(sent, 404, "not-found", "There is no such sign-up for this event.");
    assert.equal(sent.body.error?.fields[0]?.path, "registrationId");
  }
  assert.equal((await pg.query<{ status: string }>("select status from public.registrations where id = $1", [typed])).rows[0].status, "confirmed");
  refused(await status("mine0002", ann, "withdrawn", { key: WRONG }), 403, "wrong-key");
  // A wrong key never learns whether a sign-up exists.
  refused(await status("mine0002", "00000000-0000-4000-8000-000000000000", "withdrawn", { key: WRONG }), 403, "wrong-key", "That is not the director key for this event.");
  // A wrong key with a malformed id is 403 too: the key is checked before the id is read.
  refused(await status("mine0002", "not-a-uuid", "withdrawn", { key: WRONG }), 403, "wrong-key", "That is not the director key for this event.");
  // An upper-case id is the same sign-up.
  assert.equal((await status("mine0002", ann.toUpperCase(), "withdrawn")).status, 200);
  refused(await send("PATCH", `/api/v1/events/mine0002/signups/${ann}`, { body: { status: "paid" } }), 400, "invalid", "A sign-up is confirmed, waitlisted or withdrawn.");
  refused(await send("PATCH", `/api/v1/events/mine0002/signups/${ann}`, { body: { status: "confirmed", note: "x" } }), 400, "invalid");
  await pg.close();
});

test("a wrong key with a malformed registration id is 403 and counts toward the wrong-key limit, as with a real id", async () => {
  const { pg, status, list } = await setup();
  await event(pg, "badid001", 2);
  const ann = await signUp(pg, "badid001", "Ann", "416-555-0101");
  for (let i = 0; i < 10; i++) {
    const sent = await status("badid001", i % 2 ? "not-a-uuid" : "%00", "withdrawn", { key: WRONG });
    refused(sent, 403, "wrong-key");
    assert.equal(sent.body.error?.fields?.length ?? 0, 0, "a wrong key is never told about the registration id");
  }
  // The 11th wrong key from this connection is blocked, whichever route and id it names.
  refused(await status("badid001", "not-a-uuid", "withdrawn", { key: WRONG }), 429, "rate-limited");
  refused(await list("badid001", { key: WRONG }), 429, "rate-limited");
  // The director's own key is never blocked, and a malformed id is 404 for them, naming registrationId.
  const sent = await status("badid001", "not-a-uuid", "withdrawn");
  refused(sent, 404, "not-found", "There is no such sign-up for this event.");
  assert.equal(sent.body.error?.fields[0]?.path, "registrationId");
  assert.deepEqual(await statuses(pg, "badid001"), ["Ann:confirmed"]);
  assert.equal((await status("badid001", ann, "withdrawn")).status, 200);
  await pg.close();
});

test("only GET lists, PUT sets the settings and PATCH changes a status; other methods and paths are 404", async () => {
  const { pg, send } = await setup();
  for (const [method, path] of [
    ["POST", "/api/v1/events/abcdef12/signup-settings"],
    ["GET", "/api/v1/events/abcdef12/signup-settings"],
    ["DELETE", "/api/v1/events/abcdef12/signups/00000000-0000-4000-8000-000000000000"],
    ["GET", "/api/v1/events/abcdef12/signups/00000000-0000-4000-8000-000000000000"],
    ["PATCH", "/api/v1/events/abcdef12/signups"],
    ["PATCH", "/api/v1/events/abcdef12/signups/00000000-0000-4000-8000-000000000000/more"],
    ["PATCH", "/api/v1/events/abcdef12/rev/00000000-0000-4000-8000-000000000000"],
  ] as const) {
    const sent = await send(method, path, method === "GET" ? {} : { body: {} });
    refused(sent, 404, "not-found");
    assert.deepEqual(sent.body.error?.fields, [], `${method} ${path}: a route that is not there names no field`);
  }
  await pg.close();
});

// ---------------------------------------------------------------------------
// Limits, logs, reports, the switch
// ---------------------------------------------------------------------------

test("the wrong-key limit holds on every director sign-up route: 10 wrong keys a minute, then 429; the right key still works", async () => {
  const { pg, list, settings, status } = await setup();
  await event(pg, "lim00001", 2);
  const ann = await signUp(pg, "lim00001", "Ann", "416-555-0101");
  const wrongs = [
    () => list("lim00001", { key: WRONG }),
    () => settings("lim00001", false, 1, { key: WRONG }),
    () => status("lim00001", ann, "withdrawn", { key: WRONG }),
  ];
  for (let i = 0; i < 10; i++) refused(await wrongs[i % 3](), 403, "wrong-key");
  for (const wrong of wrongs) {
    const sent = await wrong();
    refused(sent, 429, "rate-limited");
    assert.ok(Number(sent.headers.get("retry-after")) > 0);
    holdsNoContact(sent.body, "a 429");
  }
  assert.equal((await list("lim00001")).status, 200, "the director's own key still works during the block");
  assert.equal((await settings("lim00001", true, 3)).status, 200);
  assert.equal((await list("lim00001", { key: WRONG, from: "198.51.100.20" })).status, 403, "another connection is not blocked");
  await pg.close();
});

test("the request log and the error report never hold a name, phone, email, Fargo ID or registration id", async () => {
  const { pg, list, settings, status, logs, reports } = await setup();
  await event(pg, "logs0001", 1);
  const ann = await signUp(pg, "logs0001", "Ann", "416-555-0101");
  await signUp(pg, "logs0001", "Ben", "416-555-0102");
  await list("logs0001");
  await settings("logs0001", true, 2);
  await status("logs0001", ann, "withdrawn");
  assert.deepEqual(
    logs.map((l) => [l.method, l.route, l.status, l.eventId]),
    [
      ["GET", "GET /api/v1/events/:id/signups", 200, "logs0001"],
      ["PUT", "PUT /api/v1/events/:id/signup-settings", 200, "logs0001"],
      ["PATCH", "PATCH /api/v1/events/:id/signups/:registrationId", 200, "logs0001"],
    ],
  );
  holdsNoContact(logs, "the request log");
  assert.ok(!JSON.stringify(logs).includes(ann), "the registration id stays out of the log");
  assert.deepEqual(reports, []);
  await pg.close();
});

test("a database that cannot be reached is 503 unavailable on every director route, and the report is a kind and a code", async () => {
  const down = (): Store => {
    const fail = () => Promise.reject(new StoreUnavailable("08006"));
    return { withEventLocked: fail, loadEvent: fail, readRev: fail, limit: fail, readSignupSummary: fail, withSignupLocked: fail, loadSignups: fail, withSignupAdmin: fail, createVenue: fail, withVenueLocked: fail, withInviteLocked: fail };
  };
  const { pg, list, settings, status, reports } = await setup({ store: down });
  refused(await list("down0001"), 503, "unavailable", "Could not reach the database. Try again in a moment.");
  refused(await settings("down0001", true, 3), 503, "unavailable", "Could not reach the database. Nothing was changed. Try again in a moment.");
  refused(await status("down0001", "00000000-0000-4000-8000-000000000000", "withdrawn"), 503, "unavailable");
  assert.deepEqual(
    reports.map((r) => [r.route, r.kind, r.code]),
    [
      ["GET /api/v1/events/:id/signups", "unavailable", "08006"],
      ["PUT /api/v1/events/:id/signup-settings", "unavailable", "08006"],
      ["PATCH /api/v1/events/:id/signups/:registrationId", "unavailable", "08006"],
    ],
  );
  await pg.close();
});

test("without the database, every director route answers use-legacy in its own words", async () => {
  const { pg, list, settings, status } = await setup({ store: () => null });
  refused(await list("abcdef12"), 503, "use-legacy", "The server cannot show sign-ups here yet. Read them the old way.");
  refused(await settings("abcdef12", true, 3), 503, "use-legacy", "The server cannot change sign-ups here yet. Change them the old way.");
  refused(await status("abcdef12", "00000000-0000-4000-8000-000000000000", "withdrawn"), 503, "use-legacy");
  await pg.close();
});

// ---------------------------------------------------------------------------
// Parity with set_signup, load_registrations and set_registration_status
// ---------------------------------------------------------------------------

type Step = { join: [string, string] } | { settings: [boolean, number | null] } | { status: [phone: string, status: RegistrationStatus] };

/** One evening of a director's changes between sign-ups, run the same way on both paths. */
const EVENING: Step[] = [
  { settings: [true, 2] },
  { join: ["Ann", "416-555-0101"] },
  { join: ["Ben", "416-555-0102"] },
  { join: ["Cy", "416-555-0103"] },
  { join: ["Di", "416-555-0104"] },
  { status: ["416-555-0101", "withdrawn"] },
  { settings: [true, 4] },
  { join: ["Eve", "416-555-0105"] },
  { status: ["416-555-0105", "confirmed"] },
  { settings: [false, 1] },
  { status: ["416-555-0102", "waitlisted"] },
  { status: ["416-555-0101", "waitlisted"] },
  { status: ["416-555-0103", "withdrawn"] },
  { settings: [true, null] },
  { status: ["416-555-0104", "withdrawn"] },
  { status: ["416-555-0104", "confirmed"] },
];

/** What the director sees after each step, without ids and times, which differ between databases. */
const seen = (r: Result<SignupAdminReply> | SignupAdminReply) => {
  const value = "ok" in r ? (r.ok ? r.value : r) : r;
  if ("registrations" in value) return { open: value.open, cap: value.cap, line: value.registrations.map((e: Registration) => `${e.name}:${e.status}:${e.phone}`) };
  return value;
};

test("parity: one evening of a director's changes through the old functions and through the routes gives the same lists, summaries and rows", async () => {
  const id = "parity04";
  const idOf = async (pg: PGlite, phone: string) =>
    (await pg.query<{ id: string }>("select id from public.registrations where event_id = $1 and phone = $2 and source = 'signup'", [id, phone])).rows[0].id;

  const old = await freshDatabase();
  await event(old, id, "none");
  const db = asDb(old);
  const oldSeen: unknown[] = [];
  for (const step of EVENING) {
    if ("join" in step) await signUp(old, id, ...step.join);
    else if ("settings" in step) {
      const r = await asAnon(old, () => setSignup(db, { id, key: KEY, open: step.settings[0], cap: step.settings[1] }));
      oldSeen.push(r.ok ? r.value : r);
    } else {
      const registrationId = await idOf(old, step.status[0]);
      oldSeen.push(await asAnon(old, () => setRegistrationStatus(db, { id, key: KEY, registrationId, status: step.status[1] })));
    }
    oldSeen.push(seen(await asAnon(old, () => loadRegistrations(db, { id, key: KEY }))));
  }

  const { pg, list, settings, status } = await setup();
  await event(pg, id, "none");
  const newSeen: unknown[] = [];
  for (const step of EVENING) {
    if ("join" in step) await signUp(pg, id, ...step.join);
    else if ("settings" in step) newSeen.push((await settings(id, ...step.settings)).body.data);
    else {
      const sent = await status(id, await idOf(pg, step.status[0]), step.status[1]);
      newSeen.push(sent.status === 200 ? { ok: true, value: null } : sent.body.error);
    }
    newSeen.push(seen((await list(id)).body.data as SignupAdminReply));
  }

  assert.deepEqual(newSeen, oldSeen);
  await old.close();
  await pg.close();
});
