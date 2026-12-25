// Device keys (migration 0232, docs/decisions/0041-get-my-events-back.md) on the keyed
// routes the access tests don't reach: changing a sign-up's status or details, correcting a
// team request's details, putting an event at a venue
// (memberships) and sending results to a venue's rankings. Each gets a real device key the way
// "Get my events back" does (the store's own claim and recover, on PGlite built from the real
// migrations), then uses it where the event's own key works. A route that compares the plain
// hash of a device key fails here.

import test from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { addPlayer, createTournament, reportWinner, start, type Tournament } from "@runout/domain/engine";
import { isDeviceKey } from "@runout/domain/access";
import { freshDatabase, membershipsSeedSql, pgliteMembershipsStore, pgliteRankingsStore, pgliteStore } from "@runout/db/local";
import { handle, handleMemberships, handleRankings, type RankingsDeps } from "../src/server/index.ts";
import { newDeviceKey } from "../src/server/device-keys.ts";
import { hashKey } from "../src/server/save-event.ts";
import { asDb, rankingsTestPg } from "../src/testing.ts";
import { createTeamEvent } from "@runout/domain/teams";
import type { TeamSignupInput } from "@runout/domain/team-signup";
import { loadTeamRequests, registerTeam, saveEvent, setTeamSignup, type Result } from "../src/index.ts";
import { harness, ISSUER, JWKS, SHY, START, token, U_OWNER } from "./memberships-shared.ts";
import { depsFor, EVENT, EVENT_KEY, followupSeed, OTHER_EVENT, OTHER_KEY } from "./memberships-followups-shared.ts";

const LIMITS = { secret: "test-only limits secret, 32 chars or more" };

/** Links `eventId` to `user` with its own key and gets one device key for it, as a new phone would. */
async function deviceKeyFor(pg: PGlite, user: string, eventId: string, ownKey: string): Promise<string> {
  const store = pgliteStore(pg);
  assert.equal(await store.access!.claim(user, "event", eventId, hashKey(ownKey as never)), "claimed");
  const key = newDeviceKey();
  const r = await store.access!.recover(user, null, "phone", [hashKey(key)]);
  assert.equal(r.status, "ok", JSON.stringify(r));
  assert.ok(isDeviceKey(key));
  return key;
}

const account = (pg: PGlite, user: string, name: string) =>
  pg.exec(`insert into auth.users (id) values ('${user}') on conflict do nothing;
    insert into public.accounts (user_id, display_name) values ('${user}', '${name}') on conflict do nothing;`);

test("sign-ups: a device key changes a sign-up's status and corrects its details, only on its own event", async () => {
  const ANN = "00000000-0000-4000-8000-0000000000a1";
  const KEY = "k".repeat(24);
  const pg = await freshDatabase();
  await account(pg, ANN, "Ann");
  await pg.exec("set role anon");
  for (const [id, key] of [["regs0001", KEY], ["regs0002", "o".repeat(24)]]) {
    const pub = { id, name: "Thursday 9-Ball", date: "2026-12-17", entryFee: 30, status: "setup", updatedAt: 1 };
    await pg.query("select public.save_tournament($1, $2, $3, $4, 0)", [id, key, JSON.stringify(pub), JSON.stringify(pub)]);
    await pg.query("select public.set_signup($1, $2, true, 8)", [id, key]);
    await pg.query("select public.register_player($1, 'Bo', '4165550199', 'bo@example.com', 640, 5, '12410')", [id]);
  }
  await pg.exec("reset role");
  const regOf = async (id: string) => (await pg.query<{ id: string }>("select id from public.registrations where event_id = $1", [id])).rows[0].id;
  const statusOf = async (id: string) => (await pg.query<{ status: string }>("select status from public.registrations where event_id = $1", [id])).rows[0].status;
  const device = await deviceKeyFor(pg, ANN, "regs0001", KEY);
  const deps = { store: pgliteStore(pg), limits: LIMITS, now: () => START };
  const patch = (id: string, reg: string, status: string) =>
    handle(new Request(`https://runout.test/api/v1/events/${id}/signups/${reg}`, { method: "PATCH", headers: { authorization: `Bearer ${device}`, "content-type": "application/json", "x-real-ip": "198.51.100.9" }, body: JSON.stringify({ status }) }), deps);

  const confirmed = await patch("regs0001", await regOf("regs0001"), "withdrawn");
  assert.equal(confirmed.status, 200, await confirmed.clone().text());
  assert.equal(await statusOf("regs0001"), "withdrawn");
  const other = await patch("regs0002", await regOf("regs0002"), "withdrawn");
  assert.equal(other.status, 403, "not another event's sign-up");
  assert.notEqual(await statusOf("regs0002"), "withdrawn");

  // PR 391's correction route takes the same device key.
  const fix = (id: string, reg: string) =>
    handle(new Request(`https://runout.test/api/v1/events/${id}/signups/${reg}/details`, { method: "PUT", headers: { authorization: `Bearer ${device}`, "content-type": "application/json", "x-real-ip": "198.51.100.9" }, body: JSON.stringify({ name: "Bo Diaz", phone: "4165550199", email: "bo@example.com" }) }), deps);
  const fixed = await fix("regs0001", await regOf("regs0001"));
  assert.equal(fixed.status, 200, await fixed.clone().text());
  assert.equal((await pg.query<{ name: string }>("select name from public.registrations where event_id = 'regs0001'")).rows[0].name, "Bo Diaz");
  assert.equal((await fix("regs0002", await regOf("regs0002"))).status, 403, "not another event's sign-up");
});

test("team requests: a device key corrects a team request's details (PR 391's route), only on its own event", async () => {
  const ANN = "00000000-0000-4000-8000-0000000000a1";
  const pg = await freshDatabase();
  await account(pg, ANN, "Ann");
  const db = asDb(pg);
  const anon = async <T>(run: () => Promise<T>) => {
    await pg.exec("set role anon");
    try {
      return await run();
    } finally {
      await pg.exec("reset role");
    }
  };
  const ok = <T>(r: Result<T>): T => {
    assert.ok(r.ok, JSON.stringify(r));
    return r.value;
  };
  const team = (teamName: string, captainPhone: string): TeamSignupInput => ({
    teamName, captainName: "Marcus T.", captainPhone, email: "",
    players: [{ name: `${teamName} 1`, sl: 3 }, { name: `${teamName} 2`, sl: 5 }, { name: `${teamName} 3`, sl: 7 }],
  });
  // Two team events, each with its own key and one team request.
  const events = [] as { id: string; key: string; requestId: string }[];
  for (const [key, name, phone] of [["k".repeat(24), "Rail Birds", "416-555-0101"], ["o".repeat(24), "Cue Balls", "416-555-0102"]]) {
    const e = createTeamEvent({ name: "Triple Threat", teamSize: 3, slCap: 16, maxTeams: 8 });
    await anon(async () => {
      ok(await saveEvent(db, { id: e.id, key, event: e, baseRev: 0 }));
      ok(await setTeamSignup(db, { id: e.id, key, open: true }));
      ok(await registerTeam(db, { id: e.id, team: team(name, phone) }));
    });
    const requests = await anon(async () => ok(await loadTeamRequests(db, { id: e.id, key })).requests);
    events.push({ id: e.id, key, requestId: requests[0].id });
  }
  const [mine, other] = events;
  const device = await deviceKeyFor(pg, ANN, mine.id, mine.key);
  const deps = { store: pgliteStore(pg), limits: LIMITS, now: () => START };
  const fix = (eventId: string, requestId: string, teamName: string) =>
    handle(new Request(`https://runout.test/api/v1/events/${eventId}/team-requests/${requestId}/details`, {
      method: "PUT",
      headers: { authorization: `Bearer ${device}`, "content-type": "application/json", "x-real-ip": "198.51.100.9" },
      body: JSON.stringify(team(teamName, "416-555-0101")),
    }), deps);
  const nameOf = async (requestId: string) => (await pg.query<{ team_name: string }>("select team_name from public.team_requests where id = $1", [requestId])).rows[0].team_name;

  const fixed = await fix(mine.id, mine.requestId, "Rail Birds II");
  assert.equal(fixed.status, 200, await fixed.clone().text());
  assert.deepEqual((await fixed.json()).data, { fields: ["teamName", "players"] });
  assert.equal(await nameOf(mine.requestId), "Rail Birds II");
  assert.equal((await fix(other.id, other.requestId, "Hijacked")).status, 403, "not another event's team request");
  assert.equal(await nameOf(other.requestId), "Cue Balls");
  const crossed = await fix(mine.id, other.requestId, "Hijacked");
  assert.equal(crossed.status, 404, "another event's request id under this event's address is not found");
  assert.equal(await nameOf(other.requestId), "Cue Balls");
});

test("memberships: a device key puts the event at a venue and takes it off, never another event", async () => {
  const clock = { now: START };
  const pg = await freshDatabase();
  await pg.exec(membershipsSeedSql(followupSeed()));
  const device = await deviceKeyFor(pg, U_OWNER, EVENT, EVENT_KEY);
  const { call } = harness(handleMemberships as never, depsFor(pgliteMembershipsStore(pg), clock), clock);

  const put = await call("PUT", `/events/${EVENT}/venue`, { as: U_OWNER, body: { venueId: SHY, directorKey: device } });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  assert.equal(put.body.data.venueId, SHY);
  const wrongThing = await call("PUT", `/events/${OTHER_EVENT}/venue`, { as: U_OWNER, body: { venueId: SHY, directorKey: device } });
  assert.equal(wrongThing.status, 403, "a device key stands only for its own event");
  const off = await call("PUT", `/events/${EVENT}/venue`, { as: U_OWNER, body: { venueId: null, directorKey: device } });
  assert.equal(off.status, 200, JSON.stringify(off.body));
  assert.equal(off.body.data.venueId, null);
  void OTHER_KEY;
});

test("rankings: venue staff send a finished event's results with a device key", async () => {
  const STAFF = "00000000-0000-4000-8000-0000000000d3";
  const KEY = "r".repeat(24);
  const pg = await rankingsTestPg({ players: [], venues: [{ id: SHY, name: "Shy Lounge", staff: [{ userId: STAFF, role: "staff" }] }], matches: [] });
  await account(pg, STAFF, "Sam");
  let n = 7;
  const rng = () => ((n = (n * 1664525 + 1013904223) % 4294967296) / 4294967296);
  let t: Tournament = createTournament({ name: "Thursday 9-Ball Lives", entryFee: 20, houseFee: 0 }, rng);
  for (const name of ["Ann", "Bob", "Cal", "Dee"]) t = addPlayer(t, { name, rating: null, paid: true }, rng);
  t = start(t, rng);
  for (let guard = 0; t.status !== "done" && guard < 200; guard++) {
    const open = t.matches.find((m) => m.winner === null);
    if (!open) break;
    t = reportWinner(t, open.id, open.a, rng);
  }
  const saved = await handle(
    new Request(`http://localhost/api/v1/events/${t.id}`, { method: "PUT", headers: { authorization: `Bearer ${KEY}`, "content-type": "application/json" }, body: JSON.stringify({ event: t, baseRev: 0 }) }),
    { store: pgliteStore(pg), limits: LIMITS, now: () => START },
  );
  assert.equal(saved.status, 200, await saved.clone().text());
  const device = await deviceKeyFor(pg, STAFF, t.id, KEY);
  const deps: RankingsDeps = { store: pgliteRankingsStore(pg), limits: LIMITS, auth: { issuer: ISSUER, jwks: JWKS, secret: null }, now: () => START };
  const send = async (directorKey: string) => {
    const res = await handleRankings(
      new Request(`http://localhost/api/v1/rankings/events/${t.id}/results`, {
        method: "POST",
        headers: { authorization: `Bearer ${await token(STAFF, START)}`, "content-type": "application/json" },
        body: JSON.stringify({ directorKey, venueId: SHY, gameType: "9-ball" }),
      }),
      deps,
    );
    return { status: res.status, body: (await res.json()) as { data?: { recorded: number } } };
  };
  const sent = await send(device);
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.equal(sent.body.data?.recorded, t.matches.filter((m) => m.winner !== null).length);
  assert.equal((await send(`rk1_${"A".repeat(43)}`)).status, 403, "a made-up device key is a wrong key");
});
