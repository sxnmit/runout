// 0247: where an event is played, for its public pages (audit Dec 27, item 1).
// Called the way the server calls it (as runout_server, through the store): the
// event's venue account's listed hall page, its id, name and street address
// only; nothing for a hidden page, an account with no page, an event at no hall
// or no such event; and nobody but runout_server may run it. Also: the sign-up
// summary carries the public copy's start time.

import test from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { freshDatabase, membershipsSeedSql, pgliteStore } from "../src/local.ts";

const OWNER = "0c000000-0000-4000-8000-0000000002a1";
const SHY = "0c000000-0000-4000-8000-0000000002c1";
const ROOM = "0c000000-0000-4000-8000-0000000002c2";
const PAGE = "0c000000-0000-4000-8000-00000000a247";
const OTHER_PAGE = "0c000000-0000-4000-8000-00000000b247";

async function db(): Promise<PGlite> {
  const pg = await freshDatabase();
  await pg.exec(
    membershipsSeedSql({
      users: [{ id: OWNER, name: "Olive Owner" }],
      venues: [
        // The venue account's own name is the staff's, never shown with the event.
        { id: SHY, name: "Shy Lounge back office", staff: [{ userId: OWNER, role: "owner" }] },
        { id: ROOM, name: "Room With No Page", staff: [{ userId: OWNER, role: "owner" }] },
      ],
      events: [
        { id: "evtwhere1", name: "Thursday 9-Ball", keyHash: "1".repeat(64) },
        { id: "evtwhere2", name: "Sunday 8-Ball", keyHash: "2".repeat(64) },
        { id: "evtwhere3", name: "Monday 10-Ball", keyHash: "3".repeat(64) },
      ],
    }),
  );
  await pg.exec(`
    insert into public.venue_profiles (id, name, address_line, city, city_key, region, postal_code, phone, email, about, venue_id)
      values ('${PAGE}', 'Shy Lounge', '1 King St W', 'Toronto', 'toronto', 'ON', 'M5H 1A1', '416-555-0199', 'owner@shy.example', 'Private note', '${SHY}');
    insert into public.venue_profiles (id, name, address_line, city, city_key, region)
      values ('${OTHER_PAGE}', 'Corner Pocket', '9 Queen St', 'Toronto', 'toronto', 'ON');
    insert into public.event_venues (event_id, venue_id, set_by) values ('evtwhere1', '${SHY}', '${OWNER}'), ('evtwhere2', '${ROOM}', '${OWNER}');
  `);
  return pg;
}

test("an event at a hall with a listed page answers the page's id, name and street address, and nothing else", async () => {
  const pg = await db();
  const store = pgliteStore(pg);
  const hall = await store.readEventHall!("evtwhere1");
  assert.deepEqual(hall, { id: PAGE, name: "Shy Lounge", addressLine: "1 King St W", city: "Toronto", region: "ON" });
  // What the function itself answers holds those keys only: no phone, email, postal code, venue account or who linked it.
  await pg.exec("set role runout_server");
  const { rows } = await pg.query<{ hall: Record<string, unknown> }>("select public.server_event_hall_public('evtwhere1') as hall");
  await pg.exec("reset role");
  assert.deepEqual(Object.keys(rows[0].hall).sort(), ["addressLine", "city", "id", "name", "region"]);
  const text = JSON.stringify(rows[0].hall);
  for (const secret of ["416-555-0199", "owner@shy.example", "M5H", "Private note", "back office", SHY, OWNER]) assert.ok(!text.includes(secret), secret);
  await pg.close();
});

test("no hall, a venue account with no page, a hidden page and no such event all answer null alike", async () => {
  const pg = await db();
  const store = pgliteStore(pg);
  assert.equal(await store.readEventHall!("evtwhere2"), null, "venue account with no hall page");
  assert.equal(await store.readEventHall!("evtwhere3"), null, "at no hall");
  assert.equal(await store.readEventHall!("nosuchevt"), null, "no such event");
  await pg.exec(`update public.venue_profiles set hidden = true where id = '${PAGE}'`);
  assert.equal(await store.readEventHall!("evtwhere1"), null, "hidden page");
  // Unhidden, it shows again; moved to another account's page, it follows the event's account.
  await pg.exec(`update public.venue_profiles set hidden = false where id = '${PAGE}'`);
  assert.equal((await store.readEventHall!("evtwhere1"))?.id, PAGE);
  await pg.exec(`update public.venue_profiles set venue_id = null where id = '${PAGE}'; update public.venue_profiles set venue_id = '${SHY}' where id = '${OTHER_PAGE}'`);
  assert.equal((await store.readEventHall!("evtwhere1"))?.name, "Corner Pocket");
  await pg.close();
});

test("only runout_server may run it; the Data API's roles can't", async () => {
  const pg = await db();
  for (const role of ["anon", "authenticated"]) {
    await pg.exec(`reset role; set role ${role}`);
    await assert.rejects(pg.query("select public.server_event_hall_public('evtwhere1')"), /permission denied/, role);
  }
  await pg.exec("reset role");
  for (const role of ["anon", "authenticated"] as const) {
    await assert.rejects(pgliteStore(pg, role).readEventHall!("evtwhere1"), /permission denied/, role);
  }
  await pg.close();
});

test("before 0247 is applied the read answers null instead of failing, so the code can ship first", async () => {
  const pg = await db();
  await pg.exec("drop function public.server_event_hall_public(text)");
  assert.equal(await pgliteStore(pg).readEventHall!("evtwhere1"), null);
  await pg.close();
});

test("the sign-up summary reads the public copy's start time, and none when it has none", async () => {
  const pg = await db();
  await pg.exec(`
    insert into public.signup_settings (event_id, open, cap) values ('evtwhere1', true, 8), ('evtwhere2', true, null);
    update public.tournaments set state = state || '{"startTime": "19:30"}'::jsonb where id = 'evtwhere1';
  `);
  const store = pgliteStore(pg);
  assert.equal((await store.readSignupSummary("evtwhere1"))?.startTime, "19:30");
  assert.equal((await store.readSignupSummary("evtwhere2"))?.startTime, null);
  const both = await store.readSignupSummaries!(["evtwhere1", "evtwhere2"]);
  assert.deepEqual(both.map((r) => r?.startTime), ["19:30", null]);
  await pg.close();
});
