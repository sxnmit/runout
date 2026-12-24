// The rankings store on a real Postgres 16, through the same pooled
// connection the deployed server uses (postgresRankingsStore). That connection
// sends every parameter as text with its type said (packages/db/src/server.ts,
// asText), so each statement has to cast every parameter itself, and a list
// has to go as JSON, not as a Postgres array. PGlite infers types and takes
// arrays, so the PGlite tests can't see either mistake; this file can. Every
// store call that takes a parameter is run once here.
//
// Off unless RUNOUT_PG_BIN names a Postgres 16 bin folder (CI's races job
// sets it): see packages/db/src/cluster.ts.

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { startCluster, supabaseLike, type Cluster } from "@runout/db/cluster";
import { postgresRankingsStore } from "@runout/db/server";

const BIN = process.env.RUNOUT_PG_BIN;
const skip = BIN ? false : "set RUNOUT_PG_BIN to a Postgres 16 bin folder to run the real Postgres checks";

const VENUE = "0a000000-0000-4000-8000-0000000000a1";
const ADA = "0a000000-0000-4000-8000-0000000000b1";
const BEN = "0a000000-0000-4000-8000-0000000000b2";
const CY = "0a000000-0000-4000-8000-0000000000b3";
const STAFF = "0a000000-0000-4000-8000-0000000000c1";
const ACCOUNT = "0a000000-0000-4000-8000-0000000000c2";

let cluster: Cluster | null = null;

before(() => {
  if (!BIN) return;
  cluster = startCluster(BIN);
  cluster.createDatabase("rankings");
  cluster.psqlFile(
    "rankings",
    supabaseLike(`alter role runout_server login;
      insert into venue.venues (id, name, timezone) values ('${VENUE}', 'Test Hall', 'America/Toronto');
      insert into public.players (id, name, phone, phone_key) values
        ('${ADA}', 'Ada', '416-555-0101', '+14165550101'),
        ('${BEN}', 'Ben', '416-555-0102', '+14165550102'),
        ('${CY}', 'Cy', '416-555-0103', '+14165550103');
      insert into public.tournaments (id, state) values ('ev1', '{}');`),
  );
});

after(() => cluster?.stop());

test("every rankings store call runs on real Postgres: casts on every parameter, lists sent as JSON", { skip }, async () => {
  const { dir, port } = cluster as Cluster;
  const store = postgresRankingsStore({ host: dir, port, user: "runout_server", database: "rankings" });
  const admin = postgres({ host: dir, port, user: "postgres", database: "rankings", max: 1, onnotice: () => {} });
  try {
    const day = 24 * 60 * 60 * 1000;
    const now = Date.now();
    // An event's results: two matches, then sent again with only the first (the second goes).
    const sent = await store.run((tx) =>
      tx.putEventMatches(
        "ev1",
        VENUE,
        "8-ball",
        [
          { eventMatchId: "m1", a: ADA, b: BEN, winner: ADA, playedAt: now - 2 * day },
          { eventMatchId: "m2", a: BEN, b: CY, winner: CY, playedAt: now - day },
        ],
        now,
      ),
    );
    assert.equal(sent.recorded, 2);
    await store.run((tx) => tx.putEventMatches("ev1", VENUE, "8-ball", [{ eventMatchId: "m1", a: ADA, b: BEN, winner: ADA, playedAt: now - 2 * day }], now));

    const matches = await store.run((tx) => tx.matches());
    assert.equal(matches.length, 1);
    const match = matches[0];
    assert.equal((await store.run((tx) => tx.match(match.id, true)))?.id, match.id);

    const players = await store.run((tx) => tx.players([ADA, BEN]));
    assert.deepEqual(players.map((p) => p.name).sort(), ["Ada", "Ben"]);

    // Opt-in (0141, Quebec Law 25): nobody is shown until they choose to be,
    // turning it off takes them off again, and a bare row means hidden.
    assert.deepEqual([...(await store.run((tx) => tx.shown()))], []);
    assert.deepEqual(players.map((p) => p.public), [false, false]);
    await store.run((tx) => tx.setPublic(BEN, true, new Date()));
    assert.deepEqual([...(await store.run((tx) => tx.shown()))], [BEN]);
    assert.equal((await store.run((tx) => tx.players([BEN])))[0].public, true);
    await store.run((tx) => tx.setPublic(BEN, false, new Date()));
    assert.deepEqual([...(await store.run((tx) => tx.shown()))], []);
    const [bare] = await admin`insert into public.rating_privacy (player_id) values (${CY}) returning public`;
    assert.equal(bare.public, false, "a row with no choice in it is hidden");
    await store.run((tx) => tx.seeds());
    assert.equal(await store.run((tx) => tx.venueName(VENUE)), "Test Hall");
    assert.equal(await store.run((tx) => tx.venueRole(VENUE, STAFF)), null);
    // "Me" is the account's player records in account_players (0100), read
    // through server_account_get: none for a staff account with no links.
    assert.deepEqual(await store.run((tx) => tx.playersOfAccount(STAFF)), []);
    await admin`insert into auth.users (id) values (${ACCOUNT})`;
    await admin`insert into public.accounts (user_id, display_name) values (${ACCOUNT}, 'Ada')`;
    await admin`insert into public.account_players (user_id, player_id, linked_at) values (${ACCOUNT}, ${CY}, now() - interval '1 day'), (${ACCOUNT}, ${ADA}, now())`;
    assert.deepEqual(await store.run((tx) => tx.playersOfAccount(ACCOUNT)), [CY, ADA], "oldest link first");

    const appeal = await store.run((tx) => tx.addAppeal({ matchId: match.id, playerId: BEN, reason: "I won that one", at: new Date() }));
    assert.equal(appeal.status, "open");
    assert.equal((await store.run((tx) => tx.appealsOn(match.id))).length, 1);
    assert.equal((await store.run((tx) => tx.openAppeals(VENUE))).length, 1);
    // A list goes as JSON: the player's own appeals across their records.
    assert.deepEqual((await store.run((tx) => tx.appealsBy([ADA, BEN]))).map((x) => x.id), [appeal.id]);
    assert.deepEqual(await store.run((tx) => tx.appealsBy([CY])), []);
    assert.deepEqual(await store.run((tx) => tx.appealsBy([])), []);
    assert.equal((await store.run((tx) => tx.appeal(appeal.id, true)))?.id, appeal.id);
    const decided = await store.run((tx) => tx.decideAppeal(appeal.id, { status: "upheld", by: STAFF, note: "Checked the sheet", at: new Date() }));
    assert.equal(decided.status, "upheld");

    await store.run((tx) =>
      tx.correct(
        match.id,
        { winner: BEN, scoreA: 3, scoreB: 5, voided: false },
        { kind: "change-winner", oldWinner: ADA, newWinner: BEN, reason: "Appeal upheld", madeBy: null, appealId: appeal.id },
      ),
    );
    const [changed] = await admin`select winner::text, score_a, score_b, corrected from public.rated_matches where id = ${match.id}`;
    assert.deepEqual({ ...changed }, { winner: BEN, score_a: 3, score_b: 5, corrected: true });

    await store.run((tx) => tx.loadEvent("ev1", () => true));
    await store.run((tx) => tx.eventPlayers("ev1"));
    assert.equal(await store.run((tx) => tx.eventVenue("ev1")), VENUE);
  } finally {
    await admin.end();
  }
});
