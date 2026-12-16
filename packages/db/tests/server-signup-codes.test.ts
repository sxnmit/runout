// 0018_server_signup_codes.sql: the server's sign-up route gets a private code
// for the sign-up it just wrote, by the same rules as sign_up (0011), through
// one security definer function, and nothing else.

import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { MIGRATION, freshDatabase } from "../src/local.ts";

const KEY = "k".repeat(24);
const CODE = /^[0-9a-f]{32}$/;
const ONLY_THIS_TRANSACTION = /a code is given only to a sign-up made in this transaction/;
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

async function refuses(run: () => Promise<unknown>, message: RegExp) {
  await assert.rejects(run, (e: Error) => message.test(e.message));
}

/** An event with sign-ups open, made the old way as the public role. */
async function event(db: PGlite, id: string, cap: number | null) {
  await db.exec("set role anon");
  await db.query("select public.save_tournament($1, $2, $3, $4, 0)", [
    id,
    KEY,
    JSON.stringify({ id, name: "Thursday", date: "2026-12-17", entryFee: 30, status: "setup" }),
    JSON.stringify({ id }),
  ]);
  await db.query("select public.set_signup($1, $2, true, $3)", [id, KEY, cap]);
  await db.exec("reset role");
}

/** What the route writes for a new sign-up, as runout_server, then the code, all in one transaction. */
async function routeSignUp(db: PGlite, id: string, name: string, phone: string, status = "confirmed") {
  return db.transaction(async (tx) => {
    await tx.query("set local role runout_server");
    await tx.query("select open from public.signup_settings where event_id = $1 for update", [id]);
    // The server works out the phone key itself (cleanSignup); any canonical form does here.
    const player = await tx.query<{ id: string }>("insert into public.players (name, phone, phone_key) values ($1, $2, $3) returning id", [name, phone, phone.replace(/\D/g, "")]);
    const reg = await tx.query<{ id: string }>(
      "insert into public.registrations (event_id, player_id, name, phone, status, created_at) values ($1, $2, $3, $4, $5, clock_timestamp()) returning id",
      [id, player.rows[0].id, name, phone, status],
    );
    const code = await tx.query<{ code: string }>("select public.server_signup_code($1) as code", [reg.rows[0].id]);
    return { registrationId: reg.rows[0].id, code: code.rows[0].code };
  });
}

/** Calls server_signup_code as runout_server in a transaction of its own. */
const codeLater = (db: PGlite, registrationId: string) =>
  db.transaction(async (tx) => {
    await tx.query("set local role runout_server");
    return (await tx.query<{ code: string }>("select public.server_signup_code($1) as code", [registrationId])).rows[0].code;
  });

const asAnon = async <T>(db: PGlite, run: () => Promise<T>) => {
  await db.exec("set role anon");
  try {
    return await run();
  } finally {
    await db.exec("reset role");
  }
};
const mine = (db: PGlite, id: string, code: string) =>
  asAnon(db, async () => (await db.query<{ m: unknown }>("select public.my_signup($1, $2) as m", [id, code])).rows[0].m);
const cancel = (db: PGlite, id: string, code: string) =>
  asAnon(db, async () => (await db.query<{ m: unknown }>("select public.cancel_signup($1, $2) as m", [id, code])).rows[0].m);

test("the route's code is a 32-hex secret, stored only as its sha256, one row per sign-up, and it sees and cancels that sign-up", async () => {
  const db = await freshDatabase();
  await event(db, "srvc0001", 1);
  const ann = await routeSignUp(db, "srvc0001", "Ann", "416-555-0101");
  const ben = await routeSignUp(db, "srvc0001", "Ben", "416-555-0102", "waitlisted");
  assert.match(ann.code, CODE);
  assert.notEqual(ann.code, ben.code);
  const { rows } = await db.query<{ registration_id: string; code_hash: string }>("select registration_id, code_hash from public.signup_codes order by created_at");
  assert.deepEqual(
    rows.map((r) => [r.registration_id, r.code_hash]).sort(),
    [
      [ann.registrationId, sha256(ann.code)],
      [ben.registrationId, sha256(ben.code)],
    ].sort(),
  );
  assert.deepEqual(await mine(db, "srvc0001", ann.code), { name: "Ann", status: "confirmed", withdrawnBy: null });
  assert.deepEqual(await cancel(db, "srvc0001", ann.code), { name: "Ann", status: "withdrawn", withdrawnBy: "player" });
  assert.deepEqual(await mine(db, "srvc0001", ben.code), { name: "Ben", status: "confirmed", withdrawnBy: null }, "Ben moved up");
  await db.close();
});

test("a code only for a sign-up written in the caller's own transaction: never another's, a withdrawn one, a typed-in player or no sign-up", async () => {
  const db = await freshDatabase();
  await event(db, "srvc0002", 4);
  const ann = await routeSignUp(db, "srvc0002", "Ann", "416-555-0101");
  // A later transaction cannot replace Ann's code, so her link keeps working.
  await refuses(() => codeLater(db, ann.registrationId), ONLY_THIS_TRANSACTION);
  assert.deepEqual(await mine(db, "srvc0002", ann.code), { name: "Ann", status: "confirmed", withdrawnBy: null });
  await refuses(() => codeLater(db, "00000000-0000-4000-8000-000000000000"), ONLY_THIS_TRANSACTION);

  // Written in the same transaction but withdrawn, or not a sign-up: still refused.
  await refuses(
    () =>
      db.transaction(async (tx) => {
        await tx.query("set local role runout_server");
        await tx.query("update public.registrations set status = 'withdrawn' where id = $1", [ann.registrationId]);
        await tx.query("select public.server_signup_code($1)", [ann.registrationId]);
      }),
    ONLY_THIS_TRANSACTION,
  );
  const typedIn = await db.transaction(async (tx) => {
    const player = await tx.query<{ id: string }>("insert into public.players (name, phone, phone_key) values ('Cy', '416-555-0103', '4165550103') returning id");
    const reg = await tx.query<{ id: string }>(
      "insert into public.registrations (event_id, player_id, name, phone, status, source) values ('srvc0002', $1, 'Cy', '416-555-0103', 'confirmed', 'director') returning id",
      [player.rows[0].id],
    );
    await tx.query("set local role runout_server");
    try {
      await tx.query("savepoint s");
      await tx.query("select public.server_signup_code($1)", [reg.rows[0].id]);
      return "issued";
    } catch (e) {
      await tx.query("rollback to savepoint s");
      return (e as Error).message;
    }
  });
  assert.match(typedIn, ONLY_THIS_TRANSACTION);
  assert.equal((await db.query("select 1 from public.signup_codes")).rows.length, 1, "only Ann's code was ever kept");
  await db.close();
});

test("the route's rejoin gets a new code and the old link dies; a director's Restore keeps the code", async () => {
  const db = await freshDatabase();
  await event(db, "srvc0003", 2);
  const ann = await routeSignUp(db, "srvc0003", "Ann", "416-555-0101");
  await cancel(db, "srvc0003", ann.code);
  const again = await db.transaction(async (tx) => {
    await tx.query("set local role runout_server");
    await tx.query("select open from public.signup_settings where event_id = 'srvc0003' for update");
    await tx.query("update public.registrations set status = 'confirmed', created_at = clock_timestamp() where id = $1 and status = 'withdrawn'", [ann.registrationId]);
    return (await tx.query<{ code: string }>("select public.server_signup_code($1) as code", [ann.registrationId])).rows[0].code;
  });
  assert.match(again, CODE);
  assert.notEqual(again, ann.code);
  assert.equal(await mine(db, "srvc0003", ann.code), null, "the old link opens nothing");
  assert.deepEqual(await mine(db, "srvc0003", again), { name: "Ann", status: "confirmed", withdrawnBy: null });
  assert.equal((await db.query("select 1 from public.signup_codes")).rows.length, 1, "one code per sign-up");

  // The director removes and restores Ann (status only): her place and her new link stay.
  await asAnon(db, () => db.query("select public.set_registration_status('srvc0003', $1, $2, 'withdrawn')", [KEY, ann.registrationId]));
  await asAnon(db, () => db.query("select public.set_registration_status('srvc0003', $1, $2, 'confirmed')", [KEY, ann.registrationId]));
  assert.deepEqual(await mine(db, "srvc0003", again), { name: "Ann", status: "confirmed", withdrawnBy: null });
  await db.close();
});

test("only runout_server may call it: not the public roles, and not service_role where Supabase has one; 0011's helpers are taken from service_role too", async () => {
  const db = await freshDatabase("create role service_role nologin; alter default privileges in schema public grant all on functions to service_role;");
  for (let run = 0; run < 2; run++) {
    const { rows } = await db.query<{ role: string; fn: string; may: boolean }>(
      `select r.role, f.fn, has_function_privilege(r.role, f.fn, 'execute') as may
         from unnest(array['anon', 'authenticated', 'service_role', 'runout_server']) as r(role)
         cross join unnest(array['public.server_signup_code(uuid)', 'public.signup_by_code(text, text)',
                                 'public.forget_old_signup_code()', 'public.stamp_withdrawal()']) as f(fn)
        where has_function_privilege(r.role, f.fn, 'execute')`,
    );
    assert.deepEqual(rows, [{ role: "runout_server", fn: "public.server_signup_code(uuid)", may: true }], `run ${run + 1}`);
    // The server's login reads nothing of the codes themselves.
    assert.deepEqual(
      (await db.query<{ p: boolean }>("select has_table_privilege('runout_server', 'public.signup_codes', 'select, insert, update, delete') as p")).rows[0].p,
      false,
    );
    await db.exec(MIGRATION);
  }
  await db.close();
});

test("the function runs with an empty search_path as its owner, so a caller's own objects cannot stand in for the ones it uses", async () => {
  const db = await freshDatabase();
  const { rows } = await db.query<{ definer: boolean; config: string[] }>(
    "select prosecdef as definer, proconfig as config from pg_proc where oid = 'public.server_signup_code(uuid)'::regprocedure",
  );
  assert.deepEqual(rows[0], { definer: true, config: ['search_path=""'] });
  await db.close();
});
