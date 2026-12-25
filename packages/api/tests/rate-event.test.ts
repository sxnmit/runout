// "Rate these matches" on the director's finish screen (src/rate-event.ts): one explicit tap and
// a confirm, sent through the rankings desk's own route with all its rules; nothing rates by
// itself. Fakes for the steps, then end to end on PGlite through the real rankings client and
// route. Builder-written.

import test from "node:test";
import assert from "node:assert/strict";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { addPlayer, cancelTournament, createTournament, reportWinner, start, type Tournament } from "@runout/domain/engine";
import { createTeamEvent } from "@runout/domain/teams";
import { EVENT_REFUSALS, eventResults, type GameType } from "@runout/domain/rating";
import { pgliteRankingsStore, pgliteStore } from "@runout/db/local";
import { handle, handleRankings, type RankingsDeps } from "../src/server/index.ts";
import { rankingsTestPg } from "../src/testing.ts";
import { sendResultsOnServer } from "../src/rankings-client.ts";
import {
  START,
  WORDS,
  createRateMatches,
  rateCount,
  rateMarkName,
  rateView,
  readMark,
  type RateCalls,
  type RateKv,
  type RateOutcome,
  type RateState,
  type StaffVenue,
} from "../src/rate-event.ts";

let n = 11;
const rng = () => ((n = (n * 1664525 + 1013904223) % 4294967296) / 4294967296);

function playedEvent(): Tournament {
  let t = createTournament({ name: "Thursday 9-Ball Lives", entryFee: 20, houseFee: 0 }, rng);
  for (const name of ["Ann", "Bob", "Cal", "Dee"]) t = addPlayer(t, { name, rating: null, paid: true }, rng);
  t = start(t, rng);
  for (let guard = 0; t.status !== "done" && guard < 200; guard++) {
    const open = t.matches.find((m) => m.winner === null);
    if (!open) break;
    t = reportWinner(t, open.id, open.a, rng);
  }
  return t;
}

const SHY: StaffVenue = { venueId: "20000000-0000-4000-8000-000000000001", name: "Shy Lounge" };
const OTHER: StaffVenue = { venueId: "20000000-0000-4000-8000-000000000002", name: "Other Hall" };
const KEY = "r".repeat(24);

type Sent = { eventId: string; body: { directorKey: string; venueId: string; gameType: GameType } };

function fakes(opts: { venues?: RateOutcome<{ venues: StaffVenue[] }>; reply?: RateOutcome<{ recorded: number; skipped: number }>; stored?: string | null; hold?: boolean } = {}) {
  const sent: Sent[] = [];
  const kept = new Map<string, string>();
  if (opts.stored !== undefined && opts.stored !== null) kept.set(rateMarkName("evt"), opts.stored);
  let release: () => void = () => {};
  const calls: RateCalls = {
    venues: async () => opts.venues ?? { ok: true, data: { venues: [SHY] } },
    send: async (eventId, body) => {
      sent.push({ eventId, body });
      if (opts.hold) await new Promise<void>((r) => (release = r));
      return opts.reply ?? { ok: true, data: { recorded: 3, skipped: 0 } };
    },
  };
  const kv: RateKv = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v) };
  return { calls, kv, sent, kept, release: () => release() };
}

function open(t: Tournament, f: ReturnType<typeof fakes>) {
  const states: RateState[] = [];
  const c = createRateMatches({ calls: f.calls, kv: f.kv, eventId: "evt", directorKey: KEY, event: () => t, now: () => 1_700_000_000_000 }, (s) => states.push(s));
  return { c, states, view: () => rateView(t, c.state()) };
}

test("the count is the server's own rule: eventResults' matches for a finished event", () => {
  const t = playedEvent();
  const found = eventResults(t);
  assert.ok(found.ok);
  assert.deepEqual(rateCount(t), { ok: true, count: found.results.length });
  assert.match(rateView(t, START).countLine ?? "", new RegExp(`^${found.results.length} matches can count toward player ratings\\. Nothing is rated until you send it\\.$`));
});

test("an event that can't be rated says why, in the rankings' own words, and offers no button", async () => {
  let running = createTournament({ name: "Fri", entryFee: 10, houseFee: 0 }, rng);
  for (const name of ["Ann", "Bob", "Cal"]) running = addPlayer(running, { name, rating: null, paid: true }, rng);
  running = start(running, rng);
  const cases: [Tournament, string][] = [
    [running, EVENT_REFUSALS.notFinished],
    [cancelTournament(running, "rain"), EVENT_REFUSALS.cancelled],
    [createTeamEvent({ name: "Teams" }, rng) as unknown as Tournament, EVENT_REFUSALS.team],
  ];
  for (const [t, reason] of cases) {
    const f = fakes();
    const { c, view } = open(t, f);
    await c.start();
    c.pickGame("9-ball");
    assert.equal(view().problem, reason);
    assert.equal(view().countLine, null);
    assert.equal(view().canAsk, false);
    c.ask();
    await c.confirm();
    assert.equal(f.sent.length, 0, reason);
  }
});

test("no game type: the button waits and says to pick the game; nothing is assumed", async () => {
  const t = playedEvent();
  const f = fakes();
  const { c, view } = open(t, f);
  await c.start();
  assert.equal(c.state().venueId, SHY.venueId, "one hall is picked for you");
  assert.equal(c.state().gameType, null);
  assert.equal(view().problem, WORDS.pickGame);
  c.ask();
  assert.equal(c.state().step, "idle");
  c.pickGame("9-ball");
  assert.equal(view().problem, null);
  assert.equal(view().canAsk, true);
});

test("signed out, accounts off, staff of no hall, or a failed read: each says why in plain words", async () => {
  const t = playedEvent();
  const cases: [RateOutcome<{ venues: StaffVenue[] }>, string][] = [
    [{ ok: false, code: "not-signed-in", message: "", status: 0 }, WORDS.signedOut],
    [{ ok: false, code: "use-legacy", message: "", status: 503 }, WORDS.off],
    [{ ok: false, code: "no-server", message: "", status: 0 }, WORDS.off],
    [{ ok: true, data: { venues: [] } }, WORDS.noVenue],
    [{ ok: false, code: "offline", message: "Couldn't reach Runout.", status: 0 }, "Couldn't reach Runout."],
  ];
  for (const [venues, words] of cases) {
    const { c, view } = open(t, fakes({ venues }));
    assert.equal(view().problem, WORDS.checking);
    await c.start();
    c.pickGame("8-ball");
    assert.equal(view().problem, words);
    assert.equal(view().canAsk, false);
  }
});

test("several halls: the director picks one; a hall that isn't theirs can't be picked", async () => {
  const t = playedEvent();
  const { c, view } = open(t, fakes({ venues: { ok: true, data: { venues: [SHY, OTHER] } } }));
  await c.start();
  c.pickGame("9-ball");
  assert.equal(view().pickVenue, true);
  assert.equal(view().problem, WORDS.pickVenue);
  c.pickVenue("20000000-0000-4000-8000-0000000000ff");
  assert.equal(c.state().venueId, null);
  c.pickVenue(OTHER.venueId);
  assert.equal(view().problem, null);
});

test("the tap only opens the confirm, which says ratings will change; one confirm sends once with the desk's body", async () => {
  const t = playedEvent();
  const f = fakes({ hold: true });
  const { c, view } = open(t, f);
  await c.start();
  c.pickGame("9-ball");
  c.ask();
  c.ask();
  assert.equal(f.sent.length, 0, "the first button never sends");
  assert.equal(view().confirming, true);
  const count = rateCount(t);
  assert.ok(count.ok);
  assert.equal(
    view().confirmLine,
    `Rate ${count.count} matches as 9-ball at Shy Lounge? Ratings will change for everyone who played in them. If these were rated before, from this or another device, sending updates them to 9-ball; nothing counts twice.`,
  );
  const first = c.confirm();
  const second = c.confirm();
  assert.equal(view().sending, true);
  assert.equal(view().canAsk, false);
  f.release();
  await Promise.all([first, second]);
  await c.confirm();
  assert.deepEqual(f.sent, [{ eventId: "evt", body: { directorKey: KEY, venueId: SHY.venueId, gameType: "9-ball" } }]);
  assert.equal(view().resultLine, "Rated: 3 matches sent to the rankings.");
  assert.equal(view().resultOk, true);
});

test("Not now closes the confirm and sends nothing", async () => {
  const t = playedEvent();
  const f = fakes();
  const { c } = open(t, f);
  await c.start();
  c.pickGame("9-ball");
  c.ask();
  c.back();
  await c.confirm();
  assert.equal(f.sent.length, 0);
  assert.equal(c.state().step, "idle");
});

test("after a send the device remembers it: reopening says Already rated, and rating again goes through the same confirm", async () => {
  const t = playedEvent();
  const f = fakes({ reply: { ok: true, data: { recorded: 3, skipped: 1 } } });
  const first = open(t, f);
  await first.c.start();
  first.c.pickGame("10-ball");
  first.c.ask();
  await first.c.confirm();
  assert.equal(first.view().resultLine, "Rated: 3 matches sent to the rankings, 1 match left out (a player with no sign-up record).");
  const stored = readMark(f.kept.get(rateMarkName("evt")) ?? null);
  assert.deepEqual(stored, { at: 1_700_000_000_000, recorded: 3, skipped: 1, venueId: SHY.venueId, venueName: "Shy Lounge", gameType: "10-ball" });
  assert.equal(JSON.stringify(stored).includes(KEY), false, "the director key is never kept with the mark");

  const again = open(t, f);
  await again.c.start();
  assert.equal(again.view().alreadyLine, "Already rated: 3 matches as 10-ball at Shy Lounge, 1 match left out (a player with no sign-up record). Rate them again only if you changed a result.");
  assert.equal(again.view().button, WORDS.again);
  assert.equal(again.c.state().gameType, "10-ball", "the earlier game is picked again");
  again.c.ask();
  assert.match(again.view().confirmLine ?? "", /Sending again updates the earlier send; nothing counts twice\.$/);
  await again.c.confirm();
  assert.equal(f.sent.length, 2);
});

test("rated before under another game: the confirm says they were, and which game sending moves them to", async () => {
  const t = playedEvent();
  const f = fakes({ stored: JSON.stringify({ at: 1, recorded: 3, skipped: 0, venueId: SHY.venueId, venueName: "Shy Lounge", gameType: "9-ball" }) });
  const { c, view } = open(t, f);
  await c.start();
  assert.equal(c.state().gameType, "9-ball");
  c.pickGame("10-ball");
  c.ask();
  const count = rateCount(t);
  assert.ok(count.ok);
  assert.equal(
    view().confirmLine,
    `Rate ${count.count} matches as 10-ball at Shy Lounge? Ratings will change for everyone who played in them. These were rated as 9-ball before. Sending updates them to 10-ball; nothing counts twice.`,
  );
  await c.confirm();
  assert.deepEqual(
    f.sent.map((x) => x.body.gameType),
    ["10-ball"],
  );
  // The note now says the new game, so the next confirm in the same game says only "again".
  const again = open(t, f);
  await again.c.start();
  again.c.ask();
  assert.match(again.view().confirmLine ?? "", /as 10-ball at Shy Lounge\? .* Sending again updates the earlier send; nothing counts twice\.$/);
  assert.doesNotMatch(again.view().confirmLine ?? "", /rated as 9-ball before/);
});

test("a device with no note still says a send updates any earlier one, naming the game", async () => {
  const t = playedEvent();
  const f = fakes();
  const { c, view } = open(t, f);
  await c.start();
  c.pickGame("8-ball");
  c.ask();
  assert.match(view().confirmLine ?? "", / If these were rated before, from this or another device, sending updates them to 8-ball; nothing counts twice\.$/);
});

test("the confirm reads the event again: one undone between the ask and the confirm sends nothing", async () => {
  let t = playedEvent();
  const f = fakes();
  const c = createRateMatches({ calls: f.calls, kv: f.kv, eventId: "evt", directorKey: KEY, event: () => t, now: () => 1 }, () => {});
  await c.start();
  c.pickGame("9-ball");
  c.ask();
  assert.equal(c.state().step, "confirm");
  // The director takes the finish back (Undo) while the confirm is open.
  t = { ...t, status: "running" } as Tournament;
  await c.confirm();
  assert.equal(f.sent.length, 0, "an event that is no longer finished is not sent");
  assert.equal(c.state().step, "idle");
  assert.equal(f.kept.size, 0);
  assert.equal(rateView(t, c.state()).problem, EVENT_REFUSALS.notFinished);
});

test("a broken or foreign stored mark reads as never rated", () => {
  for (const text of [null, "", "{", "null", JSON.stringify({ at: 1, recorded: -1, skipped: 0, venueId: "v", venueName: "x", gameType: "9-ball" }), JSON.stringify({ at: 1, recorded: 1, skipped: 0, venueId: "v", venueName: "x", gameType: "darts" })]) {
    assert.equal(readMark(text), null, String(text));
  }
});

test("a refusal shows the server's words and leaves the button for another try; a lost sign-in says sign in", async () => {
  const t = playedEvent();
  const refused = fakes({ reply: { ok: false, code: "refused", message: "This event's results were already sent to another venue's rankings.", status: 422 } });
  const a = open(t, refused);
  await a.c.start();
  a.c.pickGame("9-ball");
  a.c.ask();
  await a.c.confirm();
  assert.equal(a.view().resultLine, "This event's results were already sent to another venue's rankings.");
  assert.equal(a.view().resultOk, false);
  assert.equal(a.view().canAsk, true);
  assert.equal(refused.kept.size, 0, "nothing remembered when nothing was rated");

  const out = fakes({ reply: { ok: false, code: "not-signed-in", message: "Sign in first.", status: 401 } });
  const b = open(t, out);
  await b.c.start();
  b.c.pickGame("9-ball");
  b.c.ask();
  await b.c.confirm();
  assert.equal(b.view().problem, WORDS.signedOut);
});

test("a screen closed mid-send still remembers the send, and shows nothing after it closed", async () => {
  const t = playedEvent();
  const f = fakes({ hold: true });
  const { c, states } = open(t, f);
  await c.start();
  c.pickGame("9-ball");
  c.ask();
  const going = c.confirm();
  c.stop();
  const before = states.length;
  f.release();
  await going;
  assert.equal(states.length, before);
  assert.ok(readMark(f.kept.get(rateMarkName("evt")) ?? null));
});

// ---------------------------------------------------------------------------
// End to end: the controller's send is the rankings desk's sendResultsOnServer, into the real route
// ---------------------------------------------------------------------------

const LIMITS_SECRET = "test-only limits secret, 32 chars or more";
const ISSUER = "https://abcdefghijklmnop.supabase.co/auth/v1";
const STAFF = "00000000-0000-4000-8000-0000000000d3";
const NOW = Date.parse("2026-12-17T03:00:00Z");

test("end to end: one confirm rates the event through the desk's route, the count matches what's recorded, and rating again counts nothing twice", async () => {
  const pair = await generateKeyPair("ES256", { extractable: true });
  const jwks = createLocalJWKSet({ keys: [{ ...(await exportJWK(pair.publicKey)), kid: "k", alg: "ES256", use: "sig" }] });
  const iat = Math.floor(NOW / 1000);
  const staffToken = await new SignJWT({ role: "authenticated", aud: "authenticated", iss: ISSUER, sub: STAFF, iat, exp: iat + 3600 })
    .setProtectedHeader({ alg: "ES256", kid: "k", typ: "JWT" })
    .sign(pair.privateKey);
  const pg = await rankingsTestPg({ players: [], venues: [{ id: SHY.venueId, name: SHY.name, staff: [{ userId: STAFF, role: "staff" }] }], matches: [] });
  const t = playedEvent();
  const saved = await handle(
    new Request(`http://localhost/api/v1/events/${t.id}`, {
      method: "PUT",
      headers: { authorization: `Bearer ${KEY}`, "content-type": "application/json" },
      body: JSON.stringify({ event: t, baseRev: 0 }),
    }),
    { store: pgliteStore(pg), limits: { secret: LIMITS_SECRET }, now: () => NOW },
  );
  assert.equal(saved.status, 200);
  const deps: RankingsDeps = { store: pgliteRankingsStore(pg), limits: { secret: LIMITS_SECRET }, auth: { issuer: ISSUER, jwks, secret: null }, now: () => NOW };
  const paths: string[] = [];
  const fetchToRoute = (async (url: string, init: RequestInit) => {
    paths.push(`${init.method} ${url}`);
    return handleRankings(new Request(`http://localhost${url}`, init), deps);
  }) as unknown as typeof fetch;
  const calls: RateCalls = {
    venues: async () => ({ ok: true, data: { venues: [SHY] } }),
    send: (eventId, body) => sendResultsOnServer(eventId, body, { token: staffToken, fetch: fetchToRoute }),
  };
  const kept = new Map<string, string>();
  const kv: RateKv = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v) };
  const c = createRateMatches({ calls, kv, eventId: t.id, directorKey: KEY, event: () => t }, () => {});
  await c.start();
  c.pickGame("9-ball");
  c.ask();
  await Promise.all([c.confirm(), c.confirm()]);
  assert.deepEqual(paths, [`POST /api/v1/rankings/events/${t.id}/results`]);
  const count = rateCount(t);
  assert.ok(count.ok);
  assert.equal(rateView(t, c.state()).resultLine, `Rated: ${count.count} matches sent to the rankings.`);
  const rows = async () => (await pg.query<{ n: number }>("select count(*)::int as n from public.rated_matches where event_id = $1", [t.id])).rows[0].n;
  assert.equal(await rows(), count.count);

  c.ask();
  await c.confirm();
  assert.equal(paths.length, 2);
  assert.equal(await rows(), count.count, "a second send only updates");
});
