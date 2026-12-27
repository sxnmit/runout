// Migration 0246 on PGlite: a venue account's only owner deleting their Runout
// account (decision 0053). The delete answers 'last-owner' and changes nothing;
// with another owner it takes the person off every staff list at once, so a
// queued delete leaves nothing for keep_an_owner to refuse; the retention
// run skips and logs one queued row that can't go instead of failing for
// everyone; and an owner can delete a venue account that keeps nothing.

import test from "node:test";
import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { freshDatabase } from "../src/local.ts";

const ANN = "00000000-0000-4000-8000-0000000000a1";
const BOB = "00000000-0000-4000-8000-0000000000b2";
const CAL = "00000000-0000-4000-8000-0000000000c3";
const DEE = "00000000-0000-4000-8000-0000000000d4";
const HALL = "11111111-0000-4000-8000-000000000001";
const OTHER = "11111111-0000-4000-8000-000000000002";
const PAGE = "22222222-0000-4000-8000-000000000001";
const CONSENTS = JSON.stringify([
  { kind: "terms", version: "v1", granted: true },
  { kind: "privacy", version: "v1", granted: true },
]);

const one = async <T>(db: PGlite, sql: string, params: unknown[] = []) => (await db.query<{ r: T }>(sql, params)).rows[0]?.r;

async function asServer<T>(db: PGlite, fn: () => Promise<T>): Promise<T> {
  await db.exec("reset role; set role runout_server");
  try {
    return await fn();
  } finally {
    await db.exec("reset role");
  }
}
const server = <T>(db: PGlite, sql: string, params: unknown[] = []) => asServer(db, () => one<T>(db, sql, params));
const del = (db: PGlite, user: string) => server<string>(db, "select public.server_account_delete($1) as r", [user]);
const check = (db: PGlite, user: string) => server<{ halls: { venueId: string; name: string; removable: boolean }[] }>(db, "select public.server_account_deletion_check($1) as r", [user]);
const venueDelete = (db: PGlite, user: string, venue: string) => server<string>(db, "select public.server_venue_account_delete($1, $2) as r", [user, venue]);
const purge = (db: PGlite) => server<number>(db, "select public.server_audit_purge(null, now() - interval '2 years') as r");
const audit = async (db: PGlite) =>
  (await db.query<{ action: string; actor: string | null; subject: string | null; detail: Record<string, unknown> }>("select action, actor, subject, detail from public.audit_log order by id")).rows;
const count = (db: PGlite, sql: string, params: unknown[] = []) => one<number>(db, `select count(*)::int as r from ${sql}`, params);

/** Ann owns The Rack alone (Bob is its manager) and Pocket Lounge with Cal; Dee is on no staff. */
async function database() {
  const db = await freshDatabase();
  await db.query(`insert into auth.users (id) values ('${ANN}'), ('${BOB}'), ('${CAL}'), ('${DEE}')`);
  for (const [user, name] of [[ANN, "Ann"], [BOB, "Bob"], [CAL, "Cal"], [DEE, "Dee"]]) {
    await server(db, "select public.server_account_create($1, $2, $3::jsonb) as r", [user, name, CONSENTS]);
  }
  await db.exec(`
    insert into venue.venues (id, name, timezone) values ('${HALL}', 'The Rack', 'America/Toronto'), ('${OTHER}', 'Pocket Lounge', 'America/Toronto');
    insert into venue.staff (venue_id, user_id, role) values
      ('${HALL}', '${ANN}', 'owner'), ('${HALL}', '${BOB}', 'manager'),
      ('${OTHER}', '${ANN}', 'owner'), ('${OTHER}', '${CAL}', 'owner');
    insert into public.venue_profiles (id, name, address_line, city, city_key, venue_id) values ('${PAGE}', 'The Rack', '1 King St', 'Toronto', 'toronto', '${HALL}');
    insert into public.venue_profile_owners (venue_id, user_id) values ('${PAGE}', '${ANN}');
  `);
  return db;
}

test("the only owner: the check names the hall, the delete answers last-owner and changes nothing", async () => {
  const db = await database();
  assert.deepEqual(await check(db, ANN), { halls: [{ venueId: HALL, name: "The Rack", removable: true }] }, "Pocket Lounge has Cal too");
  assert.deepEqual(await check(db, CAL), { halls: [] }, "Cal shares Pocket Lounge with Ann");
  assert.deepEqual(await check(db, BOB), { halls: [] }, "a manager is never the last owner");
  const before = (await audit(db)).length;
  assert.equal(await del(db, ANN), "last-owner");
  assert.equal(await count(db, "public.accounts where user_id = $1", [ANN]), 1, "account kept");
  assert.equal(await count(db, "auth.users where id = $1", [ANN]), 1, "sign-in kept");
  assert.equal(await count(db, "venue.staff where user_id = $1", [ANN]), 2, "still on both staff lists");
  assert.equal(await count(db, "public.venue_profile_owners where user_id = $1", [ANN]), 1);
  assert.equal(await count(db, "public.account_deletions"), 0, "nothing queued");
  assert.equal((await audit(db)).length, before, "nothing audited");
  await db.close();
});

test("with another owner, the delete takes the person off every staff list and hall page at once", async () => {
  const db = await database();
  await db.query("update venue.staff set role = 'owner' where venue_id = $1 and user_id = $2", [HALL, BOB]);
  assert.deepEqual(await check(db, ANN), { halls: [] });
  assert.equal(await del(db, ANN), "deleted");
  assert.equal(await count(db, "venue.staff where user_id = $1", [ANN]), 0);
  assert.equal(await count(db, "venue.staff where role = 'owner'"), 2, "Bob owns The Rack, Cal owns Pocket Lounge");
  assert.equal(await count(db, "public.venue_profile_owners where user_id = $1", [ANN]), 0);
  assert.equal(await count(db, "auth.users where id = $1", [ANN]), 0);
  const left = (await audit(db)).filter((e) => e.action === "venue.left");
  assert.deepEqual(
    left.map((e) => [e.actor, e.subject, e.detail.venueId]).sort(),
    [[ANN, ANN, HALL], [ANN, ANN, OTHER]].sort(),
    "each 'venue.left' names the person as who acted",
  );
  await db.close();
});

test("a queued delete (the auth user can't go here) still takes the person off the staff now", async () => {
  const db = await database();
  await db.query("update venue.staff set role = 'owner' where venue_id = $1 and user_id = $2", [HALL, BOB]);
  await db.exec(`
    create function public.test_no_auth_delete() returns trigger language plpgsql as $$
    begin raise exception 'not allowed' using errcode = '42501'; end $$;
    create trigger test_no_auth_delete before delete on auth.users for each row execute function public.test_no_auth_delete();
  `);
  assert.equal(await del(db, ANN), "queued");
  assert.equal(await count(db, "public.account_deletions where user_id = $1", [ANN]), 1);
  assert.equal(await count(db, "venue.staff where user_id = $1", [ANN]), 0, "off the staff before the auth user goes");
  assert.equal(await count(db, "public.venue_profile_owners where user_id = $1", [ANN]), 0, "and off the hall page");
  assert.equal(await count(db, "public.accounts where user_id = $1", [ANN]), 0);
  // Bob is now The Rack's only owner, and can't leave it: the database keeps an owner, not a deleted account.
  await assert.rejects(db.query("delete from venue.staff where user_id = $1", [BOB]), /at least one owner/);
  // Once the auth user may go, the next run finishes the delete with no error.
  await db.exec("drop trigger test_no_auth_delete on auth.users");
  await purge(db);
  assert.equal(await count(db, "public.account_deletions"), 0);
  assert.equal(await count(db, "auth.users where id = $1", [ANN]), 0);
  await db.close();
});

test("the retention run skips and logs a queued row that can't go, and finishes the others", async () => {
  const db = await database();
  // Rows queued before 0246 (the old delete left Ann on The Rack's staff, its only owner), Cal
  // (nothing in the way) and Dee (asked 40 days ago, also stuck).
  await db.query("update venue.staff set role = 'owner' where venue_id = $1 and user_id = $2", [OTHER, CAL]);
  await db.exec(`
    create function public.test_stuck_dee() returns trigger language plpgsql as $$
    begin if old.id = '${DEE}' then raise exception 'stuck' using errcode = '23503'; end if; return old; end $$;
    create trigger test_stuck_dee before delete on auth.users for each row execute function public.test_stuck_dee();
  `);
  await db.query(
    "insert into public.account_deletions (user_id, requested_at) values ($1, now() - interval '2 days'), ($2, now() - interval '1 day'), ($3, now() - interval '40 days')",
    [ANN, CAL, DEE],
  );
  await assert.doesNotReject(purge(db), "one bad row never fails the run");
  assert.equal(await count(db, "auth.users where id = $1", [CAL]), 0, "Cal's sign-in removed");
  assert.equal(await count(db, "auth.users where id = $1", [ANN]), 1, "Ann's waits");
  assert.equal(await count(db, "venue.staff where venue_id = $1 and user_id = $2 and role = 'owner'", [HALL, ANN]), 1, "its savepoint undid the cascade");
  const rows = (await db.query<{ user_id: string; last_error: string | null; failed: boolean }>(
    "select user_id, last_error, failed_at is not null as failed from public.account_deletions order by user_id",
  )).rows;
  assert.deepEqual(rows, [{ user_id: ANN, last_error: "P0001", failed: true }], "Dee's row left after the queue's period");
  const log = await audit(db);
  const failed = log.filter((e) => e.action === "account.deletion_failed");
  assert.deepEqual(failed.map((e) => [e.subject, e.detail]).sort(), [[ANN, { sqlstate: "P0001" }], [DEE, { sqlstate: "23503" }]].sort());
  assert.equal(JSON.stringify(failed).includes("owner"), false, "the SQLSTATE only, never the message");
  assert.deepEqual(log.filter((e) => e.action === "account.deletion_unfinished").map((e) => e.subject), [DEE]);
  const purged = log.filter((e) => e.action === "audit.purged").at(-1)!;
  assert.deepEqual({ ...purged.detail, before: null }, { before: null, count: 0, deletionsDone: 1, deletionsDropped: 1, deletionsFailed: 2 });
  // The next run tries again, quietly: one audit entry per error, not one per night.
  await purge(db);
  assert.equal((await audit(db)).filter((e) => e.action === "account.deletion_failed").length, 2);
  assert.equal((await audit(db)).filter((e) => e.action === "audit.purged").at(-1)!.detail.deletionsFailed, 1);
  // Once both venues have another owner (Cal's own delete left Ann alone at Pocket Lounge), it finishes.
  await db.query("update venue.staff set role = 'owner' where venue_id = $1 and user_id = $2", [HALL, BOB]);
  await db.query("insert into venue.staff (venue_id, user_id, role) values ($1, $2, 'owner')", [OTHER, BOB]);
  await purge(db);
  assert.equal(await count(db, "public.account_deletions"), 0);
  assert.equal(await count(db, "auth.users where id = $1", [ANN]), 0);
  await db.close();
});

test("venue account delete: owners only, only when it keeps nothing; then the owner can delete their account", async () => {
  const db = await database();
  assert.equal(await venueDelete(db, DEE, HALL), "no-venue", "not on its staff");
  assert.equal(await venueDelete(db, ANN, "11111111-0000-4000-8000-0000000000ff"), "no-venue");
  assert.equal(await venueDelete(db, BOB, HALL), "not-owner", "a manager can't");
  // A member's record is kept: refused, nothing changed.
  await db.exec(`
    insert into public.membership_plans (id, venue_id, name, price_cents, currency, "interval") values ('33333333-0000-4000-8000-000000000001', '${HALL}', 'Monthly', 2500, 'CAD', 'month');
    insert into public.memberships (plan_id, venue_id, user_id, status, price_cents) values ('33333333-0000-4000-8000-000000000001', '${HALL}', '${DEE}', 'cancelled', 2500);
  `);
  assert.deepEqual(await check(db, ANN), { halls: [{ venueId: HALL, name: "The Rack", removable: false }] });
  assert.equal(await venueDelete(db, ANN, HALL), "has-records");
  assert.equal(await count(db, "venue.venues where id = $1", [HALL]), 1);
  // A table session is kept too.
  await db.exec(`delete from public.memberships`);
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [ANN]);
  await db.query("insert into venue.sessions (venue_id, currency, label) values ($1, 'CAD', 'Bar tab')", [HALL]);
  await db.query("select set_config('request.jwt.claim.sub', '', false)");
  assert.equal(await venueDelete(db, ANN, HALL), "has-records");
  await db.exec(`delete from venue.sessions`);
  // Plans with no members, tables and staff go; the hall page stays, unlinked.
  assert.deepEqual(await check(db, ANN), { halls: [{ venueId: HALL, name: "The Rack", removable: true }] });
  assert.equal(await venueDelete(db, ANN, HALL), "deleted");
  assert.equal(await count(db, "venue.venues where id = $1", [HALL]), 0);
  assert.equal(await count(db, "venue.staff where venue_id = $1", [HALL]), 0);
  assert.equal(await count(db, "public.membership_plans"), 0);
  assert.equal(await one(db, "select venue_id as r from public.venue_profiles where id = $1", [PAGE]), null);
  const log = await audit(db);
  assert.deepEqual(log.filter((e) => e.action === "venue.deleted").map((e) => [e.actor, e.subject, e.detail]), [[ANN, ANN, { venueId: HALL }]]);
  assert.ok(log.some((e) => e.action === "venue.left" && e.subject === BOB && e.actor === ANN), "Bob's removal names Ann");
  assert.equal(await del(db, ANN), "deleted");
  await db.close();
});

test("who may run 0246's functions: runout_server, and its helpers nobody", async () => {
  const db = await database();
  for (const role of ["anon", "authenticated"]) {
    await db.exec(`reset role; set role ${role}`);
    for (const call of [
      `select public.server_account_deletion_check('${ANN}')`,
      `select public.server_venue_account_delete('${ANN}', '${HALL}')`,
      `select public.account_sole_owned_venues('${ANN}')`,
      `select public.venue_keeps_records('${HALL}')`,
    ]) {
      await assert.rejects(db.query(call), /permission denied/, `${role}: ${call}`);
    }
  }
  await db.exec("reset role; set role runout_server");
  await assert.rejects(db.query(`select public.account_sole_owned_venues('${ANN}')`), /permission denied/);
  await assert.rejects(db.query(`select public.venue_keeps_records('${HALL}')`), /permission denied/);
  await db.exec("reset role");
  await db.close();
});
