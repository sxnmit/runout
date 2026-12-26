// Download my data's rating history (GET /api/v1/account/export with the
// rankings store, account-export.ts) on PGlite as runout_server: for each of
// the account's own player records, the rating now and before and after each
// match, the same numbers the rankings profile shows the player, oldest
// first, with no opponent in it. Without a rankings store it is null; a
// failed read answers unavailable and writes no "exported" audit entry. The
// database's sections are in packages/db/tests/account-export.test.ts.

import test from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import type { PGlite } from "@electric-sql/pglite";
import { pgliteRankingsStore, pgliteStore } from "@runout/db/local";
import { StoreUnavailable, type RankingsStore } from "@runout/db/server";
import { handleAccount, handleRankings, type AccountDeps } from "../src/server/index.ts";
import { accountClient } from "../src/account-client.ts";
import { rankingsTestPg } from "../src/testing.ts";

const ISSUER = "https://abcdefghijklmnop.supabase.co/auth/v1";
const LIMITS = { secret: "test-only limits secret, 32 chars or more" };
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-12-24T20:00:30Z");

const U_ADA = "00000000-0000-4000-8000-0000000002a1";
const U_BEN = "00000000-0000-4000-8000-0000000002b1";
const U_NEW = "00000000-0000-4000-8000-0000000002c1";
const ADA_1 = "10000000-0000-4000-8000-0000000002a1";
const ADA_2 = "10000000-0000-4000-8000-0000000002a2";
const BEN = "10000000-0000-4000-8000-0000000002b1";
const CY = "10000000-0000-4000-8000-0000000002c1";
const HALL = "20000000-0000-4000-8000-0000000002d1";

const keys = await (async () => {
  const pair = await generateKeyPair("ES256", { extractable: true });
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: "ours", alg: "ES256", use: "sig" };
  return { key: pair.privateKey, jwks: createLocalJWKSet({ keys: [jwk] }) };
})();

async function token(user: string): Promise<string> {
  const iat = Math.floor(NOW / 1000);
  return new SignJWT({ role: "authenticated", aud: "authenticated", iss: ISSUER, sub: user, iat, exp: iat + 3600 })
    .setProtectedHeader({ alg: "ES256", kid: "ours", typ: "JWT" })
    .sign(keys.key);
}

let n = 0;
const mid = () => `30000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
const games = (a: string, b: string, count: number, from: number, aWins: (i: number) => boolean) =>
  Array.from({ length: count }, (_, i) => ({ id: mid(), playedAt: from + i * 60_000, venueId: HALL, gameType: "9-ball", a, b, winner: aWins(i) ? a : b }));

type History = { playerId: string; rating: number; provisional: boolean; games: number; history: { matchId: string; at: string; won: boolean; before: number; after: number; corrected: boolean }[] };
type Doc = { format: string; rankings: { ratingHistory: History[] | null; matches: unknown[]; visibility: unknown[]; appeals: unknown[] }; [key: string]: unknown };

/** Ada has two player records; Ben is on public leaderboards and has an account too; Cy plays Ben only. */
async function setup(ratings: (pg: PGlite) => RankingsStore | null | undefined = (pg) => pgliteRankingsStore(pg)) {
  const pg = await rankingsTestPg({
    players: [
      { id: ADA_1, name: "Ada One" },
      { id: ADA_2, name: "Ada Two" },
      { id: BEN, name: "Ben Ray", public: true },
      { id: CY, name: "Cy Hidden" },
    ],
    venues: [{ id: HALL, name: "Test Hall", staff: [] }],
    matches: [
      ...games(ADA_1, BEN, 6, NOW - 30 * DAY, (i) => i % 3 !== 0),
      ...games(ADA_2, BEN, 4, NOW - 5 * DAY, (i) => i % 2 === 0),
      ...games(BEN, CY, 5, NOW - 3 * DAY, () => true),
    ],
  });
  for (const [user, players] of [[U_ADA, [ADA_1, ADA_2]], [U_BEN, [BEN]], [U_NEW, []]] as const) {
    await pg.query("insert into auth.users (id) values ($1::uuid)", [user]);
    await pg.query("insert into public.accounts (user_id, display_name) values ($1::uuid, 'Someone')", [user]);
    for (const [i, p] of players.entries()) {
      await pg.query("insert into public.account_players (user_id, player_id, linked_at) values ($1::uuid, $2::uuid, $3::timestamptz)", [user, p, new Date(NOW - (10 - i) * DAY)]);
    }
  }
  const auth = { issuer: ISSUER, jwks: keys.jwks, secret: null };
  const deps: AccountDeps = { store: pgliteStore(pg), limits: LIMITS, auth, ratings: ratings(pg), now: () => NOW, log: () => {}, report: () => {} };
  const exported = async (user: string) => {
    const res = await handleAccount(new Request("http://localhost/api/v1/account/export", { headers: { authorization: `Bearer ${await token(user)}` } }), deps);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.status, body: (await res.json()) as { data?: Doc; error?: any } };
  };
  const profile = async (user: string, playerId: string) => {
    const res = await handleRankings(
      new Request(`http://localhost/api/v1/rankings/players/${playerId}`, { headers: { authorization: `Bearer ${await token(user)}` } }),
      { store: pgliteRankingsStore(pg), limits: LIMITS, auth, now: () => NOW, log: () => {}, report: () => {} },
    );
    assert.equal(res.status, 200);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (await res.json()).data as { rating: number; provisional: boolean; games: number; history: any[] };
  };
  const exports = async () => Number((await pg.query<{ n: number }>("select count(*)::int as n from public.audit_log where action = 'account.exported'")).rows[0].n);
  return { pg, deps, exported, profile, exports };
}

test("rating history: each of the account's own records, the profile's numbers, oldest first, no opponent", async () => {
  const t = await setup();
  const r = await t.exported(U_ADA);
  assert.equal(r.status, 200);
  const doc = r.body.data!;
  assert.equal(doc.format, "runout-account-export/2");
  const history = doc.rankings.ratingHistory!;
  assert.deepEqual(history.map((h) => h.playerId), [ADA_1, ADA_2], "both records, in link order");
  for (const h of history) {
    const shown = await t.profile(U_ADA, h.playerId);
    assert.equal(h.rating, shown.rating);
    assert.equal(h.provisional, shown.provisional);
    assert.equal(h.games, shown.games);
    assert.deepEqual(
      h.history.map((e) => [e.matchId, Date.parse(e.at), e.won, e.before, e.after, e.corrected]),
      shown.history.map((e) => [e.matchId, e.at, e.won, e.before, e.after, e.corrected]).reverse(),
      "the profile's history, oldest first",
    );
    for (const e of h.history) assert.deepEqual(Object.keys(e).sort(), ["after", "at", "before", "corrected", "matchId", "won"]);
  }
  assert.equal(history[0].history.length, 6);
  assert.equal(history[1].history.length, 4);
  assert.ok(history[0].history.some((e) => e.before !== e.after), "ratings move");
  // The rest of the rankings section is the database's (0231), passed through.
  assert.equal(doc.rankings.matches.length, 10);
  assert.equal(JSON.stringify(history).includes(BEN), false, "no opponent id in the history");
  assert.equal(JSON.stringify(doc).includes(CY), false, "a match Ada didn't play is not in her file");
  await t.pg.close();
});

test("rating history: another account's records never, and an account with no player records gets an empty list", async () => {
  const t = await setup();
  const ben = (await t.exported(U_BEN)).body.data!;
  assert.deepEqual(ben.rankings.ratingHistory!.map((h) => h.playerId), [BEN]);
  assert.equal(ben.rankings.ratingHistory![0].history.length, 15);
  for (const id of [ADA_1, ADA_2, CY]) assert.equal(JSON.stringify(ben.rankings.ratingHistory).includes(id), false);
  const fresh = (await t.exported(U_NEW)).body.data!;
  assert.deepEqual(fresh.rankings, { visibility: [], matches: [], appeals: [], ratingHistory: [] });
  await t.pg.close();
});

test("rating history: null without a rankings store; a failed read answers unavailable and logs no export", async () => {
  const none = await setup(() => null);
  const r = await none.exported(U_ADA);
  assert.equal(r.status, 200);
  assert.equal(r.body.data!.rankings.ratingHistory, null);
  assert.equal(r.body.data!.rankings.matches.length, 10, "the database's sections are still there");
  await none.pg.close();

  const down = await setup(() => ({
    limit: () => Promise.reject(new StoreUnavailable("down")),
    run: () => Promise.reject(new StoreUnavailable("down")),
  }));
  const before = await down.exports();
  const failed = await down.exported(U_ADA);
  assert.equal(failed.status, 503);
  assert.equal(failed.body.error.code, "unavailable");
  assert.equal(await down.exports(), before, "nothing was exported, so nothing is logged");
  await down.pg.close();
});

test("venues: the halls the account is on the staff of and the hall pages it owns, only its own, before the export is logged", async () => {
  const t = await setup();
  const ADA_PAGE = "40000000-0000-4000-8000-0000000002a1";
  const BEN_PAGE = "40000000-0000-4000-8000-0000000002b1";
  const page = (id: string, name: string, venue: string | null, hidden: boolean) =>
    t.pg.query(
      "insert into public.venue_profiles (id, name, address_line, city, city_key, phone, email, hidden, venue_id) values ($1::uuid, $2, '1 Queen St W', 'Toronto', 'toronto', '416-555-0100', 'desk@hall.test', $3, $4::uuid)",
      [id, name, hidden, venue],
    );
  await t.pg.query("insert into venue.staff (venue_id, user_id, role) values ($1::uuid, $2::uuid, 'manager'), ($1::uuid, $3::uuid, 'owner')", [HALL, U_ADA, U_BEN]);
  await page(ADA_PAGE, "Test Hall", HALL, true);
  await page(BEN_PAGE, "Ben's Room", null, false);
  await t.pg.query("insert into public.venue_profile_owners (venue_id, user_id) values ($1::uuid, $2::uuid), ($3::uuid, $4::uuid)", [ADA_PAGE, U_ADA, BEN_PAGE, U_BEN]);

  const ada = (await t.exported(U_ADA)).body.data!;
  assert.deepEqual(ada.venues, {
    staff: [{ venueId: HALL, name: "Test Hall", role: "manager" }],
    hallPages: [{ hallPageId: ADA_PAGE, name: "Test Hall", hidden: true, venueId: HALL }],
  });
  const json = JSON.stringify(ada.venues);
  for (const other of [U_BEN, BEN_PAGE, "Ben's Room", "owner", "416-555-0100", "desk@hall.test", "Queen St"]) assert.equal(json.includes(other), false, `no ${other}`);
  assert.deepEqual((await t.exported(U_NEW)).body.data!.venues, { staff: [], hallPages: [] }, "an account with no halls gets empty lists");

  // A failed venue read answers unavailable and logs no export, like the rating history.
  const before = await t.exports();
  const staff = t.deps.store!.venueStaff!;
  t.deps.store!.venueStaff = { ...staff, myVenues: () => Promise.reject(new StoreUnavailable("down")) };
  const failed = await t.exported(U_ADA);
  assert.equal(failed.status, 503);
  assert.equal(await t.exports(), before, "nothing was exported, so nothing is logged");
  // A database without the reads: that part is null, the rest is there.
  t.deps.store!.venueStaff = undefined;
  t.deps.store!.venues = undefined;
  const old = (await t.exported(U_ADA)).body.data!;
  assert.deepEqual(old.venues, { staff: null, hallPages: null });
  assert.equal(old.rankings.matches.length, 10);
  await t.pg.close();
});

test("the export route wires the rating history and the venue links in production", () => {
  const route = readFileSync(new URL("../../../apps/events/app/api/v1/[...path]/route.ts", import.meta.url), "utf8");
  const accountDeps = route.slice(route.indexOf("const accountDeps: AccountDeps = {"), route.indexOf("};", route.indexOf("const accountDeps: AccountDeps = {")));
  assert.match(accountDeps, /\n\s*ratings: rankingsStoreFromEnv\(\),\n/, "Download my data's rating history needs the rankings store");
  assert.match(accountDeps, /\n\s*store: deps\.store,\n/, "the venue links come from the same store");
  const handle = readFileSync(new URL("../src/server/account-handle.ts", import.meta.url), "utf8");
  assert.match(handle, /exportAccount\(accounts, \{ userId \}, deps\.ratings \? ratingHistoryOf\(deps\.ratings\) : undefined, venueLinksOf\(store\.venueStaff, store\.venues\)\)/);
});

test("the browser client hands the whole file over, new sections included (the web and phone save it as is)", async () => {
  const t = await setup();
  const fetchVia = (async (url: string | URL | Request, init?: RequestInit) =>
    handleAccount(new Request(`http://localhost${String(url)}`, init), t.deps)) as typeof fetch;
  const got = await accountClient(await token(U_ADA), { fetch: fetchVia }).exportData();
  assert.ok(got.ok);
  for (const key of ["memberships", "leagues", "rankings", "practice", "venues"]) assert.ok(key in got.data, `${key} passes through`);
  assert.equal((got.data.rankings as Doc["rankings"]).ratingHistory!.length, 2);
  await t.pg.close();
});
