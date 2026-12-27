// Accounts through the server: every /api/v1/account and /api/v1/admin route,
// called through handleAccount() against PGlite built from the real
// migrations, as runout_server, with tokens signed the way Supabase signs them
// (ES256, iss <project>/auth/v1, aud and role "authenticated"). Each journey
// step has its error paths: not signed in, no account yet, bad body, wrong
// role, the last admin, a code that isn't theirs.

import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type CryptoKey } from "jose";
import { freshDatabase, pgliteStore } from "@runout/db/local";
import { StoreUnavailable, type Store } from "@runout/db/server";
import { CURRENT_VERSIONS } from "@runout/domain/accounts";
import { handleAccount, isAccountPath, type AccountDeps, type AccountErrorReport, type AccountRequestLog } from "../src/server/index.ts";
import type { ApiError } from "../src/contract.ts";
import type { AccountReply, GetAccountReply } from "../src/account-contract.ts";
import { newDeviceKey } from "../src/server/device-keys.ts";
import { hashKey } from "../src/server/save-event.ts";

const LIMITS_SECRET = "test-only limits secret, 32 chars or more";
const ISSUER = "https://abcdefghijklmnop.supabase.co/auth/v1";
const ANN = "00000000-0000-4000-8000-0000000000a1";
const BOB = "00000000-0000-4000-8000-0000000000b2";
const CAL = "00000000-0000-4000-8000-0000000000c3";
const GHOST = "00000000-0000-4000-8000-0000000000ff";
const ANN_PLAYER = "11111111-1111-4111-8111-111111111111";
const CODE = "0123456789abcdef0123456789abcdef";
const START = Date.parse("2026-12-17T20:00:30Z");

const keys = await (async () => {
  const pair = await generateKeyPair("ES256", { extractable: true });
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: "ours", alg: "ES256", use: "sig" };
  return { key: pair.privateKey as CryptoKey, jwks: createLocalJWKSet({ keys: [jwk] }) };
})();

async function token(user: string, at: number, claims: Record<string, unknown> = {}): Promise<string> {
  const iat = Math.floor(at / 1000);
  return new SignJWT({ role: "authenticated", aud: "authenticated", iss: ISSUER, sub: user, iat, exp: iat + 3600, ...claims })
    .setProtectedHeader({ alg: "ES256", kid: "ours", typ: "JWT" })
    .sign(keys.key);
}

type Sent = { status: number; headers: Headers; body: { data?: unknown; error?: ApiError } };

async function setup(opts: { store?: (pg: PGlite) => Store | null; auth?: AccountDeps["auth"] } = {}) {
  const pg = await freshDatabase();
  await pg.query(`insert into auth.users (id) values ('${ANN}'), ('${BOB}'), ('${CAL}')`);
  await pg.exec(`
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
  const deps: AccountDeps = {
    store: opts.store ? opts.store(pg) : pgliteStore(pg),
    limits: { secret: LIMITS_SECRET },
    auth: opts.auth === undefined ? { issuer: ISSUER, jwks: keys.jwks, secret: null } : opts.auth,
    now: () => clock,
    log: (l) => logs.push(l),
    report: (r) => reports.push(r),
  };
  const raw = async (method: string, path: string, init: { body?: unknown; authorization?: string | null; contentType?: string } = {}): Promise<Sent> => {
    const headers: Record<string, string> = {};
    if (init.authorization) headers.authorization = init.authorization;
    if (init.body !== undefined) headers["content-type"] = init.contentType ?? "application/json";
    const response = await handleAccount(
      new Request(`http://localhost${path}`, { method, headers, body: init.body === undefined ? undefined : typeof init.body === "string" ? init.body : JSON.stringify(init.body) }),
      deps,
    );
    return { status: response.status, headers: response.headers, body: await response.json() };
  };
  const as = async (user: string, method: string, path: string, body?: unknown) => raw(method, path, { body, authorization: `Bearer ${await token(user, clock)}` });
  const make = (user: string, name = "Ann", marketing?: boolean) =>
    as(user, "POST", "/api/v1/account", {
      displayName: name,
      consents: { terms: true, privacy: true, ...(marketing === undefined ? {} : { marketing }) },
      versions: { terms: CURRENT_VERSIONS.terms, privacy: CURRENT_VERSIONS.privacy, ...(marketing ? { marketing: CURRENT_VERSIONS.marketing } : {}) },
    });
  const admin = (user: string) => pg.query("insert into public.account_roles (user_id, role) values ($1, 'admin')", [user]);
  const auditActions = async () => (await pg.query<{ action: string }>("select action from public.audit_log order by id")).rows.map((r) => r.action);
  return { pg, deps, raw, as, make, admin, auditActions, logs, reports, tick: (ms: number) => (clock += ms) };
}

const account = (s: Sent) => (s.body.data as GetAccountReply).account as AccountReply;

test("routes: which paths are ours, and unknown methods are 404", async () => {
  assert.equal(isAccountPath("/api/v1/account"), true);
  assert.equal(isAccountPath("/api/v1/account/export/"), true);
  assert.equal(isAccountPath("/api/v1/admin/audit"), true);
  assert.equal(isAccountPath("/api/v1/accounts"), false);
  assert.equal(isAccountPath("/api/v1/events/abc"), false);
  const t = await setup();
  assert.equal((await t.as(ANN, "PUT", "/api/v1/account")).status, 404);
  assert.equal((await t.as(ANN, "POST", "/api/v1/account/export")).status, 404);
  assert.equal((await t.as(ANN, "GET", "/api/v1/account/consents")).status, 404);
  assert.equal((await t.as(ANN, "GET", "/api/v1/admin/accounts/x/roles/admin")).status, 404);
  await t.pg.close();
});

test("not signed in: 401 for a missing, forged or expired token, nothing read; use-legacy without setup", async () => {
  const t = await setup();
  assert.equal((await t.raw("GET", "/api/v1/account")).status, 401);
  assert.equal((await t.raw("GET", "/api/v1/account", { authorization: "Bearer a.b.c" })).body.error?.code, "not-signed-in");
  const expired = await token(ANN, START - 2 * 3600 * 1000);
  assert.equal((await t.raw("GET", "/api/v1/account", { authorization: `Bearer ${expired}` })).status, 401);
  const anonKey = await token(ANN, START, { role: "anon" });
  assert.equal((await t.raw("GET", "/api/v1/account", { authorization: `Bearer ${anonKey}` })).status, 401);
  const off = await setup({ auth: null });
  const r = await off.as(ANN, "GET", "/api/v1/account");
  assert.equal(r.status, 503);
  assert.equal(r.body.error?.code, "use-legacy");
  const noStore = await setup({ store: () => null });
  assert.equal((await noStore.as(ANN, "GET", "/api/v1/account")).body.error?.code, "use-legacy");
  await Promise.all([t.pg.close(), off.pg.close(), noStore.pg.close()]);
});

test("sign-up journey: no account yet, then make one with consent; a second make changes nothing", async () => {
  const t = await setup();
  const before = await t.as(ANN, "GET", "/api/v1/account");
  assert.equal(before.status, 200);
  assert.deepEqual(before.body.data, { account: null, versions: CURRENT_VERSIONS }, "the versions the finish form shows, before there is an account");
  assert.equal(before.headers.get("cache-control"), "no-store");

  const missingConsent = await t.as(ANN, "POST", "/api/v1/account", { displayName: "Ann", consents: { terms: true, privacy: false } });
  assert.equal(missingConsent.status, 400);
  assert.equal(missingConsent.body.error?.fields[0].path, "consents.privacy");
  const blankName = await t.as(ANN, "POST", "/api/v1/account", { displayName: "   ", consents: { terms: true, privacy: true } });
  assert.equal(blankName.body.error?.fields[0].path, "displayName");
  const extra = await t.as(ANN, "POST", "/api/v1/account", { displayName: "Ann", consents: { terms: true, privacy: true }, admin: true });
  assert.equal(extra.status, 400, "no extra fields (no role sneaking in)");
  const notJson = await t.raw("POST", "/api/v1/account", { body: "{", authorization: `Bearer ${await token(ANN, START)}` });
  assert.equal(notJson.status, 400);
  const wrongType = await t.raw("POST", "/api/v1/account", { body: "{}", contentType: "text/plain", authorization: `Bearer ${await token(ANN, START)}` });
  assert.equal(wrongType.status, 415);

  const made = await t.make(ANN, "  Ann   Lee ");
  assert.equal(made.status, 200);
  const a = account(made);
  assert.equal(a.displayName, "Ann Lee");
  assert.deepEqual(a.roles, ["player"]);
  assert.equal(a.needsConsent, false);
  assert.deepEqual(a.consents.map((c) => [c.kind, c.granted, c.current]), [["terms", true, true], ["privacy", true, true], ["marketing", false, true]]);
  const again = await t.make(ANN, "Someone else");
  assert.equal(account(again).displayName, "Ann Lee");
  assert.deepEqual(await t.auditActions(), ["account.created"]);

  // A token for a user Supabase no longer has.
  const ghost = await t.make(GHOST);
  assert.equal(ghost.status, 401);
  await t.pg.close();
});

const accountCount = async (t: Awaited<ReturnType<typeof setup>>, user: string) =>
  (await t.pg.query<{ n: number }>("select count(*)::int as n from public.accounts where user_id = $1", [user])).rows[0].n;
const signupRows = async (t: Awaited<ReturnType<typeof setup>>, user: string) =>
  (await t.pg.query<{ kind: string; version: string; granted: boolean }>("select kind, version, granted from public.account_consents where user_id = $1 order by kind", [user])).rows;

test("sign-up records the versions the form showed: none, or an older one, is refused with nothing written", async () => {
  const t = await setup();
  const post = (body: Record<string, unknown>) => t.as(ANN, "POST", "/api/v1/account", { displayName: "Ann", consents: { terms: true, privacy: true }, ...body });

  const none = await post({});
  assert.equal(none.status, 400, "a sign-up must name the versions it showed; the server never stamps its own");
  assert.equal(none.body.error?.code, "invalid");
  assert.equal(none.body.error?.fields[0]?.path, "versions.terms");
  const noPrivacy = await post({ versions: { terms: CURRENT_VERSIONS.terms } });
  assert.equal(noPrivacy.status, 400);
  assert.equal(noPrivacy.body.error?.fields[0]?.path, "versions.privacy");
  for (const kind of ["terms", "privacy"] as const) {
    const old = await post({ versions: { terms: CURRENT_VERSIONS.terms, privacy: CURRENT_VERSIONS.privacy, [kind]: "2026-01-01-old" } });
    assert.equal(old.status, 409, `an older ${kind} version is a conflict`);
    assert.equal(old.body.error?.code, "conflict");
    assert.equal(old.body.error?.fields[0]?.path, `versions.${kind}`);
    assert.match(old.body.error?.message ?? "", /changed while you were reading/);
  }
  const extra = await post({ versions: { terms: CURRENT_VERSIONS.terms, privacy: CURRENT_VERSIONS.privacy, cookies: "x" } });
  assert.equal(extra.status, 400, "no other documents in versions");

  assert.equal(await accountCount(t, ANN), 0, "no account made by a refused sign-up");
  assert.deepEqual(await signupRows(t, ANN), [], "and no consent rows");
  assert.deepEqual(await t.auditActions(), [], "and no audit entry");
  assert.deepEqual((await t.as(ANN, "GET", "/api/v1/account")).body.data, { account: null, versions: CURRENT_VERSIONS });

  const made = await post({ versions: { terms: CURRENT_VERSIONS.terms, privacy: CURRENT_VERSIONS.privacy } });
  assert.equal(made.status, 200);
  assert.deepEqual(await signupRows(t, ANN), [
    { kind: "marketing", version: CURRENT_VERSIONS.marketing, granted: false },
    { kind: "privacy", version: CURRENT_VERSIONS.privacy, granted: true },
    { kind: "terms", version: CURRENT_VERSIONS.terms, granted: true },
  ]);
  await t.pg.close();
});

test("a new version deploys while the sign-up form is open: refused, nothing written, the next read shows the new version, agreeing to it makes the account with it", async () => {
  const t = await setup();
  // The finish form reads the account (none yet) and shows these versions.
  const form = (await t.as(ANN, "GET", "/api/v1/account")).body.data as GetAccountReply;
  assert.equal(form.account, null);
  const shown = { terms: form.versions.terms, privacy: form.versions.privacy };
  const was = { ...CURRENT_VERSIONS };
  try {
    // The deploy: the server's current privacy version moves on while the form still shows `shown`.
    CURRENT_VERSIONS.privacy = "2027-01-05-lawyer";
    const tap = await t.as(ANN, "POST", "/api/v1/account", { displayName: "Ann", consents: { terms: true, privacy: true }, versions: shown });
    assert.equal(tap.status, 409);
    assert.equal(tap.body.error?.code, "conflict");
    assert.equal(tap.body.error?.fields[0]?.path, "versions.privacy");
    assert.equal(await accountCount(t, ANN), 0, "no account with a version the person never saw");
    assert.deepEqual(await signupRows(t, ANN), []);
    assert.deepEqual(await t.auditActions(), []);

    const reread = (await t.as(ANN, "GET", "/api/v1/account")).body.data as GetAccountReply;
    assert.equal(reread.account, null);
    assert.equal(reread.versions.privacy, "2027-01-05-lawyer", "the form now shows the new version");
    const ok = await t.as(ANN, "POST", "/api/v1/account", {
      displayName: "Ann",
      consents: { terms: true, privacy: true },
      versions: { terms: reread.versions.terms, privacy: reread.versions.privacy },
    });
    assert.equal(ok.status, 200);
    assert.equal(account(ok).needsConsent, false);
    assert.deepEqual(
      (await signupRows(t, ANN)).filter((r) => r.kind !== "marketing"),
      [
        { kind: "privacy", version: "2027-01-05-lawyer", granted: true },
        { kind: "terms", version: was.terms, granted: true },
      ],
    );
  } finally {
    Object.assign(CURRENT_VERSIONS, was);
  }
  await t.pg.close();
});

test("profile and consent: edit the name, marketing on and off, terms can't be withdrawn, no account first", async () => {
  const t = await setup();
  assert.equal((await t.as(ANN, "PATCH", "/api/v1/account", { displayName: "X" })).body.error?.code, "not-found");
  assert.equal((await t.as(ANN, "PUT", "/api/v1/account/consents/marketing", { granted: true, version: CURRENT_VERSIONS.marketing })).status, 404);
  await t.make(ANN);
  const renamed = await t.as(ANN, "PATCH", "/api/v1/account", { displayName: "Ann L." });
  assert.equal(account(renamed).displayName, "Ann L.");
  const tooLong = await t.as(ANN, "PATCH", "/api/v1/account", { displayName: "x".repeat(61) });
  assert.equal(tooLong.status, 400);
  const on = await t.as(ANN, "PUT", "/api/v1/account/consents/marketing", { granted: true, version: CURRENT_VERSIONS.marketing });
  assert.equal(account(on).consents.find((c) => c.kind === "marketing")?.granted, true);
  const off = await t.as(ANN, "PUT", "/api/v1/account/consents/marketing", { granted: false });
  assert.equal(account(off).consents.find((c) => c.kind === "marketing")?.granted, false);
  const terms = await t.as(ANN, "PUT", "/api/v1/account/consents/terms", { granted: false });
  assert.equal(terms.status, 422);
  assert.match(terms.body.error?.message ?? "", /delete your account/);
  assert.equal((await t.as(ANN, "PUT", "/api/v1/account/consents/cookies", { granted: true })).status, 404);
  assert.equal((await t.as(ANN, "PUT", "/api/v1/account/consents/marketing", { granted: "yes" })).status, 400);
  assert.deepEqual(await t.auditActions(), ["account.created", "account.updated", "consent.changed", "consent.changed"]);
  await t.pg.close();
});

test("a new privacy version asks again: needsConsent until they agree to it", async () => {
  const t = await setup();
  await t.make(ANN);
  await t.pg.query("update public.account_consents set version = 'older' where kind = 'privacy'");
  const stale = account(await t.as(ANN, "GET", "/api/v1/account"));
  assert.equal(stale.needsConsent, true);
  assert.equal(stale.consents.find((c) => c.kind === "privacy")?.current, false);
  assert.deepEqual(stale.versions, CURRENT_VERSIONS, "the reply names the version the card shows");
  const fixed = account(await t.as(ANN, "PUT", "/api/v1/account/consents/privacy", { granted: true, version: stale.versions.privacy }));
  assert.equal(fixed.needsConsent, false);
  assert.equal(fixed.consents.find((c) => c.kind === "privacy")?.version, CURRENT_VERSIONS.privacy);
  await t.pg.close();
});

const consentRows = async (t: Awaited<ReturnType<typeof setup>>, user: string) =>
  (await t.pg.query<{ kind: string; version: string; granted: boolean }>("select kind, version, granted from public.account_consents where user_id = $1 order by at, kind", [user])).rows;

test("a yes records the version the person was shown: an older one is refused with nothing written, a missing one too", async () => {
  const t = await setup();
  await t.make(ANN);
  await t.pg.query("update public.account_consents set version = 'older' where kind = 'privacy'");
  const before = await consentRows(t, ANN);
  const audits = await t.auditActions();

  const old = await t.as(ANN, "PUT", "/api/v1/account/consents/privacy", { granted: true, version: "older" });
  assert.equal(old.status, 409);
  assert.equal(old.body.error?.code, "conflict");
  assert.equal(old.body.error?.fields[0]?.path, "version");
  assert.match(old.body.error?.message ?? "", /privacy notice changed while you were reading/);

  const none = await t.as(ANN, "PUT", "/api/v1/account/consents/privacy", { granted: true });
  assert.equal(none.status, 400, "a yes to the privacy notice must name the version shown");
  assert.equal(none.body.error?.fields[0]?.path, "version");
  const termsNone = await t.as(ANN, "PUT", "/api/v1/account/consents/terms", { granted: true });
  assert.equal(termsNone.status, 400, "and to the terms");

  assert.deepEqual(await consentRows(t, ANN), before, "no consent row written for a refused yes");
  assert.deepEqual(await t.auditActions(), audits, "and no audit entry");
  assert.equal(account(await t.as(ANN, "GET", "/api/v1/account")).needsConsent, true, "still asked");

  const right = await t.as(ANN, "PUT", "/api/v1/account/consents/privacy", { granted: true, version: CURRENT_VERSIONS.privacy });
  assert.equal(right.status, 200);
  assert.equal(account(right).needsConsent, false);
  const rows = await consentRows(t, ANN);
  assert.deepEqual(rows.at(-1), { kind: "privacy", version: CURRENT_VERSIONS.privacy, granted: true });
  assert.equal(rows.length, before.length + 1, "exactly one row for the one yes");

  // Marketing (D-A12): a no names no version and always works; a yes must name the version of the
  // words shown, like the terms: none is refused and an older one is a conflict, nothing written either way.
  assert.equal((await t.as(ANN, "PUT", "/api/v1/account/consents/marketing", { granted: false })).status, 200);
  const marketingBefore = await consentRows(t, ANN);
  const marketingAudits = await t.auditActions();
  const olderWords = await t.as(ANN, "PUT", "/api/v1/account/consents/marketing", { granted: true, version: "older" });
  assert.equal(olderWords.status, 409);
  assert.equal(olderWords.body.error?.fields[0]?.path, "version");
  const missing = await t.as(ANN, "PUT", "/api/v1/account/consents/marketing", { granted: true });
  assert.equal(missing.status, 400, "a marketing yes with no version is never stamped with the current one");
  assert.equal(missing.body.error?.fields[0]?.path, "version");
  assert.deepEqual(await consentRows(t, ANN), marketingBefore, "no row for either refused yes");
  assert.deepEqual(await t.auditActions(), marketingAudits, "and no audit entry");
  const yes = await t.as(ANN, "PUT", "/api/v1/account/consents/marketing", { granted: true, version: CURRENT_VERSIONS.marketing });
  assert.equal(yes.status, 200);
  assert.deepEqual((await consentRows(t, ANN)).at(-1), { kind: "marketing", version: CURRENT_VERSIONS.marketing, granted: true });
  await t.pg.close();
});

test("a new version deploys while the agree card is up: the tap is refused, nothing is written, the next read shows the new version, agreeing to it works", async () => {
  const t = await setup();
  await t.make(ANN);
  await t.pg.query("update public.account_consents set version = 'older' where kind in ('terms', 'privacy')");
  const card = account(await t.as(ANN, "GET", "/api/v1/account"));
  assert.equal(card.needsConsent, true);
  const shown = card.versions.privacy;
  const was = { ...CURRENT_VERSIONS };
  try {
    // The deploy: the server's current privacy version moves on while the card still shows `shown`.
    CURRENT_VERSIONS.privacy = "2027-01-05-lawyer";
    const before = await consentRows(t, ANN);
    const terms = await t.as(ANN, "PUT", "/api/v1/account/consents/terms", { granted: true, version: card.versions.terms });
    assert.equal(terms.status, 200, "the terms didn't change, so that yes stands");
    const tap = await t.as(ANN, "PUT", "/api/v1/account/consents/privacy", { granted: true, version: shown });
    assert.equal(tap.status, 409);
    assert.equal(tap.body.error?.fields[0]?.path, "version");
    const after = await consentRows(t, ANN);
    assert.equal(after.length, before.length + 1, "only the terms row");
    assert.ok(!after.slice(before.length).some((r) => r.kind === "privacy"), "no privacy row at all after the refusal");

    const reread = account(await t.as(ANN, "GET", "/api/v1/account"));
    assert.equal(reread.needsConsent, true);
    assert.equal(reread.versions.privacy, "2027-01-05-lawyer", "the card now shows the new version");
    const ok = await t.as(ANN, "PUT", "/api/v1/account/consents/privacy", { granted: true, version: reread.versions.privacy });
    assert.equal(ok.status, 200);
    assert.equal(account(ok).needsConsent, false);
    assert.deepEqual((await consentRows(t, ANN)).at(-1), { kind: "privacy", version: "2027-01-05-lawyer", granted: true });
  } finally {
    Object.assign(CURRENT_VERSIONS, was);
  }
  await t.pg.close();
});

test("re-agreeing (web and phone send the same two calls): only the caller's own records change, and the reply holds nothing of anyone else", async () => {
  const t = await setup();
  await t.make(ANN);
  await t.make(BOB, "Bob");
  await t.pg.query("update public.account_consents set version = 'older' where kind in ('terms', 'privacy')");
  const bobBefore = (await t.pg.query<{ n: number }>("select count(*)::int as n from public.account_consents where user_id = $1", [BOB])).rows[0].n;
  await t.as(ANN, "PUT", "/api/v1/account/consents/terms", { granted: true, version: CURRENT_VERSIONS.terms });
  const reply = await t.as(ANN, "PUT", "/api/v1/account/consents/privacy", { granted: true, version: CURRENT_VERSIONS.privacy });
  const ann = account(reply);
  assert.equal(ann.needsConsent, false);
  assert.equal(ann.userId, ANN);
  assert.ok(!JSON.stringify(reply.body).includes(BOB), "Bob's id never appears in Ann's answer");
  assert.ok(!JSON.stringify(reply.body).includes("Bob"), "nor his name");
  const bob = account(await t.as(BOB, "GET", "/api/v1/account"));
  assert.equal(bob.needsConsent, true, "Bob is still asked: Ann's agreement is hers alone");
  const bobAfter = (await t.pg.query<{ n: number }>("select count(*)::int as n from public.account_consents where user_id = $1", [BOB])).rows[0].n;
  assert.equal(bobAfter, bobBefore, "no consent row was written for Bob");
  await t.pg.close();
});

test("link journey: link by the sign-up's private code, again is fine, someone else is refused, unlink", async () => {
  const t = await setup();
  assert.equal((await t.as(ANN, "POST", "/api/v1/account/players", { eventId: "ev1abc", code: CODE })).body.error?.fields[0].path, "account");
  await t.make(ANN);
  await t.make(BOB, "Bob");
  const bad = await t.as(ANN, "POST", "/api/v1/account/players", { eventId: "ev1abc", code: "nope" });
  assert.equal(bad.status, 404);
  assert.equal(bad.body.error?.fields[0].path, "code");
  const wrongEvent = await t.as(ANN, "POST", "/api/v1/account/players", { eventId: "ev2abc", code: CODE });
  assert.equal(wrongEvent.status, 404);
  assert.equal((await t.as(ANN, "POST", "/api/v1/account/players", { eventId: "BAD ID", code: CODE })).status, 400);
  const linked = await t.as(ANN, "POST", "/api/v1/account/players", { eventId: "ev1abc", code: CODE });
  assert.deepEqual(linked.body.data, { playerId: ANN_PLAYER, name: "Ann Lee", already: false });
  assert.deepEqual((await t.as(ANN, "POST", "/api/v1/account/players", { eventId: "ev1abc", code: CODE })).body.data, { playerId: ANN_PLAYER, name: "Ann Lee", already: true });
  const taken = await t.as(BOB, "POST", "/api/v1/account/players", { eventId: "ev1abc", code: CODE });
  assert.equal(taken.status, 422);
  assert.match(taken.body.error?.message ?? "", /another account/);
  assert.deepEqual(account(await t.as(ANN, "GET", "/api/v1/account")).players.map((p) => p.name), ["Ann Lee"]);
  assert.equal((await t.as(BOB, "DELETE", `/api/v1/account/players/${ANN_PLAYER}`)).status, 404, "not Bob's link");
  assert.equal((await t.as(ANN, "DELETE", "/api/v1/account/players/not-a-uuid")).status, 404);
  const unlinked = await t.as(ANN, "DELETE", `/api/v1/account/players/${ANN_PLAYER}`);
  assert.deepEqual(account(unlinked).players, []);
  await t.pg.close();
});

test("export journey: everything about you as JSON, none of anyone else's; works before the profile too", async () => {
  const t = await setup();
  await t.make(ANN);
  await t.make(BOB, "Bob");
  await t.as(ANN, "POST", "/api/v1/account/players", { eventId: "ev1abc", code: CODE });
  const r = await t.as(ANN, "GET", "/api/v1/account/export");
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("cache-control"), "no-store");
  const doc = r.body.data as Record<string, unknown> & { players: { signups: unknown[] }[] };
  assert.equal(doc.format, "runout-account-export/2");
  assert.equal(doc.userId, ANN);
  assert.equal(doc.players[0].signups.length, 1);
  assert.equal(JSON.stringify(doc).includes(BOB), false);
  const bare = await t.as(CAL, "GET", "/api/v1/account/export");
  assert.equal((bare.body.data as { account: unknown }).account, null);
  assert.equal((await t.as(GHOST, "GET", "/api/v1/account/export")).status, 401);
  await t.pg.close();
});

test("export journey: Download my data lists your devices and what you own (0236), never the device key or any hash", async () => {
  const t = await setup();
  await t.make(ANN);
  await t.make(BOB, "Bob");
  const EVENT_KEY = "k".repeat(24);
  await t.pg.exec("set role anon");
  const pub = { id: "own0001", name: "Ann's Thursday 9-ball", date: "2026-12-17", entryFee: 30, status: "setup", updatedAt: 1 };
  await t.pg.query("select public.save_tournament($1, $2, $3, $4, 0)", ["own0001", EVENT_KEY, JSON.stringify(pub), JSON.stringify(pub)]);
  await t.pg.exec("reset role");
  // A new phone gets a device key the way "Get my events back" does.
  const store = pgliteStore(t.pg);
  assert.equal(await store.access!.claim(ANN, "event", "own0001", hashKey(EVENT_KEY as never)), "claimed");
  const deviceKey = newDeviceKey();
  assert.equal((await store.access!.recover(ANN, null, "phone", [hashKey(deviceKey)])).status, "ok");
  const r = await t.as(ANN, "GET", "/api/v1/account/export");
  assert.equal(r.status, 200);
  const doc = r.body.data as { access: { devices: { kind: string; keysFor: { kind: string; id: string }[] }[]; owned: { kind: string; id: string; name: string }[] } };
  assert.deepEqual(doc.access.devices.map((d) => [d.kind, d.keysFor.map((k) => [k.kind, k.id])]), [["phone", [["event", "own0001"]]]]);
  assert.deepEqual(doc.access.owned.map((o) => [o.kind, o.id, o.name]), [["event", "own0001", "Ann's Thursday 9-ball"]]);
  const text = JSON.stringify(r.body);
  for (const secret of [deviceKey, hashKey(deviceKey), EVENT_KEY, hashKey(EVENT_KEY as never)]) {
    assert.equal(text.includes(secret), false, `the file holds no ${secret.slice(0, 6)}...`);
  }
  const bob = await t.as(BOB, "GET", "/api/v1/account/export");
  assert.deepEqual((bob.body.data as typeof doc).access, { devices: [], owned: [] }, "Bob's file lists none of Ann's devices or events");
  await t.pg.close();
});

test("delete journey: typed confirmation, everything gone, the token stops working for account routes", async () => {
  const t = await setup();
  await t.make(ANN);
  await t.as(ANN, "POST", "/api/v1/account/players", { eventId: "ev1abc", code: CODE });
  const unconfirmed = await t.as(ANN, "DELETE", "/api/v1/account", { confirm: "yes" });
  assert.equal(unconfirmed.status, 400);
  assert.equal(unconfirmed.body.error?.fields[0].path, "confirm");
  assert.equal((await t.as(ANN, "DELETE", "/api/v1/account")).status, 415, "a body is needed");
  const gone = await t.as(ANN, "DELETE", "/api/v1/account", { confirm: "Delete my account" });
  assert.deepEqual(gone.body.data, { deleted: true, signInRemoved: true });
  assert.deepEqual(await t.as(ANN, "GET", "/api/v1/account").then((r) => r.body.data), { account: null, versions: CURRENT_VERSIONS });
  assert.equal((await t.as(ANN, "GET", "/api/v1/account/export")).status, 401, "no auth user left");
  assert.equal((await t.pg.query("select 1 from public.players")).rows.length, 1, "the event's player record stays");
  assert.equal((await t.auditActions()).at(-1), "account.deleted");
  // A user with no profile can still delete their sign-in.
  assert.deepEqual((await t.as(CAL, "DELETE", "/api/v1/account", { confirm: "delete my account" })).body.data, { deleted: true, signInRemoved: true });
  await t.pg.close();
});

test("roles journey: admins grant and revoke; others are refused; the last admin stays and can't delete", async () => {
  const t = await setup();
  await t.make(ANN);
  await t.make(BOB, "Bob");
  const notAdmin = await t.as(BOB, "PUT", `/api/v1/admin/accounts/${ANN}/roles/admin`);
  assert.equal(notAdmin.status, 403);
  await t.admin(ANN);
  const granted = await t.as(ANN, "PUT", `/api/v1/admin/accounts/${BOB}/roles/director`);
  assert.deepEqual(granted.body.data, { userId: BOB, role: "director", granted: true, changed: true });
  assert.equal((await t.as(ANN, "PUT", `/api/v1/admin/accounts/${BOB}/roles/director`)).body.data && true, true);
  assert.deepEqual(account(await t.as(BOB, "GET", "/api/v1/account")).roles, ["player", "director"]);
  assert.equal((await t.as(ANN, "PUT", `/api/v1/admin/accounts/${BOB}/roles/player`)).status, 404);
  assert.equal((await t.as(ANN, "PUT", `/api/v1/admin/accounts/${BOB}/roles/owner`)).status, 404);
  assert.equal((await t.as(ANN, "PUT", `/api/v1/admin/accounts/${CAL}/roles/director`)).status, 404, "Cal has no account");
  assert.equal((await t.as(ANN, "PUT", "/api/v1/admin/accounts/not-a-uuid/roles/director")).status, 404);
  assert.equal((await t.as(BOB, "DELETE", `/api/v1/admin/accounts/${BOB}/roles/director`)).status, 403, "a director can't change roles");
  const last = await t.as(ANN, "DELETE", `/api/v1/admin/accounts/${ANN}/roles/admin`);
  assert.equal(last.status, 422);
  const leave = await t.as(ANN, "DELETE", "/api/v1/account", { confirm: "delete my account" });
  assert.equal(leave.status, 422);
  assert.match(leave.body.error?.message ?? "", /only admin/);
  await t.as(ANN, "PUT", `/api/v1/admin/accounts/${BOB}/roles/admin`);
  assert.equal((await t.as(BOB, "DELETE", `/api/v1/admin/accounts/${ANN}/roles/admin`)).status, 200);
  assert.equal((await t.as(ANN, "PUT", `/api/v1/admin/accounts/${ANN}/roles/admin`)).status, 403, "no longer an admin");
  assert.deepEqual((await t.auditActions()).filter((a) => a.startsWith("role.")), ["role.granted", "role.granted", "role.revoked"]);
  await t.pg.close();
});

test("audit log and retention: admins only, paged, purge keeps two years", async () => {
  const t = await setup();
  await t.make(ANN);
  await t.make(BOB, "Bob");
  assert.equal((await t.as(BOB, "GET", "/api/v1/admin/audit")).status, 403);
  assert.equal((await t.as(BOB, "POST", "/api/v1/admin/audit/purge")).status, 403);
  await t.admin(ANN);
  await t.pg.query("update public.audit_log set at = now() - interval '3 years' where subject = $1", [BOB]);
  const page = await t.as(ANN, "GET", "/api/v1/admin/audit?limit=1");
  const body = page.body.data as { entries: { id: number; action: string }[]; nextBefore: number | null };
  assert.equal(body.entries.length, 1);
  assert.equal(body.nextBefore, body.entries[0].id);
  const rest = await t.as(ANN, "GET", `/api/v1/admin/audit?limit=10&before=${body.nextBefore}`);
  assert.equal((rest.body.data as { nextBefore: number | null }).nextBefore, null);
  assert.equal((await t.as(ANN, "GET", "/api/v1/admin/audit?limit=0")).status, 400);
  assert.equal((await t.as(ANN, "GET", "/api/v1/admin/audit?limit=abc")).status, 400);
  const purged = await t.as(ANN, "POST", "/api/v1/admin/audit/purge");
  assert.equal((purged.body.data as { purged: number }).purged, 1);
  await t.pg.close();
});

test("rate limit, outage and logs: 429 past the per-user limit, 503 when the store is down, no ids or bodies logged", async () => {
  const t = await setup();
  await t.make(ANN);
  let last: Sent | null = null;
  for (let i = 0; i < 125; i++) last = await t.as(ANN, "GET", "/api/v1/account");
  assert.equal(last?.status, 429);
  assert.ok(Number(last?.headers.get("retry-after")) > 0);
  const text = JSON.stringify(t.logs);
  assert.equal(text.includes(ANN), false);
  assert.equal(text.includes("Bearer"), false);

  const down = await setup({
    store: (pg) => {
      const real = pgliteStore(pg);
      return { ...real, accounts: { ...real.accounts!, get: () => Promise.reject(new StoreUnavailable("08006")) } };
    },
  });
  const r = await down.as(ANN, "GET", "/api/v1/account");
  assert.equal(r.status, 503);
  assert.equal(r.body.error?.code, "unavailable");
  assert.deepEqual(down.reports.map((x) => x.kind), ["unavailable"]);
  const broken = await setup({
    store: (pg) => {
      const real = pgliteStore(pg);
      return { ...real, accounts: { ...real.accounts!, get: () => Promise.reject(new Error("bug")) } };
    },
  });
  assert.equal((await broken.as(ANN, "GET", "/api/v1/account")).status, 500);
  await Promise.all([t.pg.close(), down.pg.close(), broken.pg.close()]);
});

test("the browser client, over the real handler: the whole journey, and offline and bad replies in plain words", async () => {
  const { accountClient } = await import("../src/account-client.ts");
  const t = await setup();
  const fetchVia = (async (url: string | URL | Request, init?: RequestInit) =>
    handleAccount(new Request(`http://localhost${String(url)}`, init), t.deps)) as typeof fetch;
  const client = accountClient(await token(ANN, START), { fetch: fetchVia });
  assert.deepEqual(await client.get(), { ok: true, data: { account: null, versions: CURRENT_VERSIONS } });
  const shown = { terms: CURRENT_VERSIONS.terms, privacy: CURRENT_VERSIONS.privacy };
  const refused = await client.create({ displayName: "Ann", consents: { terms: false, privacy: true }, versions: shown });
  assert.ok(!refused.ok && refused.field === "consents.terms" && refused.status === 400);
  const stale = await client.create({ displayName: "Ann", consents: { terms: true, privacy: true }, versions: { ...shown, terms: "2026-01-01-old" } });
  assert.ok(!stale.ok && stale.code === "conflict" && stale.field === "versions.terms" && stale.status === 409);
  // A marketing yes at sign-up names the version of the words shown too (D-A12): none is refused, nothing made.
  const noMarketingVersion = await client.create({ displayName: "Ann", consents: { terms: true, privacy: true, marketing: true }, versions: shown });
  assert.ok(!noMarketingVersion.ok && noMarketingVersion.field === "versions.marketing" && noMarketingVersion.status === 400);
  assert.deepEqual(await client.get(), { ok: true, data: { account: null, versions: CURRENT_VERSIONS } }, "no account made");
  const made = await client.create({ displayName: "Ann", consents: { terms: true, privacy: true, marketing: true }, versions: { ...shown, marketing: CURRENT_VERSIONS.marketing } });
  assert.ok(made.ok && made.data.account?.consents.find((c) => c.kind === "marketing")?.granted === true);
  assert.ok((await client.rename("Ann Lee")).ok);
  assert.ok((await client.setConsent("marketing", false)).ok);
  const linked = await client.linkPlayer("ev1abc", CODE);
  assert.ok(linked.ok && linked.data.name === "Ann Lee");
  assert.ok((await client.unlinkPlayer(ANN_PLAYER)).ok);
  const exported = await client.exportData();
  assert.ok(exported.ok && exported.data.format === "runout-account-export/2");
  const notAdmin = await client.audit(5);
  assert.ok(!notAdmin.ok && notAdmin.code === "forbidden");
  assert.ok(!(await client.setRole(BOB, "director", true)).ok);
  assert.ok(!(await client.purgeAudit()).ok);
  const removed = await client.remove("delete my account");
  assert.ok(removed.ok && removed.data.deleted);

  const offline = accountClient("x.y.z", { fetch: (() => Promise.reject(new TypeError("offline"))) as typeof fetch });
  assert.deepEqual(await offline.get(), { ok: false, code: "offline", message: "Couldn't reach Runout. Check your connection and try again.", field: null, status: 0 });
  const html = accountClient("x.y.z", { fetch: (async () => new Response("<html>", { status: 502 })) as typeof fetch });
  const bad = await html.get();
  assert.ok(!bad.ok && bad.code === "bad-reply" && bad.status === 502);
  await t.pg.close();
});
