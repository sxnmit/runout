// After an admin merges two signed-up records of one person (0245, decision
// 0052), the merged-away record's phone still signs that person up, on a real
// Postgres 16 through the real routes and stores (and the old functions the
// web app calls). The pointer keeps its phone, but its sign-ups and teams now
// name the kept record, so every "this phone's sign-up" lookup has to go
// through the kept record (Reviewer on PR 414, Dec 27): a new event gets a
// sign-up with its own private code, an event the person is already on
// answers "listed", a withdrawn sign-up comes back, and a league join sees the
// person's team this season. Each of these failed on the first version (a
// 500 from a null code or a duplicate row).
//
// Off unless RUNOUT_PG_BIN names a Postgres 16 bin folder (CI's races job sets it).

import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { startCluster, supabaseLike, type Cluster } from "@runout/db/cluster";
import { postgresConnection, postgresStore } from "@runout/db/server";
import { leagueStoreOver } from "@runout/db/league";
import type { SignupInput } from "@runout/domain/signup";
import { handle, handleLeague, type LeagueDeps } from "../src/server/index.ts";

const BIN = process.env.RUNOUT_PG_BIN;
const skip = BIN ? false : "set RUNOUT_PG_BIN to a Postgres 16 bin folder to run these";
const LIMITS_SECRET = "test-only limits secret, 32 chars or more";
const KEY = "k".repeat(24);
const ADMIN = "00000000-0000-4000-8000-0000000000a1";
const DEE_PHONE = "416 555 0104";
const DEANNA_PHONE = "647 555 0199";

let cluster: Cluster | null = null;
let databases = 0;

before(() => {
  if (!BIN) return;
  cluster = startCluster(BIN);
  cluster.createDatabase("base");
  cluster.psqlFile(
    "base",
    supabaseLike(`
      alter role runout_server login;
      insert into auth.users (id) values ('${ADMIN}');
      insert into public.accounts (user_id, display_name) values ('${ADMIN}', 'Ada Admin');
      insert into public.account_roles (user_id, role) values ('${ADMIN}', 'admin');
    `),
  );
});
after(() => cluster?.stop());

type Answer = { status: number; body: { data?: Record<string, unknown> & { status?: string; code?: string }; error?: { code: string; message: string } } };

const person = (name: string, phone: string): SignupInput => ({ name, phone, email: "", fargoRating: null, skill: null, fargoId: "" });

function arena() {
  const { dir, port } = cluster as Cluster;
  const database = `merge_signups_${++databases}`;
  cluster?.createDatabase(database, "base");
  const target = { host: dir, port, user: "runout_server", database };
  const store = postgresStore(target);
  const deps: LeagueDeps = { store, league: leagueStoreOver(postgresConnection(target)), limits: { secret: LIMITS_SECRET } };
  const admin = postgres({ host: dir, port, user: "postgres", database, max: 2, onnotice: () => {} });
  let caller = 0;
  /** Every call from its own address, so no per-network limit decides it. */
  const ip = () => `192.0.2.${++caller}`;
  const join = async (id: string, p: SignupInput): Promise<Answer> => {
    const res = await handle(
      new Request(`http://localhost/api/v1/events/${id}/signups`, { method: "POST", headers: { "content-type": "application/json", "x-real-ip": ip() }, body: JSON.stringify(p) }),
      { store, limits: { secret: LIMITS_SECRET } },
    );
    return { status: res.status, body: (await res.json()) as Answer["body"] };
  };
  const league = async (method: string, path: string, body?: unknown, key?: string): Promise<Answer> => {
    const headers: Record<string, string> = { "x-forwarded-for": ip() };
    if (body !== undefined) headers["content-type"] = "application/json";
    if (key) headers.authorization = `Bearer ${key}`;
    const res = await handleLeague(new Request(`http://localhost${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), deps);
    return { status: res.status, body: (await res.json()) as Answer["body"] };
  };
  /** As the public role, the way the web app reaches the old functions. */
  const asAnon = <T>(fn: (tx: postgres.TransactionSql) => Promise<T>) =>
    admin.begin(async (tx) => {
      await tx`set local role anon`;
      return fn(tx);
    }) as Promise<T>;
  /** An event its director saved, with sign-ups open. */
  const event = (id: string) =>
    asAnon(async (tx) => {
      const state = { id, name: `Night ${id}`, status: "setup", updatedAt: 1 };
      await tx`select public.save_tournament(${id}, ${KEY}, ${tx.json(state)}, ${tx.json(state)}, 0)`;
      await tx`select public.set_signup(${id}, ${KEY}, true, null)`;
    });
  const playerOf = async (phoneKey: string) => (await admin<{ id: string }[]>`select id from public.players where phone_key = ${phoneKey}`)[0].id;
  /** An admin's merge of two records, as the server makes it: preview, then the merge with its token. */
  const merge = (a: string, b: string) =>
    admin.begin(async (tx) => {
      await tx`set local role runout_server`;
      const [{ plan }] = await tx<{ plan: { token: string; keep: { id: string }; clashes: unknown[] } }[]>`select public.server_admin_player_merge_preview(${ADMIN}, ${a}, ${b}) as plan`;
      assert.deepEqual(plan.clashes, []);
      const [{ r }] = await tx<{ r: { status: string; keepId: string } }[]>`select public.server_admin_player_merge(${ADMIN}, ${a}, ${b}, ${plan.token}) as r`;
      assert.equal(r.status, "merged");
      return r.keepId;
    }) as Promise<string>;
  const rows = (id: string) =>
    admin<{ id: string; player_id: string; status: string; phone: string }[]>`
      select id, player_id, status, phone from public.registrations where event_id = ${id} and source = 'signup' order by created_at, id`;
  /** The status the private code opens (0011's my_signup), or null when it opens nothing. */
  const mine = async (id: string, code: string) => (await admin<{ s: string | null }[]>`select public.my_signup(${id}, ${code}) ->> 'status' as s`)[0].s;
  return { join, league, asAnon, event, playerOf, merge, rows, mine, admin };
}

/** Dee signed up first with one phone, Deanna later with another, each for their own night; an admin merges them (Dee's record stays). */
async function mergedDee(a: ReturnType<typeof arena>) {
  await a.event("deenight1");
  await a.event("deanight1");
  assert.equal((await a.join("deenight1", person("Dee Ray", DEE_PHONE))).status, 200);
  assert.equal((await a.join("deanight1", person("Deanna Ray", DEANNA_PHONE))).status, 200);
  const dee = await a.playerOf("4165550104");
  const deanna = await a.playerOf("6475550199");
  assert.equal(await a.merge(deanna, dee), dee, "the older record stays");
  assert.equal((await a.rows("deanight1"))[0].player_id, dee, "Deanna's sign-up moved to the kept record");
  return { dee, deanna };
}

test("the merged-away phone signs up for a new event through the route: one sign-up on the kept record, with a private code that opens it", { skip }, async () => {
  const a = arena();
  const { dee } = await mergedDee(a);
  await a.event("newnight1");
  const r = await a.join("newnight1", person("Deanna Ray", DEANNA_PHONE));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.data?.status, "confirmed");
  assert.match(String(r.body.data?.code), /^[0-9a-f]{32}$/, "the sign-up gets its own private code");
  const [row] = await a.rows("newnight1");
  assert.equal(row.player_id, dee);
  assert.equal(await a.mine("newnight1", String(r.body.data?.code)), "confirmed");
  await a.admin.end();
});

test("the merged-away phone on an event the person is already on answers listed; after a withdrawal it comes back on the same sign-up", { skip }, async () => {
  const a = arena();
  const { dee } = await mergedDee(a);
  const listed = await a.join("deanight1", person("Deanna Ray", DEANNA_PHONE));
  assert.equal(listed.status, 200, JSON.stringify(listed.body));
  assert.equal(listed.body.data?.status, "listed");
  // Dee's own phone on Deanna's (moved) night is the same person too.
  assert.equal((await a.join("deanight1", person("Dee Ray", DEE_PHONE))).body.data?.status, "listed");
  assert.equal((await a.rows("deanight1")).length, 1, "no second row");
  const [before] = await a.rows("deanight1");
  await a.admin`update public.registrations set status = 'withdrawn' where id = ${before.id}`;
  const back = await a.join("deanight1", person("Deanna Ray", DEANNA_PHONE));
  assert.equal(back.status, 200, JSON.stringify(back.body));
  assert.equal(back.body.data?.status, "confirmed");
  const after = await a.rows("deanight1");
  assert.deepEqual(after.map((x) => [x.id, x.player_id, x.status]), [[before.id, dee, "confirmed"]], "the same sign-up came back");
  assert.equal(await a.mine("deanight1", String(back.body.data?.code)), "confirmed");
  await a.admin.end();
});

test("the old functions follow the pointer too: sign_up gives a new event's sign-up a code, register_player answers listed", { skip }, async () => {
  const a = arena();
  const { dee } = await mergedDee(a);
  await a.event("oldnight1");
  const [{ code }] = await a.asAnon((tx) => tx<{ code: string | null }[]>`select public.sign_up('oldnight1', 'Deanna Ray', ${DEANNA_PHONE}) ->> 'code' as code`);
  assert.match(String(code), /^[0-9a-f]{32}$/);
  assert.equal((await a.rows("oldnight1"))[0].player_id, dee);
  assert.equal(await a.mine("oldnight1", String(code)), "confirmed");
  const [{ s }] = await a.asAnon((tx) => tx<{ s: string }[]>`select public.register_player('deanight1', 'Deanna Ray', ${DEANNA_PHONE}) ->> 'status' as s`);
  assert.equal(s, "listed");
  const [{ s: again }] = await a.asAnon((tx) => tx<{ s: string }[]>`select public.sign_up('deanight1', 'Deanna Ray', ${DEANNA_PHONE}) ->> 'status' as s`);
  assert.equal(again, "listed");
  assert.equal((await a.rows("deanight1")).length, 1);
  await a.admin.end();
});

test("a league join with the merged-away phone sees the person's team this season (refused in words, not a 500); with no team it lands on the kept record", { skip }, async () => {
  const a = arena();
  const made = (await a.league("POST", "/api/v1/leagues", { name: "Tuesday 8-ball" })).body.data as { league: { id: string }; operatorKey: string };
  const L = `/api/v1/leagues/${made.league.id}`;
  const season = async (name: string) => {
    const s = (await a.league("POST", `${L}/seasons`, { name, startsOn: "2027-01-12", weekday: 2, rosterMin: 1, rosterMax: 8 }, made.operatorKey)).body.data as { season: { id: string } };
    const S = `${L}/seasons/${s.season.id}`;
    const div = ((await a.league("POST", `${S}/divisions`, { name: "A" }, made.operatorKey)).body.data as { division: { id: string } }).division.id;
    await a.league("POST", `${S}/status`, { status: "open" }, made.operatorKey);
    const team = async (team: string, captain: string, phone: string) =>
      (await a.league("POST", `${S}/teams`, { name: team, divisionId: div, captain: { name: captain, phone } })).body.data as { team: { id: string }; joinCode: string };
    return { id: s.season.id, team };
  };
  const winter = await season("Winter");
  // Dee captains Sharks (her record is made here, first); Deanna signs up for a night later.
  await winter.team("Sharks", "Dee Ray", DEE_PHONE);
  const rails = await winter.team("Rails", "Olu Ade", "416 555 0106");
  await a.event("deanight1");
  assert.equal((await a.join("deanight1", person("Deanna Ray", DEANNA_PHONE))).status, 200);
  const dee = await a.playerOf("4165550104");
  assert.equal(await a.merge(await a.playerOf("6475550199"), dee), dee);

  const refused = await a.league("POST", "/api/v1/leagues/join", { code: rails.joinCode, name: "Deanna Ray", phone: DEANNA_PHONE });
  assert.equal(refused.status, 422, JSON.stringify(refused.body));
  assert.match(refused.body.error?.message ?? "", /already on a team this season/);

  const spring = await season("Spring");
  const sharks2 = await spring.team("Sharks 2", "Olu Ade", "416 555 0106");
  const joined = await a.league("POST", "/api/v1/leagues/join", { code: sharks2.joinCode, name: "Deanna Ray", phone: DEANNA_PHONE });
  assert.equal(joined.status, 201, JSON.stringify(joined.body));
  const onTeam = await a.admin<{ player_id: string }[]>`select player_id from league.roster where team_id = ${sharks2.team.id} and display_name = 'Deanna Ray'`;
  assert.deepEqual([...onTeam], [{ player_id: dee }]);
  await a.admin.end();
});
