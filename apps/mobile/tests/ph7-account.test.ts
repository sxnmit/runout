// PH7 Accounts in the app: the logic behind the Me tab and the account screens
// (lib/account.ts, lib/account-auth.ts). Written before the code (test-first). Each block
// names the acceptance line it covers, from "PH7 Accounts in the app" in the phone slices
// plan. tests/ph7-contract.md has the interfaces. Supabase Auth is a stand-in here; the
// real supabase-js client is driven in tests/ph7-session.test.ts.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import type { AccountReply } from "@runout/api/account-contract";
import { authErrorMessage, CONSENT_CHANGED, CURRENT_VERSIONS, SIGNUP_VERSION_MISSING, DELETE_CONFIRMATION, LINK_SENT, MARKETING_BOX, MARKETING_TICK_AGAIN, MARKETING_VERSION_MISSING, SIGNUP_SENT } from "@runout/domain/accounts";
import { EMAIL_NOTE_KEY } from "@runout/domain/email-change";
import { createApi } from "../lib/api.ts";
import { phoneEmailNote } from "../lib/sign-in-email.ts";
import type { KeyStore } from "../lib/session-store.ts";
import { appPath, LINK_HOST } from "../lib/links.ts";
import { accountPageUrl, CONFIRM_LINK, LINK_ORIGIN, openAuthLink, readAuthLink, RESET_LINK, sendReset, setNewPassword, type AccountAuthApi } from "../lib/account-auth.ts";
import {
  ACCOUNT_SECTIONS,
  accountFacts,
  appVersion,
  canDelete,
  canSubmitSignUp,
  createAccount,
  createPendingProfiles,
  deleteMyAccount,
  downloadMyData,
  emptySignUp,
  EXPORT_FILE_NAME,
  finishProfile,
  loadAccount,
  ME_ROUTES,
  meView,
  settingsRows,
  signOutHere,
  signUpProblems,
  type AccountDeps,
  type AccountState,
  type SaveOutcome,
  type SignUpForm,
} from "../lib/account.ts";
import { createOperatorKeys } from "../components/leagues/operator-keys.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const BASE = "https://runout-dev.vercel.app";
const PASSWORD = "correct-horse-battery";
const TOKEN = "eyJhbGciOiJIUzI1NiJ9.tok-secret-value.sig";
const EMAIL = "ann@example.com";

const account = (a: Partial<AccountReply> = {}): AccountReply => ({
  userId: "11111111-1111-4111-8111-111111111111",
  displayName: "Ann Lee",
  createdAt: "2026-12-18T15:00:00.000Z",
  updatedAt: "2026-12-18T15:00:00.000Z",
  roles: ["player"],
  players: [{ playerId: "p1", name: "Ann L.", linkedAt: "2026-12-19T01:00:00.000Z" }],
  consents: [
    { kind: "terms", version: CURRENT_VERSIONS.terms, granted: true, at: "2026-12-18T15:00:00.000Z", current: true },
    { kind: "privacy", version: CURRENT_VERSIONS.privacy, granted: true, at: "2026-12-18T15:00:00.000Z", current: true },
    { kind: "marketing", version: CURRENT_VERSIONS.marketing, granted: false, at: "2026-12-18T15:00:00.000Z", current: true },
  ],
  needsConsent: false,
  versions: { terms: "v1", privacy: "v1", marketing: "v1" },
  ...a,
});

const form = (f: Partial<SignUpForm> = {}): SignUpForm => ({
  ...emptySignUp(),
  displayName: "Ann Lee",
  email: EMAIL,
  password: PASSWORD,
  terms: true,
  privacy: true,
  ...f,
});

function memoryStore(): KeyStore & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    async getItemAsync(k) {
      assert.match(k, /^[A-Za-z0-9._-]+$/, `secure store key ${k} has a character it refuses`);
      return values.get(k) ?? null;
    },
    async setItemAsync(k, v) {
      assert.match(k, /^[A-Za-z0-9._-]+$/, `secure store key ${k} has a character it refuses`);
      values.set(k, v);
    },
    async deleteItemAsync(k) {
      values.delete(k);
    },
  };
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const apiError = (status: number, code: string, message: string) => json(status, { error: { code, message, requestId: "req-1" } });

type Seen = { method: string; path: string; body: unknown; authorization: string | null };

/** A Runout server stand-in. `answer` gets each request; throwing means no answer reached the phone. */
function fakeServer(answer: (seen: Seen) => Response | Promise<Response>) {
  const seen: Seen[] = [];
  const send = (async (url: string, init: RequestInit) => {
    const s: Seen = {
      method: init.method ?? "GET",
      path: new URL(url).pathname,
      body: typeof init.body === "string" ? JSON.parse(init.body) : undefined,
      authorization: new Headers(init.headers).get("authorization"),
    };
    seen.push(s);
    return answer(s);
  }) as unknown as typeof fetch;
  return { seen, fetch: send };
}

type Session = { access_token: string; user: { id: string; email?: string } } | null;

/** A Supabase Auth stand-in that records each call by name. */
function fakeAuth(over: Partial<AccountAuthApi> & { session?: Session } = {}) {
  const calls: { fn: string; arg?: unknown }[] = [];
  let session: Session = over.session === undefined ? { access_token: TOKEN, user: { id: "u1", email: EMAIL } } : over.session;
  const auth: AccountAuthApi = {
    async signInWithPassword(input) {
      calls.push({ fn: "signInWithPassword", arg: input.email });
      return { data: { session }, error: null };
    },
    async signOut(o) {
      calls.push({ fn: "signOut", arg: o?.scope });
      session = null;
      return { error: null };
    },
    async getSession() {
      calls.push({ fn: "getSession" });
      return { data: { session } };
    },
    async signUp(input) {
      calls.push({ fn: "signUp", arg: { email: input.email, redirect: input.options?.emailRedirectTo } });
      return { data: { session: null }, error: null };
    },
    async resetPasswordForEmail(email, o) {
      calls.push({ fn: "resetPasswordForEmail", arg: { email, redirect: o?.redirectTo } });
      return { error: null };
    },
    async updateUser() {
      calls.push({ fn: "updateUser" });
      return { error: null };
    },
    async setSession(input) {
      calls.push({ fn: "setSession", arg: { access: input.access_token, refresh: input.refresh_token } });
      return { data: { session: { access_token: input.access_token, user: { id: "u1", email: EMAIL } } }, error: null };
    },
    async exchangeCodeForSession(code) {
      calls.push({ fn: "exchangeCodeForSession", arg: code });
      return { data: { session: { access_token: TOKEN, user: { id: "u1", email: EMAIL } } }, error: null };
    },
    ...over,
  };
  return { auth, calls, fns: () => calls.map((c) => c.fn) };
}

function deps(server: ReturnType<typeof fakeServer>, auth: AccountAuthApi | null, store = memoryStore()): AccountDeps & { store: typeof store } {
  const api = createApi({ baseUrl: BASE, fetch: server.fetch, getToken: async () => (auth ? ((await auth.getSession()).data.session?.access_token ?? null) : null) });
  return { auth, api, pending: createPendingProfiles(store), emailNote: phoneEmailNote(store), store, now: () => Date.parse("2026-12-22T20:00:00Z") };
}

const SHOWN = { terms: CURRENT_VERSIONS.terms, privacy: CURRENT_VERSIONS.privacy };

/** The server's account routes: GET names its current versions; POST refuses versions that aren't current (409 on versions.<kind>), making nothing. */
const accountServer = (state: { account: AccountReply | null; versions?: Record<"terms" | "privacy" | "marketing", string> }) =>
  fakeServer((s) => {
    const versions = state.versions ?? { ...CURRENT_VERSIONS };
    if (s.path === "/api/v1/account" && s.method === "GET") return json(200, { data: { account: state.account, versions } });
    if (s.path === "/api/v1/account" && s.method === "POST") {
      const body = s.body as { displayName: string; consents?: { marketing?: boolean }; versions?: Record<string, string> };
      for (const kind of ["terms", "privacy"] as const) {
        if (body.versions?.[kind] !== versions[kind]) {
          return json(409, { error: { code: "conflict", message: CONSENT_CHANGED[kind], requestId: "req-1", fields: [{ path: `versions.${kind}`, message: CONSENT_CHANGED[kind] }] } });
        }
      }
      // As the server does (D-A12): a marketing yes names the version of the words shown, and only the current one.
      if (body.consents?.marketing === true) {
        const sent = body.versions?.marketing;
        if (typeof sent !== "string") return apiError(400, "invalid", MARKETING_VERSION_MISSING);
        if (sent !== versions.marketing) {
          return json(409, { error: { code: "conflict", message: CONSENT_CHANGED.marketing, requestId: "req-1", fields: [{ path: "versions.marketing", message: CONSENT_CHANGED.marketing }] } });
        }
      }
      state.account = account({ displayName: body.displayName, players: [] });
      return json(200, { data: { account: state.account } });
    }
    return apiError(404, "not-found", "There is no such address in the Runout API.");
  });

// ---------------------------------------------------------------------------
// Acceptance 1: create account with both consents ticked by the user creates the account
// and shows the Me tab signed in; unticked consents block the button.
// ---------------------------------------------------------------------------

test("1: a new sign-up form starts with every consent unticked and the button blocked", () => {
  const empty = emptySignUp();
  assert.equal(empty.terms, false);
  assert.equal(empty.privacy, false);
  assert.equal(empty.marketing, false, "marketing starts off (Law 25: privacy by default)");
  assert.equal(canSubmitSignUp(empty), false);
  assert.equal(canSubmitSignUp(form()), true);
});

test("1: either required consent unticked blocks the button and names that box", () => {
  for (const missing of ["terms", "privacy"] as const) {
    const f = form({ [missing]: false });
    assert.equal(canSubmitSignUp(f), false, `${missing} unticked must block Create account`);
    const problems = signUpProblems(f);
    assert.ok(problems.some((p) => p.field === missing && p.message.length > 0), `${missing} is named: ${JSON.stringify(problems)}`);
  }
  // Marketing is never required.
  assert.equal(canSubmitSignUp(form({ marketing: false })), true);
  assert.deepEqual(signUpProblems(form()), []);
});

test("1: name, email and password use the web app's rules, and a bad form sends nothing", async () => {
  assert.ok(signUpProblems(form({ displayName: "  " })).some((p) => p.field === "displayName"));
  assert.ok(signUpProblems(form({ email: "not an email" })).some((p) => p.field === "email"));
  assert.ok(signUpProblems(form({ password: "short" })).some((p) => p.field === "password"));
  assert.equal(canSubmitSignUp(form({ password: "short" })), false);

  const server = accountServer({ account: null });
  const a = fakeAuth();
  const made = await createAccount(deps(server, a.auth), form({ privacy: false }));
  assert.equal(made.ok, false);
  assert.equal(made.ok === false && made.field, "privacy");
  assert.deepEqual(a.fns(), [], "nothing reaches Supabase with a consent unticked");
  assert.equal(server.seen.length, 0);
});

test("1: with a session back, the account is made with the consents exactly as ticked and Me shows signed in", async () => {
  for (const marketing of [false, true]) {
    const state = { account: null as AccountReply | null };
    const server = accountServer(state);
    const a = fakeAuth({
      async signUp(input) {
        assert.equal(input.email, EMAIL);
        assert.equal(input.options?.emailRedirectTo, CONFIRM_LINK);
        return { data: { session: { access_token: TOKEN, user: { id: "u1", email: EMAIL } } }, error: null };
      },
    });
    const d = deps(server, a.auth);
    const made = await createAccount(d, form({ marketing }));
    assert.equal(made.ok, true, JSON.stringify(made));
    assert.equal(made.ok && made.kind, "signed-in");
    const post = server.seen.find((s) => s.method === "POST" && s.path === "/api/v1/account");
    assert.ok(post, "POST /api/v1/account was sent");
    // A marketing yes also names the version of the marketing words the form drew (D-A12); a no names none.
    assert.deepEqual(post.body, { displayName: "Ann Lee", consents: { terms: true, privacy: true, marketing }, versions: marketing ? { ...SHOWN, marketing: MARKETING_BOX.version } : SHOWN });
    assert.equal(post.authorization, `Bearer ${TOKEN}`);
    assert.equal(await d.pending.get(EMAIL), null, "nothing left pending once the account is made");

    const now = await loadAccount(d);
    assert.equal(now.kind, "ready");
    const me = meView(now);
    assert.equal(me.signedIn, true);
    assert.equal(me.heading, "Ann Lee");
  }
});

test("1: with the email still to confirm, the form says so and the account is made at the first sign-in", async () => {
  const state = { account: null as AccountReply | null };
  const server = accountServer(state);
  const a = fakeAuth({ session: null });
  const d = deps(server, a.auth);
  const made = await createAccount(d, form({ marketing: true }));
  assert.deepEqual(made, { ok: true, kind: "check-email", message: SIGNUP_SENT });
  assert.equal(server.seen.length, 0, "no account call before there is a session");
  const pending = await d.pending.get(EMAIL);
  assert.ok(pending);
  assert.deepEqual(pending.consents, { terms: true, privacy: true, marketing: true });
  assert.equal(pending.marketingVersion, MARKETING_BOX.version, "the version of the marketing words shown is kept with the yes");
  assert.equal(pending.displayName, "Ann Lee");

  // Signed out until the email is confirmed.
  assert.equal((await loadAccount(d)).kind, "signed-out");

  // Confirmed and signed in (any letter case in the session's email): the first read makes the account from the pending profile.
  const signedIn = fakeAuth({ session: { access_token: TOKEN, user: { id: "u1", email: "Ann@Example.com" } } });
  const d2 = { ...d, auth: signedIn.auth, api: createApi({ baseUrl: BASE, fetch: server.fetch, getToken: async () => TOKEN }) };
  const loaded = await loadAccount(d2);
  assert.equal(loaded.kind, "ready", JSON.stringify(loaded));
  const post = server.seen.find((s) => s.method === "POST");
  assert.deepEqual(post?.body, { displayName: "Ann Lee", consents: { terms: true, privacy: true, marketing: true }, versions: { ...SHOWN, marketing: MARKETING_BOX.version } });
  assert.equal(await d.pending.get(EMAIL), null);
});

test("1: an email that already has an account answers like a new one (never says who has an account)", async () => {
  const server = accountServer({ account: null });
  for (const code of ["user_already_exists", "email_exists"]) {
    const a = fakeAuth({ session: null, signUp: async () => ({ data: { session: null }, error: { code, status: 422 } }) });
    const made = await createAccount(deps(server, a.auth), form());
    assert.deepEqual(made, { ok: true, kind: "check-email", message: SIGNUP_SENT });
  }
  const weak = fakeAuth({ session: null, signUp: async () => ({ data: { session: null }, error: { code: "weak_password", status: 422 } }) });
  const refused = await createAccount(deps(server, weak.auth), form());
  assert.equal(refused.ok, false);
  assert.equal(refused.ok === false && refused.field, "password");
  const down = fakeAuth({ session: null, signUp: async () => { throw new Error("network down"); } });
  const offline = await createAccount(deps(server, down.auth), form());
  assert.equal(offline.ok, false, "a throw becomes plain words, never a crash");
});

test("1: a session but a failed account call keeps the pending profile so the next open finishes it", async () => {
  let up = false;
  const state = { account: null as AccountReply | null };
  const ok = accountServer(state);
  const server = fakeServer(async (s) => {
    if (!up) throw new Error("offline");
    const r = await ok.fetch(`${BASE}${s.path}`, { method: s.method, body: s.body === undefined ? undefined : JSON.stringify(s.body) });
    return r;
  });
  const a = fakeAuth({ signUp: async () => ({ data: { session: { access_token: TOKEN, user: { id: "u1", email: EMAIL } } }, error: null }) });
  const d = deps(server, a.auth);
  const made = await createAccount(d, form());
  assert.equal(made.ok, false);
  assert.ok(await d.pending.get(EMAIL), "pending profile kept");
  up = true;
  assert.equal((await loadAccount(d)).kind, "ready");
  assert.equal(await d.pending.get(EMAIL), null);
});

test("1: a pending profile for another email is never used, and an existing account clears it", async () => {
  const store = memoryStore();
  const state = { account: null as AccountReply | null };
  const server = accountServer(state);
  const signedOut = fakeAuth({ session: null });
  await createAccount(deps(server, signedOut.auth, store), form({ email: "bob@example.com", displayName: "Bob" }));
  const ann = fakeAuth();
  const d = deps(server, ann.auth, store);
  const loaded = await loadAccount(d);
  assert.deepEqual(loaded, { kind: "new", email: EMAIL, versions: SHOWN });
  assert.equal(server.seen.filter((s) => s.method === "POST").length, 0, "Bob's ticks never make Ann's account");

  // Ann finishes her profile by hand: the boxes are hers to tick.
  const blocked = await finishProfile(d, { displayName: "Ann Lee", terms: true, privacy: false, marketing: false, shown: SHOWN });
  assert.equal(blocked.ok, false);
  assert.equal(server.seen.filter((s) => s.method === "POST").length, 0);
  const done = await finishProfile(d, { displayName: "Ann Lee", terms: true, privacy: true, marketing: false, shown: SHOWN });
  assert.equal(done.ok, true, JSON.stringify(done));
  assert.deepEqual(server.seen.find((s) => s.method === "POST")?.body, { displayName: "Ann Lee", consents: { terms: true, privacy: true, marketing: false }, versions: SHOWN });

  // An account already on the server: a leftover pending profile is dropped, never posted.
  const kept = memoryStore();
  const already = accountServer({ account: account() });
  const d3 = deps(already, fakeAuth().auth, kept);
  await d3.pending.put({ email: EMAIL, displayName: "Old Name", consents: { terms: true, privacy: true, marketing: true }, versions: SHOWN, at: "2026-12-20T19:00:00.000Z" });
  assert.equal((await loadAccount(d3)).kind, "ready");
  assert.equal(already.seen.filter((s) => s.method === "POST").length, 0);
  assert.equal(await d3.pending.get(EMAIL), null);
});

// ---------------------------------------------------------------------------
// The account's state, as the Me tab sees it (A1, A2)
// ---------------------------------------------------------------------------

test("loadAccount: off, signed out, a refused token, accounts off on this server", async () => {
  const server = accountServer({ account: null });
  assert.deepEqual(await loadAccount(deps(server, null)), { kind: "off" });
  assert.deepEqual(await loadAccount(deps(server, fakeAuth({ session: null }).auth)), { kind: "signed-out" });

  const refused = fakeServer(() => apiError(401, "not-signed-in", "Sign in again to do this."));
  const a = fakeAuth();
  assert.deepEqual(await loadAccount(deps(refused, a.auth)), { kind: "signed-out" });
  assert.deepEqual(
    a.calls.filter((c) => c.fn === "signOut"),
    [{ fn: "signOut", arg: "local" }],
    "a token the server refuses is cleared on this phone only",
  );

  const legacy = fakeServer(() => new Response("Not found", { status: 404 }));
  assert.deepEqual(await loadAccount(deps(legacy, fakeAuth().auth)), { kind: "error", message: "Accounts aren't switched on here yet." });

  const readyServer = accountServer({ account: account() });
  const ready = await loadAccount(deps(readyServer, fakeAuth().auth));
  assert.deepEqual(ready, { kind: "ready", email: EMAIL, account: account() });
  assert.equal(readyServer.seen[0].authorization, `Bearer ${TOKEN}`);
  assert.equal(server.seen.length, 0, "off and signed out never call the server");
});

test("Me tab: signed out offers Sign in and Create account; signed in shows the name, My sign-ups, Account and Settings", () => {
  const out = meView({ kind: "signed-out" });
  assert.equal(out.signedIn, false);
  const outLinks = Object.fromEntries(out.links.map((l) => [l.label, l.href]));
  assert.equal(outLinks["Sign in"], ME_ROUTES.signIn);
  assert.equal(outLinks["Create account"], ME_ROUTES.signUp);
  assert.ok(out.links.some((l) => l.href === ME_ROUTES.settings), "Settings (support, privacy, terms) is there signed out too");

  const ready: AccountState = { kind: "ready", email: EMAIL, account: account() };
  const me = meView(ready);
  assert.equal(me.signedIn, true);
  assert.equal(me.heading, "Ann Lee");
  assert.ok(me.detail?.includes(EMAIL));
  const hrefs = me.links.map((l) => l.href);
  for (const href of [ME_ROUTES.signups, ME_ROUTES.account, ME_ROUTES.settings]) assert.ok(hrefs.includes(href), `${href} missing: ${hrefs}`);
  assert.ok(!hrefs.includes(ME_ROUTES.signIn));

  const fresh = meView({ kind: "new", email: EMAIL, versions: SHOWN });
  assert.equal(fresh.signedIn, true);
  assert.ok(fresh.links.some((l) => l.href === ME_ROUTES.account), "a signed-in person with no profile yet can finish it from Me");

  const off = meView({ kind: "off" });
  assert.equal(off.signedIn, false);
  assert.ok(!off.links.some((l) => l.href === ME_ROUTES.signIn), "no sign-in button in a build without sign-in");
  for (const v of [out, me, fresh, off, meView({ kind: "loading" }), meView({ kind: "error", message: "x" })]) {
    for (const l of v.links) assert.ok(l.label.trim().length > 0 && l.href.startsWith("/"));
  }
});

test("5 (Apple 5.1.1(v)): Delete is two taps from Me: Me -> Account -> Delete", () => {
  const me = meView({ kind: "ready", email: EMAIL, account: account() });
  assert.ok(me.links.some((l) => l.href === ME_ROUTES.account), "tap 1: Me links to Account");
  assert.ok(ACCOUNT_SECTIONS.includes("delete"), "tap 2: Account has the Delete section");
  assert.ok(ACCOUNT_SECTIONS.includes("sign-out") && ACCOUNT_SECTIONS.includes("sign-out-everywhere"));
  assert.ok(ACCOUNT_SECTIONS.includes("download") && ACCOUNT_SECTIONS.includes("facts"));
  const screen = readFileSync(join(root, "app/account/index.tsx"), "utf8");
  assert.match(screen, /deleteMyAccount/, "the Account screen itself offers delete");
  assert.match(screen, /downloadMyData/, "the Account screen itself offers download");
  const tab = readFileSync(join(root, "app/(tabs)/me.tsx"), "utf8");
  assert.match(tab, /meView/, "the Me tab renders meView");
});

// ---------------------------------------------------------------------------
// Acceptance 3: forgot password sends the email; the link opens Reset (in the app if
// installed, else the web reset page).
// ---------------------------------------------------------------------------

test("3: forgot password sends the reset email back to /account/reset, with the same words for any email", async () => {
  const a = fakeAuth({ session: null });
  const sent = await sendReset(a.auth, { email: " Ann@Example.com " });
  assert.deepEqual(sent, { ok: true, message: LINK_SENT });
  assert.deepEqual(a.calls, [{ fn: "resetPasswordForEmail", arg: { email: EMAIL, redirect: RESET_LINK } }]);
  assert.equal(RESET_LINK, `https://${LINK_HOST}/account/reset`);

  const unknown = fakeAuth({ resetPasswordForEmail: async () => ({ error: { code: "user_not_found", status: 404 } }) });
  assert.deepEqual(await sendReset(unknown.auth, { email: EMAIL }), { ok: true, message: LINK_SENT }, "never reveals who has an account");
  const bad = fakeAuth();
  const r = await sendReset(bad.auth, { email: "nope" });
  assert.equal(r.ok, false);
  assert.equal(r.ok === false && r.field, "email");
  assert.deepEqual(bad.calls, []);
  const limited = fakeAuth({ resetPasswordForEmail: async () => ({ error: { code: "over_email_send_rate_limit", status: 429 } }) });
  assert.equal((await sendReset(limited.auth, { email: EMAIL })).ok, false);
});

test("3: the reset link opens the app's Reset screen (claimed link), and the same address is the web reset page", () => {
  const link = `${RESET_LINK}#access_token=${TOKEN}&refresh_token=r1&expires_in=3600&token_type=bearer&type=recovery`;
  assert.equal(appPath(link), "/account/reset");
  assert.ok(existsSync(join(root, "..", "events", "app/account/reset/page.tsx")), "the web reset page is there for phones without the app");
  assert.ok(existsSync(join(root, "app/account/reset.tsx")));
  // The confirm link is the web account page, which the app does not claim (Android's pathPrefix would take /account/venues too).
  assert.equal(CONFIRM_LINK, `${LINK_ORIGIN}/account`);
  assert.equal(appPath(CONFIRM_LINK), null);
  assert.equal(appPath(`https://${LINK_HOST}/account/venues`), null);
});

test("3: reading the link from the email: tokens, a code, an expired link, look-alikes", () => {
  assert.deepEqual(readAuthLink(`${RESET_LINK}#access_token=${TOKEN}&refresh_token=r1&expires_in=3600&type=recovery`), {
    kind: "tokens",
    accessToken: TOKEN,
    refreshToken: "r1",
    type: "recovery",
  });
  assert.deepEqual(readAuthLink(`runout://account/reset#access_token=${TOKEN}&refresh_token=r1`), { kind: "tokens", accessToken: TOKEN, refreshToken: "r1", type: null });
  assert.deepEqual(readAuthLink(`${RESET_LINK}?code=abc-123`), { kind: "code", code: "abc-123" });
  const expired = readAuthLink(`${RESET_LINK}#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired`);
  assert.deepEqual(expired, { kind: "error", message: authErrorMessage({ code: "otp_expired" }) });
  assert.deepEqual(readAuthLink(`${RESET_LINK}?error=server_error&error_code=flow_state_expired`), { kind: "error", message: authErrorMessage({ code: "flow_state_expired" }) });
  assert.deepEqual(readAuthLink(RESET_LINK), { kind: "none" });
  assert.deepEqual(readAuthLink(`https://${LINK_HOST}.evil.example/account/reset#access_token=x&refresh_token=y`), { kind: "none" });
  assert.deepEqual(readAuthLink(`http://${LINK_HOST}/account/reset#access_token=x&refresh_token=y`), { kind: "none" });
  assert.deepEqual(readAuthLink("not a link"), { kind: "none" });
  assert.deepEqual(readAuthLink(`${RESET_LINK}#access_token=${TOKEN}`), { kind: "none" }, "half a session is no session");
});

test("3: opening the link signs in for a new password, and its words never hold the token", async () => {
  const a = fakeAuth({ session: null });
  const opened = await openAuthLink(a.auth, `${RESET_LINK}#access_token=${TOKEN}&refresh_token=r1&type=recovery`);
  assert.equal(opened.ok, true);
  assert.equal(opened.ok && opened.recovery, true);
  assert.deepEqual(a.calls, [{ fn: "setSession", arg: { access: TOKEN, refresh: "r1" } }]);
  assert.ok(!opened.message.includes(TOKEN) && !opened.message.includes("r1"));

  const c = fakeAuth({ session: null });
  const byCode = await openAuthLink(c.auth, `${RESET_LINK}?code=abc-123`);
  assert.equal(byCode.ok, true);
  assert.deepEqual(c.calls, [{ fn: "exchangeCodeForSession", arg: "abc-123" }]);

  const e = fakeAuth({ session: null });
  const expired = await openAuthLink(e.auth, `${RESET_LINK}#error_code=otp_expired`);
  assert.deepEqual(expired, { ok: false, message: authErrorMessage({ code: "otp_expired" }), field: null });
  assert.deepEqual(e.calls, [], "an expired link calls nothing");

  const none = await openAuthLink(e.auth, RESET_LINK);
  assert.equal(none.ok, false);
  assert.match(none.message, /new/i, "says to ask for a new link");

  const refused = fakeAuth({ session: null, setSession: async () => ({ data: { session: null }, error: { code: "refresh_token_not_found", status: 400, message: `bad ${TOKEN}` } }) });
  const r = await openAuthLink(refused.auth, `${RESET_LINK}#access_token=${TOKEN}&refresh_token=r1&type=recovery`);
  assert.equal(r.ok, false);
  assert.ok(!r.message.includes(TOKEN), "never the server's own message, which can hold the token");

  const thrown = fakeAuth({ session: null, setSession: async () => { throw new Error(TOKEN); } });
  const t = await openAuthLink(thrown.auth, `${RESET_LINK}#access_token=${TOKEN}&refresh_token=r1`);
  assert.equal(t.ok, false);
  assert.ok(!t.message.includes(TOKEN));
});

test("3: Reset: the new password, typed twice, with the web app's rules", async () => {
  const a = fakeAuth();
  assert.equal((await setNewPassword(a.auth, { password: "short", again: "short" })).ok, false);
  const mismatch = await setNewPassword(a.auth, { password: PASSWORD, again: `${PASSWORD}x` });
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.ok === false && mismatch.field, "password");
  assert.ok(!a.fns().includes("updateUser"));
  const ok = await setNewPassword(a.auth, { password: PASSWORD, again: PASSWORD });
  assert.equal(ok.ok, true);
  assert.ok(a.fns().includes("updateUser"));
  assert.ok(!ok.message.includes(PASSWORD));

  const noSession = fakeAuth({ session: null });
  const expired = await setNewPassword(noSession.auth, { password: PASSWORD, again: PASSWORD });
  assert.equal(expired.ok, false);
  assert.ok(!noSession.fns().includes("updateUser"));
  const same = fakeAuth({ updateUser: async () => ({ error: { code: "same_password", status: 422 } }) });
  const s = await setNewPassword(same.auth, { password: PASSWORD, again: PASSWORD });
  assert.deepEqual(s, { ok: false, message: authErrorMessage({ code: "same_password" }), field: "password" });
});

// ---------------------------------------------------------------------------
// Acceptance 4: Account shows the same data the web account page shows; Download saves or
// shares the export JSON.
// ---------------------------------------------------------------------------

test("4: Account shows the name, email, roles, linked player records and consents the web page shows", () => {
  const a = account({ roles: ["player", "director"], players: [{ playerId: "p1", name: "Ann L.", linkedAt: "2026-12-19T01:00:00.000Z" }, { playerId: "p2", name: "A. Lee", linkedAt: "2026-12-20T01:00:00.000Z" }] });
  const facts = accountFacts(EMAIL, a);
  const text = facts.map((f) => `${f.label}: ${f.value}`).join("\n");
  for (const want of ["Ann Lee", EMAIL, "Ann L.", "A. Lee"]) assert.ok(text.includes(want), `${want} missing from:\n${text}`);
  assert.match(text, /director/i);
  assert.match(text, /marketing|email me/i);
  assert.match(text, /terms/i);
  assert.match(text, /privacy/i);
  for (const f of facts) assert.ok(f.label.trim() && typeof f.value === "string");
  assert.ok(!text.includes(a.userId), "the internal user id isn't shown");

  const none = accountFacts(EMAIL, account({ players: [] }));
  assert.ok(none.some((f) => /player/i.test(f.label)), "an empty player list still has its row");
});

test("4: Download asks the server for the export and hands the exact JSON to the save or share sheet", async () => {
  // The /2 file (migration 0231): every section passes through to the file untouched.
  const doc = {
    format: "runout-account-export/2",
    account: { displayName: "Ann Lee" },
    consents: [{ kind: "terms" }],
    players: [],
    memberships: [{ membershipId: "m1", venue: { name: "Shy Lounge" }, history: [{ action: "joined", byYou: true }] }],
    leagues: [{ rosterId: "r1", displayName: "Ann Lee", team: { name: "Break Room" } }],
    rankings: {
      visibility: [{ playerId: "p1", public: false, chosen: true }],
      matches: [{ matchId: "x1", won: true, opponent: { playerId: null, name: "Hidden player" } }],
      appeals: [{ appealId: "a1", reason: "I won that rack", answer: null }],
      ratingHistory: [{ playerId: "p1", rating: 512, history: [{ matchId: "x1", before: 500, after: 512 }] }],
    },
    practice: { drills: [{ name: "Ladder", shared: false }], sessions: [{ notes: "Break felt good", scores: [{ value: 6.5 }] }] },
  };
  const server = fakeServer((s) => (s.path === "/api/v1/account/export" ? json(200, { data: doc }) : apiError(404, "not-found", "x")));
  const api = createApi({ baseUrl: BASE, fetch: server.fetch, getToken: async () => TOKEN });
  for (const outcome of ["saved", "shared"] as SaveOutcome[]) {
    const handed: { name: string; json: string }[] = [];
    const r = await downloadMyData(api, async (name, body) => {
      handed.push({ name, json: body });
      return outcome;
    });
    assert.equal(r.ok, true);
    assert.equal(handed.length, 1);
    assert.equal(handed[0].name, EXPORT_FILE_NAME);
    assert.deepEqual(JSON.parse(handed[0].json), doc);
    assert.ok(r.message.length > 0);
    if (outcome === "saved") assert.ok(r.message.includes(EXPORT_FILE_NAME));
  }
  const get = server.seen[0];
  assert.equal(get.method, "GET");
  assert.equal(get.authorization, `Bearer ${TOKEN}`);

  const cancelled = await downloadMyData(api, async () => "cancelled");
  assert.equal(cancelled.ok, false);
  assert.ok(cancelled.message.length > 0);
  const broken = await downloadMyData(api, async () => { throw new Error("disk full"); });
  assert.equal(broken.ok, false);
});

test("4: Download needs a sign-in and shows the server's words when it can't answer, saving nothing", async () => {
  const signedOut = createApi({ baseUrl: BASE, fetch: fakeServer(() => json(200, { data: {} })).fetch, getToken: async () => null });
  let saves = 0;
  const save = async () => {
    saves++;
    return "saved" as const;
  };
  assert.equal((await downloadMyData(signedOut, save)).ok, false);
  const down = createApi({ baseUrl: BASE, fetch: fakeServer(() => apiError(503, "unavailable", "Could not reach the database. Nothing was changed. Try again in a moment.")).fetch, getToken: async () => TOKEN });
  const r = await downloadMyData(down, save);
  assert.equal(r.ok, false);
  assert.match(r.message, /try again/i);
  assert.equal(saves, 0);
});

// ---------------------------------------------------------------------------
// Acceptance 5: delete requires the typed confirm word, deletes the account, signs out.
// Acceptance 6: delete while Stripe test can't be reached keeps the account and says to try again.
// ---------------------------------------------------------------------------

const deleteServer = (answer: () => Response | Promise<Response>) =>
  fakeServer((s) => (s.method === "DELETE" && s.path === "/api/v1/account" ? answer() : apiError(404, "not-found", "x")));

test("5: nothing is sent until the confirm words are typed", async () => {
  assert.equal(canDelete(""), false);
  assert.equal(canDelete("delete"), false);
  assert.equal(canDelete("delete my acount"), false);
  assert.equal(canDelete(DELETE_CONFIRMATION), true);
  assert.equal(canDelete("  Delete My Account "), true, "same leniency as the web page and the server");
  const server = deleteServer(() => json(200, { data: { deleted: true, signInRemoved: true } }));
  const a = fakeAuth();
  const r = await deleteMyAccount(deps(server, a.auth), "delete");
  assert.equal(r.ok, false);
  assert.equal(r.ok === false && r.field, "confirm");
  assert.ok(r.message.includes(DELETE_CONFIRMATION), "says what to type");
  assert.equal(server.seen.length, 0);
  assert.ok(!a.fns().includes("signOut"));
});

test("5: typed words delete the account, then sign out on this phone and forget the pending profile", async () => {
  const server = deleteServer(() => json(200, { data: { deleted: true, signInRemoved: true } }));
  const a = fakeAuth();
  const d = deps(server, a.auth);
  await d.pending.put({ email: EMAIL, displayName: "Ann Lee", consents: { terms: true, privacy: true, marketing: false }, versions: SHOWN, at: "2026-12-22T19:00:00.000Z" });
  await d.store.setItemAsync(EMAIL_NOTE_KEY, JSON.stringify({ userId: "u1", email: "ann.new@example.com", at: "2026-12-22T19:30:00.000Z" }));
  const r = await deleteMyAccount(d, " Delete my account");
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(server.seen.length, 1);
  assert.deepEqual(server.seen[0].body, { confirm: " Delete my account" });
  assert.equal(server.seen[0].authorization, `Bearer ${TOKEN}`);
  const outs = a.calls.filter((c) => c.fn === "signOut");
  assert.deepEqual(outs, [{ fn: "signOut", arg: "local" }]);
  assert.ok(a.calls.findIndex((c) => c.fn === "signOut") > a.calls.findIndex((c) => c.fn === "getSession"), "signed out after the delete, not before");
  assert.equal(await d.pending.get(EMAIL), null);
  assert.equal(await d.store.getItemAsync(EMAIL_NOTE_KEY), null, "the sign-in email note is forgotten");
  assert.equal(d.store.values.size, 0, "nothing of the account is left in the secure store");
  // Afterwards the Me tab is signed out.
  assert.deepEqual(await loadAccount(d), { kind: "signed-out" });
});

test("5: deleting the account forgets its league operator keys on this phone (read before the call), and leaves another account's", async () => {
  const server = deleteServer(() => json(200, { data: { deleted: true, signInRemoved: true } }));
  const a = fakeAuth();
  const ANN = "11111111-1111-4111-8111-111111111111";
  const BOB = "22222222-2222-4222-8222-222222222222";
  const keys = createOperatorKeys(memoryStore());
  await keys.put({ leagueId: "33333333-3333-4333-8333-333333333333", leagueName: "Ann's", key: `rk1_${"A".repeat(43)}`, accountId: ANN, at: "2026-12-22T19:00:00.000Z" });
  await keys.put({ leagueId: "44444444-4444-4444-8444-444444444444", leagueName: "Bob's", key: `rk1_${"B".repeat(43)}`, accountId: BOB, at: "2026-12-22T19:00:00.000Z" });
  const order: string[] = [];
  const d = deps(server, a.auth);
  // The account id is read once, before the delete call (afterwards nobody is signed in).
  d.leagueKeys = { account: async () => (order.push(`account@${server.seen.length}`), ANN), forgetAccount: async (id) => (order.push("forget"), keys.forgetAccount(id)) };
  assert.equal((await deleteMyAccount(d, DELETE_CONFIRMATION)).ok, true);
  assert.deepEqual(order, ["account@0", "forget"]);
  assert.deepEqual((await keys.list()).map((k) => k.leagueName), ["Bob's"]);
  // Not deleted: nothing forgotten.
  const refused = deps(deleteServer(() => apiError(503, "unavailable", "Down")), fakeAuth().auth);
  const forgot: string[] = [];
  refused.leagueKeys = { account: async () => ANN, forgetAccount: async (id) => void forgot.push(id) };
  assert.equal((await deleteMyAccount(refused, DELETE_CONFIRMATION)).ok, false);
  assert.deepEqual(forgot, []);
});

test("5: a sign-out that fails after the delete still reports the account as deleted", async () => {
  const server = deleteServer(() => json(200, { data: { deleted: true, signInRemoved: false } }));
  const a = fakeAuth({ signOut: async () => ({ error: { code: "unexpected_failure", status: 500 } }) });
  const r = await deleteMyAccount(deps(server, a.auth), DELETE_CONFIRMATION);
  assert.equal(r.ok, true);
  const thrown = fakeAuth({ signOut: async () => { throw new Error("offline"); } });
  assert.equal((await deleteMyAccount(deps(server, thrown.auth), DELETE_CONFIRMATION)).ok, true);
});

test("6: Stripe test unreachable (503 unavailable): the account stays, the phone stays signed in, and it says to try again", async () => {
  const server = deleteServer(() => apiError(503, "unavailable", "Could not reach the database. Nothing was changed. Try again in a moment."));
  const a = fakeAuth();
  const d = deps(server, a.auth);
  await d.pending.put({ email: EMAIL, displayName: "Ann Lee", consents: { terms: true, privacy: true, marketing: false }, versions: SHOWN, at: "2026-12-22T19:00:00.000Z" });
  const r = await deleteMyAccount(d, DELETE_CONFIRMATION);
  assert.equal(r.ok, false);
  assert.match(r.message, /(not|n't) (been )?deleted/i, `says the account wasn't deleted: ${r.message}`);
  assert.match(r.message, /try again/i);
  assert.ok(!a.fns().includes("signOut"), "still signed in");
  assert.ok(await d.pending.get(EMAIL), "nothing on the phone forgotten");
});

test("6: no answer or a slow answer is treated the same: not signed out, try again", async () => {
  const offline = (async () => {
    throw new Error("offline");
  }) as unknown as typeof fetch;
  // Never answers, until the phone gives up (lib/api.ts's timer aborts the call).
  const slow = ((_url: string, init: RequestInit) =>
    new Promise<Response>((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(new Error("aborted"))))) as unknown as typeof fetch;
  for (const send of [offline, slow]) {
    const a = fakeAuth();
    const api = createApi({ baseUrl: BASE, fetch: send, getToken: async () => TOKEN, timeoutMs: 30 });
    const r = await deleteMyAccount({ auth: a.auth, api, pending: createPendingProfiles(memoryStore()) }, DELETE_CONFIRMATION);
    assert.equal(r.ok, false);
    assert.match(r.message, /try again/i);
    assert.ok(!a.fns().includes("signOut"));
  }
});

test("5: the last admin's refusal shows the server's own words and keeps them signed in", async () => {
  const words = "You are Runout's only admin. Make someone else an admin before you delete your account.";
  const server = deleteServer(() => apiError(409, "refused", words));
  const a = fakeAuth();
  const r = await deleteMyAccount(deps(server, a.auth), DELETE_CONFIRMATION);
  assert.deepEqual(r, { ok: false, message: words, field: null });
  assert.ok(!a.fns().includes("signOut"));
});

// ---------------------------------------------------------------------------
// Acceptance 7: Settings shows Support, Privacy, Terms and the app version.
// ---------------------------------------------------------------------------

test("7: Settings lists Support, Privacy policy, Terms and the app version from app.json", () => {
  const version = JSON.parse(readFileSync(join(root, "app.json"), "utf8")).expo.version as string;
  assert.equal(appVersion({ version }), version);
  assert.equal(appVersion(null), "unknown");
  assert.equal(appVersion({}), "unknown");
  const rows = settingsRows(version);
  assert.deepEqual(rows.map((r) => r.key), ["support", "privacy", "terms", "version"]);
  for (const r of rows) assert.ok(r.label.trim().length > 0);
  const by = Object.fromEntries(rows.map((r) => [r.key, r]));
  assert.match(by.support.label, /support|help/i);
  assert.match(by.privacy.label, /privacy/i);
  assert.match(by.terms.label, /terms/i);
  assert.equal(by.privacy.url, `${LINK_ORIGIN}/privacy`);
  assert.equal(by.terms.url, `${LINK_ORIGIN}/terms`);
  assert.equal(by.version.value, version);
  assert.equal(by.version.url, null);
  // Privacy and Terms are built on the web site they're given, not the claimed link host (UI QA PH7-1).
  const other = Object.fromEntries(settingsRows(version, "https://runout.example").map((r) => [r.key, r.url]));
  assert.equal(other.privacy, "https://runout.example/privacy");
  assert.equal(other.terms, "https://runout.example/terms");
  assert.equal(accountPageUrl("terms", "https://runout.example"), "https://runout.example/terms");
  assert.equal(accountPageUrl("privacy", "https://runout.example"), "https://runout.example/privacy");
  assert.equal(accountPageUrl("account", "https://runout.example"), "https://runout.example/account");
});

/**
 * The account links as a build with EXPO_PUBLIC_RUNOUT_WEB_URL set sees them. Node has no page
 * and no setting, so in this process the web site and the claimed link host are the same
 * address and a mix-up between them can't show; a fresh process with the setting can.
 */
function linksWithWebSetting(origin: string) {
  const url = (f: string) => JSON.stringify(new URL(f, import.meta.url).href);
  const code = `
    const auth = await import(${url("../lib/account-auth.ts")});
    const account = await import(${url("../lib/account.ts")});
    const rows = Object.fromEntries(account.settingsRows("0.1.0").map((r) => [r.key, r.url]));
    console.log(JSON.stringify({
      reset: auth.RESET_LINK,
      resetOpens: auth.readAuthLink(auth.RESET_LINK + "#access_token=a&refresh_token=b&type=recovery").kind,
      confirm: auth.CONFIRM_LINK,
      terms: auth.accountPageUrl("terms"),
      privacy: auth.accountPageUrl("privacy"),
      account: auth.accountPageUrl("account"),
      rowPrivacy: rows.privacy,
      rowTerms: rows.terms,
    }));`;
  const out = execFileSync(process.execPath, ["--conditions=react-server", "--input-type=module", "-e", code], {
    env: { ...process.env, EXPO_PUBLIC_RUNOUT_WEB_URL: origin },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return JSON.parse(out.trim().split("\n").pop() ?? "");
}

test("7 / 3: with a web site set, Privacy, Terms and the web account page move to it, and the reset link stays on the claimed host", () => {
  const seen = linksWithWebSetting("https://runout.example");
  // Pages the app doesn't draw open on the web site (UI QA PH7-1).
  assert.equal(seen.terms, "https://runout.example/terms");
  assert.equal(seen.privacy, "https://runout.example/privacy");
  assert.equal(seen.account, "https://runout.example/account");
  assert.equal(seen.confirm, "https://runout.example/account");
  assert.equal(seen.rowPrivacy, "https://runout.example/privacy");
  assert.equal(seen.rowTerms, "https://runout.example/terms");
  // The reset email must still open the app: only LINK_HOST is claimed and read (Reviewer, 46519ae).
  assert.equal(seen.reset, `https://${LINK_HOST}/account/reset`);
  assert.equal(seen.resetOpens, "tokens");
});

test("7: every Settings link opens a real page (the web app has it) or an email, never a dead address", () => {
  for (const r of settingsRows("0.1.0")) {
    if (r.url === null) {
      assert.ok(r.value && r.value.trim().length > 0, `${r.key} with no link says something instead`);
      continue;
    }
    if (r.url.startsWith("mailto:")) {
      assert.match(r.url, /^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/);
      continue;
    }
    const url = new URL(r.url);
    assert.equal(url.origin, LINK_ORIGIN, `${r.key} goes to Runout's own site`);
    const page = join(root, "..", "events", "app", ...url.pathname.split("/").filter(Boolean), "page.tsx");
    assert.ok(existsSync(page), `${r.url}: apps/events has no page at ${page}`);
  }
});

// ---------------------------------------------------------------------------
// Screens and secrets (risk: never show or log a token or password)
// ---------------------------------------------------------------------------

test("every account screen has its route file", () => {
  for (const file of ["app/(tabs)/me.tsx", "app/account/index.tsx", "app/account/sign-in.tsx", "app/account/sign-up.tsx", "app/account/forgot.tsx", "app/account/reset.tsx", "app/account/settings.tsx"]) {
    assert.ok(existsSync(join(root, file)), `apps/mobile/${file} is missing`);
  }
  for (const href of Object.values(ME_ROUTES)) {
    const file = href === "/account" ? "app/account/index.tsx" : href === "/me/signups" ? "app/me/signups/index.tsx" : `app${href}.tsx`;
    assert.ok(existsSync(join(root, file)), `${href} has no screen (${file})`);
  }
});

test("no account file logs anything (a token or password could end up in a log)", () => {
  const files = ["lib/account.ts", "lib/account-auth.ts", "lib/auth-options.ts", "app/(tabs)/me.tsx", "app/account/index.tsx", "app/account/sign-in.tsx", "app/account/sign-up.tsx", "app/account/forgot.tsx", "app/account/reset.tsx", "app/account/settings.tsx"];
  for (const file of files) {
    const path = join(root, file);
    assert.ok(existsSync(path), `${file} is missing`);
    assert.doesNotMatch(readFileSync(path, "utf8"), /\bconsole\s*\./, `${file} calls console`);
  }
});

test("no step's words ever hold the password or the token", async () => {
  const words: string[] = [];
  const server = accountServer({ account: null });
  const leaky = { code: "unexpected_failure", status: 500, message: `${PASSWORD} ${TOKEN}` };
  const a = fakeAuth({
    signUp: async () => ({ data: { session: null }, error: leaky }),
    resetPasswordForEmail: async () => ({ error: leaky }),
    updateUser: async () => ({ error: leaky }),
  });
  const made = await createAccount(deps(server, a.auth), form());
  if (!made.ok || made.kind === "check-email") words.push(made.message);
  words.push((await sendReset(a.auth, { email: EMAIL })).message);
  words.push((await setNewPassword(a.auth, { password: PASSWORD, again: PASSWORD })).message);
  for (const p of signUpProblems(form({ password: `${PASSWORD} ` }))) words.push(p.message);
  for (const w of words) {
    assert.ok(!w.includes(PASSWORD), `a message shows the password: ${w}`);
    assert.ok(!w.includes(TOKEN), `a message shows the token: ${w}`);
  }
});

test("signing out here or everywhere forgets this phone's sign-in email note; a failed sign-out keeps it; a refused token forgets it too", async () => {
  const note = JSON.stringify({ userId: "u1", email: "ann.new@example.com", at: "2026-12-22T19:30:00.000Z" });
  const server = fakeServer(() => json(200, { data: {} }));
  for (const everywhere of [false, true]) {
    const a = fakeAuth();
    const d = deps(server, a.auth);
    await d.store.setItemAsync(EMAIL_NOTE_KEY, note);
    const r = await signOutHere(d, everywhere);
    assert.equal(r?.ok, true);
    assert.deepEqual(a.calls.filter((c) => c.fn === "signOut"), [{ fn: "signOut", arg: everywhere ? "global" : "local" }]);
    assert.equal(await d.store.getItemAsync(EMAIL_NOTE_KEY), null);
  }
  const failing = deps(server, fakeAuth({ signOut: async () => ({ error: { code: "unexpected_failure", status: 500 } }) }).auth);
  await failing.store.setItemAsync(EMAIL_NOTE_KEY, note);
  assert.equal((await signOutHere(failing))?.ok, false);
  assert.equal(await failing.store.getItemAsync(EMAIL_NOTE_KEY), note, "still signed in, so the note stays");
  assert.equal(await signOutHere(deps(server, null)), null);

  const refused = deps(fakeServer(() => apiError(401, "not-signed-in", "Sign in again to do this.")), fakeAuth().auth);
  await refused.store.setItemAsync(EMAIL_NOTE_KEY, note);
  assert.deepEqual(await loadAccount(refused), { kind: "signed-out" });
  assert.equal(await refused.store.getItemAsync(EMAIL_NOTE_KEY), null);

  // The app's own deps keep the note in the device store, and the Account screen signs out through signOutHere.
  assert.match(readFileSync(join(root, "lib/use-account.ts"), "utf8"), /emailNote: phoneEmailNote\(deviceStore\(\)\)/);
  assert.match(readFileSync(join(root, "app/account/index.tsx"), "utf8"), /await signOutHere\(deps, everywhere\)/);
});

// ---------------------------------------------------------------------------
// Sign-up records the versions the form showed (PR 405): the same rule as agreeing again later
// ---------------------------------------------------------------------------

const NEW_PRIVACY = { ...CURRENT_VERSIONS, privacy: "2027-01-05-lawyer" };
const posts = (server: ReturnType<typeof fakeServer>) => server.seen.filter((s) => s.method === "POST" && s.path === "/api/v1/account");
const withSession = () => fakeAuth({ signUp: async () => ({ data: { session: { access_token: TOKEN, user: { id: "u1", email: EMAIL } } }, error: null }) });

test("sign-up versions: the form shows this app's versions and every way of making the account sends them", () => {
  assert.deepEqual(emptySignUp().shown, SHOWN);
});

test("sign-up versions: a new version deploys while the sign-up form is open: nothing made, the account screen shows the new version, agreeing to it makes the account with it", async () => {
  const state: { account: AccountReply | null; versions: typeof NEW_PRIVACY } = { account: null, versions: { ...CURRENT_VERSIONS } };
  const server = accountServer(state);
  const d = deps(server, withSession().auth);
  const f = form({ marketing: true });
  // The deploy lands after the form drew (it shows `f.shown`) and before Create account.
  state.versions = NEW_PRIVACY;
  const made = await createAccount(d, f);
  assert.deepEqual(made, { ok: true, kind: "finish", message: CONSENT_CHANGED.privacy });
  assert.equal(state.account, null, "no account with a version the person never saw");
  assert.deepEqual(posts(server).map((p) => (p.body as { versions: unknown }).versions), [{ ...SHOWN, marketing: MARKETING_BOX.version }], "it sent what the form showed");
  const kept = await d.pending.get(EMAIL);
  assert.deepEqual(kept?.versions, SHOWN, "the pending profile keeps what was shown, not what is current");

  // The account screen: reads, sees the versions moved, and asks again without sending the old ticks.
  const loaded = await loadAccount(d);
  assert.deepEqual(loaded, {
    kind: "new",
    email: EMAIL,
    versions: { terms: CURRENT_VERSIONS.terms, privacy: "2027-01-05-lawyer" },
    displayName: "Ann Lee",
    note: CONSENT_CHANGED.privacy,
  });
  assert.equal(posts(server).length, 1, "the old ticks are never sent again");

  if (loaded.kind !== "new") throw new Error("not new");
  const done = await finishProfile(d, { displayName: "Ann Lee", terms: true, privacy: true, marketing: true, shown: loaded.versions });
  assert.equal(done.ok, true, JSON.stringify(done));
  assert.deepEqual((posts(server).at(-1)?.body as { versions: unknown }).versions, { terms: CURRENT_VERSIONS.terms, privacy: "2027-01-05-lawyer", marketing: MARKETING_BOX.version });
  assert.equal(await d.pending.get(EMAIL), null);
});

test("sign-up versions: a deploy while the confirm email waits: the first sign-in posts nothing and asks again with the new version", async () => {
  const state: { account: AccountReply | null; versions: typeof NEW_PRIVACY } = { account: null, versions: { ...CURRENT_VERSIONS } };
  const server = accountServer(state);
  const d = deps(server, fakeAuth({ session: null }).auth);
  assert.equal((await createAccount(d, form())).ok, true);
  state.versions = NEW_PRIVACY;
  const d2 = { ...d, auth: fakeAuth().auth, api: createApi({ baseUrl: BASE, fetch: server.fetch, getToken: async () => TOKEN }) };
  const loaded = await loadAccount(d2);
  assert.equal(loaded.kind, "new");
  assert.equal(loaded.kind === "new" && loaded.versions.privacy, "2027-01-05-lawyer");
  assert.equal(loaded.kind === "new" && loaded.note, CONSENT_CHANGED.privacy);
  assert.equal(posts(server).length, 0);
  assert.equal(state.account, null);
});

test("sign-up versions: a deploy between the account read and the make: refused, read again, the new version shown", async () => {
  const state: { account: AccountReply | null; versions: typeof NEW_PRIVACY } = { account: null, versions: { ...CURRENT_VERSIONS } };
  const inner = accountServer(state);
  const server = fakeServer(async (s) => {
    if (s.method === "POST") state.versions = NEW_PRIVACY; // the deploy lands as the make arrives
    return inner.fetch(`${BASE}${s.path}`, { method: s.method, body: s.body === undefined ? undefined : JSON.stringify(s.body) });
  });
  const d = deps(server, fakeAuth().auth);
  await d.pending.put({ email: EMAIL, displayName: "Ann Lee", consents: { terms: true, privacy: true, marketing: false }, versions: SHOWN, at: "2026-12-22T19:00:00.000Z" });
  const loaded = await loadAccount(d);
  assert.equal(loaded.kind, "new", JSON.stringify(loaded));
  assert.equal(loaded.kind === "new" && loaded.versions.privacy, "2027-01-05-lawyer");
  assert.equal(state.account, null);
  assert.deepEqual(server.seen.map((s) => s.method), ["GET", "POST", "GET"]);
});

test("sign-up versions: a pending profile from an older app (no versions) is never posted; the form asks again", async () => {
  const state = { account: null as AccountReply | null };
  const server = accountServer(state);
  const d = deps(server, fakeAuth().auth);
  d.store.values.set("runout.pending-profile", JSON.stringify({ email: EMAIL, displayName: "Ann Lee", consents: { terms: true, privacy: true, marketing: false }, at: "2026-12-20T19:00:00.000Z" }));
  const loaded = await loadAccount(d);
  assert.deepEqual(loaded, { kind: "new", email: EMAIL, versions: SHOWN, displayName: "Ann Lee", note: SIGNUP_VERSION_MISSING });
  assert.equal(posts(server).length, 0);
});

test("sign-up versions: the finish form refused as changed: the new version comes back with only its box unticked, then it is sent", async () => {
  const state: { account: AccountReply | null; versions: typeof NEW_PRIVACY } = { account: null, versions: NEW_PRIVACY };
  const server = accountServer(state);
  const d = deps(server, fakeAuth().auth);
  const r = await finishProfile(d, { displayName: "Ann Lee", terms: true, privacy: true, marketing: false, shown: SHOWN });
  assert.deepEqual(r, {
    ok: false,
    message: CONSENT_CHANGED.privacy,
    field: null,
    changed: { shown: { terms: CURRENT_VERSIONS.terms, privacy: "2027-01-05-lawyer" }, terms: true, privacy: false, marketing: false },
  });
  assert.equal(state.account, null);
  if (r.ok || !r.changed) throw new Error("expected changed");
  const again = await finishProfile(d, { displayName: "Ann Lee", terms: r.changed.terms, privacy: true, marketing: false, shown: r.changed.shown });
  assert.equal(again.ok, true);

  // Another device finished the account meanwhile: the conflict answer shows that account.
  const other = { account: account({ displayName: "Ann (other phone)" }), versions: NEW_PRIVACY };
  const server2 = fakeServer((s) =>
    s.method === "POST"
      ? json(409, { error: { code: "conflict", message: CONSENT_CHANGED.privacy, requestId: "r", fields: [{ path: "versions.privacy", message: "x" }] } })
      : json(200, { data: other }),
  );
  const r2 = await finishProfile(deps(server2, fakeAuth().auth), { displayName: "Ann", terms: true, privacy: true, marketing: false, shown: SHOWN });
  assert.ok(r2.ok && r2.account.displayName === "Ann (other phone)");
});

test("sign-up versions: both screens show the versions and send them (source)", () => {
  const signUp = readFileSync(join(root, "app/account/sign-up.tsx"), "utf8");
  assert.match(signUp, /signupVersionLines\(form\.shown\)/);
  assert.match(signUp, /\{termsLine\}/);
  assert.match(signUp, /\{privacyLine\}/);
  assert.match(signUp, /made\.kind === "finish"[\s\S]{0,200}router\.replace\(ME_ROUTES\.account\)/);
  const screen = readFileSync(join(root, "app/account/index.tsx"), "utf8");
  assert.match(screen, /versions=\{state\.versions\}/);
  assert.match(screen, /finishProfile\(deps, \{ displayName, terms, privacy, marketing, shown \}\)/);
  assert.match(screen, /setShown\(r\.changed\.shown\)/);
  assert.match(screen, /setPrivacy\(r\.changed\.privacy\)/);
  assert.match(screen, /signupVersionLines\(shown\)/);
});

// ---------------------------------------------------------------------------
// Marketing words (decision 0033 D-A12): a yes records the version of the words the form drew
// ---------------------------------------------------------------------------

const NEW_MARKETING = { ...CURRENT_VERSIONS, marketing: "2027-02-01-new-words" };

test("marketing words: a waiting sign-up from an older app (no marketing version kept) is never posted; the form asks again", async () => {
  const server = accountServer({ account: null });
  const d = deps(server, fakeAuth().auth);
  await d.pending.put({ email: EMAIL, displayName: "Ann Lee", consents: { terms: true, privacy: true, marketing: true }, versions: SHOWN, at: "2026-12-20T19:00:00.000Z" });
  const loaded = await loadAccount(d);
  assert.deepEqual(loaded, { kind: "new", email: EMAIL, versions: SHOWN, displayName: "Ann Lee", note: MARKETING_TICK_AGAIN });
  assert.equal(posts(server).length, 0, "a marketing yes with no version is never sent");
  // The app is already up to date, so the words say what to do here, not to reload or update.
  assert.doesNotMatch(MARKETING_TICK_AGAIN, /reload|update the app/i);
  assert.match(MARKETING_TICK_AGAIN, /Tick the marketing box again/);
});

test("marketing words: new words deployed while the confirm email waited: the old yes is never posted; a no still finishes at once", async () => {
  const state = { account: null as AccountReply | null, versions: NEW_MARKETING };
  const server = accountServer(state);
  const d = deps(server, fakeAuth().auth);
  await d.pending.put({ email: EMAIL, displayName: "Ann Lee", consents: { terms: true, privacy: true, marketing: true }, versions: SHOWN, marketingVersion: MARKETING_BOX.version, at: "2026-12-20T19:00:00.000Z" });
  const loaded = await loadAccount(d);
  assert.deepEqual(loaded, { kind: "new", email: EMAIL, versions: SHOWN, displayName: "Ann Lee", note: CONSENT_CHANGED.marketing });
  assert.equal(posts(server).length, 0);

  // A waiting no agrees to nothing, so new marketing words don't hold it up.
  const d2 = deps(server, fakeAuth().auth);
  await d2.pending.put({ email: EMAIL, displayName: "Ann Lee", consents: { terms: true, privacy: true, marketing: false }, versions: SHOWN, marketingVersion: null, at: "2026-12-20T19:00:00.000Z" });
  assert.equal((await loadAccount(d2)).kind, "ready");
  assert.deepEqual((posts(server).at(-1)?.body as { versions: unknown }).versions, SHOWN, "a no sends no marketing version");
});

test("marketing words: the kept version is only kept with a yes, and survives the secure store", async () => {
  const d = deps(accountServer({ account: null }), fakeAuth({ session: null }).auth);
  await createAccount(d, form({ marketing: false }));
  assert.equal((await d.pending.get(EMAIL))?.marketingVersion, null);
  await createAccount(d, form({ marketing: true }));
  assert.equal((await d.pending.get(EMAIL))?.marketingVersion, MARKETING_BOX.version);
  // A stored version on a no (hand-edited or corrupt) is dropped.
  await d.pending.put({ email: EMAIL, displayName: "Ann Lee", consents: { terms: true, privacy: true, marketing: false }, versions: SHOWN, marketingVersion: "x", at: "2026-12-20T19:00:00.000Z" });
  assert.equal((await d.pending.get(EMAIL))?.marketingVersion, null);
});

test("marketing words: the finish form refused because the marketing words changed: only the marketing box is unticked", async () => {
  const state = { account: null as AccountReply | null, versions: NEW_MARKETING };
  const server = accountServer(state);
  const d = deps(server, fakeAuth().auth);
  const r = await finishProfile(d, { displayName: "Ann Lee", terms: true, privacy: true, marketing: true, shown: SHOWN });
  assert.deepEqual(r, { ok: false, message: CONSENT_CHANGED.marketing, field: null, changed: { shown: SHOWN, terms: true, privacy: true, marketing: false } });
  assert.equal(state.account, null, "nothing made for words this app didn't show");
  assert.deepEqual((posts(server)[0]!.body as { versions: unknown }).versions, { ...SHOWN, marketing: MARKETING_BOX.version }, "it sent the version of the words it drew, not the server's");
  // With the box unticked (a no), the account is made.
  const again = await finishProfile(d, { displayName: "Ann Lee", terms: true, privacy: true, marketing: false, shown: SHOWN });
  assert.equal(again.ok, true);
});

test("marketing words: every marketing box on the phone draws the shared words; none types its own", () => {
  for (const file of ["app/account/sign-up.tsx", "app/account/index.tsx"]) {
    const src = readFileSync(join(root, file), "utf8");
    assert.doesNotMatch(src, /Email me about new events/, `${file} types the marketing words itself`);
    assert.match(src, /marketingLabel\(/, `${file} draws marketingLabel`);
  }
});
