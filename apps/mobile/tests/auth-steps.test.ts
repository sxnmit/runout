import assert from "node:assert/strict";
import test from "node:test";
import { accessToken, signIn, signOut, type AuthApi } from "../lib/auth-steps.ts";

const session = { access_token: "tok", user: { id: "u1", email: "sam@example.com" } };

function api(over: Partial<AuthApi> = {}): AuthApi & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async signInWithPassword(input) {
      calls.push(`in:${input.email}`);
      return { data: { session }, error: null };
    },
    async signOut(o) {
      calls.push(`out:${o?.scope}`);
      return { error: null };
    },
    async getSession() {
      return { data: { session } };
    },
    ...over,
  };
}

test("sign in checks the email with the web app's rules before asking Supabase", async () => {
  const a = api();
  const bad = await signIn(a, { email: "not an email", password: "pw" });
  assert.equal(bad.ok, false);
  assert.equal(bad.ok === false && bad.field, "email");
  assert.deepEqual(a.calls, []);
  const ok = await signIn(a, { email: " Sam@Example.com ", password: "pw" });
  assert.equal(ok.ok, true);
  assert.equal(a.calls.length, 1);
});

test("a refused or failed sign in answers in plain words, never throws", async () => {
  const refused = await signIn(api({ signInWithPassword: async () => ({ data: { session: null }, error: { code: "invalid_credentials", status: 400 } }) }), { email: "sam@example.com", password: "x" });
  assert.equal(refused.ok, false);
  const down = await signIn(api({ signInWithPassword: async () => { throw new Error("offline"); } }), { email: "sam@example.com", password: "x" });
  assert.equal(down.ok, false);
  assert.ok(down.message.length > 0);
  assert.equal((await signIn(api(), { email: "sam@example.com", password: "" })).ok, false);
});

test("sign out here or everywhere, and a session the server already ended still clears", async () => {
  const a = api();
  assert.equal((await signOut(a)).ok, true);
  assert.equal((await signOut(a, true)).ok, true);
  assert.deepEqual(a.calls, ["out:local", "out:global"]);
  assert.equal((await signOut(api({ signOut: async () => ({ error: { code: "session_not_found" } }) }))).ok, true);
});

test("the access token, or null when signed out or unreachable", async () => {
  assert.equal(await accessToken(api()), "tok");
  assert.equal(await accessToken(api({ getSession: async () => ({ data: { session: null } }) })), null);
  assert.equal(await accessToken(api({ getSession: async () => { throw new Error("x"); } })), null);
});
