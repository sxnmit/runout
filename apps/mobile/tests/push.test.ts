import assert from "node:assert/strict";
import test from "node:test";
import { createApi } from "../lib/api.ts";
import { ASKED_KEY, bannerFor, createPush, type PushNative, type PushPermission } from "../lib/push.ts";
import { storeKey, type KeyStore } from "../lib/session-store.ts";
import { createSignupCodes } from "../lib/signup-codes.ts";

const CODE = "0123456789abcdef0123456789abcdef";
const TOKEN = "ExponentPushToken[abcdefghij0123456789]";
const EVENT = "abc123";

/** A secure store stand-in that refuses the keys the real one refuses. */
function fakeStore(): KeyStore & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    async getItemAsync(k) {
      assert.match(k, /^[A-Za-z0-9._-]+$/, `secure store key ${k} has a character it refuses`);
      return map.get(k) ?? null;
    },
    async setItemAsync(k, v) {
      assert.match(k, /^[A-Za-z0-9._-]+$/, `secure store key ${k} has a character it refuses`);
      map.set(k, v);
    },
    async deleteItemAsync(k) {
      map.delete(k);
    },
  };
}

type Answer = { status: number; body?: unknown } | "offline";

/** A phone stand-in: the permission it has now, what the ask answers, the token it gives. */
function setup(opts: { permission?: PushPermission; answer?: PushPermission; token?: string | null; reply?: Answer; code?: boolean } = {}) {
  let permission: PushPermission = opts.permission ?? "undetermined";
  const calls = { request: 0, token: 0, channel: 0, settings: 0 };
  const native: PushNative = {
    async permission() {
      return permission;
    },
    async request() {
      calls.request++;
      permission = opts.answer ?? "granted";
      return permission;
    },
    async token() {
      calls.token++;
      return opts.token === undefined ? TOKEN : opts.token;
    },
    async setupChannel() {
      calls.channel++;
    },
    async openSettings() {
      calls.settings++;
    },
    onTap: () => () => undefined,
    firstTap: async () => null,
  };
  const sent: { url: string; method: string; body: unknown }[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    sent.push({ url, method: String(init.method), body: init.body ? JSON.parse(String(init.body)) : undefined });
    const reply = opts.reply ?? { status: 200, body: { data: { saved: true } } };
    if (reply === "offline") throw new TypeError("Network request failed");
    return new Response(JSON.stringify(reply.body ?? null), { status: reply.status, headers: { "content-type": "application/json" } });
  }) as typeof globalThis.fetch;
  const api = createApi({ baseUrl: "https://runout.test", fetch, getToken: async () => "signed-in-token" });
  const store = fakeStore();
  const codes = createSignupCodes(store);
  const flags = fakeStore();
  const push = createPush({ native, api, codes, flags });
  const ready = opts.code === false ? Promise.resolve() : codes.put({ eventId: EVENT, code: CODE, name: "Ann Lee" }).then(() => undefined);
  return { push, native, calls, sent, flags, codes, ready, setPermission: (p: PushPermission) => (permission = p) };
}

test("first sign-up asks, then posts the code and token to this event's push-token route", async () => {
  const s = setup();
  await s.ready;
  assert.equal(await s.push.afterRegister(EVENT), "saved");
  assert.equal(s.calls.request, 1);
  assert.equal(s.calls.channel, 1, "the Android channel exists before the ask");
  assert.deepEqual(s.sent, [{ url: `https://runout.test/api/v1/events/${EVENT}/signups/push-token`, method: "POST", body: { code: CODE, token: TOKEN } }]);
  assert.equal(s.flags.map.get(storeKey(ASKED_KEY)), "1");
});

test("the call carries no sign-in token: the code is the proof", async () => {
  const s = setup();
  await s.ready;
  let auth: string | null = "unset";
  const api = createApi({
    baseUrl: "https://runout.test",
    getToken: async () => "signed-in-token",
    fetch: (async (_url: string, init: RequestInit) => {
      auth = new Headers(init.headers).get("authorization");
      return new Response(JSON.stringify({ data: { saved: true } }), { status: 200 });
    }) as typeof fetch,
  });
  const push = createPush({ native: s.native, api, codes: s.codes, flags: fakeStore() });
  assert.equal(await push.afterRegister(EVENT), "saved");
  assert.equal(auth, null);
});

test("a second sign-up never asks again, even after a no", async () => {
  const s = setup({ answer: "denied" });
  await s.ready;
  assert.equal(await s.push.afterRegister(EVENT), "declined");
  await s.codes.put({ eventId: "def456", code: CODE, name: "Ann Lee" });
  assert.equal(await s.push.afterRegister("def456"), "denied-before");
  assert.equal(await s.push.afterRegister(EVENT), "denied-before");
  assert.equal(s.calls.request, 1);
  assert.equal(s.sent.length, 0);
});

test("a no that leaves the permission undetermined (dismissed) still counts as asked", async () => {
  const s = setup({ answer: "undetermined" });
  await s.ready;
  assert.equal(await s.push.afterRegister(EVENT), "declined");
  assert.equal(await s.push.bannerShown(), true);
  assert.equal(await s.push.afterRegister(EVENT), "denied-before");
  assert.equal(s.calls.request, 1);
});

test("a no shows the banner", async () => {
  const s = setup({ answer: "denied" });
  await s.ready;
  assert.equal(await s.push.bannerShown(), false, "no banner before the ask");
  await s.push.afterRegister(EVENT);
  assert.equal(await s.push.bannerShown(), true);
});

test("already granted: no ask, the token is saved for every sign-up", async () => {
  const s = setup({ permission: "granted" });
  await s.ready;
  assert.equal(await s.push.afterRegister(EVENT), "saved");
  await s.codes.put({ eventId: "def456", code: CODE, name: "Ann Lee" });
  assert.equal(await s.push.afterRegister("def456"), "saved");
  assert.equal(s.calls.request, 0);
  assert.deepEqual(
    s.sent.map((c) => c.url),
    [`https://runout.test/api/v1/events/${EVENT}/signups/push-token`, "https://runout.test/api/v1/events/def456/signups/push-token"],
  );
});

test("denied in Settings before the first sign-up: no ask, denied-before, banner shows", async () => {
  const s = setup({ permission: "denied" });
  await s.ready;
  assert.equal(await s.push.afterRegister(EVENT), "denied-before");
  assert.equal(s.calls.request, 0);
  assert.equal(await s.push.bannerShown(), true);
});

test("a sign-up with no code on this phone asks nothing and sends nothing", async () => {
  const s = setup({ code: false });
  assert.equal(await s.push.afterRegister(EVENT), "no-code");
  assert.equal(s.calls.request, 0);
  assert.equal(s.flags.map.size, 0, "the one ask is kept for a sign-up that can use it");
  assert.equal(s.sent.length, 0);
});

test("no token (simulator, no EAS project id) answers no-token and posts nothing", async () => {
  const s = setup({ token: null });
  await s.ready;
  assert.equal(await s.push.afterRegister(EVENT), "no-token");
  assert.equal(s.sent.length, 0);
});

test("a token read that throws also answers no-token", async () => {
  const s = setup();
  await s.ready;
  s.native.token = async () => {
    throw new Error("no device");
  };
  assert.equal(await s.push.afterRegister(EVENT), "no-token");
});

test("a server without the route (503 use-legacy, or 404 with no body) answers not-available", async () => {
  for (const reply of [{ status: 503, body: { error: { code: "use-legacy", message: "x" } } }, { status: 404 }] as Answer[]) {
    const s = setup({ reply });
    await s.ready;
    assert.equal(await s.push.afterRegister(EVENT), "not-available");
  }
});

test("the server's token switch off (503 use-legacy, PUSH_TOKENS_ENABLED unset): one call, not-available, no retry, nothing broken shown", async () => {
  // The exact answer packages/api's push-token route gives with the switch off.
  const off: Answer = {
    status: 503,
    body: { error: { code: "use-legacy", message: "Notifications aren't available here yet.", requestId: "req_0123456789abcdef", fields: [] } },
  };
  const s = setup({ reply: off });
  await s.ready;
  assert.equal(await s.push.afterRegister(EVENT), "not-available");
  assert.equal(s.sent.length, 1, "one POST, never retried");
  assert.equal(s.sent[0].method, "POST");
  assert.equal(await s.push.bannerShown(), false, "permission was granted: no 'You won't be called' banner");
  assert.deepEqual([...s.flags.map.keys()], [storeKey(ASKED_KEY)], "the phone keeps nothing but the asked flag");
  // A later sign-up asks nothing again and sends its one call; still no loop.
  await s.codes.put({ eventId: "def456", code: CODE.replace("0", "f"), name: "Ann Lee" });
  assert.equal(await s.push.afterRegister("def456"), "not-available");
  assert.equal(s.calls.request, 1);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(s.sent.length, 2);
  // Forgetting still goes through quietly.
  await s.push.forget(EVENT);
  assert.equal(s.sent.length, 3);
  assert.equal(s.sent[2].method, "DELETE");
});

test("no push on this build (web) answers not-available and asks nothing", async () => {
  const s = setup({ permission: "unavailable" });
  await s.ready;
  assert.equal(await s.push.afterRegister(EVENT), "not-available");
  assert.equal(s.calls.request, 0);
  assert.equal(await s.push.bannerShown(), false);
});

test("offline, a refused code and a native error answer failed without throwing", async () => {
  const offline = setup({ reply: "offline" });
  await offline.ready;
  assert.equal(await offline.push.afterRegister(EVENT), "failed");

  const unknown = setup({ reply: { status: 404, body: { error: { code: "not-found", message: "No such sign-up.", fields: [{ path: "code" }] } } } });
  await unknown.ready;
  assert.equal(await unknown.push.afterRegister(EVENT), "failed");

  const broken = setup();
  await broken.ready;
  broken.native.permission = async () => {
    throw new Error("module missing");
  };
  assert.equal(await broken.push.afterRegister(EVENT), "not-available");
  broken.native.permission = async () => "undetermined";
  broken.native.request = async () => {
    throw new Error("prompt failed");
  };
  assert.equal(await broken.push.afterRegister(EVENT), "declined");
});

test("two sign-ups at once ask only once", async () => {
  const s = setup();
  await s.ready;
  await s.codes.put({ eventId: "def456", code: CODE, name: "Ann Lee" });
  const out = await Promise.all([s.push.afterRegister(EVENT), s.push.afterRegister("def456")]);
  assert.deepEqual(out, ["saved", "saved"]);
  assert.equal(s.calls.request, 1);
});

test("turning notifications off in Settings shows the banner on the next check", async () => {
  const s = setup();
  await s.ready;
  assert.equal(await s.push.afterRegister(EVENT), "saved");
  assert.equal(await s.push.bannerShown(), false);
  s.setPermission("denied");
  assert.equal(await s.push.bannerShown(), true);
  s.setPermission("granted");
  assert.equal(await s.push.bannerShown(), false);
});

test("forget sends DELETE with the code, and never throws", async () => {
  const s = setup({ reply: { status: 200, body: { data: { deleted: true } } } });
  await s.ready;
  await s.push.forget(EVENT);
  assert.deepEqual(s.sent, [{ url: `https://runout.test/api/v1/events/${EVENT}/signups/push-token`, method: "DELETE", body: { code: CODE } }]);
  await s.push.forget("zzz999");
  assert.equal(s.sent.length, 1, "no code, no call");
  const off = setup({ reply: "offline" });
  await off.ready;
  await off.push.forget(EVENT);
});

test("nothing is logged: the code and token never reach the console", async () => {
  const seen: string[] = [];
  const keep = { log: console.log, warn: console.warn, error: console.error, info: console.info, debug: console.debug };
  for (const k of Object.keys(keep) as (keyof typeof keep)[]) console[k] = (...a: unknown[]) => void seen.push(a.map(String).join(" "));
  try {
    for (const reply of [undefined, "offline", { status: 500, body: { error: { code: "internal", message: "x" } } }] as (Answer | undefined)[]) {
      const s = setup({ reply });
      await s.ready;
      await s.push.afterRegister(EVENT);
      await s.push.forget(EVENT);
    }
  } finally {
    Object.assign(console, keep);
  }
  assert.ok(!seen.some((l) => l.includes(CODE) || l.includes(TOKEN)), seen.join("\n"));
});

test("bannerFor: asked before and not granted, or denied; never when push can't work", () => {
  const table: [PushPermission, boolean, boolean][] = [
    ["granted", false, false],
    ["granted", true, false],
    ["denied", false, true],
    ["denied", true, true],
    ["undetermined", false, false],
    ["undetermined", true, true],
    ["unavailable", false, false],
    ["unavailable", true, false],
  ];
  for (const [permission, asked, shown] of table) assert.equal(bannerFor(permission, asked), shown, `${permission}, asked ${asked}`);
});

test("the asked flag lives under a key the secure store accepts", () => {
  assert.equal(ASKED_KEY, "runout:push-asked");
  assert.match(storeKey(ASKED_KEY), /^[A-Za-z0-9._-]+$/);
});
