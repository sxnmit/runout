// Real races between a sign-up coming back and a save, on a real Postgres 16
// with one connection per caller, the server's routes connected as
// runout_server the way the deployed server is. PGlite is a single
// connection, so it cannot race; these can.
//
// Off unless RUNOUT_PG_BIN names a Postgres 16 bin folder (CI's races job
// sets it): see packages/db/src/cluster.ts.
//
// The case (Backend QA on #131): a player withdrew but is still in the
// director's list (their registration is linked to an entry), and comes back
// (a new sign-up with the same phone, or the director's Restore) at the
// moment a save drops them from the list. 0010's trigger takes the event row
// when a withdrawn sign-up comes back, and the save holds the event row and
// then unlinks that registration (0003). If the way back locked the
// registration row before the event row, each would wait on the other and
// Postgres would roll one back: the save's player rows (rows_error 40P01) or
// the sign-up. Every way back now takes the event row first.
//
// To make the order certain, a holder locks the registration row, the way
// back is seen waiting, then the save starts and is seen waiting, and only
// then the holder lets go. deadlock_timeout is 50 ms here, so a deadlock is
// found well before the save's 300 ms lock limit (0003) would end it another
// way.

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { startCluster, supabaseLike, type Cluster } from "@runout/db/cluster";
import { postgresStore } from "@runout/db/server";
import type { SignupInput } from "@runout/domain/signup";
import { handle } from "../src/server/index.ts";

const BIN = process.env.RUNOUT_PG_BIN;
const skip = BIN ? false : "set RUNOUT_PG_BIN to a Postgres 16 bin folder to run the real races";

const LIMITS_SECRET = "test-only limits secret, 32 chars or more";
const KEY = "k".repeat(24);
const PHONE = "416-555-0177";

let cluster: Cluster | null = null;
let databases = 0;

before(() => {
  if (!BIN) return;
  cluster = startCluster(BIN);
  cluster.createDatabase("base");
  cluster.psqlFile("base", supabaseLike("alter role runout_server login;"));
});

after(() => cluster?.stop());

const pat: SignupInput = { name: "Pat", phone: PHONE, email: "", fargoRating: null, skill: null, fargoId: "" };

type Answer = { status: number; body: { data?: unknown; error?: { code: string; message: string } } };
type Saved = { status: string; rev: number };

/** A fresh database with one server connection, the old path's connections and an admin connection. */
function arena() {
  const { dir, port } = cluster as Cluster;
  const database = `lifecycle_race_${++databases}`;
  cluster?.createDatabase(database, "base");
  // Before anyone connects, so every session gets it.
  cluster?.psqlFile(database, `alter database ${database} set deadlock_timeout = '50ms';`);
  const admin = postgres({ host: dir, port, user: "postgres", database, max: 4, onnotice: () => {} });
  const legacy = postgres({ host: dir, port, user: "postgres", database, max: 4, onnotice: () => {} });
  const store = postgresStore({ host: dir, port, user: "runout_server", database });
  const call = async (method: string, path: string, body: unknown, headers: Record<string, string>): Promise<Answer> => {
    const response = await handle(
      new Request(`http://localhost${path}`, { method, headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }),
      { store, limits: { secret: LIMITS_SECRET } },
    );
    return { status: response.status, body: (await response.json()) as Answer["body"] };
  };
  const join = (id: string) => call("POST", `/api/v1/events/${id}/signups`, pat, { "x-real-ip": "192.0.2.17" });
  const putBack = (id: string, registrationId: string) =>
    call("PATCH", `/api/v1/events/${id}/signups/${registrationId}`, { status: "confirmed" }, { authorization: `Bearer ${KEY}`, "x-real-ip": "198.51.100.7" });
  /** Runs `fn` as the public role, the way the web app reaches the old functions. */
  const asAnon = <T>(fn: (tx: postgres.TransactionSql) => Promise<T>) =>
    legacy.begin(async (tx) => {
      await tx`set local role anon`;
      return fn(tx);
    }) as Promise<T>;
  /** The director's save, the old way, of a list holding `players`. */
  const save = (id: string, rev: number, players: unknown[]) =>
    asAnon(async (tx) => {
      const state = { id, name: "Race night", status: "setup", updatedAt: rev + 1, players };
      const [{ r }] = await tx<{ r: Saved }[]>`select public.save_tournament(${id}, ${KEY}, ${tx.json(state)}, ${tx.json(state)}, ${rev}) as r`;
      return r;
    });
  /** Waits until `waiting` connections are blocked on a lock, or fails after 10 seconds. */
  const blocked = async (waiting: number) => {
    for (let i = 0; i < 200; i++) {
      const [{ count: seen }] = await admin<{ count: number }[]>`
        select count(*)::int as count from pg_stat_activity where datname = ${database} and wait_event_type = 'Lock'`;
      if (seen >= waiting) return;
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.fail(`${waiting} callers never all waited on a lock`);
  };
  /** Holds the registration row's lock until the returned function is called. */
  const hold = async (registrationId: string) => {
    const holder = await admin.reserve();
    await holder`begin`;
    await holder`select 1 from public.registrations where id = ${registrationId} for update`;
    return async () => {
      await holder`commit`;
      holder.release();
    };
  };
  /**
   * An event with sign-ups open, where Pat signed up, was added to the
   * director's list (entry e1, linked to the sign-up) and then withdrew.
   * Saved at revision 2; answers Pat's registration id.
   */
  const withdrawnButListed = async (id: string) => {
    assert.deepEqual(await save(id, 0, []), { status: "saved", rev: 1 });
    await asAnon((tx) => tx`select public.set_signup(${id}, ${KEY}, true, null)`);
    const joined = await join(id);
    assert.equal(joined.status, 200, JSON.stringify(joined.body));
    const [{ id: registrationId }] = await admin<{ id: string }[]>`select id from public.registrations where event_id = ${id} and source = 'signup'`;
    assert.deepEqual(await save(id, 1, [{ id: "e1", name: "Pat", registrationId }]), { status: "saved", rev: 2 });
    await asAnon((tx) => tx`select public.set_registration_status(${id}, ${KEY}, ${registrationId}::uuid, 'withdrawn')`);
    const [row] = await admin<{ status: string; entry_id: string | null }[]>`select status, entry_id from public.registrations where id = ${registrationId}`;
    assert.deepEqual({ ...row }, { status: "withdrawn", entry_id: "e1" }, "withdrawn, still linked to the list");
    return registrationId;
  };
  const close = async () => {
    await admin.end();
    await legacy.end();
  };
  return { admin, join, putBack, asAnon, save, blocked, hold, withdrawnButListed, close };
}

type Arena = ReturnType<typeof arena>;

/**
 * Pat comes back by `wayBack` while the director saves a list without Pat.
 * Both must go through: Pat holds a spot again, unlinked from the list, and
 * the save's player rows were written (no rows_error).
 */
async function comesBackDuringSave(id: string, wayBack: (a: Arena, registrationId: string) => Promise<void>) {
  const a = arena();
  try {
    const registrationId = await a.withdrawnButListed(id);
    const release = await a.hold(registrationId);
    const back = wayBack(a, registrationId);
    await a.blocked(1);
    const saving = a.save(id, 2, []);
    await a.blocked(2);
    await release();
    const [, saved] = await Promise.all([back, saving]);
    assert.deepEqual(saved, { status: "saved", rev: 3 });
    const [keys] = await a.admin<{ rows_rev: number; rows_error: string | null }[]>`select rows_rev, rows_error from public.tournament_keys where id = ${id}`;
    assert.deepEqual({ ...keys }, { rows_rev: 3, rows_error: null }, "the save wrote its player rows");
    const [row] = await a.admin<{ status: string; entry_id: string | null }[]>`select status, entry_id from public.registrations where id = ${registrationId}`;
    assert.deepEqual({ ...row }, { status: "confirmed", entry_id: null }, "Pat is back on the sign-up list and off the director's list");
  } finally {
    await a.close();
  }
}

test("race: a withdrawn player signing up again through the server while a save drops them: both go through, no deadlock", { skip }, async () => {
  await comesBackDuringSave("lrace001", async (a) => {
    const answer = await a.join("lrace001");
    // Since #137 a place on the list comes back with its private code.
    const { code, ...rest } = (answer.body.data ?? {}) as { code?: string };
    assert.deepEqual([answer.status, rest], [200, { status: "confirmed" }], JSON.stringify(answer.body));
    assert.match(String(code), /^[0-9a-f]{32}$/);
  });
});

test("race: a withdrawn player signing up again the old way (register_player) while a save drops them: both go through, no deadlock", { skip }, async () => {
  await comesBackDuringSave("lrace002", async (a) => {
    const [{ r }] = await a.asAnon((tx) => tx<{ r: { status: string } }[]>`select public.register_player('lrace002', 'Pat', ${PHONE}) as r`);
    assert.deepEqual(r, { status: "confirmed" });
  });
});

test("race: the director putting a withdrawn player back through the server while a save drops them: both go through, no deadlock", { skip }, async () => {
  await comesBackDuringSave("lrace003", async (a, registrationId) => {
    const answer = await a.putBack("lrace003", registrationId);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
  });
});

test("race: the director putting a withdrawn player back the old way (set_registration_status) while a save drops them: both go through, no deadlock", { skip }, async () => {
  await comesBackDuringSave("lrace004", async (a, registrationId) => {
    await a.asAnon((tx) => tx`select public.set_registration_status('lrace004', ${KEY}, ${registrationId}::uuid, 'confirmed')`);
  });
});
