// A director corrects a sign-up's or a team request's details (0230): the
// route PUT /api/v1/events/:id/signups/:registrationId/details through
// handle() against PGlite built from the real migrations, as runout_server,
// and PUT /api/v1/events/:id/team-requests/:requestId/details the same way.
// Each correction is in the audit log with the changed fields' names only.

import test from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { freshDatabase, pgliteStore } from "@runout/db/local";
import { addTeam, createTeamEvent } from "@runout/domain/teams";
import { requestToTeam, type TeamSignupInput } from "@runout/domain/team-signup";
import { handle, type Deps, type ErrorReport, type RequestLog } from "../src/server/index.ts";
import type { ApiError, SignupAdminReply } from "../src/contract.ts";
import { loadEvent, loadTeamRequests, registerTeam, saveEvent, setTeamRequestStatus, setTeamSignup, type Result } from "../src/index.ts";
import { asDb } from "../src/testing.ts";

const LIMITS_SECRET = "test-only limits secret, 32 chars or more";
const KEY = "k".repeat(24);
const WRONG = "w".repeat(24);
const DIRECTOR = "203.0.113.7";

type Sent = { status: number; headers: Headers; body: { data?: unknown; error?: ApiError } };

async function asAnon<T>(pg: PGlite, run: () => Promise<T>): Promise<T> {
  await pg.exec("set role anon");
  try {
    return await run();
  } finally {
    await pg.exec("reset role");
  }
}

/** A lives event saved by its director the old way, sign-ups open. */
async function event(pg: PGlite, id: string, state: object = {}) {
  await asAnon(pg, async () => {
    const pub = { id, name: "Thursday 9-Ball", date: "2026-12-17", entryFee: 30, status: "setup", updatedAt: 1, ...state };
    await pg.query("select public.save_tournament($1, $2, $3, $4, 0)", [id, KEY, JSON.stringify(pub), JSON.stringify(pub)]);
    await pg.query("select public.set_signup($1, $2, true, null)", [id, KEY]);
  });
}

/** A player signs up the old way. Returns the registration id. */
async function signUp(pg: PGlite, id: string, name: string, phone: string, email = `${name.toLowerCase()}@example.com`) {
  await asAnon(pg, () => pg.query("select public.register_player($1, $2, $3, $4, 640, 5, '12410')", [id, name, phone, email]));
  const { rows } = await pg.query<{ id: string }>("select id from public.registrations where event_id = $1 and phone = $2 and source = 'signup'", [id, phone]);
  return rows[0].id;
}

/** handle() over `pg` as the server runs it, from the director's network. */
function router(pg: PGlite, clock = { now: Date.parse("2026-12-25T23:00:00Z") }) {
  const logs: RequestLog[] = [];
  const reports: ErrorReport[] = [];
  const deps: Deps = { store: pgliteStore(pg), limits: { secret: LIMITS_SECRET }, now: () => clock.now, log: (l) => logs.push(l), report: (r) => reports.push(r) };
  const send = async (method: string, path: string, { key = KEY as string | null, body = undefined as unknown, raw = undefined as string | undefined } = {}): Promise<Sent> => {
    const headers: Record<string, string> = { "x-real-ip": DIRECTOR, "content-type": "application/json" };
    if (key !== null) headers.authorization = `Bearer ${key}`;
    const response = await handle(new Request(`http://localhost${path}`, { method, headers, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) }), deps);
    return { status: response.status, headers: response.headers, body: await response.json() };
  };
  return { send, logs, reports };
}

async function setup() {
  const pg = await freshDatabase();
  const clock = { now: Date.parse("2026-12-25T23:00:00Z") };
  const { send, logs, reports } = router(pg, clock);
  const edit = (id: string, registrationId: string, details: { name: string; phone: string; email: string }, o: { key?: string | null } = {}) =>
    send("PUT", `/api/v1/events/${id}/signups/${registrationId}/details`, { ...o, body: details });
  const list = async (id: string) => ((await send("GET", `/api/v1/events/${id}/signups`)).body.data as SignupAdminReply).registrations;
  const audit = async () =>
    (await pg.query<{ action: string; actor: string | null; subject: string | null; detail: Record<string, unknown> }>("select action, actor, subject, detail from public.audit_log order by id")).rows;
  return { pg, send, edit, list, audit, logs, reports, clock };
}

const row = (regs: SignupAdminReply["registrations"], id: string) => {
  const r = regs.find((x) => x.id === id);
  assert.ok(r, "the sign-up is on the list");
  return r;
};

/**
 * None of these may be in the audit log or the request log: the old and new contact details.
 * Ids are random (a UUID or a request id can hold "555" by chance) and never carry a contact.
 */
const IDS = new Set(["requestId", "registrationId", "eventId", "id"]);
const holdsNone = (x: unknown, values: string[], what: string) => {
  const text = JSON.stringify(x, (k, v) => (IDS.has(k) ? undefined : v));
  for (const v of values) assert.ok(!text.includes(v), `${what} holds ${v}`);
};

// ---------------------------------------------------------------------------
// Player sign-ups, through the route
// ---------------------------------------------------------------------------

test("the director corrects a sign-up's name, phone and email; the list shows them and the audit log names the fields only", async () => {
  const { pg, edit, list, audit, logs, reports } = await setup();
  await event(pg, "edit0001");
  const ann = await signUp(pg, "edit0001", "Ann", "416-555-0101");
  const sent = await edit("edit0001", ann, { name: "  Ann   Lee ", phone: " 416-555-0199 ", email: " ann.lee@example.org " });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.equal(sent.headers.get("cache-control"), "no-store");
  assert.deepEqual(sent.body.data, { fields: ["name", "phone", "email"] });
  const r = row(await list("edit0001"), ann);
  assert.deepEqual([r.name, r.phone, r.email, r.fargoRating, r.skill, r.fargoId, r.status], ["Ann Lee", "416-555-0199", "ann.lee@example.org", 640, 5, "12410", "confirmed"]);

  const entries = await audit();
  assert.equal(entries.length, 1);
  assert.deepEqual(entries[0], { action: "signup.updated", actor: null, subject: null, detail: { eventId: "edit0001", registrationId: ann, fields: ["name", "phone", "email"] } });
  holdsNone(entries, ["Ann", "416", "555", "0101", "0199", "example"], "the audit log");
  holdsNone([logs, reports], ["Ann", "555", "example"], "the request log and error reports");
});

test("only the changed fields are named; a correction that changes nothing writes nothing and logs nothing; a blank email clears it", async () => {
  const { pg, edit, list, audit } = await setup();
  await event(pg, "edit0002");
  const ben = await signUp(pg, "edit0002", "Ben", "416-555-0102");
  const same = await edit("edit0002", ben, { name: "Ben", phone: "416-555-0102", email: "ben@example.com" });
  assert.deepEqual(same.body.data, { fields: [] });
  assert.deepEqual(await audit(), []);
  const cleared = await edit("edit0002", ben, { name: "Ben", phone: "416-555-0102", email: "" });
  assert.deepEqual(cleared.body.data, { fields: ["email"] });
  assert.equal(row(await list("edit0002"), ben).email, null);
  assert.deepEqual((await audit()).map((e) => e.detail.fields), [["email"]]);
});

test("a wrong key or no key is refused before anything is read, whatever the id; nothing changes and nothing is logged", async () => {
  const { pg, edit, list, audit } = await setup();
  await event(pg, "edit0003");
  const ann = await signUp(pg, "edit0003", "Ann", "416-555-0101");
  const details = { name: "Someone Else", phone: "416-555-0177", email: "" };
  const wrong = await edit("edit0003", ann, details, { key: WRONG });
  assert.equal(wrong.status, 403);
  assert.equal(wrong.body.error?.code, "wrong-key");
  const malformed = await edit("edit0003", "not-a-uuid", details, { key: WRONG });
  assert.equal(malformed.status, 403, "a malformed id with a wrong key is still the key's refusal");
  const none = await edit("edit0003", ann, details, { key: null });
  assert.equal(none.status, 401);
  assert.equal(none.body.error?.code, "no-key");
  const unknown = await edit("nosuch01", ann, details);
  assert.equal(unknown.status, 403, "an unknown event answers as a wrong key does");
  const r = row(await list("edit0003"), ann);
  assert.deepEqual([r.name, r.phone], ["Ann", "416-555-0101"]);
  assert.deepEqual(await audit(), []);
});

test("details are checked as a sign-up is: every problem in the form's words, nothing changed; the shape is checked too", async () => {
  const { pg, edit, send, list, audit } = await setup();
  await event(pg, "edit0004");
  const ann = await signUp(pg, "edit0004", "Ann", "416-555-0101");
  const bad = await edit("edit0004", ann, { name: " ", phone: "12", email: "not an email" });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error?.code, "invalid");
  assert.deepEqual(
    bad.body.error?.fields?.map((f) => f.message),
    ["Enter your name", "That does not look like a phone number", "That does not look like an email address"],
  );
  const hidden = await edit("edit0004", ann, { name: "Ann\u202eLee", phone: "416-555-0101", email: "" });
  assert.equal(hidden.status, 400);
  assert.match(hidden.body.error?.message ?? "", /hidden character/);
  const long = await edit("edit0004", ann, { name: "A".repeat(61), phone: "416-555-0101", email: "" });
  assert.equal(long.status, 400);
  const extra = await send("PUT", `/api/v1/events/edit0004/signups/${ann}/details`, { body: { name: "Ann", phone: "416-555-0101", email: "", fargoRating: 700 } });
  assert.equal(extra.status, 400, "a correction is the name, phone and email only");
  const missing = await send("PUT", `/api/v1/events/edit0004/signups/${ann}/details`, { body: { name: "Ann" } });
  assert.equal(missing.status, 400);
  const notJson = await send("PUT", `/api/v1/events/edit0004/signups/${ann}/details`, { raw: "{" });
  assert.equal(notJson.status, 400);
  const r = row(await list("edit0004"), ann);
  assert.deepEqual([r.name, r.phone, r.email], ["Ann", "416-555-0101", "ann@example.com"]);
  assert.deepEqual(await audit(), []);
});

test("an id that is not this event's sign-up is 404 naming registrationId: another event's, an unknown one, a malformed one", async () => {
  const { pg, edit, audit } = await setup();
  await event(pg, "edit0005");
  await event(pg, "edit0006");
  const other = await signUp(pg, "edit0006", "Cy", "416-555-0103");
  const details = { name: "Cy", phone: "416-555-0103", email: "" };
  for (const id of [other, "00000000-0000-4000-8000-000000000000", "not-a-uuid"]) {
    const sent = await edit("edit0005", id, details);
    assert.equal(sent.status, 404, id);
    assert.equal(sent.body.error?.fields?.[0]?.path, "registrationId");
  }
  assert.deepEqual(await audit(), []);
});

/** Every person on file, as rows to compare before and after. */
const people = async (pg: PGlite) =>
  (await pg.query<{ id: string; name: string; phone: string | null; phone_key: string | null; email: string | null }>("select id, name, phone, phone_key, email from public.players order by id")).rows;
const playerOf = async (pg: PGlite, registrationId: string) =>
  (await pg.query<{ player_id: string }>("select player_id from public.registrations where id = $1", [registrationId])).rows[0].player_id;
/** The event's entry-to-person map, as the rankings store reads it for a results send (rankings-store.ts eventPlayers). */
const entryPeople = async (pg: PGlite, id: string) =>
  Object.fromEntries(
    (await pg.query<{ entry_id: string; player_id: string }>("select entry_id, player_id::text as player_id from public.registrations where event_id = $1 and entry_id is not null", [id])).rows.map((r) => [r.entry_id, r.player_id]),
  );

test("a new phone changes only the sign-up's own phone: it stays with the same person, and no person is made, changed or deleted", async () => {
  const { pg, edit, list, audit } = await setup();
  await event(pg, "edit0007");
  const ann = await signUp(pg, "edit0007", "Ann", "416-555-0101");
  const annPerson = await playerOf(pg, ann);
  const before = await people(pg);
  const sent = await edit("edit0007", ann, { name: "Ann", phone: "(416) 555-0188", email: "ann@example.com" });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.deepEqual(sent.body.data, { fields: ["phone"] });
  assert.equal(row(await list("edit0007"), ann).phone, "(416) 555-0188");
  assert.equal(await playerOf(pg, ann), annPerson, "the same person");
  assert.deepEqual(await people(pg), before, "no person made, changed or deleted");
  assert.deepEqual((await audit()).map((e) => e.detail.fields), [["phone"]]);
});

test("Ann's sign-up corrected to Bob's phone stays Ann's: her entry and ratings stay hers, Bob is untouched, and no person is deleted", async () => {
  const { pg, edit, list, audit } = await setup();
  await event(pg, "edit0008");
  await event(pg, "edit0009");
  // Bob signed up for one event; Ann for another, and has played (her entry is on the event).
  const bob = await signUp(pg, "edit0008", "Bob", "416-555-0177");
  const ann = await signUp(pg, "edit0009", "Ann", "416-555-0101");
  await pg.query("update public.registrations set entry_id = 'p-ann' where id = $1", [ann]);
  const annPerson = await playerOf(pg, ann);
  const bobPerson = await playerOf(pg, bob);
  const before = await people(pg);
  const bobBefore = row(await list("edit0008"), bob);
  assert.deepEqual(await entryPeople(pg, "edit0009"), { "p-ann": annPerson });

  // The director types Bob's number on Ann's row.
  const sent = await edit("edit0009", ann, { name: "Ann", phone: "416-555-0177", email: "ann@example.com" });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.deepEqual(sent.body.data, { fields: ["phone"] }, "the answer says nothing about whose the phone is");

  assert.equal(await playerOf(pg, ann), annPerson, "Ann's sign-up is still Ann's");
  assert.deepEqual(await entryPeople(pg, "edit0009"), { "p-ann": annPerson }, "a results send still rates Ann's entry as Ann");
  assert.deepEqual(await people(pg), before, "no person merged, changed or deleted: Ann's and Bob's records are as they were");
  assert.equal(await playerOf(pg, bob), bobPerson);
  assert.deepEqual(row(await list("edit0008"), bob), bobBefore, "Bob's sign-up is untouched");
  assert.equal((await pg.query("select 1 from public.registrations where player_id = $1", [bobPerson])).rows.length, 1, "Bob has only his own sign-up");
  assert.equal(row(await list("edit0009"), ann).phone, "416-555-0177", "only the sign-up's own phone changed");
  assert.deepEqual((await audit()).map((e) => e.detail.fields), [["phone"]]);

  // Put back: still the same person, still nobody deleted.
  const back = await edit("edit0009", ann, { name: "Ann", phone: "416-555-0101", email: "ann@example.com" });
  assert.deepEqual(back.body.data, { fields: ["phone"] });
  assert.deepEqual(await people(pg), before);
});

test("corrections one after another never delete, add or relink a person; the function has no path that could", async () => {
  const { pg, edit } = await setup();
  await event(pg, "edit0014");
  const ann = await signUp(pg, "edit0014", "Ann", "416-555-0101");
  const annPerson = await playerOf(pg, ann);
  const before = await people(pg);
  for (const phone of ["416-555-0144", "416-555-0145"]) {
    assert.equal((await edit("edit0014", ann, { name: "Ann", phone, email: "" })).status, 200);
  }
  assert.equal(await playerOf(pg, ann), annPerson);
  assert.deepEqual(await people(pg), before, "the correction function has no path that deletes or relinks a person");
  const { rows } = await pg.query<{ body: string }>("select pg_get_functiondef('public.server_signup_edit(text, uuid, text, text, text)'::regprocedure) as body");
  assert.doesNotMatch(rows[0].body, /delete\s+from|insert\s+into\s+public\.players|update\s+public\.players|set\s+player_id/i);
});

test("the answer is the same whether or not the new phone is on another person's record: no phone lookup through a correction", async () => {
  const { pg, edit } = await setup();
  await event(pg, "edit0015");
  await event(pg, "edit0016");
  // Bob has played somewhere; 0166 is on nobody's record.
  await signUp(pg, "edit0015", "Bob", "416-555-0177");
  const probe = await signUp(pg, "edit0016", "Zed", "416-555-0101");
  const answer = async (phone: string) => {
    const sent = await edit("edit0016", probe, { name: "Zed", phone, email: "zed@example.com" });
    return { status: sent.status, body: sent.body, headers: ["content-type", "cache-control", "content-length", "retry-after"].map((h) => sent.headers.get(h)) };
  };
  const known = [await answer("416-555-0177"), await answer("416 555 0166"), await answer("+1 416 555 0177"), await answer("4165550166")];
  for (const got of known) assert.deepEqual(got, known[0], "a known phone and an unknown one get the same answer");
  assert.deepEqual(known[0].body, { data: { fields: ["phone"] } });
  // The function's own answer holds only found and fields.
  const { rows } = await pg.query<{ edited: Record<string, unknown> }>(
    "select public.server_signup_edit('edit0016', $1::uuid, 'Zed', '416-555-0177', 'zed@example.com') as edited",
    [probe],
  );
  assert.deepEqual(Object.keys(rows[0].edited).sort(), ["fields", "found"]);
});

test("right-key corrections are limited per event: the 31st in a minute is 429 with Retry-After and changes nothing; team corrections share the count; other events and the next minute are free", async () => {
  const { pg, edit, list, audit, clock } = await setup();
  await event(pg, "edit0017");
  await event(pg, "edit0018");
  const ann = await signUp(pg, "edit0017", "Ann", "416-555-0101");
  const ben = await signUp(pg, "edit0018", "Ben", "416-555-0102");
  clock.now = Date.parse("2026-12-25T23:00:05Z");
  const answers: number[] = [];
  for (let i = 0; i < 30; i++) answers.push((await edit("edit0017", ann, { name: "Ann", phone: `416-555-${String(1000 + i)}`, email: "" })).status);
  assert.deepEqual(answers, Array(30).fill(200));
  const over = await edit("edit0017", ann, { name: "Ann Over", phone: "416-555-0999", email: "" });
  assert.equal(over.status, 429, JSON.stringify(over.body));
  assert.equal(over.body.error?.code, "rate-limited");
  assert.equal(over.headers.get("retry-after"), "55");
  assert.match(over.body.error?.message ?? "", /Nothing was changed/);
  const r = row(await list("edit0017"), ann);
  assert.deepEqual([r.name, r.phone], ["Ann", "416-555-1029"], "the refused correction changed nothing");
  assert.equal((await audit()).length, 30, "and logged nothing");
  // An invalid correction with the right key is refused by the limit too: every right-key call counts.
  assert.equal((await edit("edit0017", ann, { name: " ", phone: "1", email: "" })).status, 429);
  // Wrong keys are answered as wrong keys, not by this limit.
  assert.equal((await edit("edit0017", ann, { name: "Ann", phone: "416-555-0101", email: "" }, { key: WRONG })).status, 403);
  // Another event has its own count.
  assert.equal((await edit("edit0018", ben, { name: "Ben Ross", phone: "416-555-0102", email: "" })).status, 200);
  // The next minute is free again.
  clock.now = Date.parse("2026-12-25T23:01:00Z");
  assert.equal((await edit("edit0017", ann, { name: "Ann Lee", phone: "416-555-0101", email: "" })).status, 200);
});

test("a phone another sign-up for this event has is refused (422), and nothing changes", async () => {
  const { pg, edit, list, audit } = await setup();
  await event(pg, "edit0010");
  const ann = await signUp(pg, "edit0010", "Ann", "416-555-0101");
  await signUp(pg, "edit0010", "Ben", "416-555-0102");
  const ben = (await list("edit0010")).find((x) => x.name === "Ben")!.id;
  const sent = await edit("edit0010", ann, { name: "Ann B", phone: "+1 (416) 555-0102", email: "" });
  assert.equal(sent.status, 422, JSON.stringify(sent.body));
  assert.equal(sent.body.error?.code, "refused");
  assert.equal(sent.body.error?.message, "Another sign-up for this event already has that phone number.");
  const r = row(await list("edit0010"), ann);
  assert.deepEqual([r.name, r.phone], ["Ann", "416-555-0101"]);
  assert.deepEqual(await audit(), []);
  // Ben's sign-up corrected to a new phone: both that phone and his phone on file stay his for this event.
  assert.equal((await edit("edit0010", ben, { name: "Ben", phone: "416-555-0150", email: "ben@example.com" })).status, 200);
  for (const phone of ["416-555-0150", "416-555-0102"]) {
    const taken = await edit("edit0010", ann, { name: "Ann", phone, email: "" });
    assert.equal(taken.status, 422, phone);
  }
  assert.equal(row(await list("edit0010"), ann).phone, "416-555-0101");
});

test("a correction still works once the event is over or cancelled, as the director's other sign-up changes do", async () => {
  const { pg, edit, list } = await setup();
  await event(pg, "edit0011");
  const ann = await signUp(pg, "edit0011", "Ann", "416-555-0101");
  await event(pg, "edit0012");
  const ben = await signUp(pg, "edit0012", "Ben", "416-555-0102");
  await asAnon(pg, async () => {
    const done = { id: "edit0011", name: "Thursday 9-Ball", date: "2026-12-17", status: "done", updatedAt: 2 };
    await pg.query("select public.save_tournament($1, $2, $3, $4, 1)", ["edit0011", KEY, JSON.stringify(done), JSON.stringify(done)]);
    const off = { id: "edit0012", name: "Thursday 9-Ball", date: "2026-12-17", status: "setup", cancelled: { at: 1, reason: "" }, updatedAt: 2 };
    await pg.query("select public.save_tournament($1, $2, $3, $4, 1)", ["edit0012", KEY, JSON.stringify(off), JSON.stringify(off)]);
  });
  assert.equal((await edit("edit0011", ann, { name: "Ann Lee", phone: "416-555-0101", email: "" })).status, 200);
  assert.equal((await edit("edit0012", ben, { name: "Ben Ross", phone: "416-555-0102", email: "" })).status, 200);
  assert.equal(row(await list("edit0011"), ann).name, "Ann Lee");
  assert.equal(row(await list("edit0012"), ben).name, "Ben Ross");
});

test("the public roles can't call the server's correction function; the server can", async () => {
  const pg = await freshDatabase();
  for (const role of ["anon", "authenticated"]) {
    const { rows } = await pg.query<{ ok: boolean }>("select has_function_privilege($1, 'public.server_signup_edit(text, uuid, text, text, text)', 'execute') as ok", [role]);
    assert.equal(rows[0].ok, false, role);
  }
  const { rows } = await pg.query<{ ok: boolean }>("select has_function_privilege('runout_server', 'public.server_signup_edit(text, uuid, text, text, text)', 'execute') as ok");
  assert.equal(rows[0].ok, true);
});

// ---------------------------------------------------------------------------
// Team requests, through the route
// ---------------------------------------------------------------------------

function value<T>(result: Result<T>): T {
  if (!result.ok) assert.fail(`expected success, got ${result.reason}: ${result.error}`);
  return result.value;
}

const team = (teamName: string, captainPhone: string, over: Partial<TeamSignupInput> = {}): TeamSignupInput => ({
  teamName,
  captainName: "Marcus T.",
  captainPhone,
  email: "",
  players: [
    { name: `${teamName} 1`, sl: 3 },
    { name: `${teamName} 2`, sl: 5 },
    { name: `${teamName} 3`, sl: 7 },
  ],
  ...over,
});

/** A team event saved and opened the old way (the public role), and the route over the same database. */
async function teamSetup() {
  const pg = await freshDatabase();
  const db = asDb(pg);
  const e = createTeamEvent({ name: "Triple Threat", teamSize: 3, slCap: 16, maxTeams: 8 });
  const ref = { id: e.id, key: KEY };
  await asAnon(pg, async () => {
    value(await saveEvent(db, { id: e.id, key: KEY, event: e, baseRev: 0 }));
    value(await setTeamSignup(db, { ...ref, open: true }));
  });
  const requests = () => asAnon(pg, async () => value(await loadTeamRequests(db, ref)).requests);
  const ask = async (name: string, phone: string) => {
    await asAnon(pg, async () => value(await registerTeam(db, { id: e.id, team: team(name, phone, { email: "cap@example.com" }) })));
    return (await requests()).find((r) => r.teamName === name)!;
  };
  const status = (requestId: string, s: "new" | "declined" | "added") => asAnon(pg, async () => value(await setTeamRequestStatus(db, { ...ref, requestId, status: s })));
  const { send, logs, reports } = router(pg);
  const edit = (requestId: string, t: TeamSignupInput, o: { key?: string | null } = {}) =>
    send("PUT", `/api/v1/events/${e.id}/team-requests/${requestId}/details`, { ...o, body: t });
  const audit = async () => (await pg.query<{ action: string; detail: Record<string, unknown> }>("select action, detail from public.audit_log order by id")).rows;
  return { pg, db, e, ref, ask, requests, status, send, edit, audit, logs, reports };
}

const refusedWith = (sent: Sent, status: number, code: string, message: RegExp) => {
  assert.equal(sent.status, status, JSON.stringify(sent.body));
  assert.equal(sent.body.error?.code, code);
  assert.match(sent.body.error?.message ?? "", message);
};

test("the director corrects a team request's name, captain's contact and players' names; the audit log names the fields only", async () => {
  const { ref, ask, requests, edit, audit, logs, reports } = await teamSetup();
  const r = await ask("Rail Birds", "416-555-0101");
  const fixed = team(" Rail  Birds II ", "416-555-0199", {
    captainName: "Marcus Tate",
    email: "",
    players: [
      { name: "Ann Lee", sl: 3 },
      { name: "Rail Birds 2", sl: 5 },
      { name: "Rail Birds 3", sl: 7 },
    ],
  });
  const sent = await edit(r.id, fixed);
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.equal(sent.headers.get("cache-control"), "no-store");
  assert.deepEqual(sent.body.data, { fields: ["teamName", "captainName", "phone", "email", "players"] });
  const after = (await requests()).find((x) => x.id === r.id)!;
  assert.deepEqual(
    [after.teamName, after.captainName, after.phone, after.email, after.players, after.status],
    ["Rail Birds II", "Marcus Tate", "416-555-0199", null, [{ name: "Ann Lee", sl: 3 }, { name: "Rail Birds 2", sl: 5 }, { name: "Rail Birds 3", sl: 7 }], "new"],
  );
  const entries = await audit();
  assert.deepEqual(entries, [{ action: "team_request.updated", detail: { eventId: ref.id, requestId: r.id, fields: ["teamName", "captainName", "phone", "email", "players"] } }]);
  holdsNone(entries, ["Rail", "Marcus", "555", "example", "Ann"], "the audit log");
  holdsNone([logs, reports], ["Rail", "Marcus", "555", "example", "Ann"], "the request log and error reports");
  // Nothing changed: nothing sent to the log.
  assert.deepEqual((await edit(r.id, fixed)).body.data, { fields: [] });
  assert.equal((await audit()).length, 1);
});

test("a team correction is checked as a new request is: the form's checks, the team size, the SL cap, a taken name or player, a taken phone", async () => {
  const { ask, edit, audit } = await teamSetup();
  const r = await ask("Rail Birds", "416-555-0101");
  await ask("Cue Balls", "416-555-0102");
  refusedWith(await edit(r.id, team("", "416-555-0101")), 400, "invalid", /Enter your team's name/);
  refusedWith(await edit(r.id, team("Rail Birds", "12")), 400, "invalid", /phone number/);
  refusedWith(await edit(r.id, team("Rail Birds", "416-555-0101", { players: [{ name: "A", sl: 3 }] })), 422, "refused", /^A team needs exactly 3 players\.$/);
  refusedWith(
    await edit(r.id, team("Rail Birds", "416-555-0101", { players: [{ name: "A", sl: 9 }, { name: "B", sl: 9 }, { name: "C", sl: 9 }] })),
    422,
    "refused",
    /^Combined skill level is 27\. The cap is 16\.$/,
  );
  refusedWith(await edit(r.id, team("Cue Balls", "416-555-0101")), 422, "refused", /^Another team already has that name\.$/);
  refusedWith(
    await edit(r.id, team("Rail Birds", "416-555-0101", { players: [{ name: "Cue Balls 1", sl: 3 }, { name: "B", sl: 3 }, { name: "C", sl: 3 }] })),
    422,
    "refused",
    /^Cue Balls 1 is already on Cue Balls\.$/,
  );
  refusedWith(await edit(r.id, team("Rail Birds", "+1 416 555 0102")), 422, "refused", /^Another team request for this event already has that phone\.$/);
  // The shape: nothing but the request's details.
  const { players, ...noPlayers } = team("Rail Birds", "416-555-0101");
  assert.ok(players);
  refusedWith(await edit(r.id, noPlayers as TeamSignupInput), 400, "invalid", /team request's correction/);
  refusedWith(await edit(r.id, { ...team("Rail Birds", "416-555-0101"), status: "added" } as TeamSignupInput), 400, "invalid", /team request's correction/);
  // Its own name and players are no conflict.
  assert.deepEqual((await edit(r.id, team("Rail Birds", "416-555-0101", { captainName: "M. T." }))).body.data, { fields: ["captainName", "email"] });
  assert.equal((await audit()).length, 1, "refusals log nothing");
});

test("a team correction needs the key, a request of this event, and a request not yet added to the event", async () => {
  const { pg, db, ref, ask, requests, status, edit, audit } = await teamSetup();
  const r = await ask("Rail Birds", "416-555-0101");
  refusedWith(await edit(r.id, team("Hijack", "416-555-0101"), { key: WRONG }), 403, "wrong-key", /director key/);
  refusedWith(await edit("not-a-uuid", team("Hijack", "416-555-0101"), { key: WRONG }), 403, "wrong-key", /director key/);
  refusedWith(await edit(r.id, team("Hijack", "416-555-0101"), { key: null }), 401, "no-key", /director key/);
  for (const id of ["00000000-0000-4000-8000-000000000000", "nope"]) {
    const sent = await edit(id, team("Rail Birds", "416-555-0101"));
    refusedWith(sent, 404, "not-found", /no such team request/);
    assert.equal(sent.body.error?.fields?.[0]?.path, "requestId");
  }
  assert.equal((await requests())[0].teamName, "Rail Birds", "nothing changed");
  // Declined: corrected, with no conflict check until it is restored.
  await status(r.id, "declined");
  assert.deepEqual((await edit(r.id, team("Rail Birds", "416-555-0101", { captainName: "Marc" }))).body.data, { fields: ["captainName", "email"] });
  // Added: its team is on the event now, corrected on the Teams tab.
  await status(r.id, "new");
  await asAnon(pg, async () => {
    const loaded = value(await loadEvent(db, ref));
    if (!("teams" in loaded.event)) return assert.fail("expected a team event");
    const request = value(await loadTeamRequests(db, ref)).requests[0];
    value(await saveEvent(db, { ...ref, event: addTeam(loaded.event, requestToTeam(request)), baseRev: loaded.rev }));
  });
  await status(r.id, "added");
  refusedWith(await edit(r.id, team("Rail Birds", "416-555-0101")), 422, "refused", /already on your team list\. To change its details, edit it in the Teams tab/);
  assert.equal((await audit()).length, 1);
});

test("wrong keys on a team request correction count toward the director routes' limit, as for a sign-up's", async () => {
  const { ask, edit } = await teamSetup();
  const r = await ask("Rail Birds", "416-555-0101");
  const answers: number[] = [];
  for (let i = 0; i < 11; i++) answers.push((await edit(r.id, team("Rail Birds", "416-555-0101"), { key: WRONG })).status);
  assert.deepEqual(answers, [...Array(10).fill(403), 429]);
  assert.equal((await edit(r.id, team("Rail Birds", "416-555-0101", { captainName: "Marc" }))).status, 200, "the right key still works");
});

test("team request corrections with the right key count toward the event's correction limit; the 31st in a minute is 429 and changes nothing", async () => {
  const { ask, requests, edit } = await teamSetup();
  const r = await ask("Rail Birds", "416-555-0101");
  const answers: number[] = [];
  for (let i = 0; i < 30; i++) answers.push((await edit(r.id, team("Rail Birds", "416-555-0101", { captainName: `Marc ${i}` }))).status);
  assert.deepEqual(answers, Array(30).fill(200));
  const over = await edit(r.id, team("Rail Birds", "416-555-0101", { captainName: "Over" }));
  assert.equal(over.status, 429, JSON.stringify(over.body));
  assert.equal(over.body.error?.code, "rate-limited");
  assert.ok(Number(over.headers.get("retry-after")) >= 1);
  assert.equal((await requests())[0].captainName, "Marc 29", "the refused correction changed nothing");
});

test("sign-up and team request corrections of one event share one count", async () => {
  const pg = await freshDatabase();
  const clock = { now: Date.parse("2026-12-25T23:00:00Z") };
  const { send } = router(pg, clock);
  await event(pg, "edit0019");
  const ann = await signUp(pg, "edit0019", "Ann", "416-555-0101");
  for (let i = 0; i < 30; i++) {
    const sent = await send("PUT", `/api/v1/events/edit0019/signups/${ann}/details`, { body: { name: `Ann ${i}`, phone: "416-555-0101", email: "" } });
    assert.equal(sent.status, 200);
  }
  // A team request route on the same event (a lives event has no team requests: 404 if counted through, 429 if limited first).
  const team = await send("PUT", "/api/v1/events/edit0019/team-requests/00000000-0000-4000-8000-000000000000/details", {
    body: { teamName: "Rail Birds", captainName: "Marc", captainPhone: "416-555-0101", email: "", players: [{ name: "A", sl: 3 }, { name: "B", sl: 3 }, { name: "C", sl: 3 }] },
  });
  assert.equal(team.status, 429, JSON.stringify(team.body));
});

test("the team request correction is the server's only: the public roles can't call it, and the old Data API function is gone", async () => {
  const pg = await freshDatabase();
  const sig = "public.server_team_request_edit(text, uuid, text, text, text, text, jsonb)";
  for (const role of ["anon", "authenticated"]) {
    const { rows } = await pg.query<{ ok: boolean }>("select has_function_privilege($1, $2, 'execute') as ok", [role, sig]);
    assert.equal(rows[0].ok, false, role);
  }
  const { rows } = await pg.query<{ ok: boolean }>("select has_function_privilege('runout_server', $1, 'execute') as ok", [sig]);
  assert.equal(rows[0].ok, true);
  const old = await pg.query("select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'edit_team_request'");
  assert.equal(old.rows.length, 0);
});

test("only PUT corrects; other methods on the details address are 404; wrong keys there count toward the director routes' limit", async () => {
  const { pg, send, edit } = await setup();
  await event(pg, "edit0013");
  const ann = await signUp(pg, "edit0013", "Ann", "416-555-0101");
  for (const method of ["GET", "PATCH", "POST", "DELETE"]) {
    const sent = await send(method, `/api/v1/events/edit0013/signups/${ann}/details`, method === "GET" ? {} : { body: {} });
    assert.equal(sent.status, 404, method);
    assert.deepEqual(sent.body.error?.fields, [], `${method}: no route names no field`);
  }
  assert.equal((await send("PUT", `/api/v1/events/edit0013/signups/${ann}/details/more`, { body: {} })).status, 404);
  const details = { name: "Ann", phone: "416-555-0101", email: "" };
  const answers: number[] = [];
  for (let i = 0; i < 11; i++) answers.push((await edit("edit0013", ann, details, { key: WRONG })).status);
  assert.deepEqual(answers, [...Array(10).fill(403), 429]);
  assert.equal((await edit("edit0013", ann, { ...details, name: "Ann Lee" })).status, 200, "the right key still works");
});
