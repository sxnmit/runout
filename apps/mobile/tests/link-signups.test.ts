// PL5 Link my sign-ups to my account (lib/link-signups.ts): the offer reads the phone and sends
// nothing; only link() sends a code, through POST /api/v1/account/players, once per sign-up,
// and the offer is never made twice for the same sign-up and account.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { LinkPlayerBody } from "@runout/api/account-contract";
import { createApi, type ApiCall } from "../lib/api.ts";
import { createLinkSignups, linkSummary, type LinkDeps } from "../lib/link-signups.ts";
import type { KeyStore } from "../lib/session-store.ts";
import { createSignupCodes } from "../lib/signup-codes.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const ANN = "11111111-1111-4111-8111-111111111111";
const BEN = "22222222-2222-4222-8222-222222222222";
const code = (n: number) => n.toString(16).padStart(32, "0");

function fakeStore(): KeyStore {
  const map = new Map<string, string>();
  return {
    async getItemAsync(k) {
      assert.match(k, /^[A-Za-z0-9._-]+$/, `secure store key ${k} has a character it refuses`);
      return map.get(k) ?? null;
    },
    async setItemAsync(k, v) {
      assert.match(k, /^[A-Za-z0-9._-]+$/, `secure store key ${k} has a character it refuses`);
      assert.ok(Buffer.byteLength(v) <= 2048, `value for ${k} is over the store's 2 KB guidance`);
      map.set(k, v);
    },
    async deleteItemAsync(k) {
      map.delete(k);
    },
  };
}

type Sent = { path: string; body: { eventId: string; code: string }; auth: string | undefined };
type Answer = (body: Sent["body"]) => ApiCall<unknown> | Promise<ApiCall<unknown>>;

const linked = (eventId: string, already = false): ApiCall<unknown> => ({ ok: true, status: 200, data: { playerId: `p-${eventId}`, name: "Ann", already } });
const failed = (code: string, field: string | null, message = "No."): ApiCall<unknown> => ({ ok: false, code, field, message, status: 400 }) as ApiCall<unknown>;

async function setup(answer: Answer = (b) => linked(b.eventId), events = ["evt001", "evt002", "evt003"]) {
  const store = fakeStore();
  const codes = createSignupCodes(store);
  for (const [i, eventId] of events.entries()) await codes.put({ eventId, code: code(i + 1), name: "Ann Lee", at: `2026-12-2${i}T20:00:00.000Z` });
  const sent: Sent[] = [];
  const api: LinkDeps["api"] = {
    post: (async (path: string, body: unknown, opts?: { auth?: string }) => {
      sent.push({ path, body: body as Sent["body"], auth: opts?.auth });
      return answer(body as Sent["body"]);
    }) as LinkDeps["api"]["post"],
  };
  return { store, codes, sent, flow: createLinkSignups({ codes, store, api }) };
}

const idsOf = (xs: { eventId: string }[]) => xs.map((x) => x.eventId).sort();

test("the offer lists every saved sign-up and sends nothing", async () => {
  const { flow, sent } = await setup();
  const offer = await flow.offer(ANN);
  assert.deepEqual(idsOf(offer.ask), ["evt001", "evt002", "evt003"]);
  assert.deepEqual(idsOf(offer.unlinked), ["evt001", "evt002", "evt003"]);
  assert.equal(offer.linked, 0);
  await flow.offer(ANN);
  assert.equal(sent.length, 0, "reading the offer must never send a code");
});

test("Not now is remembered: no second offer, but the sign-ups stay linkable by hand, and nothing is sent", async () => {
  const { flow, sent } = await setup();
  await flow.decline(ANN, ["evt001", "evt002", "evt003"]);
  const offer = await flow.offer(ANN);
  assert.deepEqual(offer.ask, []);
  assert.deepEqual(idsOf(offer.unlinked), ["evt001", "evt002", "evt003"]);
  assert.equal(sent.length, 0);
});

test("a sign-up made after Not now gets its own offer", async () => {
  const { flow, codes } = await setup();
  await flow.decline(ANN, ["evt001", "evt002", "evt003"]);
  await codes.put({ eventId: "evt004", code: code(4), name: "Ann Lee" });
  assert.deepEqual(idsOf((await flow.offer(ANN)).ask), ["evt004"]);
});

test("Link sends each chosen code once, signed in, in the contract's shape, and they leave the offer", async () => {
  const { flow, sent } = await setup();
  const result = await flow.link(ANN, ["evt001", "evt003"]);
  assert.deepEqual(result, { linked: 2, gone: 0, taken: 0, left: 0, stopped: null });
  assert.deepEqual(
    sent.map((s) => s.body.eventId),
    ["evt001", "evt003"],
  );
  for (const s of sent) {
    assert.equal(s.path, "/account/players");
    assert.equal(s.auth, "required", "a code is never sent without a sign-in");
    assert.deepEqual(LinkPlayerBody.parse(s.body), s.body, "the body is exactly what the server's schema takes");
  }
  assert.equal(sent[0]!.body.code, code(1));
  const offer = await flow.offer(ANN);
  assert.deepEqual(idsOf(offer.ask), ["evt002"]);
  assert.deepEqual(idsOf(offer.unlinked), ["evt002"]);
  assert.equal(offer.linked, 2);
});

test("linking one turned down earlier takes it off the turned-down list", async () => {
  const { flow } = await setup();
  await flow.decline(ANN, ["evt001"]);
  await flow.link(ANN, ["evt001"]);
  const offer = await flow.offer(ANN);
  assert.ok(!offer.unlinked.some((s) => s.eventId === "evt001"));
});

test("already linked to this account counts as linked", async () => {
  const { flow } = await setup((b) => linked(b.eventId, true));
  assert.equal((await flow.link(ANN, ["evt001"])).linked, 1);
  assert.equal((await flow.offer(ANN)).linked, 1);
});

test("a sign-up that no longer matches, or that another account has, is not offered again", async () => {
  const { flow, sent } = await setup((b) =>
    b.eventId === "evt001" ? failed("not-found", "code") : b.eventId === "evt002" ? failed("refused", "code") : linked(b.eventId),
  );
  const result = await flow.link(ANN, ["evt001", "evt002", "evt003"]);
  assert.deepEqual(result, { linked: 1, gone: 1, taken: 1, left: 0, stopped: null });
  const offer = await flow.offer(ANN);
  assert.equal(offer.ask.length, 0);
  assert.equal(offer.unlinked.length, 0);
  const byHand: string[] = offer.unlinked.map((s) => s.eventId);
  await flow.link(ANN, byHand);
  assert.equal(sent.length, 3, "nothing more is sent for them");
});

for (const [why, answer] of [
  ["offline", failed("offline", null, "Couldn't reach Runout.")],
  ["rate limited", failed("rate-limited", null, "Too many tries.")],
  ["no account yet", failed("not-found", "account", "Make your account first.")],
  ["not switched on here", failed("use-legacy", null, "This isn't available yet.")],
  ["signed out", failed("not-signed-in", null, "Sign in to do this.")],
] as const) {
  test(`${why}: the run stops at once and the rest stay to offer again`, async () => {
    const { flow, sent } = await setup(() => answer);
    const result = await flow.link(ANN, ["evt001", "evt002", "evt003"]);
    assert.equal(sent.length, 1, "no more codes after an answer that isn't about the sign-up");
    assert.equal(result.linked, 0);
    assert.equal(result.left, 3);
    assert.deepEqual(result.stopped, { code: answer.ok ? "" : answer.code, message: answer.ok ? "" : answer.message });
    assert.deepEqual(idsOf((await flow.offer(ANN)).ask), ["evt001", "evt002", "evt003"]);
  });
}

test("a sign-up cancelled after the offer was shown is never sent", async () => {
  const { flow, codes, sent } = await setup();
  const offer = await flow.offer(ANN);
  await codes.remove("evt002");
  await flow.link(
    ANN,
    offer.ask.map((s) => s.eventId),
  );
  assert.deepEqual(sent.map((s) => s.body.eventId).sort(), ["evt001", "evt003"]);
});

test("a double tap on Link sends each code once", async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const { flow, sent } = await setup(async (b) => {
    await gate;
    return linked(b.eventId);
  });
  const one = flow.link(ANN, ["evt001", "evt002"]);
  const two = flow.link(ANN, ["evt001", "evt002"]);
  release();
  const [a, b] = await Promise.all([one, two]);
  assert.deepEqual(a, b);
  assert.equal(sent.length, 2);
});

test("each account has its own offer on a shared phone", async () => {
  const { flow } = await setup();
  await flow.link(ANN, ["evt001"]);
  await flow.decline(ANN, ["evt002", "evt003"]);
  assert.deepEqual((await flow.offer(ANN)).ask, []);
  assert.deepEqual(idsOf((await flow.offer(BEN)).ask), ["evt001", "evt002", "evt003"]);
});

test("a broken saved record only brings the offer back; it sends nothing", async () => {
  const { flow, store, sent } = await setup();
  await flow.decline(ANN, ["evt001"]);
  await store.setItemAsync("runout_link-signups_11111111-1111-4111-8111-111111111111.0", "{not json");
  assert.equal((await flow.offer(ANN)).ask.length, 3);
  assert.equal(sent.length, 0);
});

test("many sign-ups fit: the record is kept in parts under the store's size guidance", async () => {
  const events = Array.from({ length: 120 }, (_, i) => `evt${String(i).padStart(4, "0")}`);
  const { flow } = await setup(undefined, events);
  await flow.decline(ANN, events);
  assert.deepEqual((await flow.offer(ANN)).ask, []);
});

test("through the real api client: POST /api/v1/account/players with the bearer token, and nothing without a sign-in", async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ data: { playerId: "p1", name: "Ann", already: false } }), { status: 200 });
  }) as unknown as typeof globalThis.fetch;
  let token: string | null = "tok";
  const api = createApi({ baseUrl: "https://runout-dev.vercel.app", fetch, getToken: async () => token });
  const store = fakeStore();
  const codes = createSignupCodes(store);
  await codes.put({ eventId: "evt001", code: code(1), name: "Ann Lee" });
  const flow = createLinkSignups({ codes, store, api });

  assert.equal((await flow.link(ANN, ["evt001"])).linked, 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.url, "https://runout-dev.vercel.app/api/v1/account/players");
  assert.equal(calls[0]!.init.method, "POST");
  assert.equal((calls[0]!.init.headers as Record<string, string>).authorization, "Bearer tok");
  assert.deepEqual(JSON.parse(String(calls[0]!.init.body)), { eventId: "evt001", code: code(1) });

  token = null;
  await codes.put({ eventId: "evt002", code: code(2), name: "Ann Lee" });
  const result = await flow.link(ANN, ["evt002"]);
  assert.equal(result.stopped?.code, "not-signed-in");
  assert.equal(calls.length, 1, "signed out, the code never leaves the phone");
});

test("the words after a run", () => {
  assert.equal(linkSummary({ linked: 1, gone: 0, taken: 0, left: 0, stopped: null }), "Linked 1 sign-up to your account.");
  assert.equal(
    linkSummary({ linked: 2, gone: 1, taken: 1, left: 0, stopped: null }),
    "Linked 2 sign-ups to your account. 1 is already linked to another account. Ask the event's director if that's you. 1 no longer matches a sign-up, so it was skipped.",
  );
  assert.equal(
    linkSummary({ linked: 0, gone: 0, taken: 0, left: 3, stopped: { code: "offline", message: "Couldn't reach Runout." } }),
    "Couldn't reach Runout. 3 are still to link. Try again later.",
  );
  assert.equal(linkSummary({ linked: 0, gone: 0, taken: 0, left: 0, stopped: null }), "Nothing to link.");
});

test("only the card's Link button calls link(): no screen or hook sends a code on its own", () => {
  const hook = readFileSync(join(root, "lib/use-link-signups.ts"), "utf8");
  const card = readFileSync(join(root, "components/signups/link-offer.tsx"), "utf8");
  // In the hook, link() is only defined and returned, never called inside an effect.
  assert.equal((hook.match(/flow\.link\(/g) ?? []).length, 1);
  assert.ok(!/useFocusEffect\([\s\S]*?link\(/.test(hook.split("const link = ")[0]!), "no link() before the tap handler");
  // In the card, every link() call is inside an onPress.
  const calls = card.match(/[^\n]*\blink\(/g) ?? [];
  assert.ok(calls.length >= 1);
  for (const line of calls) assert.match(line, /onPress=\{\(\) => void link\(/, `link() outside a tap: ${line.trim()}`);
});
