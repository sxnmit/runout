// Changing the sign-in email (decision 0042): GET, POST and DELETE /api/v1/account/email
// through handleAccount() against PGlite built from the real migrations, as runout_server,
// with tokens signed the way Supabase signs them. Supabase Auth itself is a stand-in
// (SignInEmailAuth): nothing here reaches a real project or sends an email. The second half
// tests the real call's shape (supabaseEmailAuth) with a fetch stand-in.

import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type CryptoKey } from "jose";
import { freshDatabase, pgliteStore } from "@runout/db/local";
import { EMAIL_CHANGE_BUSY, EMAIL_CHANGE_CANT_CANCEL, EMAIL_CHANGE_OFF, EMAIL_SAME, emailView, type EmailNote } from "@runout/domain/email-change";
import { handleAccount, readAuthAnswer, signInEmailAuthFromEnv, supabaseEmailAuth, type AccountDeps, type AccountErrorReport, type AccountRequestLog, type EmailChangeSent } from "../src/server/index.ts";
import { AUTH_TIMEOUT_MS } from "../src/server/sign-in-email.ts";
import { EMAIL_CHANGE_FLOOR_MS, EMAIL_CHANGE_SPACING_S, EMAIL_CHANGES_PER_DAY, EMAIL_CHANGES_PER_HOUR, HOUR_MS } from "../src/server/limit-numbers.ts";
import type { ApiError } from "../src/contract.ts";
import type { GetAccountReply, SignInEmailReply } from "../src/account-contract.ts";

const LIMITS_SECRET = "test-only limits secret, 32 chars or more";
const ISSUER = "https://abcdefghijklmnop.supabase.co/auth/v1";
const ANN = "00000000-0000-4000-8000-0000000000a1";
const BOB = "00000000-0000-4000-8000-0000000000b2";
const CAL = "00000000-0000-4000-8000-0000000000c3";
const ANN_PLAYER = "11111111-1111-4111-8111-111111111111";
const CODE = "0123456789abcdef0123456789abcdef";
const START = Date.parse("2026-12-17T20:00:30Z");

const AUTH_COLUMNS = `
  alter table auth.users add column email varchar(255), add column email_change varchar(255) default '',
    add column email_change_token_new varchar(255) default '', add column email_change_token_current varchar(255) default '',
    add column email_change_confirm_status smallint default 0, add column email_change_sent_at timestamptz;
`;

const keys = await (async () => {
  const pair = await generateKeyPair("ES256", { extractable: true });
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: "ours", alg: "ES256", use: "sig" };
  return { key: pair.privateKey as CryptoKey, jwks: createLocalJWKSet({ keys: [jwk] }) };
})();

async function token(user: string, at: number): Promise<string> {
  const iat = Math.floor(at / 1000);
  return new SignJWT({ role: "authenticated", aud: "authenticated", iss: ISSUER, sub: user, iat, exp: iat + 3600 })
    .setProtectedHeader({ alg: "ES256", kid: "ours", typ: "JWT" })
    .sign(keys.key);
}

type Sent = { status: number; headers: Headers; body: { data?: SignInEmailReply; error?: ApiError } };
type AuthCall = { token: string; email: string; redirectTo: string };

async function setup(opts: { columns?: boolean; signInEmail?: null } = {}) {
  const pg = await freshDatabase();
  if (opts.columns !== false) await pg.exec(AUTH_COLUMNS);
  await pg.query(`insert into auth.users (id) values ('${ANN}'), ('${BOB}'), ('${CAL}')`);
  if (opts.columns !== false) {
    await pg.exec(`update auth.users set email = 'ann@example.com' where id = '${ANN}';
      update auth.users set email = 'bob@example.com' where id = '${BOB}';
      update auth.users set email = 'cal@example.com' where id = '${CAL}';`);
  }
  await pg.exec(`
    insert into public.accounts (user_id, display_name) values ('${ANN}', 'Ann'), ('${BOB}', 'Bob');
    insert into public.tournaments (id, state) values ('ev1abc', '{"name":"Friday 9-ball"}');
    insert into public.players (id, name, phone, phone_key) values ('${ANN_PLAYER}', 'Ann Lee', '416 555 0101', '4165550101');
    insert into public.registrations (id, event_id, player_id, name, phone, status) values
      ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'ev1abc', '${ANN_PLAYER}', 'Ann Lee', '416 555 0101', 'confirmed');
    insert into public.signup_codes (registration_id, code_hash) values
      ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '${createHash("sha256").update(CODE).digest("hex")}');
  `);
  let clock = START;
  const logs: AccountRequestLog[] = [];
  const reports: AccountErrorReport[] = [];
  const calls: AuthCall[] = [];
  const pauses: number[] = [];
  let answer: EmailChangeSent = "sent";
  const deps: AccountDeps = {
    store: pgliteStore(pg),
    limits: { secret: LIMITS_SECRET },
    auth: { issuer: ISSUER, jwks: keys.jwks, secret: null },
    signInEmail:
      opts.signInEmail === null
        ? null
        : {
            // Like Supabase Auth: a sent change becomes the user's waiting one (replacing any
            // other); a taken address changes nothing and sends nothing.
            async requestChange(input) {
              calls.push(input);
              if (answer === "sent" && opts.columns !== false) {
                const user = JSON.parse(Buffer.from(input.token.split(".")[1], "base64url").toString()).sub as string;
                await pg.query("update auth.users set email_change = $2, email_change_sent_at = $3 where id = $1", [user, input.email, new Date(clock).toISOString()]);
              }
              return answer;
            },
          },
    pause: async (ms) => {
      pauses.push(ms);
    },
    now: () => clock,
    log: (l) => logs.push(l),
    report: (r) => reports.push(r),
  };
  const raw = async (method: string, path: string, init: { body?: unknown; authorization?: string | null } = {}): Promise<Sent> => {
    const headers: Record<string, string> = {};
    if (init.authorization) headers.authorization = init.authorization;
    if (init.body !== undefined) headers["content-type"] = "application/json";
    const response = await handleAccount(
      new Request(`http://localhost${path}`, { method, headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) }),
      deps,
    );
    return { status: response.status, headers: response.headers, body: await response.json() };
  };
  const as = async (user: string, method: string, path: string, body?: unknown) => raw(method, path, { body, authorization: `Bearer ${await token(user, clock)}` });
  const change = (user: string, email: unknown) => as(user, "POST", "/api/v1/account/email", { email });
  const audit = async () => (await pg.query<{ actor: string; subject: string; action: string; detail: unknown }>("select actor, subject, action, detail from public.audit_log order by id")).rows;
  /** Moves every audit entry back, so the spacing between requests has passed. */
  const later = () => pg.exec("update public.audit_log set at = at - interval '1 hour'; update auth.users set email_change_sent_at = email_change_sent_at - interval '1 hour'");
  /** What Supabase Auth's state is after it sent a change to `to`. */
  const waiting = (user: string, to: string, at = "now()") =>
    pg.query(`update auth.users set email_change = $2, email_change_sent_at = ${at} where id = $1`, [user, to]);
  return {
    pg,
    deps,
    logs,
    reports,
    calls,
    pauses,
    raw,
    as,
    change,
    audit,
    later,
    waiting,
    answer: (a: EmailChangeSent) => {
      answer = a;
    },
    tick: (ms: number) => {
      clock += ms;
    },
  };
}

test("the email routes answer use-legacy in plain words without Supabase Auth's call, and 401 without a sign-in", async () => {
  const off = await setup({ signInEmail: null });
  for (const [method, body] of [["GET"], ["POST", { email: "new@example.com" }], ["DELETE"]] as const) {
    const r = await off.as(ANN, method, "/api/v1/account/email", body);
    assert.equal(r.status, 503);
    assert.deepEqual([r.body.error?.code, r.body.error?.message], ["use-legacy", EMAIL_CHANGE_OFF]);
  }
  const t = await setup();
  for (const method of ["GET", "POST", "DELETE"]) {
    const r = await t.raw(method, "/api/v1/account/email", { body: method === "POST" ? { email: "new@example.com" } : undefined });
    assert.equal(r.status, 401);
  }
  assert.equal((await t.as(ANN, "PUT", "/api/v1/account/email")).status, 404);
  assert.equal((await t.as(ANN, "GET", "/api/v1/account/email/x")).status, 404);
  assert.deepEqual(t.calls, []);
  await off.pg.close();
  await t.pg.close();
});

test("GET shows the sign-in email and a change waiting for its link; one older than a day is not shown", async () => {
  const t = await setup();
  let r = await t.as(ANN, "GET", "/api/v1/account/email");
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.data, { email: "ann@example.com", pending: null });
  assert.equal(r.headers.get("cache-control"), "no-store");
  await t.waiting(ANN, "ann.new@example.com", `'${new Date(START - 60_000).toISOString()}'`);
  r = await t.as(ANN, "GET", "/api/v1/account/email");
  assert.deepEqual(r.body.data, { email: "ann@example.com", pending: { email: "ann.new@example.com", sentAt: new Date(START - 60_000).toISOString() } });
  t.tick(24 * 60 * 60 * 1000);
  r = await t.as(ANN, "GET", "/api/v1/account/email");
  assert.deepEqual(r.body.data, { email: "ann@example.com", pending: null });
  await t.pg.close();
});

test("POST sends the person's own request to Supabase Auth with their token and this site's account page, audited with ids only", async () => {
  const t = await setup();
  const bearer = await token(ANN, START);
  // Nothing written to the console names the address, for a sent, a taken or a refused request.
  const printed: unknown[] = [];
  const kept = { log: console.log, info: console.info, warn: console.warn, error: console.error, debug: console.debug };
  for (const k of Object.keys(kept) as (keyof typeof kept)[]) console[k] = (...a: unknown[]) => void printed.push(a);
  let r: Sent;
  try {
    r = await t.raw("POST", "/api/v1/account/email", { body: { email: "  Ann.New@Example.com " }, authorization: `Bearer ${bearer}` });
    for (const answer of ["taken", "invalid", "unavailable"] as const) {
      await t.later();
      t.answer(answer);
      await t.change(ANN, "printed@example.com");
    }
  } finally {
    Object.assign(console, kept);
  }
  assert.ok(!JSON.stringify(printed).toLowerCase().includes("example.com"), "no address on the console");
  t.answer("sent");
  t.calls.splice(1);
  t.logs.splice(1);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.data, { email: "ann@example.com", pending: { email: "ann.new@example.com", sentAt: new Date(START).toISOString() } });
  assert.deepEqual(t.calls, [{ token: bearer, email: "ann.new@example.com", redirectTo: "http://localhost/account" }]);
  // One entry per request that reached Supabase (sent, taken, invalid, unavailable alike), ids only.
  assert.deepEqual(await t.audit(), Array(4).fill({ actor: ANN, subject: ANN, action: "account.email_change_requested", detail: {} }));
  // The request log holds the route pattern, never the address or the token.
  const logged = JSON.stringify(t.logs);
  assert.ok(!logged.includes("@") && !logged.includes(bearer));
  assert.deepEqual(t.logs.at(-1)?.route, "POST /api/v1/account/email");
  await t.pg.close();
});

test("a taken address answers exactly as a sent one: status, headers, body, audit entry and the time floor", async () => {
  const t = await setup();
  const strip = (r: Sent) => {
    const headers: [string, string][] = [];
    r.headers.forEach((v, k) => {
      if (k !== "x-request-id") headers.push([k, v]);
    });
    return { status: r.status, headers, body: r.body };
  };
  t.answer("sent");
  const sent = await t.change(ANN, "shared@example.com");
  await t.later();
  t.answer("taken");
  const taken = await t.change(ANN, "shared@example.com");
  assert.deepEqual(strip(taken), strip(sent));
  assert.equal(t.pauses.length, 2, "both waited for the floor");
  for (const p of t.pauses) assert.ok(p > 0 && p <= EMAIL_CHANGE_FLOOR_MS, `pause ${p}`);
  const entries = await t.audit();
  assert.deepEqual(entries, [entries[0], entries[0]]);
  // A reread right after shows no difference the screen keys on: neither is marked waiting by
  // the stand-in (the screen's own note covers both, see emailView).
  assert.deepEqual((await t.as(ANN, "GET", "/api/v1/account/email")).body.data, { email: "ann@example.com", pending: null });
  await t.pg.close();
});

test("waiting B, then taken C: the older change is cleared before the request, so a reload looks just like waiting B, then free C", async () => {
  const run = async (second: EmailChangeSent) => {
    const t = await setup();
    t.answer("sent");
    assert.equal((await t.change(ANN, "b@example.com")).status, 200);
    assert.equal((await t.as(ANN, "GET", "/api/v1/account/email")).body.data?.pending?.email, "b@example.com");
    await t.later();
    t.tick(5 * 60_000);
    t.answer(second);
    const r = await t.change(ANN, "c@example.com");
    const row = (await t.pg.query<{ email_change: string }>("select email_change from auth.users where id = $1", [ANN])).rows[0];
    const reread = (await t.as(ANN, "GET", "/api/v1/account/email")).body.data!;
    // The device's note from the second request, as the screens keep it.
    const note: EmailNote = { userId: ANN, email: "c@example.com", at: new Date(START + 5 * 60_000).toISOString() };
    const screen = emailView(reread, note, START + 10 * 60_000);
    await t.pg.close();
    return { status: r.status, body: r.body, waitingInAuth: row.email_change, pending: reread.pending?.email ?? null, screen: screen.pending?.email };
  };
  const free = await run("sent");
  const taken = await run("taken");
  assert.deepEqual([free.status, taken.status], [200, 200]);
  assert.deepEqual(free.body, taken.body);
  // B's link no longer works in either case: Supabase holds C (free) or nothing (taken).
  assert.deepEqual([free.waitingInAuth, taken.waitingInAuth], ["c@example.com", ""]);
  assert.deepEqual([free.pending, taken.pending], ["c@example.com", null], "never the older B");
  // And the screen, from the reread and its note, says C both times.
  assert.deepEqual([free.screen, taken.screen], ["c@example.com", "c@example.com"]);
});

test("POST refuses the current address and a bad one in plain words before anything is sent or audited", async () => {
  const t = await setup();
  for (const [email, message] of [
    ["ANN@example.com", EMAIL_SAME],
    ["not an email", "That doesn't look like an email address"],
    ["", "Type your email"],
  ] as const) {
    const r = await t.change(ANN, email);
    assert.equal(r.status, 400);
    assert.deepEqual([r.body.error?.message, r.body.error?.fields[0]?.path], [message, "email"]);
  }
  assert.equal((await t.as(ANN, "POST", "/api/v1/account/email", { email: "a@b.co", extra: 1 })).status, 400, "strict body");
  assert.equal((await t.change(ANN, 7)).status, 400);
  assert.deepEqual(t.calls, []);
  assert.deepEqual(await t.audit(), []);
  assert.equal(t.pauses.length, 0, "refusals don't wait");
  await t.pg.close();
});

test("one request at a time per account: a second within the spacing is 429 with Retry-After; the hour's count caps it too", async () => {
  const t = await setup();
  assert.equal((await t.change(ANN, "one@example.com")).status, 200);
  const soon = await t.change(ANN, "two@example.com");
  assert.equal(soon.status, 429);
  assert.match(soon.body.error!.message, /You just asked for a link\. Try again in (a minute|\d+ minutes)\./);
  assert.ok(Number(soon.headers.get("retry-after")) > 0);
  assert.equal(t.calls.length, 1);
  // Another account is not held back by Ann's.
  assert.equal((await t.change(BOB, "two@example.com")).status, 200);

  // The hour's cap counts every request, refused ones included, before the body is read.
  const fresh = await setup();
  for (let i = 0; i < EMAIL_CHANGES_PER_HOUR; i++) {
    await fresh.later();
    await fresh.change(ANN, i % 2 ? `n${i}@example.com` : "bad");
  }
  await fresh.later();
  const capped = await fresh.change(ANN, "last@example.com");
  assert.equal(capped.status, 429);
  assert.match(capped.body.error!.message, /Too many email changes were asked for from this account/);
  assert.equal(fresh.calls.length, Math.floor(EMAIL_CHANGES_PER_HOUR / 2));
  await t.pg.close();
  await fresh.pg.close();
});

test("requests are spaced at least a minute apart (Supabase's own per-user interval), measured from the last one", async () => {
  assert.ok(EMAIL_CHANGE_SPACING_S >= 60, "at or above Supabase Auth's 60 s per-user email interval (D-E02)");
  const t = await setup();
  assert.equal((await t.change(ANN, "one@example.com")).status, 200);
  // 59 s later: still too soon. (Supabase's send time is moved back too, so only our spacing decides.)
  await t.pg.exec("update public.audit_log set at = now() - interval '59 seconds'; update auth.users set email_change_sent_at = now() - interval '1 hour'");
  const soon = await t.change(ANN, "two@example.com");
  assert.equal(soon.status, 429);
  assert.match(soon.body.error!.message, /You just asked for a link/);
  await t.pg.exec(`update public.audit_log set at = now() - interval '${EMAIL_CHANGE_SPACING_S} seconds'`);
  assert.equal((await t.change(ANN, "two@example.com")).status, 200);
  assert.equal(t.calls.length, 2);
  await t.pg.close();
});

test("the day's cap: 10 requests a day per account, across hours, refused ones included", async () => {
  assert.equal(EMAIL_CHANGES_PER_DAY, 10, "D-E02");
  assert.equal(EMAIL_CHANGES_PER_HOUR, 5, "D-E02");
  const t = await setup();
  let sent = 0;
  for (let hour = 0; hour < 2; hour++) {
    for (let i = 0; i < 5; i++) {
      await t.later();
      const r = await t.change(ANN, i % 2 ? `h${hour}n${i}@example.com` : "bad");
      if (r.status === 200) sent++;
      assert.notEqual(r.status, 429, `hour ${hour} request ${i}`);
    }
    t.tick(HOUR_MS);
  }
  // A fresh hour, but the day's ten are used.
  await t.later();
  const capped = await t.change(ANN, "last@example.com");
  assert.equal(capped.status, 429);
  assert.match(capped.body.error!.message, /Too many email changes were asked for from this account/);
  assert.equal(t.calls.length, sent);
  // Another account has its own day.
  assert.equal((await t.change(BOB, "bob.new@example.com")).status, 200);
  await t.pg.close();
});

test("Supabase Auth's refusals become plain answers; an outage is 503 and reported without the address", async () => {
  const t = await setup();
  const cases: [EmailChangeSent, number, string, string | RegExp][] = [
    ["invalid", 400, "invalid", "That doesn't look like an email address"],
    ["undeliverable", 422, "refused", /can't be sent to that address yet/],
    ["rate-limited", 429, "rate-limited", EMAIL_CHANGE_BUSY],
    ["signed-out", 401, "not-signed-in", "Sign in again to do this."],
    ["unavailable", 503, "unavailable", /Could not reach/],
  ];
  for (const [answer, status, code, message] of cases) {
    await t.later();
    t.answer(answer);
    const r = await t.change(ANN, "new@example.com");
    assert.equal(r.status, status, answer);
    assert.equal(r.body.error?.code, code);
    if (typeof message === "string") assert.equal(r.body.error?.message, message);
    else assert.match(r.body.error!.message, message);
  }
  assert.equal(t.pauses.length, 0, "only sent and taken wait for the floor");
  assert.equal(t.reports.length, 1);
  assert.equal(t.reports[0].kind, "unavailable");
  assert.ok(!JSON.stringify(t.reports).includes("@"));
  await t.pg.close();
});

test("without a Runout account yet, the change is refused and nothing is sent", async () => {
  const t = await setup();
  const r = await t.change(CAL, "cal.new@example.com");
  assert.equal(r.status, 404);
  assert.equal(r.body.error?.message, "Finish making your account first.");
  assert.deepEqual(t.calls, []);
  assert.equal((await t.as(CAL, "DELETE", "/api/v1/account/email")).status, 404);
  await t.pg.close();
});

test("DELETE cancels a waiting change (its links stop working), the same answer when nothing waits; 409 where it can't", async () => {
  const t = await setup();
  await t.waiting(ANN, "ann.new@example.com");
  let r = await t.as(ANN, "DELETE", "/api/v1/account/email");
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.data, { email: "ann@example.com", pending: null });
  const { rows } = await t.pg.query<{ email_change: string }>("select email_change from auth.users where id = $1", [ANN]);
  assert.equal(rows[0].email_change, "");
  r = await t.as(ANN, "DELETE", "/api/v1/account/email");
  assert.deepEqual(r.body.data, { email: "ann@example.com", pending: null });
  assert.deepEqual((await t.audit()).map((e) => e.action), ["account.email_change_cancelled", "account.email_change_cancelled"]);

  const bare = await setup({ columns: false });
  r = await bare.as(ANN, "DELETE", "/api/v1/account/email");
  assert.equal(r.status, 409);
  assert.equal(r.body.error?.message, EMAIL_CHANGE_CANT_CANCEL);
  await t.pg.close();
  await bare.pg.close();
});

test("after the change goes through, the account shows the new address and its linked sign-ups are still there", async () => {
  const t = await setup();
  assert.equal((await t.as(ANN, "POST", "/api/v1/account/players", { eventId: "ev1abc", code: CODE })).status, 200);
  assert.equal((await t.change(ANN, "ann.new@example.com")).status, 200);
  // Supabase Auth swaps the address once the link is opened (the user id stays the same).
  await t.pg.query("update auth.users set email = 'ann.new@example.com', email_change = '', email_change_sent_at = null where id = $1", [ANN]);
  const email = await t.as(ANN, "GET", "/api/v1/account/email");
  assert.deepEqual(email.body.data, { email: "ann.new@example.com", pending: null });
  const account = (await t.as(ANN, "GET", "/api/v1/account")).body.data as unknown as GetAccountReply;
  assert.deepEqual(account.account?.players.map((p) => [p.playerId, p.name]), [[ANN_PLAYER, "Ann Lee"]]);
  // The data export has the new address and the request, with no address in the audit part.
  const exported = (await t.as(ANN, "GET", "/api/v1/account/export")).body.data as unknown as { email: string; audit: { action: string; detail: unknown }[] };
  assert.equal(exported.email, "ann.new@example.com");
  assert.ok(exported.audit.some((e) => e.action === "account.email_change_requested"));
  assert.ok(!JSON.stringify(exported.audit).includes("@"));
  await t.pg.close();
});

// ---------------------------------------------------------------------------
// The real call to Supabase Auth, with a fetch stand-in
// ---------------------------------------------------------------------------

test("supabaseEmailAuth sends what supabase-js's updateUser sends: PUT /auth/v1/user?redirect_to=, the key, the person's token, only the address", async () => {
  const seen: { url: string; init: RequestInit }[] = [];
  const auth = supabaseEmailAuth({
    projectUrl: "https://abcdefghijklmnop.supabase.co",
    key: " sb_publishable_test ",
    fetch: (async (url: string, init: RequestInit) => {
      seen.push({ url, init });
      return new Response(JSON.stringify({ id: ANN, new_email: "x@example.com" }), { status: 200 });
    }) as unknown as typeof fetch,
  })!;
  assert.equal(await auth.requestChange({ token: "a.b.c", email: "x@example.com", redirectTo: "https://runout.app/account" }), "sent");
  assert.equal(seen[0].url, "https://abcdefghijklmnop.supabase.co/auth/v1/user?redirect_to=https%3A%2F%2Frunout.app%2Faccount");
  assert.equal(seen[0].init.method, "PUT");
  assert.deepEqual(seen[0].init.headers, { apikey: "sb_publishable_test", authorization: "Bearer a.b.c", "content-type": "application/json" });
  assert.equal(seen[0].init.body, JSON.stringify({ email: "x@example.com" }));
  assert.equal(seen[0].init.redirect, "error");

  const throwing = supabaseEmailAuth({ projectUrl: "https://abcdefghijklmnop.supabase.co", key: "k", fetch: (async () => { throw new Error("down"); }) as unknown as typeof fetch })!;
  assert.equal(await throwing.requestChange({ token: "a.b.c", email: "x@example.com", redirectTo: "https://runout.app/account" }), "unavailable");
  const notJson = supabaseEmailAuth({ projectUrl: "https://abcdefghijklmnop.supabase.co", key: "k", fetch: (async () => new Response("<html>", { status: 502 })) as unknown as typeof fetch })!;
  assert.equal(await notJson.requestChange({ token: "a.b.c", email: "x@example.com", redirectTo: "https://runout.app/account" }), "unavailable");
  assert.equal(supabaseEmailAuth({ projectUrl: "http://abcdefghijklmnop.supabase.co", key: "k" }), null, "https only");
  assert.equal(supabaseEmailAuth({ projectUrl: "https://abcdefghijklmnop.supabase.co/auth/v1", key: "k" }), null, "a bare origin only");
  assert.equal(supabaseEmailAuth({ projectUrl: "https://abcdefghijklmnop.supabase.co", key: "  " }), null);
});

test("supabaseEmailAuth gives up on Supabase Auth after 8 s by default (or the given time), as unavailable", { timeout: 10_000 }, async (t) => {
  assert.equal(AUTH_TIMEOUT_MS, 8_000);
  // AbortSignal.timeout's timer doesn't keep Node running on its own.
  const keepAlive = setInterval(() => {}, 1_000);
  t.after(() => clearInterval(keepAlive));
  const hang = (async (_url: string, init: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init.signal?.addEventListener("abort", () => reject(init.signal!.reason));
    })) as unknown as typeof fetch;
  // The default: a timeout signal of AUTH_TIMEOUT_MS goes with the request.
  const asked: number[] = [];
  const realTimeout = AbortSignal.timeout;
  AbortSignal.timeout = (ms: number) => {
    asked.push(ms);
    return realTimeout.call(AbortSignal, 20);
  };
  try {
    const auth = supabaseEmailAuth({ projectUrl: "https://abcdefghijklmnop.supabase.co", key: "k", fetch: hang })!;
    assert.equal(await auth.requestChange({ token: "a.b.c", email: "x@example.com", redirectTo: "https://runout.app/account" }), "unavailable");
  } finally {
    AbortSignal.timeout = realTimeout;
  }
  assert.deepEqual(asked, [AUTH_TIMEOUT_MS]);
  // A given time is kept to: a hung request answers unavailable soon after it.
  const started = Date.now();
  const quick = supabaseEmailAuth({ projectUrl: "https://abcdefghijklmnop.supabase.co", key: "k", fetch: hang, timeoutMs: 50 })!;
  assert.equal(await quick.requestChange({ token: "a.b.c", email: "x@example.com", redirectTo: "https://runout.app/account" }), "unavailable");
  assert.ok(Date.now() - started < 2_000);
});

test("readAuthAnswer reads Supabase Auth's error codes, older Auth's duplicate words included", () => {
  const cases: [number, unknown, EmailChangeSent][] = [
    [200, {}, "sent"],
    [422, { code: 422, error_code: "email_exists", msg: "A user with this email address has already been registered" }, "taken"],
    [422, { code: 422, msg: "A user with this email address has already been registered" }, "taken"],
    [422, { error_code: "user_already_exists" }, "taken"],
    [400, { error_code: "email_address_invalid" }, "invalid"],
    [422, { error_code: "validation_failed" }, "invalid"],
    [400, { error_code: "email_address_not_authorized" }, "undeliverable"],
    [429, { error_code: "over_email_send_rate_limit" }, "rate-limited"],
    [429, null, "rate-limited"],
    [401, { error_code: "bad_jwt" }, "signed-out"],
    [403, { error_code: "session_not_found" }, "signed-out"],
    [500, { error_code: "unexpected_failure" }, "unavailable"],
    [504, null, "unavailable"],
  ];
  for (const [status, body, expected] of cases) assert.equal(readAuthAnswer(status, body), expected, JSON.stringify([status, body]));
});

test("signInEmailAuthFromEnv needs the project URL and a publishable key; the server-only name wins", async () => {
  assert.equal(signInEmailAuthFromEnv({}), null);
  assert.equal(signInEmailAuthFromEnv({ RUNOUT_SUPABASE_URL: "https://abcdefghijklmnop.supabase.co" }), null);
  assert.equal(signInEmailAuthFromEnv({ NEXT_PUBLIC_SUPABASE_ANON_KEY: "k" }), null);
  assert.ok(signInEmailAuthFromEnv({ RUNOUT_SUPABASE_URL: "https://abcdefghijklmnop.supabase.co", NEXT_PUBLIC_SUPABASE_ANON_KEY: "k" }));
  const seen: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    seen.push((init.headers as Record<string, string>).apikey);
    return new Response("{}", { status: 200 });
  }) as unknown as typeof fetch;
  try {
    const auth = signInEmailAuthFromEnv({ RUNOUT_SUPABASE_URL: "https://abcdefghijklmnop.supabase.co", RUNOUT_SUPABASE_ANON_KEY: "server", NEXT_PUBLIC_SUPABASE_ANON_KEY: "public" })!;
    await auth.requestChange({ token: "a.b.c", email: "x@example.com", redirectTo: "https://runout.app/account" });
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.deepEqual(seen, ["server"]);
});
