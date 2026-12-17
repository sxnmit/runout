// Acceptance tests for the rankings routes under /api/v1/rankings (Team C,
// written before the code). Contract: /tmp/team/rankings-contract.md, copied
// into docs/specs/rankings-journeys.md. The handler and the test store are
// looked up at run time, so every test here SKIPS (TODO) until
// handleRankings (src/server/index.ts) and rankingsTestStore (src/testing.ts)
// exist, then turns on by itself.
//
// Tokens are signed here with a test key pair the way Supabase signs them, as
// in venue-access.test.ts. A caller's player is the player whose account id is
// the token's subject.

import test from "node:test";
import assert from "node:assert/strict";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";

type RatedMatch = {
  id: string;
  playedAt: number;
  venueId: string | null;
  gameType: string;
  a: string;
  b: string;
  winner: string;
  scoreA?: number;
  scoreB?: number;
  voided?: boolean;
};
type RankingsSeed = {
  players: { id: string; name: string; accountId?: string | null; public?: boolean }[];
  venues: { id: string; name: string; staff: { userId: string; role: "owner" | "manager" | "staff" }[] }[];
  matches: RatedMatch[];
};
type RequestLog = Record<string, unknown>;
type RankingsDeps = {
  store: unknown;
  limits: { secret: string } | null;
  auth: { issuer: string; jwks: unknown; secret: string | null } | null;
  now?: () => number;
  log?: (l: RequestLog) => void;
  report?: (r: unknown) => void;
};
type ServerModule = { handleRankings?: (request: Request, deps: RankingsDeps) => Promise<Response> };
type TestingModule = { rankingsTestStore?: (seed: RankingsSeed) => Promise<unknown> };

const server = (await import("../src/server/index.ts" as string).catch(() => ({}))) as ServerModule;
const testing = (await import("../src/testing.ts" as string).catch(() => ({}))) as TestingModule;
const ready = typeof server.handleRankings === "function" && typeof testing.rankingsTestStore === "function";
const TODO = "TODO(rankings): handleRankings and rankingsTestStore not built yet (contract: /tmp/team/rankings-contract.md)";
const rt = (name: string, fn: () => Promise<void>) => test(name, { skip: ready ? false : TODO }, fn);

const LIMITS_SECRET = "test-only limits secret, 32 chars or more";
const ISSUER = "https://abcdefghijklmnop.supabase.co/auth/v1";
const DAY = 24 * 60 * 60 * 1000;
const START = Date.parse("2026-12-14T20:00:30Z");

// Accounts (token subjects).
const U_ANN = "00000000-0000-4000-8000-00000000000a";
const U_BOB = "00000000-0000-4000-8000-00000000000b";
const U_CAL = "00000000-0000-4000-8000-00000000000c";
const U_OWNER = "00000000-0000-4000-8000-0000000000d1";
const U_MANAGER = "00000000-0000-4000-8000-0000000000d2";
const U_STAFF = "00000000-0000-4000-8000-0000000000d3";
const U_OTHER_OWNER = "00000000-0000-4000-8000-0000000000d4";
const U_NOBODY = "00000000-0000-4000-8000-0000000000ff";
// Players.
const ANN = "10000000-0000-4000-8000-00000000000a";
const BOB = "10000000-0000-4000-8000-00000000000b";
const CAL = "10000000-0000-4000-8000-00000000000c";
const DEE = "10000000-0000-4000-8000-00000000000d";
// Venues.
const SHY = "20000000-0000-4000-8000-000000000001";
const OTHER = "20000000-0000-4000-8000-000000000002";
const NO_SUCH_VENUE = "20000000-0000-4000-8000-0000000000ff";

const keys = await (async () => {
  const ours = await generateKeyPair("ES256", { extractable: true });
  const jwk = { ...(await exportJWK(ours.publicKey)), kid: "ours", alg: "ES256", use: "sig" };
  return { ours: ours.privateKey, jwks: createLocalJWKSet({ keys: [jwk] }) };
})();

async function token(user: string, at: number): Promise<string> {
  const iat = Math.floor(at / 1000);
  return new SignJWT({ role: "authenticated", aud: "authenticated", iss: ISSUER, sub: user, iat, exp: iat + 3600 })
    .setProtectedHeader({ alg: "ES256", kid: "ours", typ: "JWT" })
    .sign(keys.ours);
}

let n = 0;
const mid = () => `30000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
function match(a: string, b: string, winner: string, extra: Partial<RatedMatch> = {}): RatedMatch {
  return { id: mid(), playedAt: START - 10 * DAY + n * 60_000, venueId: SHY, gameType: "9-ball", a, b, winner, ...extra };
}
/** Many matches between two players, alternating winners unless `winner` is given. */
const series = (a: string, b: string, count: number, extra: Partial<RatedMatch> = {}, winner?: string) =>
  Array.from({ length: count }, (_, i) => match(a, b, winner ?? (i % 2 === 0 ? a : b), extra));

function baseSeed(): RankingsSeed {
  return {
    players: [
      // These four chose to be on public leaderboards (rankings are opt-in).
      { id: ANN, name: "Ann Lee", accountId: U_ANN, public: true },
      { id: BOB, name: "Bob Ray", accountId: U_BOB, public: true },
      { id: CAL, name: "Cal Sun", accountId: U_CAL, public: true },
      { id: DEE, name: "Dee Fox", accountId: null, public: true },
    ],
    venues: [
      {
        id: SHY,
        name: "Shy Lounge",
        staff: [
          { userId: U_OWNER, role: "owner" },
          { userId: U_MANAGER, role: "manager" },
          { userId: U_STAFF, role: "staff" },
        ],
      },
      { id: OTHER, name: "Other Hall", staff: [{ userId: U_OTHER_OWNER, role: "owner" }] },
    ],
    // Enough games for everyone to be established on any sane PROVISIONAL_GAMES (<= 60).
    matches: [
      ...series(ANN, BOB, 40, {}, undefined).map((x, i) => ({ ...x, winner: i % 4 === 3 ? BOB : ANN })),
      ...series(BOB, CAL, 40),
      ...series(CAL, ANN, 40).map((x, i) => ({ ...x, winner: i % 3 === 0 ? CAL : ANN })),
      ...series(DEE, CAL, 70, { venueId: OTHER }),
      ...series(ANN, BOB, 61, { gameType: "8-ball" }),
    ],
  };
}

// Replies are read loosely here: the shapes are what the tests check.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Sent = { status: number; body: { data?: any; error?: { code: string; message: string; fields: { path: string }[] } } };

async function setup(seed: RankingsSeed = baseSeed(), over: Partial<RankingsDeps> = {}) {
  let clock = START;
  const logs: RequestLog[] = [];
  const deps: RankingsDeps = {
    store: await testing.rankingsTestStore!(seed),
    limits: { secret: LIMITS_SECRET },
    auth: { issuer: ISSUER, jwks: keys.jwks, secret: null },
    now: () => clock,
    log: (l) => logs.push(l),
    report: () => {},
    ...over,
  };
  const send = async (method: string, path: string, body?: unknown, user?: string): Promise<Sent> => {
    const headers: Record<string, string> = {};
    if (user) headers.authorization = `Bearer ${await token(user, clock)}`;
    if (body !== undefined) headers["content-type"] = "application/json";
    const res = await server.handleRankings!(
      new Request(`http://localhost${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }),
      deps,
    );
    return { status: res.status, body: await res.json() };
  };
  return { send, logs, deps, tick: (ms: number) => (clock += ms), seed };
}

const rows = (s: Sent) => s.body.data.rows as { rank: number; playerId: string; name: string; rating: number; games: number; provisional: boolean }[];
const ids = (s: Sent) => rows(s).map((r) => r.playerId);
const fieldsOf = (s: Sent) => (s.body.error?.fields ?? []).map((f) => f.path);

// ---- switched off ----

rt("every route answers use-legacy (503) without a store, the limits' secret or the sign-in keys", async () => {
  for (const over of [{ store: null }, { limits: null }, { auth: null }]) {
    const env = await setup(baseSeed(), over);
    const res = await env.send("GET", "/api/v1/rankings/leaderboard");
    assert.equal(res.status, 503, JSON.stringify(over));
    assert.equal(res.body.error?.code, "use-legacy");
  }
});

rt("an unknown rankings address is 404", async () => {
  const env = await setup();
  assert.equal((await env.send("GET", "/api/v1/rankings/nothing-here")).status, 404);
});

// ---- leaderboards (spectator, no sign-in) ----

rt("leaderboard overall: public, highest first, names and integer ratings, scope echoed", async () => {
  const env = await setup();
  const res = await env.send("GET", "/api/v1/rankings/leaderboard");
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.data.scope, { venueId: null, gameType: null });
  assert.equal(rows(res)[0].playerId, ANN);
  assert.equal(rows(res)[0].name, "Ann Lee");
  assert.equal(rows(res)[0].rank, 1);
  for (const r of rows(res)) assert.ok(Number.isInteger(r.rating));
  for (let i = 1; i < rows(res).length; i++) assert.ok(rows(res)[i - 1].rating >= rows(res)[i].rating);
});

rt("leaderboard per venue lists only players who played there", async () => {
  const env = await setup();
  const shy = await env.send("GET", `/api/v1/rankings/leaderboard?venueId=${SHY}`);
  const other = await env.send("GET", `/api/v1/rankings/leaderboard?venueId=${OTHER}`);
  assert.equal(shy.status, 200);
  assert.ok(!ids(shy).includes(DEE));
  assert.deepEqual([...ids(other)].sort(), [CAL, DEE].sort());
  assert.deepEqual(other.body.data.scope, { venueId: OTHER, gameType: null });
});

rt("leaderboard per game type is rated on that game type only", async () => {
  const env = await setup();
  const eight = await env.send("GET", "/api/v1/rankings/leaderboard?gameType=8-ball");
  assert.equal(eight.status, 200);
  assert.deepEqual([...ids(eight)].sort(), [ANN, BOB].sort());
  const both = await env.send("GET", `/api/v1/rankings/leaderboard?gameType=9-ball&venueId=${OTHER}`);
  assert.deepEqual([...ids(both)].sort(), [CAL, DEE].sort());
});

rt("leaderboard: provisional players only with includeProvisional=true, and limit cuts the list", async () => {
  const seed = baseSeed();
  const NEW = "10000000-0000-4000-8000-0000000000ee";
  seed.players.push({ id: NEW, name: "New Kid", accountId: null, public: true });
  seed.matches.push(match(NEW, BOB, NEW));
  const env = await setup(seed);
  assert.ok(!ids(await env.send("GET", "/api/v1/rankings/leaderboard")).includes(NEW));
  const all = await env.send("GET", "/api/v1/rankings/leaderboard?includeProvisional=true");
  assert.equal(rows(all).find((r) => r.playerId === NEW)?.provisional, true);
  assert.equal(rows(await env.send("GET", "/api/v1/rankings/leaderboard?limit=2")).length, 2);
});

rt("leaderboard refuses bad filters: unknown game type, malformed venue id, limit outside 1..200 (400); unknown venue (404)", async () => {
  const env = await setup();
  for (const [q, field] of [
    ["gameType=darts", "gameType"],
    ["venueId=not-a-uuid", "venueId"],
    ["limit=0", "limit"],
    ["limit=201", "limit"],
    ["limit=abc", "limit"],
  ]) {
    const res = await env.send("GET", `/api/v1/rankings/leaderboard?${q}`);
    assert.equal(res.status, 400, q);
    assert.equal(res.body.error?.code, "invalid");
    assert.ok(fieldsOf(res).includes(field), `${q}: ${JSON.stringify(fieldsOf(res))}`);
  }
  const none = await env.send("GET", `/api/v1/rankings/leaderboard?venueId=${NO_SUCH_VENUE}`);
  assert.equal(none.status, 404);
});

// ---- a player's profile, rating and history ----

rt("profile: rating, stats and history newest first, readable by anyone", async () => {
  const env = await setup();
  const res = await env.send("GET", `/api/v1/rankings/players/${ANN}`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const d = res.body.data;
  assert.deepEqual(d.player, { id: ANN, name: "Ann Lee" });
  assert.equal(d.public, true);
  assert.ok(Number.isInteger(d.rating));
  assert.equal(d.provisional, false);
  assert.equal(d.stats.played, 141);
  assert.equal(d.stats.won + d.stats.lost, 141);
  assert.deepEqual(Object.keys(d.stats.byGameType).sort(), ["8-ball", "9-ball"]);
  assert.equal(d.history.length, 141);
  assert.ok(d.history[0].at >= d.history[1].at, "newest first");
  const h = d.history[0];
  for (const k of ["matchId", "at", "opponent", "won", "before", "after", "corrected"]) assert.ok(k in h, k);
  assert.ok(Number.isInteger(h.before) && Number.isInteger(h.after));
  assert.deepEqual(Object.keys(h.opponent).sort(), ["id", "name"]);
});

rt("profile: an unknown or malformed player id is 404", async () => {
  const env = await setup();
  assert.equal((await env.send("GET", "/api/v1/rankings/players/10000000-0000-4000-8000-000000000999")).status, 404);
  assert.equal((await env.send("GET", "/api/v1/rankings/players/nope")).status, 404);
});

// ---- leaving the public leaderboards ----

rt("a player hides themself: off every leaderboard, profile 404 to others, still theirs to see, and back again", async () => {
  const env = await setup();
  const off = await env.send("PATCH", "/api/v1/rankings/me", { public: false }, U_BOB);
  assert.equal(off.status, 200, JSON.stringify(off.body));
  assert.deepEqual(off.body.data, { playerId: BOB, public: false });
  for (const q of ["", `?venueId=${SHY}`, "?gameType=8-ball", "?includeProvisional=true"]) {
    assert.ok(!ids(await env.send("GET", `/api/v1/rankings/leaderboard${q}`)).includes(BOB), q);
  }
  assert.equal((await env.send("GET", `/api/v1/rankings/players/${BOB}`)).status, 404, "anonymous");
  assert.equal((await env.send("GET", `/api/v1/rankings/players/${BOB}`, undefined, U_ANN)).status, 404, "another player");
  const mine = await env.send("GET", `/api/v1/rankings/players/${BOB}`, undefined, U_BOB);
  assert.equal(mine.status, 200);
  assert.equal(mine.body.data.public, false);
  // Bob's name is gone from Ann's public history too.
  const ann = await env.send("GET", `/api/v1/rankings/players/${ANN}`);
  const vsBob = ann.body.data.history.filter((h: { opponent: { id: string | null; name: string } }) => h.opponent.id === BOB || h.opponent.name === "Bob Ray");
  assert.equal(vsBob.length, 0);
  assert.ok(ann.body.data.history.some((h: { opponent: { id: string | null; name: string } }) => h.opponent.id === null && h.opponent.name === "Hidden player"));
  // Ratings don't move because someone hid: Ann's rating is the same.
  const back = await env.send("PATCH", "/api/v1/rankings/me", { public: true }, U_BOB);
  assert.equal(back.status, 200);
  assert.ok(ids(await env.send("GET", "/api/v1/rankings/leaderboard")).includes(BOB));
});

// ---- opt-in (Quebec Law 25): off until the player turns it on ----

const EVE = "10000000-0000-4000-8000-00000000000e";
const U_EVE = "00000000-0000-4000-8000-00000000000e";
type HistoryRow = { opponent: { id: string | null; name: string } };

/** The base players plus Eve, who has played plenty but never said whether to be listed. */
function withNewcomer(): RankingsSeed {
  const s = baseSeed();
  s.players.push({ id: EVE, name: "Eve Moss", accountId: U_EVE });
  s.matches.push(...series(EVE, ANN, 40), ...series(EVE, DEE, 30, { venueId: OTHER }), ...series(EVE, BOB, 30, { gameType: "8-ball" }));
  return s;
}
const BOARDS = ["", `?venueId=${SHY}`, `?venueId=${OTHER}`, "?gameType=8-ball", "?includeProvisional=true"];

rt("opt-in: a player who never chose is on no leaderboard, their profile is 404 to others, and opponents see Hidden player", async () => {
  const env = await setup(withNewcomer());
  for (const q of BOARDS) {
    const res = await env.send("GET", `/api/v1/rankings/leaderboard${q}`);
    assert.equal(res.status, 200, q);
    assert.ok(!ids(res).includes(EVE), q);
  }
  assert.equal((await env.send("GET", `/api/v1/rankings/players/${EVE}`)).status, 404, "anonymous");
  assert.equal((await env.send("GET", `/api/v1/rankings/players/${EVE}`, undefined, U_ANN)).status, 404, "another player");
  const own = await env.send("GET", `/api/v1/rankings/players/${EVE}`, undefined, U_EVE);
  assert.equal(own.status, 200, "still theirs to see");
  assert.equal(own.body.data.public, false);
  assert.equal(own.body.data.mine, true);
  const ann = (await env.send("GET", `/api/v1/rankings/players/${ANN}`)).body.data.history as HistoryRow[];
  assert.ok(!ann.some((h) => h.opponent.id === EVE || h.opponent.name === "Eve Moss"));
  assert.equal(ann.filter((h) => h.opponent.id === null && h.opponent.name === "Hidden player").length, 40);
});

rt("opt-in: turning it on lists them everywhere they played; turning it off takes them off again", async () => {
  const env = await setup(withNewcomer());
  const on = await env.send("PATCH", "/api/v1/rankings/me", { public: true }, U_EVE);
  assert.equal(on.status, 200, JSON.stringify(on.body));
  assert.deepEqual(on.body.data, { playerId: EVE, public: true });
  for (const q of BOARDS) assert.ok(ids(await env.send("GET", `/api/v1/rankings/leaderboard${q}`)).includes(EVE), q);
  const shown = await env.send("GET", `/api/v1/rankings/players/${EVE}`);
  assert.equal(shown.status, 200);
  assert.equal(shown.body.data.public, true);
  const ann = (await env.send("GET", `/api/v1/rankings/players/${ANN}`)).body.data.history as HistoryRow[];
  assert.equal(ann.filter((h) => h.opponent.id === EVE && h.opponent.name === "Eve Moss").length, 40);

  const off = await env.send("PATCH", "/api/v1/rankings/me", { public: false }, U_EVE);
  assert.deepEqual(off.body.data, { playerId: EVE, public: false });
  for (const q of BOARDS) assert.ok(!ids(await env.send("GET", `/api/v1/rankings/leaderboard${q}`)).includes(EVE), q);
  assert.equal((await env.send("GET", `/api/v1/rankings/players/${EVE}`)).status, 404);
});

rt("opt-in: being listed or not never changes a rating", async () => {
  const env = await setup(withNewcomer());
  const annBefore = rows(await env.send("GET", "/api/v1/rankings/leaderboard")).find((r) => r.playerId === ANN)!.rating;
  const eveHidden = (await env.send("GET", `/api/v1/rankings/players/${EVE}`, undefined, U_EVE)).body.data.rating;
  await env.send("PATCH", "/api/v1/rankings/me", { public: true }, U_EVE);
  const board = rows(await env.send("GET", "/api/v1/rankings/leaderboard"));
  assert.equal(board.find((r) => r.playerId === ANN)!.rating, annBefore);
  assert.equal(board.find((r) => r.playerId === EVE)!.rating, eveHidden);
});

rt("hiding doesn't change anyone's rating", async () => {
  const env = await setup();
  const before = rows(await env.send("GET", "/api/v1/rankings/leaderboard")).find((r) => r.playerId === ANN)!.rating;
  await env.send("PATCH", "/api/v1/rankings/me", { public: false }, U_BOB);
  const after = rows(await env.send("GET", "/api/v1/rankings/leaderboard")).find((r) => r.playerId === ANN)!.rating;
  assert.equal(after, before);
});

rt("PATCH /me: 401 without sign-in, 404 with no linked player, 400 on a bad body", async () => {
  const env = await setup();
  const anon = await env.send("PATCH", "/api/v1/rankings/me", { public: false });
  assert.equal(anon.status, 401);
  assert.equal(anon.body.error?.code, "not-signed-in");
  assert.equal((await env.send("PATCH", "/api/v1/rankings/me", { public: false }, U_NOBODY)).status, 404);
  for (const body of [{}, { public: "no" }, { public: false, extra: 1 }, []]) {
    const res = await env.send("PATCH", "/api/v1/rankings/me", body, U_BOB);
    assert.equal(res.status, 400, JSON.stringify(body));
  }
});

// ---- director corrections ----

const firstShyMatch = (seed: RankingsSeed) => seed.matches.find((x) => x.venueId === SHY && x.a === ANN && x.b === BOB && x.gameType === "9-ball")!;

rt("a venue owner or manager changes a winner: ratings rerun, the leaderboard moves, history marks it corrected", async () => {
  const env = await setup();
  const target = firstShyMatch(env.seed);
  assert.equal(target.winner, ANN);
  const bobBefore = rows(await env.send("GET", "/api/v1/rankings/leaderboard")).find((r) => r.playerId === BOB)!.rating;
  const res = await env.send(
    "POST",
    `/api/v1/rankings/matches/${target.id}/corrections`,
    { kind: "change-winner", winner: BOB, reason: "Entered the wrong winner" },
    U_MANAGER,
  );
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.match.winner, BOB);
  assert.ok(Number.isInteger(res.body.data.ratings[BOB]));
  const bobAfter = rows(await env.send("GET", "/api/v1/rankings/leaderboard")).find((r) => r.playerId === BOB)!.rating;
  assert.ok(bobAfter > bobBefore, `${bobAfter} > ${bobBefore}`);
  const hist = (await env.send("GET", `/api/v1/rankings/players/${BOB}`)).body.data.history as { matchId: string; corrected: boolean; won: boolean }[];
  const point = hist.find((h) => h.matchId === target.id)!;
  assert.equal(point.corrected, true);
  assert.equal(point.won, true);
});

rt("an owner voids a match: it leaves every stat", async () => {
  const env = await setup();
  const target = firstShyMatch(env.seed);
  const res = await env.send("POST", `/api/v1/rankings/matches/${target.id}/corrections`, { kind: "void", reason: "Practice game, not a match" }, U_OWNER);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const ann = (await env.send("GET", `/api/v1/rankings/players/${ANN}`)).body.data;
  assert.equal(ann.stats.played, 140);
  assert.ok(!ann.history.some((h: { matchId: string }) => h.matchId === target.id));
});

rt("corrections: 401 signed out, 403 for plain staff, another venue's owner and the players, 404 unknown match, nothing changes", async () => {
  const env = await setup();
  const target = firstShyMatch(env.seed);
  const path = `/api/v1/rankings/matches/${target.id}/corrections`;
  const body = { kind: "change-winner", winner: BOB, reason: "Wrong winner entered" };
  const before = JSON.stringify((await env.send("GET", "/api/v1/rankings/leaderboard")).body.data);
  const anon = await env.send("POST", path, body);
  assert.equal(anon.status, 401);
  for (const user of [U_STAFF, U_OTHER_OWNER, U_ANN, U_BOB, U_NOBODY]) {
    const res = await env.send("POST", path, body, user);
    assert.equal(res.status, 403, user);
    assert.equal(res.body.error?.code, "forbidden");
  }
  assert.equal((await env.send("POST", `/api/v1/rankings/matches/${mid()}/corrections`, body, U_OWNER)).status, 404);
  assert.equal((await env.send("POST", "/api/v1/rankings/matches/nope/corrections", body, U_OWNER)).status, 404);
  assert.equal(JSON.stringify((await env.send("GET", "/api/v1/rankings/leaderboard")).body.data), before);
});

rt("corrections: 400 on a bad body, 422 on a rule (winner not in the match, same winner, already voided)", async () => {
  const env = await setup();
  const target = firstShyMatch(env.seed);
  const path = `/api/v1/rankings/matches/${target.id}/corrections`;
  for (const [body, field] of [
    [{ kind: "change-winner", winner: BOB }, "reason"],
    [{ kind: "flip", reason: "Wrong player marked as the winner" }, "kind"],
    [{ kind: "change-winner", reason: "Wrong player marked as the winner" }, "winner"],
    [{ kind: "change-winner", winner: "not-a-uuid", reason: "Wrong player marked as the winner" }, "winner"],
  ] as const) {
    const res = await env.send("POST", path, body, U_OWNER);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.ok(fieldsOf(res).includes(field), `${JSON.stringify(body)}: ${JSON.stringify(fieldsOf(res))}`);
  }
  const notIn = await env.send("POST", path, { kind: "change-winner", winner: CAL, reason: "Wrong player marked as the winner" }, U_OWNER);
  assert.equal(notIn.status, 422);
  assert.equal(notIn.body.error?.code, "refused");
  assert.equal((await env.send("POST", path, { kind: "change-winner", winner: ANN, reason: "Wrong player marked as the winner" }, U_OWNER)).status, 422);
  assert.equal((await env.send("POST", path, { kind: "void", reason: "Wrong player marked as the winner" }, U_OWNER)).status, 200);
  assert.equal((await env.send("POST", path, { kind: "void", reason: "again" }, U_OWNER)).status, 422);
});

// ---- appeals ----

rt("a player appeals, the director sees it, upholds it with the right winner, and the rating moves", async () => {
  const env = await setup();
  const target = firstShyMatch(env.seed);
  env.tick(-9 * DAY); // within 14 days of the match
  const opened = await env.send("POST", `/api/v1/rankings/matches/${target.id}/appeals`, { reason: "I won that one 7-5" }, U_BOB);
  assert.equal(opened.status, 200, JSON.stringify(opened.body));
  assert.equal(opened.body.data.appeal.status, "open");
  const appealId = opened.body.data.appeal.id as string;
  const list = await env.send("GET", `/api/v1/rankings/appeals?venueId=${SHY}`, undefined, U_MANAGER);
  assert.equal(list.status, 200);
  assert.deepEqual(
    list.body.data.appeals.map((a: { id: string }) => a.id),
    [appealId],
  );
  const bobBefore = (await env.send("GET", `/api/v1/rankings/players/${BOB}`)).body.data.rating as number;
  const decided = await env.send("POST", `/api/v1/rankings/appeals/${appealId}/decision`, { decision: "upheld", winner: BOB, note: "Checked the sheet" }, U_OWNER);
  assert.equal(decided.status, 200, JSON.stringify(decided.body));
  assert.equal(decided.body.data.appeal.status, "upheld");
  const bobAfter = (await env.send("GET", `/api/v1/rankings/players/${BOB}`)).body.data.rating as number;
  assert.ok(bobAfter > bobBefore);
  const again = await env.send("POST", `/api/v1/rankings/appeals/${appealId}/decision`, { decision: "rejected", note: "Changed my mind" }, U_OWNER);
  assert.equal(again.status, 422);
  const empty = await env.send("GET", `/api/v1/rankings/appeals?venueId=${SHY}`, undefined, U_MANAGER);
  assert.deepEqual(empty.body.data.appeals, []);
});

rt("a rejected appeal changes nothing and can't be filed again", async () => {
  const env = await setup();
  const target = firstShyMatch(env.seed);
  env.tick(-9 * DAY);
  const opened = await env.send("POST", `/api/v1/rankings/matches/${target.id}/appeals`, { reason: "I won that one" }, U_BOB);
  const before = JSON.stringify((await env.send("GET", "/api/v1/rankings/leaderboard")).body.data);
  const res = await env.send("POST", `/api/v1/rankings/appeals/${opened.body.data.appeal.id}/decision`, { decision: "rejected", note: "Sheet says Ann" }, U_MANAGER);
  assert.equal(res.status, 200);
  assert.equal(res.body.data.appeal.status, "rejected");
  assert.equal(JSON.stringify((await env.send("GET", "/api/v1/rankings/leaderboard")).body.data), before);
  assert.equal((await env.send("POST", `/api/v1/rankings/matches/${target.id}/appeals`, { reason: "Trying a second time" }, U_BOB)).status, 422);
});

rt("appeals: 401 signed out, 403 for someone not in the match or with no player, 422 after 14 days or twice, 400 without a reason", async () => {
  const env = await setup();
  const target = firstShyMatch(env.seed);
  const path = `/api/v1/rankings/matches/${target.id}/appeals`;
  assert.equal((await env.send("POST", path, { reason: "Wrong player marked as the winner" })).status, 401);
  assert.equal((await env.send("POST", path, { reason: "Wrong player marked as the winner" }, U_CAL)).status, 403);
  assert.equal((await env.send("POST", path, { reason: "Wrong player marked as the winner" }, U_NOBODY)).status, 403);
  assert.equal((await env.send("POST", path, {}, U_BOB)).status, 400);
  assert.equal((await env.send("POST", `/api/v1/rankings/matches/${mid()}/appeals`, { reason: "Wrong player marked as the winner" }, U_BOB)).status, 404);
  // START is about 10 days after the seeded matches; move past the 14-day window.
  env.tick(10 * DAY);
  const late = await env.send("POST", path, { reason: "Wrong player marked as the winner" }, U_BOB);
  assert.equal(late.status, 422);
  assert.equal(late.body.error?.code, "refused");
});

rt("appeal decisions and the appeal list are for the match venue's owner or manager only", async () => {
  const env = await setup();
  const target = firstShyMatch(env.seed);
  env.tick(-9 * DAY);
  const opened = await env.send("POST", `/api/v1/rankings/matches/${target.id}/appeals`, { reason: "I won that one" }, U_BOB);
  const id = opened.body.data.appeal.id as string;
  for (const user of [U_STAFF, U_OTHER_OWNER, U_BOB, U_ANN]) {
    assert.equal((await env.send("POST", `/api/v1/rankings/appeals/${id}/decision`, { decision: "rejected", note: "Not enough evidence" }, user)).status, 403, user);
    assert.equal((await env.send("GET", `/api/v1/rankings/appeals?venueId=${SHY}`, undefined, user)).status, 403, user);
  }
  assert.equal((await env.send("POST", `/api/v1/rankings/appeals/${id}/decision`, { decision: "rejected", note: "Not enough evidence" })).status, 401);
  assert.equal((await env.send("POST", `/api/v1/rankings/appeals/${id}/decision`, { decision: "maybe", note: "Not enough evidence" }, U_OWNER)).status, 400);
});

// ---- the request log ----

rt("the request log never holds a token, a user id, a player id or a body", async () => {
  const env = await setup();
  const target = firstShyMatch(env.seed);
  await env.send("PATCH", "/api/v1/rankings/me", { public: false }, U_BOB);
  await env.send("POST", `/api/v1/rankings/matches/${target.id}/corrections`, { kind: "void", reason: "secret words" }, U_OWNER);
  await env.send("GET", `/api/v1/rankings/players/${ANN}`);
  const text = JSON.stringify(env.logs);
  assert.ok(env.logs.length >= 3);
  for (const s of [U_BOB, U_OWNER, BOB, ANN, "secret words", "Bearer"]) assert.ok(!text.includes(s), s);
});
