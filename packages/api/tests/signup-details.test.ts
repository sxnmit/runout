// A director corrects a sign-up's or a team request's details (0230): the
// route PUT /api/v1/events/:id/signups/:registrationId/details through
// handle() against PGlite built from the real migrations, as runout_server,
// and edit_team_request through @runout/api's action as the public role.
// Each correction is in the audit log with the changed fields' names only.

import test from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { freshDatabase, pgliteStore } from "@runout/db/local";
import { addTeam, createTeamEvent } from "@runout/domain/teams";
import { requestToTeam, type TeamSignupInput } from "@runout/domain/team-signup";
import { handle, type Deps, type ErrorReport, type RequestLog } from "../src/server/index.ts";
import type { ApiError, SignupAdminReply } from "../src/contract.ts";
import { editTeamRequest, loadEvent, loadTeamRequests, registerTeam, saveEvent, setTeamRequestStatus, setTeamSignup, type Result } from "../src/index.ts";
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

async function setup() {
  const pg = await freshDatabase();
  const logs: RequestLog[] = [];
  const reports: ErrorReport[] = [];
  const deps: Deps = { store: pgliteStore(pg), limits: { secret: LIMITS_SECRET }, now: () => Date.parse("2026-12-25T23:00:00Z"), log: (l) => logs.push(l), report: (r) => reports.push(r) };
  const send = async (method: string, path: string, { key = KEY as string | null, body = undefined as unknown, raw = undefined as string | undefined } = {}): Promise<Sent> => {
    const headers: Record<string, string> = { "x-real-ip": DIRECTOR, "content-type": "application/json" };
    if (key !== null) headers.authorization = `Bearer ${key}`;
    const response = await handle(new Request(`http://localhost${path}`, { method, headers, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) }), deps);
    return { status: response.status, headers: response.headers, body: await response.json() };
  };
  const edit = (id: string, registrationId: string, details: { name: string; phone: string; email: string }, o: { key?: string | null } = {}) =>
    send("PUT", `/api/v1/events/${id}/signups/${registrationId}/details`, { ...o, body: details });
  const list = async (id: string) => ((await send("GET", `/api/v1/events/${id}/signups`)).body.data as SignupAdminReply).registrations;
  const audit = async () =>
    (await pg.query<{ action: string; actor: string | null; subject: string | null; detail: Record<string, unknown> }>("select action, actor, subject, detail from public.audit_log order by id")).rows;
  return { pg, send, edit, list, audit, logs, reports };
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

test("a new phone moves the sign-up to that phone's person: the old phone can sign up again, the new one is already on the list; the old person goes when unused", async () => {
  const { pg, edit, audit } = await setup();
  await event(pg, "edit0007");
  const ann = await signUp(pg, "edit0007", "Ann", "416-555-0101");
  const oldPlayer = (await pg.query<{ player_id: string }>("select player_id from public.registrations where id = $1", [ann])).rows[0].player_id;
  assert.equal((await edit("edit0007", ann, { name: "Ann", phone: "(416) 555-0188", email: "ann@example.com" })).status, 200);
  const { rows } = await pg.query<{ phone_key: string }>("select p.phone_key from public.registrations r join public.players p on p.id = r.player_id where r.id = $1", [ann]);
  assert.equal(rows[0].phone_key, "4165550188");
  assert.equal((await pg.query("select 1 from public.players where id = $1", [oldPlayer])).rows.length, 0, "the old phone's person was on no other list");
  const again = await asAnon(pg, () => pg.query<{ r: { status: string } }>("select public.register_player($1, 'Ann', '+1 416 555 0188', null, null, null, null) as r", ["edit0007"]));
  assert.equal(again.rows[0].r.status, "listed", "the corrected phone is on the list");
  const freed = await asAnon(pg, () => pg.query<{ r: { status: string } }>("select public.register_player($1, 'Dee', '416-555-0101', null, null, null, null) as r", ["edit0007"]));
  assert.equal(freed.rows[0].r.status, "confirmed", "the old phone is free for its real owner");
  assert.deepEqual((await audit()).map((e) => e.detail.fields), [["phone"]]);
});

test("the old phone's person stays when they are on another event's list", async () => {
  const { pg, edit } = await setup();
  await event(pg, "edit0008");
  await event(pg, "edit0009");
  const ann = await signUp(pg, "edit0008", "Ann", "416-555-0101");
  await signUp(pg, "edit0009", "Ann", "416-555-0101");
  const oldPlayer = (await pg.query<{ player_id: string }>("select player_id from public.registrations where id = $1", [ann])).rows[0].player_id;
  assert.equal((await edit("edit0008", ann, { name: "Ann", phone: "416-555-0144", email: "" })).status, 200);
  assert.equal((await pg.query("select 1 from public.players where id = $1", [oldPlayer])).rows.length, 1);
});

test("a phone another sign-up for this event has is refused (422), and nothing changes", async () => {
  const { pg, edit, list, audit } = await setup();
  await event(pg, "edit0010");
  const ann = await signUp(pg, "edit0010", "Ann", "416-555-0101");
  await signUp(pg, "edit0010", "Ben", "416-555-0102");
  const sent = await edit("edit0010", ann, { name: "Ann B", phone: "+1 (416) 555-0102", email: "" });
  assert.equal(sent.status, 422, JSON.stringify(sent.body));
  assert.equal(sent.body.error?.code, "refused");
  assert.equal(sent.body.error?.message, "Another sign-up for this event already has that phone number.");
  const r = row(await list("edit0010"), ann);
  assert.deepEqual([r.name, r.phone], ["Ann", "416-555-0101"]);
  assert.deepEqual(await audit(), []);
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
// Team requests, through @runout/api's action as the public role
// ---------------------------------------------------------------------------

function value<T>(result: Result<T>): T {
  if (!result.ok) assert.fail(`expected success, got ${result.reason}: ${result.error}`);
  return result.value;
}

function refused<T>(result: Result<T>, reason: string, message: RegExp) {
  assert.equal(result.ok, false, "expected a refusal");
  if (result.ok) return;
  assert.equal(result.reason, reason, result.error);
  assert.match(result.error, message);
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

async function teamSetup() {
  const pg = await freshDatabase();
  const db = asDb(pg);
  await pg.exec("set role anon");
  const e = createTeamEvent({ name: "Triple Threat", teamSize: 3, slCap: 16, maxTeams: 8 });
  value(await saveEvent(db, { id: e.id, key: KEY, event: e, baseRev: 0 }));
  const ref = { id: e.id, key: KEY };
  value(await setTeamSignup(db, { ...ref, open: true }));
  const ask = async (name: string, phone: string) => {
    value(await registerTeam(db, { id: e.id, team: team(name, phone, { email: "cap@example.com" }) }));
    return value(await loadTeamRequests(db, ref)).requests.find((r) => r.teamName === name)!;
  };
  const audit = async () => {
    await pg.exec("reset role");
    try {
      return (await pg.query<{ action: string; detail: Record<string, unknown> }>("select action, detail from public.audit_log order by id")).rows;
    } finally {
      await pg.exec("set role anon");
    }
  };
  return { pg, db, e, ref, ask, audit };
}

test("the director corrects a team request's name, captain's contact and players' names; the audit log names the fields only", async () => {
  const { db, ref, ask, audit } = await teamSetup();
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
  const edited = value(await editTeamRequest(db, { ...ref, requestId: r.id, team: fixed }));
  assert.deepEqual(edited, { fields: ["teamName", "captainName", "phone", "email", "players"] });
  const after = value(await loadTeamRequests(db, ref)).requests.find((x) => x.id === r.id)!;
  assert.deepEqual(
    [after.teamName, after.captainName, after.phone, after.email, after.players, after.status],
    ["Rail Birds II", "Marcus Tate", "416-555-0199", null, [{ name: "Ann Lee", sl: 3 }, { name: "Rail Birds 2", sl: 5 }, { name: "Rail Birds 3", sl: 7 }], "new"],
  );
  const entries = await audit();
  assert.deepEqual(entries, [{ action: "team_request.updated", detail: { eventId: ref.id, requestId: r.id, fields: ["teamName", "captainName", "phone", "email", "players"] } }]);
  holdsNone(entries, ["Rail", "Marcus", "555", "example", "Ann"], "the audit log");
  // Nothing changed: nothing sent to the log.
  assert.deepEqual(value(await editTeamRequest(db, { ...ref, requestId: r.id, team: fixed })), { fields: [] });
  assert.equal((await audit()).length, 1);
});

test("a team correction is checked as a new request is: the form's checks, the team size, the SL cap, a taken name or player, a taken phone", async () => {
  const { db, ref, ask, audit } = await teamSetup();
  const r = await ask("Rail Birds", "416-555-0101");
  await ask("Cue Balls", "416-555-0102");
  refused(await editTeamRequest(db, { ...ref, requestId: r.id, team: team("", "416-555-0101") }), "invalid", /Enter your team's name/);
  refused(await editTeamRequest(db, { ...ref, requestId: r.id, team: team("Rail Birds", "12") }), "invalid", /phone number/);
  refused(
    await editTeamRequest(db, { ...ref, requestId: r.id, team: team("Rail Birds", "416-555-0101", { players: [{ name: "A", sl: 3 }] }) }),
    "refused",
    /^A team needs exactly 3 players\.$/,
  );
  refused(
    await editTeamRequest(db, { ...ref, requestId: r.id, team: team("Rail Birds", "416-555-0101", { players: [{ name: "A", sl: 9 }, { name: "B", sl: 9 }, { name: "C", sl: 9 }] }) }),
    "refused",
    /^Combined skill level is 27\. The cap is 16\.$/,
  );
  refused(await editTeamRequest(db, { ...ref, requestId: r.id, team: team("Cue Balls", "416-555-0101") }), "refused", /^Another team already has that name\.$/);
  refused(
    await editTeamRequest(db, { ...ref, requestId: r.id, team: team("Rail Birds", "416-555-0101", { players: [{ name: "Cue Balls 1", sl: 3 }, { name: "B", sl: 3 }, { name: "C", sl: 3 }] }) }),
    "refused",
    /^Cue Balls 1 is already on Cue Balls\.$/,
  );
  refused(await editTeamRequest(db, { ...ref, requestId: r.id, team: team("Rail Birds", "+1 416 555 0102") }), "refused", /^Another team request for this event already has that phone\.$/);
  // Its own name and players are no conflict.
  assert.deepEqual(value(await editTeamRequest(db, { ...ref, requestId: r.id, team: team("Rail Birds", "416-555-0101", { captainName: "M. T." }) })).fields, ["captainName", "email"]);
  assert.equal((await audit()).length, 1, "refusals log nothing");
});

test("a team correction needs the key, a request of this event, and a request not yet added to the event", async () => {
  const { pg, db, e, ref, ask, audit } = await teamSetup();
  const r = await ask("Rail Birds", "416-555-0101");
  refused(await editTeamRequest(db, { ...ref, key: WRONG, requestId: r.id, team: team("Hijack", "416-555-0101") }), "not-allowed", /director key/);
  refused(await editTeamRequest(db, { ...ref, requestId: "00000000-0000-4000-8000-000000000000", team: team("Rail Birds", "416-555-0101") }), "not-found", /no such team request/);
  refused(await editTeamRequest(db, { ...ref, requestId: "nope", team: team("Rail Birds", "416-555-0101") }), "not-found", /no such team request/);
  // Declined: corrected, with no conflict check until it is restored.
  value(await setTeamRequestStatus(db, { ...ref, requestId: r.id, status: "declined" }));
  assert.deepEqual(value(await editTeamRequest(db, { ...ref, requestId: r.id, team: team("Rail Birds", "416-555-0101", { captainName: "Marc" }) })).fields, ["captainName", "email"]);
  // Added: its team is on the event now, corrected on the Teams tab.
  value(await setTeamRequestStatus(db, { ...ref, requestId: r.id, status: "new" }));
  const loaded = value(await loadEvent(db, ref));
  if (!("teams" in loaded.event)) return assert.fail("expected a team event");
  const request = value(await loadTeamRequests(db, ref)).requests[0];
  value(await saveEvent(db, { ...ref, event: addTeam(loaded.event, requestToTeam(request)), baseRev: loaded.rev }));
  value(await setTeamRequestStatus(db, { ...ref, requestId: r.id, status: "added" }));
  refused(await editTeamRequest(db, { ...ref, requestId: r.id, team: team("Rail Birds", "416-555-0101") }), "refused", /already on your team list\. To change its details, edit it in the Teams tab/);
  assert.equal((await audit()).length, 1);
  assert.ok(e.id);
  assert.ok(pg);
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
