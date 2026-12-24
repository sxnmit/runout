// DMS8 test-first (tests/dms8-contract.md), part B0: the phone's five team sign-up calls are the
// web's (0226_team_signups.sql's functions, as apps/events/lib/signup-api.ts and @runout/api's
// team-signups.ts call them), sent as plain REST with the publishable key, checked first the way
// @runout/api's actions check, and answered in the same plain words.
import test from "node:test";
import assert from "node:assert/strict";
import { checkTeamSignup } from "@runout/domain/team-signup";
import { toPublic } from "@runout/domain/teams";
import {
  NO_SUCH_EVENT,
  NO_SUCH_REQUEST,
  TEAM_CALL_TIMEOUT_MS,
  TEAM_NOT_CONNECTED,
  TEAM_NOT_SET_UP,
  TEAM_UNREACHABLE,
  TEAM_WRONG_KEY,
  createTeamSignupServer,
} from "../lib/team-signup-server.ts";
import { directorKey } from "./dms1-fakes.ts";
import { teamEvent, withTeams } from "./dms7-fixtures.ts";
import { CONFIG, captain, fakeTeamDb } from "./dms8-fakes.ts";

function setup(opts: { open?: boolean | null; full?: boolean } = {}) {
  const db = fakeTeamDb();
  const key = directorKey();
  let e = withTeams(teamEvent(opts.full ? { maxTeams: 1 } : {}), ["Breakers"], [opts.full ? 100 : 0]);
  db.seed(e.id, key, () => toPublic(e), opts.open === null ? null : { open: opts.open ?? true });
  const server = createTeamSignupServer({ config: CONFIG, request: db.request });
  return { db, key, e, id: e.id, server, setEvent: (next: typeof e) => (e = next) };
}

test("B0: the web's words for the ways a call can fail", () => {
  assert.equal(TEAM_UNREACHABLE, "Could not reach the server. Check your connection and try again.");
  assert.equal(TEAM_NOT_SET_UP, "Sign-ups are not set up on the database yet.");
  assert.equal(TEAM_NOT_CONNECTED, "The database is not connected.");
  assert.equal(TEAM_WRONG_KEY, "That is not the director key for this event.");
  assert.equal(NO_SUCH_EVENT, "There is no event with that id.");
  assert.equal(NO_SUCH_REQUEST, "There is no such team request for this event.");
  assert.equal(TEAM_CALL_TIMEOUT_MS, 8000);
});

test("B0: the public summary is one POST to team_signup_info with the publishable key; null when the event never took sign-ups", async () => {
  const s = setup();
  assert.deepEqual(await s.server.info(s.id), { ok: true, value: { open: true, name: "Friday Teams", date: "2027-01-08", spotsLeft: 24, requested: [] } });
  const [call] = s.db.of("team_signup_info");
  assert.equal(call.url, `${CONFIG.url}/rest/v1/rpc/team_signup_info`);
  assert.equal(call.method, "POST");
  assert.equal(call.headers.apikey, CONFIG.key);
  assert.deepEqual(call.args, { p_event_id: s.id });
  const never = setup({ open: null });
  assert.deepEqual(await never.server.info(never.id), { ok: true, value: null });
});

test("B0: a team's request is sent cleaned, as @runout/api's registerTeam sends it, and answers requested", async () => {
  const s = setup();
  const c = captain("  Cue   Crew ", [
    ["Gus  Lee", 4],
    ["Hal", 4],
    ["Ivy", 4],
  ]);
  c.captainPhone = `  ${c.captainPhone} `;
  const reply = await s.server.register(s.id, c);
  assert.deepEqual(reply, { ok: true, value: { status: "requested" } });
  const [call] = s.db.of("register_team");
  assert.deepEqual(call.args, {
    p_event_id: s.id,
    p_team_name: "Cue Crew",
    p_captain_name: "Gus Lee Captain",
    p_captain_phone: c.captainPhone.trim(),
    p_email: c.email,
    p_players: [
      { name: "Gus Lee", sl: 4 },
      { name: "Hal", sl: 4 },
      { name: "Ivy", sl: 4 },
    ],
  });
  const noEmail = captain("Side Pocket", [
    ["Jo", 2],
    ["Kai", 3],
    ["Lu", 3],
  ]);
  noEmail.email = "  ";
  await s.server.register(s.id, noEmail);
  assert.equal(s.db.of("register_team")[1].args.p_email, null, "a blank email goes as null");
});

test("B0: the full field answers waitlisted; the same phone asking again answers listed", async () => {
  const s = setup({ full: true });
  const c = captain("Cue Crew", [
    ["Gus", 4],
    ["Hal", 4],
    ["Ivy", 4],
  ]);
  assert.deepEqual(await s.server.register(s.id, c), { ok: true, value: { status: "waitlisted" } });
  const again = { ...c, teamName: "Other Name", players: c.players.map((p) => ({ ...p, name: `${p.name} Two` })) };
  assert.deepEqual(await s.server.register(s.id, again), { ok: true, value: { status: "listed" } });
});

test("B0: a request the domain refuses, or a bad event id, is answered in plain words and nothing is sent", async () => {
  const s = setup();
  const bad = captain("", [
    ["Gus", 4],
    ["Gus", 12],
    ["Ivy", 4],
  ]);
  const words = checkTeamSignup(bad, null);
  assert.ok(words.length > 1);
  assert.deepEqual(await s.server.register(s.id, bad), { ok: false, kind: "refused", message: `${words.join(". ")}.` });
  assert.deepEqual(await s.server.register("not an id!", captain("Cue Crew", [["Gus", 4]])), { ok: false, kind: "refused", message: NO_SUCH_EVENT });
  assert.deepEqual(await s.server.requests("../x", s.key), { ok: false, kind: "refused", message: NO_SUCH_EVENT });
  assert.equal(s.db.calls.length, 0);
});

test("B0: the database's refusals come back as sentences", async () => {
  const s = setup({ open: false });
  const c = captain("Cue Crew", [
    ["Gus", 4],
    ["Hal", 4],
    ["Ivy", 4],
  ]);
  assert.deepEqual(await s.server.register(s.id, c), { ok: false, kind: "refused", message: "Sign-ups are closed." });
  const open = setup();
  const taken = captain("Cue Crew", [
    ["Ann", 4],
    ["Hal", 4],
    ["Ivy", 4],
  ]);
  assert.deepEqual(await open.server.register(open.id, taken), { ok: false, kind: "refused", message: "Ann is already on Breakers." });
});

test("B0: the director's calls send the id and key in the body only, never in the address", async () => {
  const s = setup();
  s.db.ask(
    s.id,
    captain("Cue Crew", [
      ["Gus", 4],
      ["Hal", 4],
      ["Ivy", 4],
    ]),
  );
  const list = await s.server.requests(s.id, s.key);
  assert.equal(list.ok, true);
  const request = list.ok ? list.value.requests[0] : null;
  assert.equal(request?.teamName, "Cue Crew");
  assert.deepEqual(await s.server.setOpen(s.id, s.key, false), { ok: true, value: { open: false, name: "Friday Teams", date: "2027-01-08", spotsLeft: 24, requested: ["Cue Crew"] } });
  assert.deepEqual(await s.server.setStatus(s.id, s.key, request?.id ?? "", "declined"), { ok: true, value: null }, "a void answer is ok with null");
  assert.deepEqual(
    s.db.calls.map((c) => [c.fn, Object.keys(c.args).sort().join(",")]),
    [
      ["load_team_requests", "p_id,p_key"],
      ["set_team_signup", "p_id,p_key,p_open"],
      ["set_team_request_status", "p_id,p_key,p_request_id,p_status"],
    ],
  );
  for (const c of s.db.calls) {
    assert.equal(c.args.p_key, s.key);
    assert.equal(c.url.includes(s.key), false);
    assert.equal(JSON.stringify(c.headers).includes(s.key), false);
  }
});

test("B0: a wrong key answers not-director with the web's words", async () => {
  const s = setup();
  assert.deepEqual(await s.server.requests(s.id, directorKey()), { ok: false, kind: "not-director", message: TEAM_WRONG_KEY });
  assert.deepEqual(await s.server.setOpen(s.id, directorKey(), true), { ok: false, kind: "not-director", message: TEAM_WRONG_KEY });
});

test("B0: a request id that isn't a database id is refused unsent; an unknown one gets the same words", async () => {
  const s = setup();
  assert.deepEqual(await s.server.setStatus(s.id, s.key, "drop table", "added"), { ok: false, kind: "refused", message: NO_SUCH_REQUEST });
  assert.equal(s.db.calls.length, 0);
  assert.deepEqual(await s.server.setStatus(s.id, s.key, "8d000000-0000-4000-8000-999999999999", "added"), { ok: false, kind: "refused", message: NO_SUCH_REQUEST });
});

test("B0: no database script, no connection, a stalled call and no database in the build", async () => {
  const s = setup();
  s.db.state.mode = "no-script";
  assert.deepEqual(await s.server.info(s.id), { ok: false, kind: "not-set-up", message: TEAM_NOT_SET_UP });
  s.db.state.mode = "down";
  assert.deepEqual(await s.server.requests(s.id, s.key), { ok: false, kind: "unreachable", message: TEAM_UNREACHABLE });
  s.db.state.mode = "stall";
  const quick = createTeamSignupServer({ config: CONFIG, request: s.db.request, timeoutMs: 30 });
  const began = Date.now();
  assert.deepEqual(await quick.info(s.id), { ok: false, kind: "unreachable", message: TEAM_UNREACHABLE });
  assert.ok(Date.now() - began < 1000, "gives up after its time limit");
  const before = s.db.calls.length;
  const none = createTeamSignupServer({ config: null, request: s.db.request });
  assert.deepEqual(await none.info(s.id), { ok: false, kind: "not-connected", message: TEAM_NOT_CONNECTED });
  assert.deepEqual(await none.register(s.id, captain("Cue Crew", [["Gus", 4]])), { ok: false, kind: "not-connected", message: TEAM_NOT_CONNECTED });
  assert.equal(s.db.calls.length, before, "nothing sent without a database");
});
