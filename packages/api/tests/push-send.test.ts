// The Expo push sender (PH8), against a fake fetch: no real push is ever
// sent. Batches, the access token, the time limit, dead tokens, and that a
// bad answer is counted, never thrown.

import test from "node:test";
import assert from "node:assert/strict";
import { EXPO_SEND_URL, expoSender, pushOn, senderFromEnv, type PushMessage } from "../src/server/push-send.ts";

const msg = (i: number): PushMessage => ({
  to: `ExponentPushToken[token${String(i).padStart(6, "0")}]`,
  title: "Your match is on table 3",
  body: "Thursday 9-Ball: you play Ben.",
  data: { kind: "table", eventId: "abcdef12", matchId: "m1", table: 3 },
  channelId: "calls",
  sound: "default",
  priority: "high",
});

type Call = { url: string; init: RequestInit };

/** A fetch that records each call and answers with `answer(batch)`. */
function fakeFetch(answer: (batch: PushMessage[], call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const call = { url: String(url), init: init ?? {} };
    calls.push(call);
    return answer(JSON.parse(String(init?.body)) as PushMessage[], call);
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}

const ok = (batch: PushMessage[]) => Response.json({ data: batch.map(() => ({ status: "ok", id: "ticket" })) });

test("sends in batches of at most 100 to Expo's send address, as JSON", async () => {
  const { fetch, calls } = fakeFetch(ok);
  const result = await expoSender({ accessToken: null, fetch }).send(Array.from({ length: 250 }, (_, i) => msg(i)));
  assert.deepEqual(result, { sent: 250, failed: 0, deadTokens: [] });
  assert.deepEqual(
    calls.map((c) => (JSON.parse(String(c.init.body)) as unknown[]).length),
    [100, 100, 50],
  );
  for (const c of calls) {
    assert.equal(c.url, EXPO_SEND_URL);
    assert.equal(c.init.method, "POST");
    assert.equal((c.init.headers as Record<string, string>)["content-type"], "application/json");
  }
  const first = JSON.parse(String(calls[0].init.body)) as PushMessage[];
  assert.deepEqual(first[0], msg(0));
});

test("nothing to send: no request at all", async () => {
  const { fetch, calls } = fakeFetch(ok);
  assert.deepEqual(await expoSender({ accessToken: null, fetch }).send([]), { sent: 0, failed: 0, deadTokens: [] });
  assert.equal(calls.length, 0);
});

test("the access token goes as Bearer only when it is set", async () => {
  const withToken = fakeFetch(ok);
  await expoSender({ accessToken: "expo-test-token", fetch: withToken.fetch }).send([msg(1)]);
  assert.equal((withToken.calls[0].init.headers as Record<string, string>).authorization, "Bearer expo-test-token");
  for (const accessToken of [null, ""]) {
    const without = fakeFetch(ok);
    await expoSender({ accessToken, fetch: without.fetch }).send([msg(1)]);
    assert.equal("authorization" in (without.calls[0].init.headers as Record<string, string>), false);
  }
});

test("DeviceNotRegistered goes to deadTokens; every other error ticket counts as failed", async () => {
  const { fetch } = fakeFetch(() =>
    Response.json({
      data: [
        { status: "ok", id: "a" },
        { status: "error", message: "gone", details: { error: "DeviceNotRegistered" } },
        { status: "error", message: "too big", details: { error: "MessageTooBig" } },
        { status: "error" },
        null,
      ],
    }),
  );
  const batch = [msg(0), msg(1), msg(2), msg(3), msg(4)];
  assert.deepEqual(await expoSender({ accessToken: null, fetch }).send(batch), { sent: 1, failed: 3, deadTokens: [msg(1).to] });
});

test("a batch past the time limit counts as failed, the next batch still goes, and the abort is signalled", async () => {
  let n = 0;
  let aborted = false;
  const { fetch, calls } = fakeFetch(
    (batch, call) =>
      new Promise<Response>((resolve) => {
        if (n++ > 0) return resolve(ok(batch));
        // The first batch never answers (and ignores the abort); only the time limit ends it.
        call.init.signal?.addEventListener("abort", () => (aborted = true));
      }),
  );
  const started = Date.now();
  const result = await expoSender({ accessToken: null, fetch, timeoutMs: 50 }).send(Array.from({ length: 150 }, (_, i) => msg(i)));
  assert.deepEqual(result, { sent: 50, failed: 100, deadTokens: [] });
  assert.equal(calls.length, 2);
  assert.ok(aborted);
  assert.ok(Date.now() - started < 2_000);
});

test("the default time limit is 5 seconds", async () => {
  // Checked by the timer the sender sets, not by waiting 5 s.
  const seen: number[] = [];
  const realSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = ((fn: () => void, ms?: number) => {
    seen.push(ms ?? 0);
    return realSetTimeout(fn, 0);
  }) as typeof setTimeout;
  try {
    const { fetch } = fakeFetch(() => new Promise<Response>(() => {}));
    assert.deepEqual(await expoSender({ accessToken: null, fetch }).send([msg(0)]), { sent: 0, failed: 1, deadTokens: [] });
  } finally {
    globalThis.setTimeout = realSetTimeout;
  }
  assert.deepEqual(seen, [5_000]);
});

test("a 500, a non-JSON answer, a wrong shape, a short ticket list or a thrown fetch count as failed and never throw", async () => {
  const answers: (() => Response | Promise<Response>)[] = [
    () => new Response("oops", { status: 500 }),
    () => new Response("<html>not json</html>", { status: 200, headers: { "content-type": "text/html" } }),
    () => Response.json({ errors: [{ code: "PUSH_TOO_MANY_EXPERIENCE_IDS" }] }),
    () => Response.json({ data: [{ status: "ok" }] }),
    () => Response.json(null),
    () => Promise.reject(new TypeError("fetch failed")),
    () => {
      throw new Error("sync throw");
    },
  ];
  for (const answer of answers) {
    const { fetch } = fakeFetch(answer);
    assert.deepEqual(await expoSender({ accessToken: null, fetch }).send([msg(0), msg(1)]), { sent: 0, failed: 2, deadTokens: [] });
  }
});

test("push is on only when RUNOUT_PUSH is exactly 'on'; senderFromEnv is null otherwise", () => {
  for (const value of [undefined, "", "off", "ON", "true", "1", " on"]) {
    const env = { RUNOUT_PUSH: value, EXPO_ACCESS_TOKEN: "x" };
    assert.equal(pushOn(env), false, String(value));
    assert.equal(senderFromEnv(env), null, String(value));
  }
  assert.equal(pushOn({ RUNOUT_PUSH: "on" }), true);
  assert.ok(senderFromEnv({ RUNOUT_PUSH: "on", PUSH_TOKENS_ENABLED: "true" }));
});

test("senderFromEnv sends the access token from EXPO_ACCESS_TOKEN when set", async () => {
  const { fetch, calls } = fakeFetch(ok);
  const realFetch = globalThis.fetch;
  globalThis.fetch = fetch;
  try {
    await senderFromEnv({ RUNOUT_PUSH: "on", PUSH_TOKENS_ENABLED: "true", EXPO_ACCESS_TOKEN: "from-env" })!.send([msg(0)]);
    await senderFromEnv({ RUNOUT_PUSH: "on", PUSH_TOKENS_ENABLED: "true" })!.send([msg(0)]);
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.equal((calls[0].init.headers as Record<string, string>).authorization, "Bearer from-env");
  assert.equal("authorization" in (calls[1].init.headers as Record<string, string>), false);
});

test("with RUNOUT_PUSH on but PUSH_TOKENS_ENABLED not 'true', senderFromEnv sends nothing to Expo", async () => {
  const { fetch, calls } = fakeFetch(ok);
  const realFetch = globalThis.fetch;
  globalThis.fetch = fetch;
  try {
    for (const value of [undefined, "", "false", "on"]) {
      const sender = senderFromEnv({ RUNOUT_PUSH: "on", PUSH_TOKENS_ENABLED: value, EXPO_ACCESS_TOKEN: "x" });
      assert.ok(sender);
      assert.deepEqual(await sender.send([msg(0), msg(1)]), { sent: 0, failed: 0, deadTokens: [] });
    }
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.equal(calls.length, 0);
});
