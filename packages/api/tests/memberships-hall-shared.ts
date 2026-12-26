// Shared by memberships-followups.test.ts (PGlite) and
// memberships-followups-postgres.test.ts (real Postgres 16): a director puts
// their own event at a hall (decision 0050, migration 0243). The director asks
// from the event with its director key; the hall's owner or manager is put
// there at once, anyone else waits for the hall's owner or managers to accept
// or turn it down. Not a test file by itself.

import assert from "node:assert/strict";
import { handleMemberships } from "../src/server/index.ts";
import { DAY, harness, OTHER, SHY, U_ANN, U_BOB, U_MANAGER, U_OTHER_OWNER, U_OWNER, U_STAFF, type MembershipsDeps } from "./memberships-shared.ts";
import { annIsMember, EVENT, EVENT_KEY, OTHER_EVENT, OTHER_KEY } from "./memberships-followups-shared.ts";

const HOUR = 60 * 60 * 1000;

/** Every key in a reply, at any depth, with every value, for the privacy checks. */
function everything(x: unknown, out: string[] = []): string[] {
  if (Array.isArray(x)) x.forEach((v) => everything(v, out));
  else if (x && typeof x === "object")
    for (const [k, v] of Object.entries(x)) {
      out.push(k);
      everything(v, out);
    }
  else out.push(String(x));
  return out;
}

/** Nothing about any account (ids, names) and no director key is in what came back. */
function tellsNobody(what: string, body: unknown) {
  const all = everything(body).join(" ");
  for (const secret of [U_ANN, U_BOB, U_OWNER, U_MANAGER, U_STAFF, U_OTHER_OWNER, "Ann Lee", "Bob Ray", "Olive", "Max Manager", "Sam Staff", "Oscar", EVENT_KEY, OTHER_KEY]) {
    assert.ok(!all.includes(secret), `${what} carries ${secret}`);
  }
}

/**
 * The whole journey once. `auditActions` (when given) reads the audit log's
 * event.hall_* actions in order, so the PGlite run checks every step wrote one.
 */
export async function hallJourney(deps: MembershipsDeps, clock: { now: number }, auditActions?: () => Promise<string[]>) {
  const lines: Record<string, unknown>[] = [];
  const logged = { ...deps, log: (l: Record<string, unknown>) => lines.push(l) };
  const { call } = harness(handleMemberships as never, logged, clock);
  await annIsMember(deps, clock);
  const ask = (as: string | undefined, event: string, venueId: unknown, directorKey: unknown) =>
    call("POST", `/events/${event}/hall-request`, { as, body: { venueId, directorKey } });
  const state = (event: string, key: string, as?: string) => call("POST", `/events/${event}/hall`, { as, body: { directorKey: key } });

  // Asking needs a sign-in, the right body, a real event, its key and a real hall.
  assert.equal((await ask(undefined, EVENT, SHY, EVENT_KEY)).status, 401);
  assert.equal((await call("POST", `/events/${EVENT}/hall-request`, { as: U_BOB, body: { venueId: SHY } })).status, 400);
  assert.equal((await call("POST", `/events/${EVENT}/hall-request`, { as: U_BOB, body: { directorKey: EVENT_KEY } })).status, 400);
  assert.equal((await ask(U_BOB, EVENT, "nope", EVENT_KEY)).status, 400);
  assert.equal((await call("POST", `/events/${EVENT}/hall-request`, { as: U_BOB, body: { venueId: SHY, directorKey: EVENT_KEY, note: "hi" } })).status, 400);
  assert.equal((await ask(U_BOB, EVENT, SHY, "short")).status, 400);
  assert.equal((await ask(U_BOB, "nosuch99", SHY, EVENT_KEY)).status, 404);
  const wrong = await ask(U_BOB, EVENT, SHY, OTHER_KEY);
  assert.equal(wrong.status, 403);
  assert.equal(wrong.body.error?.fields?.[0]?.path, "directorKey");
  assert.equal((await ask(U_BOB, EVENT, "20000000-0000-4000-8000-0000000000ff", EVENT_KEY)).status, 404);
  // The director's view needs the key (no sign-in), and says nothing yet.
  assert.equal((await state(EVENT, OTHER_KEY)).status, 403);
  assert.equal((await call("POST", `/events/${EVENT}/hall`, { body: {} })).status, 400);
  assert.deepEqual((await state(EVENT, EVENT_KEY)).body.data, { venue: null, request: null });

  // Bob directs Friday 9-ball and runs no hall: his request waits. Ann's member price doesn't change yet.
  const waiting = await ask(U_BOB, EVENT, SHY, EVENT_KEY);
  assert.equal(waiting.status, 200, JSON.stringify(waiting.body));
  assert.deepEqual(waiting.body.data, { status: "waiting", eventId: EVENT, venueId: SHY, venueName: "Shy Lounge" });
  assert.equal((await call("GET", `/events/${EVENT}/price?entry=3000`, { as: U_ANN })).body.data.cents, 3000);
  const seen = await state(EVENT, EVENT_KEY);
  assert.equal(seen.body.data.venue, null);
  assert.equal(seen.body.data.request.status, "waiting");
  assert.equal(seen.body.data.request.venueName, "Shy Lounge");
  assert.equal(seen.body.data.request.answeredAt, null);
  tellsNobody("the director's view", seen.body);

  // The hall's owner and manager see it; its plain staff, a member and another hall's owner don't.
  for (const who of [U_STAFF, U_ANN, U_OTHER_OWNER]) assert.equal((await call("GET", `/venues/${SHY}/hall-requests`, { as: who })).status, 403, who);
  assert.equal((await call("GET", `/venues/${SHY}/hall-requests`)).status, 401);
  const list = await call("GET", `/venues/${SHY}/hall-requests`, { as: U_MANAGER });
  assert.equal(list.status, 200, JSON.stringify(list.body));
  assert.deepEqual(list.body.data.requests.map((r: Record<string, unknown>) => Object.keys(r).sort()), [["askedAt", "date", "eventId", "name"]]);
  assert.deepEqual(list.body.data.requests[0], { eventId: EVENT, name: "Friday 9-ball", date: "2027-02-06", askedAt: clock.now });
  tellsNobody("the hall's list", list.body);
  assert.deepEqual((await call("GET", `/venues/${OTHER}/hall-requests`, { as: U_OTHER_OWNER })).body.data.requests, []);

  // Only its owner or manager answers; another hall's owner can't answer for it.
  for (const who of [U_STAFF, U_BOB, U_OTHER_OWNER]) assert.equal((await call("POST", `/venues/${SHY}/hall-requests/${EVENT}/accept`, { as: who })).status, 403, who);
  assert.equal((await call("POST", `/venues/${OTHER}/hall-requests/${EVENT}/accept`, { as: U_OTHER_OWNER })).status, 404);
  assert.equal((await call("POST", `/venues/${SHY}/hall-requests/BAD/accept`, { as: U_OWNER })).status, 404);

  // Turned down: the director sees it; the same hall can't be asked again for a day.
  clock.now += HOUR;
  const no = await call("POST", `/venues/${SHY}/hall-requests/${EVENT}/refuse`, { as: U_MANAGER });
  assert.equal(no.status, 200, JSON.stringify(no.body));
  assert.deepEqual(no.body.data, { status: "refused", eventId: EVENT, venueId: SHY });
  assert.equal((await call("POST", `/venues/${SHY}/hall-requests/${EVENT}/accept`, { as: U_OWNER })).status, 404);
  const refusedView = (await state(EVENT, EVENT_KEY)).body.data;
  assert.equal(refusedView.request.status, "refused");
  assert.equal(refusedView.request.answeredAt, clock.now);
  const again = await ask(U_BOB, EVENT, SHY, EVENT_KEY);
  assert.equal(again.status, 409);
  assert.equal(again.body.error?.fields?.[0]?.path, "refused-recently");

  // A day on, asked again and accepted: Ann gets her member price; it is on the hall's events list.
  clock.now += DAY;
  assert.equal((await ask(U_BOB, EVENT, SHY, EVENT_KEY)).body.data.status, "waiting");
  const yes = await call("POST", `/venues/${SHY}/hall-requests/${EVENT}/accept`, { as: U_OWNER });
  assert.equal(yes.status, 200, JSON.stringify(yes.body));
  assert.deepEqual(yes.body.data, { status: "accepted", eventId: EVENT, venueId: SHY });
  assert.equal((await call("GET", `/events/${EVENT}/price?entry=3000`, { as: U_ANN })).body.data.cents, 2400);
  assert.deepEqual((await call("GET", `/venues/${SHY}/events`, { as: U_STAFF })).body.data.events.map((e: { eventId: string }) => e.eventId), [EVENT]);
  assert.deepEqual((await state(EVENT, EVENT_KEY)).body.data, { venue: { venueId: SHY, venueName: "Shy Lounge" }, request: null });
  assert.equal((await ask(U_BOB, EVENT, SHY, EVENT_KEY)).body.data.status, "already");

  // The director takes it off with the key (Bob, signed in, no role at the hall).
  const off = await call("PUT", `/events/${EVENT}/venue`, { as: U_BOB, body: { venueId: null, directorKey: EVENT_KEY } });
  assert.equal(off.status, 200, JSON.stringify(off.body));
  assert.deepEqual((await state(EVENT, EVENT_KEY)).body.data, { venue: null, request: null });
  assert.equal((await call("GET", `/events/${EVENT}/price?entry=3000`, { as: U_ANN })).body.data.cents, 3000);

  // The manager of Shy Lounge directs it too: put there at once.
  const linked = await ask(U_MANAGER, EVENT, SHY, EVENT_KEY);
  assert.deepEqual(linked.body.data, { status: "linked", eventId: EVENT, venueId: SHY, venueName: "Shy Lounge" });
  assert.equal((await call("GET", `/events/${EVENT}/price?entry=3000`, { as: U_ANN })).body.data.cents, 2400);

  // Bob asks Other Hall for Sunday 8-ball, then takes the request back.
  assert.equal((await ask(U_BOB, OTHER_EVENT, OTHER, OTHER_KEY)).body.data.status, "waiting");
  assert.equal((await call("DELETE", `/events/${OTHER_EVENT}/hall-request`, { body: { directorKey: OTHER_KEY } })).status, 401);
  assert.equal((await call("DELETE", `/events/${OTHER_EVENT}/hall-request`, { as: U_BOB, body: { directorKey: EVENT_KEY } })).status, 403);
  assert.deepEqual((await call("DELETE", `/events/${OTHER_EVENT}/hall-request`, { as: U_BOB, body: { directorKey: OTHER_KEY } })).body.data, { status: "withdrawn" });
  assert.deepEqual((await call("DELETE", `/events/${OTHER_EVENT}/hall-request`, { as: U_BOB, body: { directorKey: OTHER_KEY } })).body.data, { status: "none" });
  assert.deepEqual((await call("GET", `/venues/${OTHER}/hall-requests`, { as: U_OTHER_OWNER })).body.data.requests, []);
  assert.equal((await call("POST", `/venues/${OTHER}/hall-requests/${OTHER_EVENT}/accept`, { as: U_OTHER_OWNER })).status, 404);

  // The request log keeps route patterns only: no ids, keys or tokens.
  const log = JSON.stringify(lines);
  for (const secret of [EVENT, OTHER_EVENT, SHY, OTHER, EVENT_KEY, OTHER_KEY, U_BOB, U_OWNER]) assert.ok(!log.includes(secret), `the log carries ${secret}`);

  if (auditActions) {
    assert.deepEqual(await auditActions(), [
      "event.hall_asked",
      "event.hall_refused",
      "event.hall_asked",
      "event.hall_accepted",
      "event.hall_unlinked",
      "event.hall_linked",
      "event.hall_asked",
      "event.hall_ask_withdrawn",
    ]);
  }
}

/** One account sends at most 10 hall requests an hour (wrong keys counted too); the next hour it may again. */
export async function hallAskLimit(deps: MembershipsDeps, clock: { now: number }) {
  const { call } = harness(handleMemberships as never, deps, clock);
  clock.now = Math.ceil(clock.now / HOUR) * HOUR + 1000;
  for (let i = 0; i < 10; i++) {
    const r = await call("POST", `/events/${EVENT}/hall-request`, { as: U_BOB, body: { venueId: i % 2 ? SHY : OTHER, directorKey: i === 3 ? OTHER_KEY : EVENT_KEY } });
    assert.ok([200, 403].includes(r.status), `${i}: ${r.status}`);
  }
  const over = await call("POST", `/events/${EVENT}/hall-request`, { as: U_BOB, body: { venueId: SHY, directorKey: EVENT_KEY } });
  assert.equal(over.status, 429);
  assert.match(over.body.error?.message ?? "", /Too many hall requests/);
  // Another account isn't held up.
  assert.equal((await call("POST", `/events/${OTHER_EVENT}/hall-request`, { as: U_ANN, body: { venueId: SHY, directorKey: OTHER_KEY } })).status, 200);
  clock.now += HOUR;
  assert.equal((await call("POST", `/events/${EVENT}/hall-request`, { as: U_BOB, body: { venueId: SHY, directorKey: EVENT_KEY } })).status, 200);
}
