// GET /api/v1/events/upcoming on a real Postgres 16, through the pooled connection the deployed
// server uses (postgresStore), which sends every parameter as text and pipelines a batch. The
// two reads this route adds (upcomingEvents: many halls in one statement; readSignupSummaries:
// many summaries in one round trip) only show a missing cast or a batching mistake here.
//
// Off unless RUNOUT_PG_BIN names a Postgres 16 bin folder (CI's races job sets it).
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { startCluster, supabaseLike, type Cluster } from "@runout/db/cluster";
import { postgresStore } from "@runout/db/server";
import { handle, handleUpcoming } from "../src/server/index.ts";
import type { SignupSummary } from "../src/contract.ts";
import type { UpcomingReply } from "../src/upcoming-contract.ts";

const BIN = process.env.RUNOUT_PG_BIN;
const skip = BIN ? false : "set RUNOUT_PG_BIN to a Postgres 16 bin folder to run the real Postgres checks";
const STAFF = "0c000000-0000-4000-8000-0000000000a1";
const SHY = "0c000000-0000-4000-8000-00000000a001";
const CUE = "0c000000-0000-4000-8000-00000000a002";
const HID = "0c000000-0000-4000-8000-00000000a003";
const NOW = Date.parse("2026-12-19T01:00:00Z");
const LIMITS_SECRET = "test-only limits secret, 32 chars or more";
let cluster: Cluster | null = null;

before(() => {
  if (!BIN) return;
  cluster = startCluster(BIN);
  cluster.createDatabase("upc");
  cluster.psqlFile(
    "upc",
    supabaseLike(`alter role runout_server login;
      insert into auth.users (id) values ('${STAFF}');
      insert into public.venue_profiles (id, name, address_line, city, city_key, latitude, longitude, hidden) values
        ('${SHY}', 'Shy Lounge', '1 King St W', 'Toronto', 'toronto', 43.6487, -79.3774, false),
        ('${CUE}', 'Cue Club', '9 Queen St E', 'Toronto', 'toronto', 43.6532, -79.3832, false),
        ('${HID}', 'Back Room', '5 Bay St', 'Toronto', 'toronto', 43.65, -79.38, true);
      insert into public.venue_events (venue_id, title, starts_at, event_id) values
        ('${SHY}', 'Friday 9-ball', '2026-12-20T00:00:00Z', 'fri9ball01'),
        ('${CUE}', 'Saturday 8-ball', '2026-12-19T23:00:00Z', 'sat8ball01'),
        ('${CUE}', 'House game', '2026-12-21T00:00:00Z', null),
        ('${HID}', 'Secret game', '2026-12-19T23:30:00Z', null);
      insert into public.tournaments (id, state) values
        ('fri9ball01', '{"id":"fri9ball01","name":"Friday 9-ball","date":"2026-12-19","entryFee":25}'),
        ('sat8ball01', '{"id":"sat8ball01","name":"Saturday 8-ball","date":"2026-12-19","entryFee":0}');
      insert into public.signup_settings (event_id, open, cap) values ('fri9ball01', true, 16), ('sat8ball01', false, null);
      `),
  );
});
after(() => cluster?.stop());

test("the upcoming route's reads on real Postgres: text parameters, one statement for the halls, one batch for the summaries", { skip }, async () => {
  const { dir, port } = cluster as Cluster;
  const store = postgresStore({ host: dir, port, user: "runout_server", database: "upc" });
  const v = store.venues!;
  const at = new Date(NOW);

  const byHall = await v.upcomingEvents([SHY, CUE, HID, "0c000000-0000-4000-8000-00000000ffff"], at);
  assert.deepEqual([...byHall.keys()].sort(), [SHY, CUE].sort());
  assert.deepEqual(byHall.get(CUE)!.map((e) => [e.title, e.eventId]), [["Saturday 8-ball", "sat8ball01"], ["House game", null]]);
  assert.deepEqual((await v.upcomingEvents([], at)).size, 0);

  const sums = await store.readSignupSummaries!(["fri9ball01", "none000001", "sat8ball01"]);
  assert.equal(sums.length, 3);
  assert.equal(sums[0]?.entryFee, 25);
  assert.equal(sums[0]?.cap, 16);
  assert.equal(sums[1], null);
  assert.equal(sums[2]?.open, false);
  assert.deepEqual(await store.readSignupSummaries!([]), []);

  const deps = { store, limits: { secret: LIMITS_SECRET }, now: () => NOW };
  const response = await handleUpcoming(new Request("http://localhost/api/v1/events/upcoming?city=Toronto", { headers: { "x-real-ip": "203.0.113.5" } }), deps);
  assert.equal(response.status, 200);
  const reply = ((await response.json()) as { data: UpcomingReply }).data;
  assert.deepEqual(reply.events.map((e) => e.title), ["Saturday 8-ball", "Friday 9-ball", "House game"]);
  const signup = await handle(new Request("http://localhost/api/v1/events/fri9ball01/signup", { headers: { "x-real-ip": "203.0.113.5" } }), deps);
  const s = ((await signup.json()) as { data: SignupSummary }).data;
  const fri = reply.events.find((e) => e.eventId === "fri9ball01")!.runout!;
  assert.equal(fri.entryFee, s.entryFee);
  assert.equal(fri.spotsLeft, 16 - s.confirmed.length);
  assert.equal(reply.events.find((e) => e.eventId === "sat8ball01")!.runout!.open, false);
});
