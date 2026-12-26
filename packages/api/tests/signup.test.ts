// The public sign-up through the server (logic migration slice 3B): the
// summary route and the sign-up route, called through handle() against
// PGlite built from the real migrations, as runout_server, with a clock the
// tests move. The events are made and their sign-ups opened the old way
// (save_tournament and set_signup as the public role), since the director's
// side moves in slice 4. Parity tests run one case table through the old
// path (register_player and signup_info, through @runout/api's actions) and
// through the routes, on two databases, and compare answers and rows.

import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { freshDatabase, pgliteStore } from "@runout/db/local";
import type { Store } from "@runout/db/server";
import type { SignupInput } from "@runout/domain/signup";
import { handle, type Deps, type RequestLog } from "../src/server/index.ts";
import type { ApiError, SignupSummary } from "../src/contract.ts";
import { cancelSignup, mySignup, registerPlayer, signupInfo, type Result } from "../src/index.ts";
import { asDb } from "../src/testing.ts";

const LIMITS_SECRET = "test-only limits secret, 32 chars or more";
const KEY = "k".repeat(24);
const ANN = "203.0.113.7";
const BO = "198.51.100.20";

type Sent = { status: number; headers: Headers; body: { data?: unknown; error?: ApiError } };

const player = (name: string, phone: string, extra: Partial<SignupInput> = {}): SignupInput => ({
  name,
  phone,
  email: "",
  fargoRating: null,
  skill: null,
  fargoId: "",
  ...extra,
});

/** Runs `sql` as the public role, the way the web app reaches the database today. */
async function asAnon<T>(pg: PGlite, run: () => Promise<T>): Promise<T> {
  await pg.exec("set role anon");
  try {
    return await run();
  } finally {
    await pg.exec("reset role");
  }
}

/** An event saved by its director, with sign-ups opened the old way (set_signup). */
async function signupEvent(pg: PGlite, id: string, cap: number | null, { open = true, state = {} as object } = {}) {
  await asAnon(pg, async () => {
    const pub = { id, name: "Thursday 9-Ball", date: "2026-12-17", entryFee: 30, status: "setup", updatedAt: 1, ...state };
    await pg.query("select public.save_tournament($1, $2, $3, $4, 0)", [id, KEY, JSON.stringify(pub), JSON.stringify({ ...pub, secret: "director only" })]);
    await pg.query("select public.set_signup($1, $2, $3, $4)", [id, KEY, open, cap]);
  });
}

const setSignup = (pg: PGlite, id: string, open: boolean, cap: number | null) =>
  asAnon(pg, () => pg.query("select public.set_signup($1, $2, $3, $4)", [id, KEY, open, cap]));

type Row = { name: string; phone: string; email: string | null; fargo_id: string | null; fargo_rating: number | null; skill: number | null; status: string };

/** A registration row without its id, to compare across databases. */
const fieldsOf = (r: Row): Row => ({ name: r.name, phone: r.phone, email: r.email, fargo_id: r.fargo_id, fargo_rating: r.fargo_rating, skill: r.skill, status: r.status });

/** The event's sign-ups as the director's list orders them (created_at, id). */
const registrations = async (pg: PGlite, id: string) =>
  (
    await pg.query<Row & { id: string }>(
      `select id, name, phone, email, fargo_id, fargo_rating, skill, status from public.registrations
        where event_id = $1 and source = 'signup' order by created_at, id`,
      [id],
    )
  ).rows;

async function setup(start = "2026-12-17T23:02:00Z", opts: { store?: (pg: PGlite) => Store | null; limits?: Deps["limits"] } = {}) {
  const pg = await freshDatabase();
  let clock = Date.parse(start);
  const logs: RequestLog[] = [];
  const deps: Deps = {
    store: opts.store ? opts.store(pg) : pgliteStore(pg),
    limits: opts.limits === undefined ? { secret: LIMITS_SECRET } : opts.limits,
    now: () => clock,
    log: (l) => logs.push(l),
  };
  const send = async (method: string, path: string, init: { from?: string; body?: string; type?: string | null } = {}): Promise<Sent> => {
    const headers: Record<string, string> = { "x-real-ip": init.from ?? ANN };
    if (init.type !== null && init.body !== undefined) headers["content-type"] = init.type ?? "application/json";
    const response = await handle(new Request(`http://localhost${path}`, { method, headers, body: init.body }), deps);
    return { status: response.status, headers: response.headers, body: await response.json() };
  };
  const join = (id: string, p: unknown, from = ANN) => send("POST", `/api/v1/events/${id}/signups`, { from, body: JSON.stringify(p) });
  const summary = (id: string) => send("GET", `/api/v1/events/${id}/signup`);
  const tick = (ms: number) => void (clock += ms);
  const counters = async () => (await pg.query<{ bucket: string; count: number }>("select bucket, count from public.api_limits order by bucket")).rows;
  return { pg, send, join, summary, tick, counters, logs, deps };
}

const statusOf = (sent: Sent) => (sent.body.data as { status?: string } | undefined)?.status;
const CODE = /^[0-9a-f]{32}$/;
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** The private code in a sign-up's answer, failing the test when there is none or it is not 32 hex characters. */
function codeIn(sent: Sent): string {
  const code = (sent.body.data as { code?: unknown } | undefined)?.code;
  assert.match(String(code), CODE, `a ${statusOf(sent)} sign-up comes with a code: ${JSON.stringify(sent.body)}`);
  return code as string;
}

/** A sign-up's answer with its code checked and set aside, to compare the rest. */
function withoutCode(sent: Sent) {
  const { code, ...rest } = sent.body.data as { status: string; code?: string };
  if (rest.status !== "listed") assert.match(String(code), CODE);
  else assert.equal(code, undefined, "listed carries no code");
  return rest;
}

function refused(sent: Sent, status: number, code: string, message: string) {
  assert.equal(sent.status, status, JSON.stringify(sent.body));
  assert.equal(sent.body.error?.code, code);
  assert.equal(sent.body.error?.message, message);
  assert.equal(sent.headers.get("cache-control"), "no-store");
  assert.ok(sent.headers.get("x-request-id"));
}

// ---------------------------------------------------------------------------
// The summary
// ---------------------------------------------------------------------------

test("the summary answers what signup_info answers: names only, in sign-up order, and how many wait", async () => {
  const { pg, join, summary } = await setup();
  await signupEvent(pg, "sum00001", 2);
  for (const [name, phone] of [["Ann", "416-555-0101"], ["Ben", "416-555-0102"], ["Cy", "416-555-0103"]]) {
    assert.equal((await join("sum00001", player(name, phone, { email: `${name}@example.com`, fargoId: "12410", fargoRating: 540 }))).status, 200);
  }
  const sent = await summary("sum00001");
  assert.equal(sent.status, 200);
  assert.equal(sent.headers.get("cache-control"), "no-store");
  const data = sent.body.data as SignupSummary;
  assert.deepEqual(data, { open: true, cap: 2, name: "Thursday 9-Ball", date: "2026-12-17", entryFee: 30, started: false, confirmed: ["Ann", "Ben"], waitlisted: 1 });
  const old = (await pg.query<{ i: unknown }>("select public.signup_info($1) as i", ["sum00001"])).rows[0].i;
  assert.deepEqual(data, old, "the same as signup_info, field for field");
  // Never a phone, an email, a Fargo ID, a payment or the director's copy.
  const text = JSON.stringify(sent.body);
  for (const secret of ["555", "example.com", "12410", "540", "paid", "director only", "secret"]) assert.ok(!text.includes(secret), secret);
  await pg.close();
});

test("the summary is null for an event that takes no sign-ups and for one that does not exist, never 404; a malformed id is 400", async () => {
  const { pg, summary } = await setup();
  await asAnon(pg, () => pg.query("select public.save_tournament($1, $2, $3, $4, 0)", ["nosignup", KEY, '{"id":"nosignup","status":"setup"}', '{"id":"nosignup"}']));
  for (const id of ["nosignup", "nothere1"]) {
    const sent = await summary(id);
    assert.equal(sent.status, 200);
    assert.deepEqual(sent.body, { data: null });
    assert.equal((await pg.query<{ i: unknown }>("select public.signup_info($1) as i", [id])).rows[0].i, null, "as signup_info");
  }
  refused(await summary("NOT-AN-ID"), 400, "invalid", "That is not an event id.");
  await pg.close();
});

test("the summary says started once the event leaves setup, and counts only sign-ups, never players the director typed in", async () => {
  const { pg, join, summary } = await setup();
  await signupEvent(pg, "sum00003", null);
  assert.equal(statusOf(await join("sum00003", player("Ann", "416-555-0101"))), "confirmed");
  // A director save that starts the event and types a player in (write_event_rows adds a 'director' row).
  await asAnon(pg, () =>
    pg.query("select public.save_tournament($1, $2, $3, $4, 1)", [
      "sum00003",
      KEY,
      JSON.stringify({ id: "sum00003", name: "Thursday 9-Ball", status: "running", updatedAt: 2 }),
      JSON.stringify({ id: "sum00003", players: [{ id: "p1", name: "Typed In" }] }),
    ]),
  );
  const data = (await summary("sum00003")).body.data as SignupSummary;
  assert.equal(data.started, true);
  assert.deepEqual(data.confirmed, ["Ann"]);
  assert.deepEqual(data, (await pg.query<{ i: unknown }>("select public.signup_info($1) as i", ["sum00003"])).rows[0].i);
  await pg.close();
});

// ---------------------------------------------------------------------------
// Signing up
// ---------------------------------------------------------------------------

test("a sign-up is confirmed until the cap is exactly reached, then waitlisted, and is stored as typed, cleaned", async () => {
  const { pg, join } = await setup();
  await signupEvent(pg, "join0001", 2);
  const first = await join("join0001", player(" Ann   Lee ", " (416) 555-0101 ", { email: " ann@example.com ", fargoRating: 640, skill: 5, fargoId: " 12410 " }));
  assert.deepEqual(Object.keys(first.body), ["data"]);
  assert.deepEqual(withoutCode(first), { status: "confirmed" });
  assert.equal(statusOf(await join("join0001", player("Ben", "416-555-0102"))), "confirmed", "the cap is exactly reached");
  assert.equal(statusOf(await join("join0001", player("Cy", "416-555-0103"))), "waitlisted");
  const rows = await registrations(pg, "join0001");
  assert.deepEqual(
    rows.map(fieldsOf),
    [
      { name: "Ann Lee", phone: "(416) 555-0101", email: "ann@example.com", fargo_id: "12410", fargo_rating: 640, skill: 5, status: "confirmed" },
      { name: "Ben", phone: "416-555-0102", email: null, fargo_id: null, fargo_rating: null, skill: null, status: "confirmed" },
      { name: "Cy", phone: "416-555-0103", email: null, fargo_id: null, fargo_rating: null, skill: null, status: "waitlisted" },
    ],
  );
  const players = (await pg.query<{ name: string; phone: string; phone_key: string; email: string | null }>("select name, phone, phone_key, email from public.players order by phone_key")).rows;
  assert.deepEqual(players[0], { name: "Ann Lee", phone: "(416) 555-0101", phone_key: "4165550101", email: "ann@example.com" });
  await pg.close();
});

test("the same phone typed another way is 'listed', whatever its spot, and nothing changes", async () => {
  const { pg, join } = await setup();
  await signupEvent(pg, "join0002", 1);
  await join("join0002", player("Ann", "416-555-0101"));
  await join("join0002", player("Ben", "416-555-0102"));
  const before = await registrations(pg, "join0002");
  const confirmedAgain = await join("join0002", player("Someone Else", "+1 416 555 0101"));
  const waitlistedAgain = await join("join0002", player("Ben B.", "1-416-555-0102"));
  assert.deepEqual(confirmedAgain.body, { data: { status: "listed", privateLinks: true } }, "no code, only that sign-ups here get private links");
  assert.deepEqual(waitlistedAgain.body, confirmedAgain.body, "a confirmed and a waitlisted phone get the same answer: it never reveals a spot");
  assert.deepEqual(await registrations(pg, "join0002"), before, "nothing was written");
  assert.equal((await pg.query("select 1 from public.players")).rows.length, 2, "and no new player");
  await pg.close();
});

test("a returning player found by phone keeps their player row; a new event gets a new registration", async () => {
  const { pg, join } = await setup();
  await signupEvent(pg, "join0003", null);
  await signupEvent(pg, "join0004", null);
  await join("join0003", player("Ann", "416-555-0101", { email: "ann@example.com" }));
  assert.equal(statusOf(await join("join0004", player("Annie Imposter", "4165550101", { email: "other@example.com" }))), "confirmed");
  const players = (await pg.query<{ name: string; email: string }>("select name, email from public.players")).rows;
  assert.deepEqual(players, [{ name: "Ann", email: "ann@example.com" }], "anyone can type any phone, so a later sign-up never changes the player");
  assert.deepEqual((await registrations(pg, "join0004")).map((r) => [r.name, r.phone]), [["Annie Imposter", "4165550101"]], "the registration keeps what was typed for it");
  await pg.close();
});

test("returning after withdrawing goes to the back of the line, with what was typed this time", async () => {
  const { pg, join, tick } = await setup();
  await signupEvent(pg, "join0005", 2);
  await join("join0005", player("Ann", "416-555-0101"));
  tick(1000);
  await join("join0005", player("Ben", "416-555-0102"));
  const [ann] = await registrations(pg, "join0005");
  await asAnon(pg, () => pg.query("select public.set_registration_status($1, $2, $3, 'withdrawn')", ["join0005", KEY, ann.id]));
  await join("join0005", player("Cy", "416-555-0103"));
  assert.equal(statusOf(await join("join0005", player("Ann Again", "416 555 0101", { skill: 7 }))), "waitlisted", "Cy took the free spot first");
  const rows = await registrations(pg, "join0005");
  assert.deepEqual(rows.map((r) => [r.name, r.status, r.skill]), [["Ben", "confirmed", null], ["Cy", "confirmed", null], ["Ann Again", "waitlisted", 7]]);
  assert.equal(rows[2].id, ann.id, "the same row, reused");
  // A spot opens: the waiting list moves in line order (promote_waitlist), so Ann is next.
  await setSignup(pg, "join0005", true, 3);
  assert.deepEqual((await registrations(pg, "join0005")).map((r) => r.status), ["confirmed", "confirmed", "confirmed"]);
  await pg.close();
});

test("every refusal, in the words the page has always shown, and nothing is written", async () => {
  const { pg, join } = await setup();
  await asAnon(pg, () => pg.query("select public.save_tournament($1, $2, $3, $4, 0)", ["nosignup", KEY, '{"id":"nosignup","status":"setup"}', '{"id":"nosignup"}']));
  refused(await join("nosignup", player("Ann", "416-555-0101")), 422, "refused", "Sign-ups are not open for this event.");
  refused(await join("nothere1", player("Ann", "416-555-0101")), 422, "refused", "Sign-ups are not open for this event.");
  await signupEvent(pg, "closed01", null, { open: false });
  refused(await join("closed01", player("Ann", "416-555-0101")), 422, "refused", "Sign-ups are closed.");
  await signupEvent(pg, "started1", null, { state: { status: "running" } });
  refused(await join("started1", player("Ann", "416-555-0101")), 422, "refused", "This tournament has already started.");
  assert.equal((await pg.query("select 1 from public.registrations")).rows.length, 0);
  assert.equal((await pg.query("select 1 from public.players")).rows.length, 0, "a refused sign-up adds no player either");
  await pg.close();
});

test("the 400-row limit: the 401st sign-up is refused, a withdrawn row still counts, and a listed phone on a full event is refused too", async () => {
  const { pg, join } = await setup();
  await signupEvent(pg, "full0001", null);
  // 399 sign-ups written directly, as many players; one withdrawn.
  await pg.exec(`
    insert into public.players (name, phone, phone_key) select 'P' || g, '416555' || lpad(g::text, 4, '0'), '416555' || lpad(g::text, 4, '0') from generate_series(1, 399) g;
    insert into public.registrations (event_id, player_id, name, phone, status)
      select 'full0001', p.id, p.name, p.phone, case when p.name = 'P1' then 'withdrawn' else 'confirmed' end from public.players p;
  `);
  assert.equal(statusOf(await join("full0001", player("The 400th", "416-555-9999"))), "confirmed");
  refused(await join("full0001", player("The 401st", "416-555-9998")), 422, "refused", "This event has reached its sign-up limit.");
  refused(await join("full0001", player("P2 again", "4165550002")), 422, "refused", "This event has reached its sign-up limit.");
  refused(await join("full0001", player("P1 back", "4165550001")), 422, "refused", "This event has reached its sign-up limit.");
  assert.equal((await pg.query("select 1 from public.registrations where event_id = 'full0001'")).rows.length, 400);
  await pg.close();
});

test("the input checks are checkSignup's: each problem in the form's words; hidden characters and a rating that is not a whole number are refused", async () => {
  const { pg, join } = await setup();
  await signupEvent(pg, "input001", null);
  refused(await join("input001", player("", "call me", { email: "nope" })), 400, "invalid", "Enter your name. That does not look like a phone number. That does not look like an email address.");
  refused(await join("input001", player("Ann‮eeL", "416-555-0101")), 400, "invalid", "That name has a hidden character. Try typing it instead of pasting it.");
  refused(await join("input001", player("Ann​Lee", "416-555-0101")), 400, "invalid", "That name has a hidden character. Try typing it instead of pasting it.");
  refused(await join("input001", player("Ann\u0000", "416-555-0101")), 400, "invalid", "That name has a hidden character. Try typing it instead of pasting it.");
  refused(await join("input001", player("Ann", "416-555-0101", { fargoRating: 540.5 })), 400, "invalid", "A Fargo rating is a number from 100 to 999.");
  refused(await join("input001", player("Ann", "416-555-0101", { skill: 4.5 })), 400, "invalid", "A league skill level is a number from 1 to 9.");
  refused(await join("input001", player("x".repeat(61), "416-555-0101")), 400, "invalid", "That name is too long.");
  const problems = await join("input001", player("", "416-555-0101", { fargoId: "abc" }));
  assert.deepEqual(problems.body.error?.fields, [
    { path: "", message: "Enter your name" },
    { path: "", message: "A Fargo ID is made of digits only" },
  ]);
  assert.equal((await pg.query("select 1 from public.registrations")).rows.length, 0);
  await pg.close();
});

test("a control or hidden character in the email or phone is 400 invalid in the form's words: nothing written, nothing counted, no error report", async () => {
  const reports: unknown[] = [];
  const { pg, join, counters, deps } = await setup();
  deps.report = (r) => reports.push(r);
  await signupEvent(pg, "ctrl0001", null);
  // A NUL can't be stored in text at all (Postgres 22021): before this check it was a 500 that rolled back the caller's count.
  for (const email of ["a\u0000@b.co", "\u0000ann@example.com", "ann@example.com\u0000", "a\u0007@b.co", "a\u007f@b.co", "a\u0085@b.co", "a\u200b@b.co", "a\u202e@b.co", "a\ufeff@b.co", "a\ud800@b.co"]) {
    refused(await join("ctrl0001", player("Ann Lee", "416-555-0101", { email })), 400, "invalid", "That does not look like an email address.");
  }
  for (const phone of ["416-555-0101\u0000", "416\u0000555\u00000101", "416-555-0101\u200b", "\u202e416-555-0101", "416\u0085555\u00850101"]) {
    refused(await join("ctrl0001", player("Ann Lee", phone)), 400, "invalid", "That does not look like a phone number.");
  }
  assert.equal(statusOf(await join("ctrl0001", player("Ann Lee", "416-555-0101", { email: "ann@example.com" }))), "confirmed", "the same sign-up without the character goes through");
  assert.equal((await registrations(pg, "ctrl0001")).length, 1);
  assert.deepEqual((await counters()).map((r) => r.count), [1, 1], "only the sign-up that reached the database was counted");
  assert.deepEqual(reports, [], "a refused input is not an error");
  await pg.close();
});

test("text Postgres can't store (22021, 22P05) that gets past the checks is 400 invalid, not 500, and is not reported as an error", async () => {
  for (const code of ["22021", "22P05"]) {
    const reports: unknown[] = [];
    const { pg, join, deps } = await setup(undefined, {
      store: (db) => {
        const real = pgliteStore(db);
        return { ...real, withSignupLocked: () => Promise.reject(Object.assign(new Error("invalid byte sequence"), { code })) };
      },
    });
    deps.report = (r) => reports.push(r);
    await signupEvent(pg, "ctrl0002", null);
    refused(await join("ctrl0002", player("Ann Lee", "416-555-0101")), 400, "invalid", "That sign-up has a character that can't be saved. Nobody was signed up.");
    assert.deepEqual(reports, [], code);
    assert.equal((await registrations(pg, "ctrl0002")).length, 0);
    await pg.close();
  }
});

test("a sign-up that is not the expected shape is refused before the database: missing or unknown fields, wrong types, not JSON, not sent as JSON, too big", async () => {
  const { pg, join, send, counters } = await setup();
  await signupEvent(pg, "shape001", null);
  const shape = "A sign-up needs a name, phone, email, Fargo ID, Fargo rating and skill level (blank or null when not given).";
  const missing = { name: "Ann", phone: "416-555-0101", email: "", fargoRating: null, skill: null };
  refused(await join("shape001", missing), 400, "invalid", shape);
  refused(await join("shape001", { ...player("Ann", "416-555-0101"), paid: true }), 400, "invalid", shape);
  refused(await join("shape001", { ...player("Ann", "416-555-0101"), fargoRating: "540" }), 400, "invalid", shape);
  refused(await join("shape001", [player("Ann", "416-555-0101")]), 400, "invalid", shape);
  refused(await send("POST", "/api/v1/events/shape001/signups", { body: "{not json" }), 400, "invalid", "The request is not valid JSON. Nobody was signed up.");
  refused(await send("POST", "/api/v1/events/shape001/signups", { body: JSON.stringify(player("Ann", "416-555-0101")), type: "text/plain" }), 415, "unsupported-media-type", "A sign-up has to be sent as JSON. Nobody was signed up.");
  refused(await join("shape001", player("Ann", "416-555-0101", { email: `${"a".repeat(5000)}@example.com` })), 413, "too-large", "That sign-up is too big. Nobody was signed up.");
  refused(await join("BAD ID", player("Ann", "416-555-0101")), 400, "invalid", "That is not an event id.");
  assert.equal((await pg.query("select 1 from public.registrations")).rows.length, 0);
  assert.deepEqual(await counters(), [], "nothing that fails before the database is counted");
  await pg.close();
});

test("only POST signs up and only GET reads the summary; other methods and paths are 404", async () => {
  const { pg, send } = await setup();
  // GET /signups is the director's list since slice 4 (signup-admin.test.ts); with no key it is 401.
  assert.equal((await send("GET", "/api/v1/events/abcdef12/signups")).status, 401);
  for (const [method, path] of [
    ["POST", "/api/v1/events/abcdef12/signup"],
    ["PUT", "/api/v1/events/abcdef12/signups"],
    ["DELETE", "/api/v1/events/abcdef12/signups"],
    ["POST", "/api/v1/events/abcdef12/signups/mine"],
  ] as const) {
    assert.equal((await send(method, path)).status, 404, `${method} ${path}`);
  }
  await pg.close();
});

// ---------------------------------------------------------------------------
// Request limits
// ---------------------------------------------------------------------------

test("the 6th sign-up from one caller for one event in 10 minutes is 429 with Retry-After; another caller is unaffected", async () => {
  const { pg, join, tick, counters } = await setup("2026-12-17T23:02:00Z");
  await signupEvent(pg, "limit001", null);
  for (let i = 0; i < 5; i++) assert.equal((await join("limit001", player(`P${i}`, `416-555-010${i}`))).status, 200, `sign-up ${i + 1}`);
  tick(3 * 60_000); // 23:05; the 10-minute window ends at 23:10
  const sixth = await join("limit001", player("P5", "416-555-0105"));
  refused(sixth, 429, "rate-limited", "Lots of sign-ups just came from this network, so it's paused for a few minutes. Nobody was signed up. Try again in 5 minutes.");
  assert.equal(sixth.headers.get("retry-after"), "300");
  assert.equal((await registrations(pg, "limit001")).length, 5, "nobody was signed up");
  assert.equal(statusOf(await join("limit001", player("P5", "416-555-0105"), BO)), "confirmed", "a different caller is unaffected");
  // The refused try was not counted, and the table holds only hashes.
  const rows = await counters();
  const mine = rows.filter((r) => r.bucket.startsWith("signup:limit001:"));
  assert.deepEqual(mine.map((r) => r.count).sort(), [1, 5]);
  for (const { bucket } of rows) {
    assert.match(bucket, /^(signup:limit001|signup-hour):[A-Za-z0-9_-]{43}$/, bucket);
    for (const address of [ANN, BO]) assert.ok(!bucket.includes(address));
  }
  tick(4 * 60_000 + 30_000); // 23:09:30: under a minute left, said as one minute
  refused(await join("limit001", player("P5", "416-555-0105")), 429, "rate-limited", "Lots of sign-ups just came from this network, so it's paused for a few minutes. Nobody was signed up. Try again in a minute.");
  tick(30_000); // 23:10, a new window
  assert.equal(statusOf(await join("limit001", player("P6", "416-555-0106"))), "confirmed", "the next window takes sign-ups again");
  await pg.close();
});

test("every sign-up that reaches the database counts: listed, refused by a rule, on another event; one refused by the limit does not", async () => {
  const { pg, join, counters } = await setup("2026-12-17T23:00:00Z");
  await signupEvent(pg, "limit002", null);
  await signupEvent(pg, "closed02", null, { open: false });
  await join("limit002", player("Ann", "416-555-0101"));
  await join("limit002", player("Ann", "416-555-0101")); // listed
  await join("closed02", player("Ann", "416-555-0101")); // closed: another event's bucket
  await join("limit002", player("", "416-555-0101")); // invalid input: never reaches the database
  await join("limit002", player("Ben", "416-555-0102"));
  await join("limit002", player("Cy", "416-555-0103"));
  await join("limit002", player("Dee", "416-555-0104"));
  assert.equal((await join("limit002", player("Eve", "416-555-0105"))).status, 429);
  assert.equal((await join("limit002", player("Eve", "416-555-0105"))).status, 429);
  const byPrefix = Object.fromEntries((await counters()).map((r) => [r.bucket.split(":").slice(0, 2).join(":"), r.count]));
  assert.equal(byPrefix["signup:limit002"], 5);
  assert.equal(byPrefix["signup:closed02"], 1);
  assert.equal(Object.entries(byPrefix).find(([k]) => k.startsWith("signup-hour"))?.[1], 6, "the hour counts every event, and not the two refused by the limit");
  await pg.close();
});

test("the 31st sign-up from one caller across events in an hour is 429; the hour's window decides Retry-After", async () => {
  const { pg, join, tick } = await setup("2026-12-17T23:00:00Z");
  for (let e = 0; e < 7; e++) await signupEvent(pg, `hour000${e}`, null);
  let sent = 0;
  for (let e = 0; e < 6; e++) {
    for (let i = 0; i < 5; i++) {
      assert.equal((await join(`hour000${e}`, player(`P${e}${i}`, `416-555-0${e}${i}0`))).status, 200, `sign-up ${++sent}`);
      tick(10_000);
    }
  }
  // 23:05; 30 sent. The 31st, to a seventh event, passes its event's limit but not the hour's (ends at 24:00).
  const message = await join("hour0006", player("One more", "416-555-0999"));
  refused(message, 429, "rate-limited", "Lots of sign-ups just came from this network, so it's paused for a few minutes. Nobody was signed up. Try again in 55 minutes.");
  assert.equal(message.headers.get("retry-after"), String(55 * 60));
  assert.equal(statusOf(await join("hour0006", player("One more", "416-555-0999"), BO)), "confirmed", "another caller is unaffected");
  await pg.close();
});

test("an address the caller sends is used only as a hashed caller; with no address all such callers share one", async () => {
  const { pg, send, counters } = await setup();
  await signupEvent(pg, "noaddr01", null);
  const handleWithout = (n: number) =>
    send("POST", "/api/v1/events/noaddr01/signups", { from: "not an address", body: JSON.stringify(player(`P${n}`, `416-555-010${n}`)) });
  for (let i = 0; i < 5; i++) assert.equal((await handleWithout(i)).status, 200);
  assert.equal((await handleWithout(5)).status, 429, "one shared 'unknown' caller");
  assert.ok((await counters()).every((r) => !r.bucket.includes("unknown")), "stored hashed, as every caller is");
  await pg.close();
});

// ---------------------------------------------------------------------------
// Switched off
// ---------------------------------------------------------------------------

test("without the limits' secret or the database, both routes answer use-legacy and reach no database", async () => {
  const untouchable: Store = {
    withEventLocked: () => Promise.reject(new Error("reached")),
    loadEvent: () => Promise.reject(new Error("reached")),
    readRev: () => Promise.reject(new Error("reached")),
    limit: () => Promise.reject(new Error("reached")),
    readSignupSummary: () => Promise.reject(new Error("reached")),
    withSignupLocked: () => Promise.reject(new Error("reached")),
    loadSignups: () => Promise.reject(new Error("reached")),
    withSignupAdmin: () => Promise.reject(new Error("reached")),
    createVenue: () => Promise.reject(new Error("reached")),
    withVenueLocked: () => Promise.reject(new Error("reached")),
    withInviteLocked: () => Promise.reject(new Error("reached")),
  };
  for (const opts of [{ store: () => untouchable, limits: null }, { store: () => null }] as const) {
    const { pg, join, summary } = await setup(undefined, opts);
    refused(await summary("abcdef12"), 503, "use-legacy", "The server cannot show sign-ups here yet. Read them the old way.");
    refused(await join("abcdef12", player("Ann", "416-555-0101")), 503, "use-legacy", "The server cannot take sign-ups here yet. Sign up the old way.");
    await pg.close();
  }
});

test("a database that cannot be reached is 503 unavailable for both routes, and the error report names no player", async () => {
  const { StoreUnavailable } = await import("@runout/db/server");
  const down: Store = {
    withEventLocked: () => Promise.reject(new StoreUnavailable("08006")),
    loadEvent: () => Promise.reject(new StoreUnavailable("08006")),
    readRev: () => Promise.reject(new StoreUnavailable("08006")),
    limit: () => Promise.reject(new StoreUnavailable("08006")),
    readSignupSummary: () => Promise.reject(new StoreUnavailable("08006")),
    withSignupLocked: () => Promise.reject(new StoreUnavailable("08006")),
    loadSignups: () => Promise.reject(new StoreUnavailable("08006")),
    withSignupAdmin: () => Promise.reject(new StoreUnavailable("08006")),
    createVenue: () => Promise.reject(new StoreUnavailable("08006")),
    withVenueLocked: () => Promise.reject(new StoreUnavailable("08006")),
    withInviteLocked: () => Promise.reject(new StoreUnavailable("08006")),
  };
  const reports: unknown[] = [];
  const { pg, join, summary, deps } = await setup(undefined, { store: () => down });
  deps.report = (r) => reports.push(r);
  refused(await summary("abcdef12"), 503, "unavailable", "Could not reach the database. Try again in a moment.");
  refused(await join("abcdef12", player("Ann Lee", "416-555-0101")), 503, "unavailable", "Could not reach the database. Try again in a moment.");
  assert.equal(reports.length, 2);
  assert.ok(!JSON.stringify(reports).includes("Ann") && !JSON.stringify(reports).includes("555"));
  await pg.close();
});

test("the request log holds the route pattern, status and event id, never a name, phone or address", async () => {
  const { pg, join, summary, logs } = await setup();
  await signupEvent(pg, "logs0001", null);
  await join("logs0001", player("Ann Lee", "416-555-0101", { email: "ann@example.com" }));
  await summary("logs0001");
  assert.deepEqual(
    logs.map((l) => [l.method, l.route, l.status, l.eventId]),
    [
      ["POST", "POST /api/v1/events/:id/signups", 200, "logs0001"],
      ["GET", "GET /api/v1/events/:id/signup", 200, "logs0001"],
    ],
  );
  const text = JSON.stringify(logs);
  for (const secret of ["Ann", "555", "example.com", ANN]) assert.ok(!text.includes(secret), secret);
  await pg.close();
});

// ---------------------------------------------------------------------------
// Parity with register_player and signup_info while the old path lives
// ---------------------------------------------------------------------------

type Step =
  | { join: [name: string, phone: string, extra?: Partial<SignupInput>] }
  | { settings: [open: boolean, cap: number | null] }
  | { withdraw: string }
  | { start: true };

/** One evening, step by step, run the same way on both paths. */
const EVENING: Step[] = [
  { join: ["Ann", "416-555-0101", { email: "ann@example.com", fargoRating: 640 }] },
  { join: ["Ben", "416-555-0102", { skill: 5 }] },
  { join: ["Cy", "416-555-0103", { fargoId: "12410" }] },
  { join: ["Dee", "416-555-0104"] },
  { join: ["Ann Again", "+1 (416) 555-0101"] },
  { join: ["Dee Again", "1-416-555-0104"] },
  { withdraw: "416-555-0102" },
  { join: ["Eve", "416-555-0105"] },
  { join: ["Ben Back", "416 555 0102"] },
  { settings: [true, 5] },
  { settings: [false, 5] },
  { join: ["Fay", "416-555-0106"] },
  { settings: [true, 5] },
  { join: ["Fay", "416-555-0106"] },
  { join: ["", "call me"] },
  { join: ["Gus", "416-555-0107", { fargoRating: 54 }] },
  { start: true },
  { join: ["Hal", "416-555-0108"] },
];

async function runEvening(pg: PGlite, id: string, signUp: (p: SignupInput) => Promise<string>, read: () => Promise<unknown>) {
  const answers: unknown[] = [];
  for (const step of EVENING) {
    if ("join" in step) answers.push(await signUp(player(step.join[0], step.join[1], step.join[2])));
    else if ("settings" in step) await setSignup(pg, id, ...step.settings);
    else if ("withdraw" in step) {
      const { rows } = await pg.query<{ id: string }>("select r.id from public.registrations r join public.players p on p.id = r.player_id where p.phone = $1", [step.withdraw]);
      await asAnon(pg, () => pg.query("select public.set_registration_status($1, $2, $3, 'withdrawn')", [id, KEY, rows[0].id]));
    } else {
      await asAnon(pg, () =>
        pg.query("select public.save_tournament($1, $2, $3, $4, 1)", [id, KEY, JSON.stringify({ id, name: "Thursday 9-Ball", status: "running", updatedAt: 2 }), JSON.stringify({ id })]),
      );
    }
    answers.push(await read());
  }
  return { answers, rows: (await registrations(pg, id)).map(fieldsOf) };
}

test("parity: one evening through register_player and signup_info, and through the routes, gives the same answers, messages and rows", async () => {
  const id = "parity01";
  // The old path: the actions the page called until now, as the public role.
  const old = await freshDatabase();
  await signupEvent(old, id, 3);
  const db = asDb(old);
  const answer = (r: Result<{ status: string }>) => (r.ok ? r.value.status : r.error);
  const oldRun = await runEvening(
    old,
    id,
    (p) => asAnon(old, async () => answer(await registerPlayer(db, { id, player: p }))),
    () => asAnon(old, async () => {
      const r = await signupInfo(db, { id });
      return r.ok ? r.value : r.error;
    }),
  );

  // The new path: the routes, as runout_server, each sign-up from its own
  // phone's connection so the request limits stay out of the comparison.
  const { pg, join, summary } = await setup();
  await signupEvent(pg, id, 3);
  let caller = 0;
  const newRun = await runEvening(
    pg,
    id,
    async (p) => {
      const sent = await join(id, p, `203.0.113.${++caller}`);
      return sent.body.error ? sent.body.error.message : (statusOf(sent) ?? "");
    },
    async () => (await summary(id)).body.data,
  );

  assert.deepEqual(newRun.answers, oldRun.answers);
  assert.deepEqual(newRun.rows, oldRun.rows);
  // A spot-check that the evening covered what it means to.
  const joins = newRun.answers.filter((a) => typeof a === "string");
  for (const expected of ["confirmed", "waitlisted", "listed", "Sign-ups are closed.", "This tournament has already started."]) assert.ok(joins.includes(expected), expected);
  assert.ok(joins.some((a) => /Enter your name/.test(a as string)));
  await old.close();
  await pg.close();
});

test("parity: the old path and the new one take turns on one event, and agree on who has a spot", async () => {
  const { pg, join: joinFrom, summary } = await setup();
  let caller = 0;
  const join = (id: string, p: SignupInput) => joinFrom(id, p, `203.0.113.${++caller}`);
  await signupEvent(pg, "mixed001", 3);
  const db = asDb(pg);
  // Both paths hand back the private code for a new place on the list (sign_up from 0011, the route
  // through 0018); here the code is checked and set aside, and the tests below use it.
  const viaOld = async (name: string, phone: string) => {
    const result = await asAnon(pg, async () => registerPlayer(db, { id: "mixed001", player: player(name, phone) }));
    if (!result.ok || !("code" in result.value)) return result;
    const { code, ...rest } = result.value;
    assert.match(String(code), /^[0-9a-f]{32}$/);
    return { ok: true, value: rest };
  };
  assert.deepEqual(withoutCode(await join("mixed001", player("Ann", "416-555-0101"))), { status: "confirmed" });
  assert.deepEqual(await viaOld("Ben", "416-555-0102"), { ok: true, value: { status: "confirmed" } });
  assert.equal(statusOf(await join("mixed001", player("Ben", "+1 416 555 0102"))), "listed", "the route finds a phone the old path wrote");
  assert.deepEqual(await viaOld("Ann", "4165550101"), { ok: true, value: { status: "listed", privateLinks: true } }, "and the other way round");
  assert.deepEqual(withoutCode(await join("mixed001", player("Cy", "416-555-0103"))), { status: "confirmed" });
  assert.deepEqual(await viaOld("Dee", "416-555-0104"), { ok: true, value: { status: "waitlisted" } });
  assert.deepEqual((await summary("mixed001")).body.data, (await pg.query<{ i: unknown }>("select public.signup_info($1) as i", ["mixed001"])).rows[0].i);
  await pg.close();
});

test("a sign-up through the route after a cancel leaves the old private link dead and gets a new one that works", async () => {
  const { pg, join } = await setup();
  await signupEvent(pg, "relink01", 1);
  const db = asDb(pg);
  const first = await asAnon(pg, async () => registerPlayer(db, { id: "relink01", player: player("Ann", "416-555-0101") }));
  assert.ok(first.ok && "code" in first.value && first.value.code);
  const code = first.ok && "code" in first.value ? first.value.code : "";
  await asAnon(pg, async () => cancelSignup(db, { id: "relink01", code: code ?? "" }));
  // Ann signs up again, this time through the server's route: back on the list, with a new code.
  const again = await join("relink01", player("Ann", "416 555 0101"));
  assert.deepEqual(withoutCode(again), { status: "confirmed" });
  const fresh = codeIn(again);
  assert.notEqual(fresh, code);
  // The old link opens nothing and cancels nothing (0011's forget_old_signup_code), as after sign_up.
  assert.deepEqual(await asAnon(pg, async () => mySignup(db, { id: "relink01", code: code ?? "" })), { ok: true, value: null });
  const cancelled = await asAnon(pg, async () => cancelSignup(db, { id: "relink01", code: code ?? "" }));
  assert.equal(cancelled.ok, false);
  const { rows } = await pg.query<{ status: string }>("select status from public.registrations where event_id = 'relink01'");
  assert.deepEqual(rows, [{ status: "confirmed" }]);
  // The new one shows and cancels the new spot.
  assert.deepEqual(await asAnon(pg, async () => mySignup(db, { id: "relink01", code: fresh })), { ok: true, value: { name: "Ann", status: "confirmed", withdrawnBy: null } });
  assert.deepEqual(await asAnon(pg, async () => cancelSignup(db, { id: "relink01", code: fresh })), { ok: true, value: { name: "Ann", status: "withdrawn", withdrawnBy: "player" } });
  await pg.close();
});

// ---------------------------------------------------------------------------
// The private code (0011 and 0018_server_signup_codes.sql)
// ---------------------------------------------------------------------------

test("a sign-up through the route hands back a private code that shows and cancels that sign-up, and the next person moves up", async () => {
  const { pg, join } = await setup();
  await signupEvent(pg, "code0001", 1);
  const db = asDb(pg);
  const annSent = await join("code0001", player("Ann", "416-555-0101"), "203.0.113.1");
  const benSent = await join("code0001", player("Ben", "416-555-0102"), "203.0.113.2");
  assert.equal(annSent.status, 200);
  assert.equal(annSent.headers.get("cache-control"), "no-store", "the answer holding the code is never cached");
  const ann = codeIn(annSent);
  const ben = codeIn(benSent);
  assert.equal(statusOf(benSent), "waitlisted");
  assert.notEqual(ann, ben);
  assert.deepEqual(await asAnon(pg, async () => mySignup(db, { id: "code0001", code: ann })), { ok: true, value: { name: "Ann", status: "confirmed", withdrawnBy: null } });
  assert.deepEqual(await asAnon(pg, async () => cancelSignup(db, { id: "code0001", code: ann })), { ok: true, value: { name: "Ann", status: "withdrawn", withdrawnBy: "player" } });
  assert.deepEqual(await asAnon(pg, async () => mySignup(db, { id: "code0001", code: ben })), { ok: true, value: { name: "Ben", status: "confirmed", withdrawnBy: null } });
  // A phone already on the list gets no code, so typing Ben's number never hands out his.
  assert.deepEqual((await join("code0001", player("Not Ben", "+1 416 555 0102"), "203.0.113.3")).body, { data: { status: "listed", privateLinks: true } });
  assert.deepEqual(await asAnon(pg, async () => mySignup(db, { id: "code0001", code: ben })), { ok: true, value: { name: "Ben", status: "confirmed", withdrawnBy: null } }, "and his own link still works");
  await pg.close();
});

test("parity: the route's code follows sign_up's rules: 32 hex characters, only its sha256 kept, one per sign-up, none for listed, a new one on return, kept on Restore", async () => {
  // Each path on its own database, the same steps; then what each kept is compared.
  type Path = { pg: PGlite; join: (name: string, phone: string) => Promise<{ status: string; code?: string }> };
  const steps = async ({ pg, join }: Path) => {
    const id = "codepar1";
    await signupEvent(pg, id, 1);
    const db = asDb(pg);
    const ann = await join("Ann", "416-555-0101");
    const ben = await join("Ben", "416-555-0102");
    const listed = await join("Ann Again", "4165550101");
    // Ben is removed and restored by the director: his place and his code stay.
    const benId = (await registrations(pg, id)).find((r) => r.name === "Ben")!.id;
    await asAnon(pg, () => pg.query("select public.set_registration_status($1, $2, $3, 'withdrawn')", [id, KEY, benId]));
    await asAnon(pg, () => pg.query("select public.set_registration_status($1, $2, $3, 'waitlisted')", [id, KEY, benId]));
    const benAfterRestore = await asAnon(pg, async () => mySignup(db, { id, code: ben.code ?? "" }));
    // Ann cancels and signs up again: a new code, and the old one is dead.
    await asAnon(pg, async () => cancelSignup(db, { id, code: ann.code ?? "" }));
    const annAgain = await join("Ann", "416 555 0101");
    const oldAnn = await asAnon(pg, async () => mySignup(db, { id, code: ann.code ?? "" }));
    const newAnn = await asAnon(pg, async () => mySignup(db, { id, code: annAgain.code ?? "" }));
    const kept = (
      await pg.query<{ name: string; code_hash: string }>(
        "select r.name, c.code_hash from public.signup_codes c join public.registrations r on r.id = c.registration_id order by r.name",
      )
    ).rows;
    const answers = [ann, ben, listed, annAgain];
    for (const a of answers) {
      if (a.status === "listed") assert.equal(a.code, undefined, "listed carries no code");
      else assert.match(a.code ?? "", CODE);
    }
    assert.notEqual(annAgain.code, ann.code);
    assert.deepEqual(
      kept,
      [
        { name: "Ann", code_hash: sha256(annAgain.code ?? "") },
        { name: "Ben", code_hash: sha256(ben.code ?? "") },
      ],
      "one row per sign-up, holding only the current code's sha256",
    );
    return {
      answers: answers.map(({ status, code }) => ({ status, hasCode: code !== undefined })),
      benAfterRestore,
      oldAnn,
      newAnn,
      rows: (await registrations(pg, id)).map(fieldsOf),
    };
  };

  const old = await freshDatabase();
  const oldDb = asDb(old);
  const viaOld = await steps({
    pg: old,
    join: async (name, phone) => {
      const r = await asAnon(old, async () => registerPlayer(oldDb, { id: "codepar1", player: player(name, phone) }));
      assert.ok(r.ok, r.ok ? "" : r.error);
      return r.value as { status: string; code?: string };
    },
  });
  const { pg, join } = await setup();
  let caller = 0;
  const viaRoute = await steps({
    pg,
    join: async (name, phone) => (await join("codepar1", player(name, phone), `203.0.113.${++caller}`)).body.data as { status: string; code?: string },
  });
  assert.deepEqual(viaRoute, viaOld);
  assert.deepEqual(viaRoute.benAfterRestore, { ok: true, value: { name: "Ben", status: "waitlisted", withdrawnBy: null } });
  assert.deepEqual(viaRoute.oldAnn, { ok: true, value: null });
  await old.close();
  await pg.close();
});

test("a database without 0018 still signs up through the route, with no code, and keeps the sign-up", async () => {
  const { pg, join } = await setup();
  await signupEvent(pg, "code0003", 2);
  await pg.exec("drop function public.server_signup_code(uuid)");
  const sent = await join("code0003", player("Ann", "416-555-0101"));
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.deepEqual(sent.body, { data: { status: "confirmed" } });
  assert.deepEqual((await registrations(pg, "code0003")).map((r) => [r.name, r.status]), [["Ann", "confirmed"]]);
  await pg.close();
});

test("the code is never in the request log or an error report", async () => {
  const reports: unknown[] = [];
  const { pg, join, logs, deps } = await setup();
  deps.report = (e: unknown) => void reports.push(e);
  await signupEvent(pg, "code0004", null);
  const code = codeIn(await join("code0004", player("Ann", "416-555-0101")));
  const text = JSON.stringify([logs, reports]);
  assert.ok(!text.includes(code), "the code");
  assert.ok(!text.includes(sha256(code)), "or its hash");
  await pg.close();
});
