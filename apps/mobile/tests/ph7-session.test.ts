// PH7 Accounts in the app, acceptance 2 and 3 with the real supabase-js client: the
// session lives in the secure store (in parts) across an app restart, sign out clears it,
// "on every device" ends every session at Supabase, and a reset link from the email signs in
// for a new password. Written before the code (test-first). Supabase's HTTP is a stand-in:
// nothing reaches a real project. tests/ph7-contract.md has the interfaces.
import assert from "node:assert/strict";
import test from "node:test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { accessToken, signIn, signOut } from "../lib/auth-steps.ts";
import { AUTH_STORAGE_KEY, authOptions } from "../lib/auth-options.ts";
import { openAuthLink, RESET_LINK, sendReset, setNewPassword, type AccountAuthApi } from "../lib/account-auth.ts";
import { PART, type KeyStore } from "../lib/session-store.ts";

const PROJECT = "https://wqctskqgnrhqljthjxus.supabase.co";
const EMAIL = "ann@example.com";
const PASSWORD = "correct-horse-battery";
const user = { id: "11111111-1111-4111-8111-111111111111", email: EMAIL, aud: "authenticated", role: "authenticated" };

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
/** An access token shaped like Supabase's (supabase-js reads its expiry; nobody checks the signature here). */
const jwt = (tag: string) => `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: user.id, email: EMAIL, exp: Math.floor(Date.now() / 1000) + 3600, tag, pad: "x".repeat(700) })}.sig`;

function secureStore(): KeyStore & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    async getItemAsync(k) {
      assert.match(k, /^[A-Za-z0-9._-]+$/, `secure store key ${k} has a character it refuses`);
      return values.get(k) ?? null;
    },
    async setItemAsync(k, v) {
      assert.match(k, /^[A-Za-z0-9._-]+$/, `secure store key ${k} has a character it refuses`);
      assert.ok(v.length <= PART, "a secure store value over the size limit");
      values.set(k, v);
    },
    async deleteItemAsync(k) {
      values.delete(k);
    },
  };
}

type Call = { method: string; path: string; query: URLSearchParams; body: unknown; authorization: string | null };

/** Supabase Auth's HTTP API, as far as these flows use it. */
function fakeSupabase() {
  const calls: Call[] = [];
  const reply = (status: number, body: unknown) => new Response(body === null ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const send = (async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const c: Call = {
      method: init.method ?? "GET",
      path: url.pathname,
      query: url.searchParams,
      body: typeof init.body === "string" ? JSON.parse(init.body) : undefined,
      authorization: new Headers(init.headers).get("authorization"),
    };
    calls.push(c);
    if (c.path === "/auth/v1/token" && c.query.get("grant_type") === "password") {
      const body = c.body as { email: string; password: string };
      if (body.password !== PASSWORD) return reply(400, { code: "invalid_credentials", error_code: "invalid_credentials", msg: "Invalid login credentials" });
      return reply(200, { access_token: jwt("signin"), refresh_token: "refresh-1", token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user });
    }
    if (c.path === "/auth/v1/logout") return reply(204, null);
    if (c.path === "/auth/v1/user") return reply(200, user);
    if (c.path === "/auth/v1/recover") return reply(200, {});
    return reply(404, { msg: "not here" });
  }) as unknown as typeof fetch;
  return { calls, fetch: send };
}

/** The phone's client as lib/auth.ts makes it, with the refresh timer off so the test can end. */
function phoneClient(store: KeyStore, server: ReturnType<typeof fakeSupabase>): SupabaseClient {
  const options = authOptions("ios", store);
  return createClient(PROJECT, "anon-key", { auth: { ...options, autoRefreshToken: false }, global: { fetch: server.fetch } });
}

const authOf = (c: SupabaseClient) => c.auth as unknown as AccountAuthApi;

test("2: the phone keeps the session in the secure store, the web build in the browser", () => {
  const store = secureStore();
  const phone = authOptions("ios", store);
  assert.equal(phone.storageKey, AUTH_STORAGE_KEY);
  assert.equal(AUTH_STORAGE_KEY, "runout:auth", "the same name as the web app's session");
  assert.equal(phone.persistSession, true);
  assert.equal(phone.autoRefreshToken, true);
  assert.equal(phone.detectSessionInUrl, false, "the phone opens email links itself (openAuthLink)");
  assert.equal(phone.flowType, "implicit", "a reset link carries its session, so it works on the phone and in a browser");
  assert.ok(phone.storage, "a storage over the secure store");
  assert.ok(authOptions("android", store).storage);
  const web = authOptions("web", store);
  assert.equal(web.storage, undefined, "the web build uses the browser's own storage");
  assert.equal(web.detectSessionInUrl, true);
});

test("2: signed in, the session survives an app restart, and sign out clears it", async () => {
  const store = secureStore();
  const server = fakeSupabase();
  const first = phoneClient(store, server);
  const wrong = await signIn(authOf(first), { email: EMAIL, password: "not-the-password" });
  assert.equal(wrong.ok, false);
  assert.equal(store.values.size, 0);
  const signedIn = await signIn(authOf(first), { email: EMAIL, password: PASSWORD });
  assert.equal(signedIn.ok, true, JSON.stringify(signedIn));
  assert.ok(store.values.size >= 2, "saved in parts with a count");
  for (const v of store.values.values()) assert.ok(!v.includes(PASSWORD), "the password is never stored");

  // Restart: a new client over the same secure store finds the session.
  const second = phoneClient(store, server);
  const token = await accessToken(authOf(second));
  assert.ok(token, "still signed in after a restart");
  const { data } = await second.auth.getSession();
  assert.equal(data.session?.user.email, EMAIL);

  const out = await signOut(authOf(second));
  assert.equal(out.ok, true);
  assert.equal(store.values.size, 0, "nothing of the session left on the phone");
  const third = phoneClient(store, server);
  assert.equal(await accessToken(authOf(third)), null, "signed out after another restart too");
});

test("2: sign out on every device ends every session at Supabase (the web's too)", async () => {
  const store = secureStore();
  const server = fakeSupabase();
  const c = phoneClient(store, server);
  assert.equal((await signIn(authOf(c), { email: EMAIL, password: PASSWORD })).ok, true);
  const token = await accessToken(authOf(c));
  const out = await signOut(authOf(phoneClient(store, server)), true);
  assert.equal(out.ok, true);
  const logout = server.calls.find((x) => x.path === "/auth/v1/logout");
  assert.ok(logout, "Supabase was asked to sign out");
  assert.equal(logout.query.get("scope"), "global");
  assert.equal(logout.authorization, `Bearer ${token}`);
  assert.equal(store.values.size, 0);
});

test("3: forgot password asks Supabase to email a link back to the reset page", async () => {
  const server = fakeSupabase();
  const c = phoneClient(secureStore(), server);
  const sent = await sendReset(authOf(c), { email: EMAIL });
  assert.equal(sent.ok, true);
  const recover = server.calls.find((x) => x.path === "/auth/v1/recover");
  assert.ok(recover);
  assert.equal(recover.query.get("redirect_to"), RESET_LINK);
  assert.equal((recover.body as { email: string }).email, EMAIL);
});

test("3: the reset link signs the phone in (saved in the secure store), then sets the new password", async () => {
  const store = secureStore();
  const server = fakeSupabase();
  const c = phoneClient(store, server);
  const access = jwt("recovery");
  const opened = await openAuthLink(authOf(c), `${RESET_LINK}#access_token=${access}&expires_in=3600&refresh_token=refresh-2&token_type=bearer&type=recovery`);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  assert.equal(opened.ok && opened.recovery, true);
  assert.ok(store.values.size >= 2, "the link's session is kept like any other");
  assert.equal(await accessToken(authOf(phoneClient(store, server))), access);

  const changed = await setNewPassword(authOf(c), { password: "a-brand-new-password", again: "a-brand-new-password" });
  assert.equal(changed.ok, true, JSON.stringify(changed));
  const put = server.calls.find((x) => x.method === "PUT" && x.path === "/auth/v1/user");
  assert.ok(put);
  assert.equal((put.body as { password: string }).password, "a-brand-new-password");
  assert.equal(put.authorization, `Bearer ${access}`);
});
