// Races around deleting and cancelling an event (0010_event_lifecycle.sql), on
// a real Postgres server. PGlite has one connection, so it runs every call one
// after another and cannot show a deadlock or a call waiting on another's lock.
//
// Skipped unless RUNOUT_TEST_PG names a throwaway local server, as a libpq
// connection string for a superuser, for example
//   RUNOUT_TEST_PG="host=/tmp/pg/sock user=postgres" node --test tests/postgres.test.ts
// with `psql` on the PATH (or RUNOUT_TEST_PSQL). It refuses any server not on
// this machine, makes its own database there and drops it at the end.

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { addPlayer, createTournament, toPublic, type Tournament } from "@runout/domain/engine";
import { cancelEvent } from "@runout/domain/lifecycle";
import { MIGRATION, SUPABASE_SETUP } from "../src/local.ts";

const SERVER = process.env.RUNOUT_TEST_PG;
const PSQL = process.env.RUNOUT_TEST_PSQL ?? "psql";
const DB = `runout_race_${process.pid}`;
const KEY = "k".repeat(24);

type Run = { out: string; err: string };

/** Runs `sql` in one psql session, in `dbname`. Never throws: errors come back in `err`. */
function psql(sql: string, dbname = DB): Promise<Run> {
  return new Promise((resolve, reject) => {
    const child = spawn(PSQL, ["-X", "-q", "-tA", "-v", "ON_ERROR_STOP=1", `${SERVER} dbname=${dbname}`], {
      // Only errors on stderr: the scripts' "already exists, skipping" notices are expected.
      env: { ...process.env, PGOPTIONS: "-c client_min_messages=error" },
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", reject);
    child.on("close", () => resolve({ out: out.trim(), err: err.trim() }));
    child.stdin.end(sql);
  });
}

/** `sql` run in its own session, as the app's public role, started `ms` from now. */
const anonAfter = (ms: number, sql: string) =>
  new Promise<Run>((resolve) => setTimeout(() => resolve(psql(`set role anon;\n${sql}`)), ms));

/** The value of a one-row query, failing the test on any error. */
async function value(sql: string): Promise<string> {
  const r = await psql(sql);
  assert.equal(r.err, "", r.err);
  return r.out;
}

const json = (x: unknown) => `$j$${JSON.stringify(x)}$j$::jsonb`;

let seed = 0;
function rng() {
  let s = ++seed * 7919;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** A lives event with two typed-in players, saved at revision 1, with sign-ups open. */
async function liveEvent(cap: number | null = null): Promise<Tournament> {
  const r = rng();
  let t = createTournament({ name: "Race night", date: "2026-12-17" }, r);
  t = addPlayer(t, { name: "Typed One", lives: 2 }, r);
  t = addPlayer(t, { name: "Typed Two", lives: 2 }, r);
  await value(`set role anon;
    select public.save_tournament('${t.id}', '${KEY}', ${json(toPublic(t))}, ${json(t)}, 0);
    select public.set_signup('${t.id}', '${KEY}', true, ${cap ?? "null"});`);
  return t;
}

const register = (id: string, name: string, phone: string) => `select public.register_player('${id}', '${name}', '${phone}') ->> 'status';`;
const remove = (id: string) => `select public.delete_event('${id}', '${KEY}') ->> 'status';`;

/** Rows left anywhere for the event, and how many people with a phone exist at all. */
const leftFor = (id: string) =>
  value(`select (select count(*) from public.tournaments where id = '${id}')
     + (select count(*) from public.registrations where event_id = '${id}')
     + (select count(*) from public.players where only_in_event = '${id}')
     + (select count(*) from public.matches where event_id = '${id}')`);

describe("races on a real Postgres server", { skip: !SERVER && "set RUNOUT_TEST_PG to a throwaway local server to run these" }, () => {
  before(async () => {
    // Never anything but a server on this machine: a socket, or the loopback address.
    const where = await psql("select coalesce(host(inet_server_addr()), 'socket')", "postgres");
    assert.equal(where.err, "", where.err);
    assert.ok(["socket", "127.0.0.1", "::1"].includes(where.out), `RUNOUT_TEST_PG points at ${where.out}, not this machine. Use a throwaway local server.`);
    const made = await psql(`create database ${DB};`, "postgres");
    assert.equal(made.err, "", made.err);
    const setUp = await psql(`${SUPABASE_SETUP}\n${MIGRATION}`);
    assert.equal(setUp.err, "", setUp.err);
  });

  after(async () => {
    if (SERVER) await psql(`drop database if exists ${DB} with (force);`, "postgres");
  });

  test("a delete goes through when typed-in players won or broke a recorded rack", async () => {
    const t = await liveEvent();
    await value(`
      with typed as (select array_agg(id order by name) as p from public.players where only_in_event = '${t.id}'),
           m as (insert into public.matches (event_id, json_id, round, player_a, player_b)
                 select '${t.id}', 'm1', 1, p[1], p[2] from typed returning id)
      insert into public.games (match_id, number, winner, breaker)
      select m.id, n, case when n = 1 then p[1] end, case when n = 1 then p[2] else p[1] end
        from m, typed, generate_series(1, 2) n;`);
    assert.equal(await value(`select count(*) from public.games`), "2");
    assert.equal(await value(`set role anon; ${remove(t.id)}`), "deleted");
    assert.equal(await leftFor(t.id), "0");
    assert.equal(await value(`select count(*) from public.games`), "0");
  });

  test("a delete arriving between a sign-up's first lock and its insert waits for it, with no deadlock", async () => {
    const t = await liveEvent();
    // The sign-up's own first step, then a pause, then the rest of it in the same transaction.
    const signup = psql(`begin;
      select 1 from public.signup_settings where event_id = '${t.id}' for update;
      select pg_sleep(0.6);
      set local role anon;
      ${register(t.id, "Mid Mo", "416 555 0401")}
      commit;`);
    const deleting = anonAfter(200, remove(t.id));
    const [s, d] = await Promise.all([signup, deleting]);
    assert.equal(s.err, "", s.err);
    assert.equal(d.err, "", d.err);
    assert.match(s.out, /confirmed/);
    assert.equal(d.out, "deleted");
    assert.equal(await leftFor(t.id), "0");
    assert.equal(await value(`select count(*) from public.players where phone like '416 555 04%'`), "0", "the sign-up went with the event");
  });

  test("many sign-ups racing a delete: every delete goes through, no deadlocks, nothing left behind", async () => {
    const ROUNDS = 10;
    const SIGNUPS = 40;
    const errors: string[] = [];
    for (let round = 0; round < ROUNDS; round++) {
      const t = await liveEvent(16);
      const prefix = `416 7${String(round).padStart(2, "0")}`;
      const signups = Array.from({ length: SIGNUPS }, (_, i) => anonAfter(0, register(t.id, `P${i}`, `${prefix} ${String(1000 + i)}`)));
      const deleting = anonAfter(30, remove(t.id));
      const results = await Promise.all([...signups, deleting]);
      const d = results[SIGNUPS];
      if (d.out !== "deleted") errors.push(`round ${round}: delete answered ${d.out || d.err}`);
      for (const s of results.slice(0, SIGNUPS)) {
        // Before the delete: on the list. After it: not open any more.
        if (!["confirmed", "waitlisted"].includes(s.out) && !/sign-ups are not open for this event/.test(s.err)) errors.push(`round ${round}: sign-up got ${s.out || s.err}`);
      }
      const left = (await leftFor(t.id)) + "/" + (await value(`select count(*) from public.players where phone like '${prefix}%'`));
      if (left !== "0/0") errors.push(`round ${round}: rows left ${left}`);
    }
    assert.deepEqual(errors, []);
  });

  test("a save waiting on a delete is told the event was deleted, not that it saved", async () => {
    const t = await liveEvent();
    const deleting = psql(`begin; set local role anon; ${remove(t.id)} select pg_sleep(0.6); commit;`);
    const saving = anonAfter(200, `select public.save_tournament('${t.id}', '${KEY}', ${json(toPublic({ ...t, name: "Late edit" }))}, ${json(t)}, 1);`);
    const [d, s] = await Promise.all([deleting, saving]);
    assert.equal(d.err, "", d.err);
    assert.match(s.err, /this event was deleted/);
    assert.equal(await leftFor(t.id), "0");
  });

  test("a sign-up arriving while a cancel is being saved is refused once the cancel lands", async () => {
    const t = await liveEvent();
    const off = cancelEvent(t, "Snow");
    const cancelling = psql(`begin; set local role anon;
      select public.save_tournament('${t.id}', '${KEY}', ${json(toPublic(off))}, ${json(off)}, 1);
      select pg_sleep(0.6); commit;`);
    const signup = anonAfter(200, register(t.id, "Eve", "416 555 0601"));
    const [c, s] = await Promise.all([cancelling, signup]);
    assert.equal(c.err, "", c.err);
    assert.match(s.err, /this event was cancelled/);
    assert.equal(await value(`select count(*) from public.registrations where event_id = '${t.id}' and source = 'signup'`), "0");
  });

  // Team sign-ups (register_team, #80) live in migration 0009, which is not on
  // dev yet. These stand in for it with its settings table as 0009 makes it and
  // a function that locks the way register_team does: its settings row for
  // update, then a read of the event, then a request row that hangs off the
  // event (a foreign key, so Postgres takes a key-share lock on the event row).
  describe("team sign-ups racing a delete (stand-in for 0009)", () => {
    let madeSettings = false;
    before(async () => {
      madeSettings = (await value(`select to_regclass('public.team_signup_settings') is null`)) === "t";
      await value(`
        create table if not exists public.team_signup_settings (
          event_id text primary key references public.tournaments (id) on delete cascade,
          open boolean not null default false
        );
        create table public.team_requests_standin (
          id bigint generated always as identity primary key,
          event_id text not null references public.tournaments (id) on delete cascade,
          team_name text not null
        );
        create function public.register_team_standin(p_event_id text, p_team text, p_pause float8 default 0)
        returns text language plpgsql security definer set search_path = public as $$
        declare
          v_open boolean;
          v_state jsonb;
        begin
          select open into v_open from public.team_signup_settings where event_id = p_event_id for update;
          if not found then
            raise exception 'sign-ups are not open for this event';
          end if;
          select state into v_state from public.tournaments where id = p_event_id;
          perform pg_sleep(p_pause);
          insert into public.team_requests_standin (event_id, team_name) values (p_event_id, p_team);
          return 'requested';
        end;
        $$;
        grant execute on function public.register_team_standin(text, text, float8) to anon;`);
    });

    after(async () => {
      if (!SERVER) return;
      await psql(`drop function if exists public.register_team_standin(text, text, float8);
        drop table if exists public.team_requests_standin;
        ${madeSettings ? "drop table if exists public.team_signup_settings;" : ""}`);
    });

    /** An event taking team sign-ups. */
    async function teamEvent(): Promise<Tournament> {
      const t = await liveEvent();
      await value(`insert into public.team_signup_settings (event_id, open) values ('${t.id}', true);`);
      return t;
    }

    const teamLeft = (id: string) =>
      value(`select (select count(*) from public.team_signup_settings where event_id = '${id}')
         + (select count(*) from public.team_requests_standin where event_id = '${id}')`);

    test("a delete arriving while a team sign-up holds its settings row waits for it, with no deadlock", async () => {
      const t = await teamEvent();
      const signup = anonAfter(0, `select public.register_team_standin('${t.id}', 'Breakers', 0.6);`);
      const deleting = anonAfter(200, remove(t.id));
      const [s, d] = await Promise.all([signup, deleting]);
      assert.equal(s.err, "", s.err);
      assert.equal(d.err, "", d.err);
      assert.equal(s.out, "requested");
      assert.equal(d.out, "deleted");
      assert.equal(await leftFor(t.id), "0");
      assert.equal(await teamLeft(t.id), "0", "the team's request went with the event");
    });

    test("many team sign-ups racing a delete: every delete goes through, no deadlocks, nothing left behind", async () => {
      const errors: string[] = [];
      for (let round = 0; round < 6; round++) {
        const t = await teamEvent();
        const signups = Array.from({ length: 20 }, (_, i) => anonAfter(0, `select public.register_team_standin('${t.id}', 'Team ${i}', 0.01);`));
        const deleting = anonAfter(30, remove(t.id));
        const results = await Promise.all([...signups, deleting]);
        const d = results[20];
        if (d.out !== "deleted") errors.push(`round ${round}: delete answered ${d.out || d.err}`);
        for (const s of results.slice(0, 20)) {
          if (s.out !== "requested" && !/sign-ups are not open for this event/.test(s.err)) errors.push(`round ${round}: team sign-up got ${s.out || s.err}`);
        }
        const left = (await leftFor(t.id)) + "/" + (await teamLeft(t.id));
        if (left !== "0/0") errors.push(`round ${round}: rows left ${left}`);
      }
      assert.deepEqual(errors, []);
    });
  });

  test("a person a delete would remove, signing up for another event at that moment, is kept or added again", async () => {
    const gone1 = await liveEvent();
    const gone2 = await liveEvent();
    const stays = await liveEvent();
    await value(`set role anon; ${register(gone1.id, "Pat", "416 555 0701")} ${register(gone2.id, "Sam", "416 555 0702")}`);
    const pat = await value(`select id from public.players where phone = '416 555 0701'`);
    const sam = await value(`select id from public.players where phone = '416 555 0702'`);
    // The tail of register_player for the other event, holding the person it found by phone.
    const signUp = (player: string, name: string, phone: string, pause: number) =>
      `begin;
       insert into public.registrations (event_id, player_id, name, phone, status) values ('${stays.id}', '${player}', '${name}', '${phone}', 'confirmed');
       select pg_sleep(${pause}); commit;`;

    // The sign-up's insert comes first: the delete waits for it and then keeps Pat.
    const [a, b] = await Promise.all([psql(signUp(pat, "Pat", "416 555 0701", 0.6)), anonAfter(200, remove(gone1.id))]);
    assert.equal(a.err, "", a.err);
    assert.equal(b.out, "deleted");
    assert.equal(await value(`select count(*) from public.players where id = '${pat}'`), "1");

    // The delete comes first: Sam is removed, and the sign-up adds Sam again rather than failing.
    const [c, d] = await Promise.all([psql(`begin; set local role anon; ${remove(gone2.id)} select pg_sleep(0.6); commit;`), new Promise<Run>((r) => setTimeout(() => r(psql(signUp(sam, "Sam", "416 555 0702", 0))), 200))]);
    assert.equal(c.err, "", c.err);
    assert.equal(d.err, "", d.err);
    assert.equal(await value(`select count(*) from public.players where id = '${sam}'`), "0");
    assert.equal(
      await value(`select p.name from public.registrations r join public.players p on p.id = r.player_id where r.event_id = '${stays.id}' and p.phone = '416 555 0702'`),
      "Sam",
    );
  });
});
