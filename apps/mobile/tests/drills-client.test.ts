// PL12: every call the drills screens make goes to a real /api/v1/practice route (checked
// against the contract's own route table), with the right method, body and sign-in.
import assert from "node:assert/strict";
import test from "node:test";
import { practiceRoute, type PracticeRouteName } from "@runout/api/contract";
import { createApi } from "../lib/api.ts";
import { practiceClient } from "../components/drills/client.ts";

const BASE = "https://runout-dev.vercel.app";
const DRILL = "custom:0b7d8f5e-2c1a-4f3e-9d6b-1a2b3c4d5e6f";
const SESSION = "5f0c1d2e-3a4b-4c5d-8e9f-a0b1c2d3e4f5";
const TOKEN = "abcdefghijklmnopqrstuvwxyz012345";

type Seen = { method: string; path: string; url: string; body: unknown; auth: string | undefined };

function client(token: string | null, answer: (s: Seen) => Response = () => json(200, { data: null })) {
  const seen: Seen[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    const u = new URL(String(url));
    const s = {
      method: String(init.method),
      // The raw path, as the server reads it (practice-handle decodes the item itself).
      path: u.pathname,
      url: String(url),
      body: init.body === undefined ? undefined : JSON.parse(String(init.body)),
      auth: (init.headers as Record<string, string>).authorization,
    };
    seen.push(s);
    return answer(s);
  }) as unknown as typeof globalThis.fetch;
  return { practice: practiceClient(createApi({ baseUrl: BASE, fetch, getToken: async () => token })), seen };
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const drillBody = { name: "Ladder", setup: "Balls in a line", goal: "", skill: "potting", level: "starter", scoreKind: "count", outOf: 10 };
const sessionBody = { practisedOn: "2026-12-22", notes: "", scores: [{ drillId: "builtin:straight-in-ladder", value: 7 }] };

async function everyCall(p: ReturnType<typeof practiceClient>) {
  await p.library();
  await p.createDrill(drillBody);
  await p.editDrill(DRILL, drillBody);
  await p.deleteDrill(DRILL);
  await p.share(DRILL, true);
  await p.share(DRILL, true, true);
  await p.share(DRILL, false);
  await p.shared(TOKEN);
  await p.copyShared(TOKEN);
  await p.sessions();
  await p.session(SESSION);
  await p.createSession(sessionBody);
  await p.editSession(SESSION, sessionBody);
  await p.deleteSession(SESSION);
  await p.progress();
  await p.exportAll();
  await p.forgetAll();
}

test("every drills call hits a practice route of the contract, and together they cover all fifteen", async () => {
  const { practice, seen } = client("token-1");
  await everyCall(practice);
  const names = new Set<PracticeRouteName>();
  for (const s of seen) {
    assert.ok(s.url.startsWith(`${BASE}/api/v1/practice`), s.url);
    const found = practiceRoute(s.method, s.path);
    assert.ok(found, `${s.method} ${s.path} is not a practice route`);
    names.add(found.name);
  }
  assert.equal(names.size, 15);
});

test("library ids keep their colon encoded in the path, and the route reads the id back", async () => {
  const { practice, seen } = client("t");
  await practice.editDrill(DRILL, drillBody);
  assert.ok(seen[0].url.endsWith(`/api/v1/practice/drills/${encodeURIComponent(DRILL)}`));
  assert.equal(decodeURIComponent(practiceRoute("PUT", seen[0].path)?.item ?? ""), DRILL);
});

test("signed-in routes send the token; the shared page never does", async () => {
  const { practice, seen } = client("token-1");
  await everyCall(practice);
  for (const s of seen) {
    const isShared = s.method === "GET" && s.path.startsWith("/api/v1/practice/shared/");
    assert.equal(s.auth, isShared ? undefined : "Bearer token-1", `${s.method} ${s.path}`);
  }
});

test("signed out, nothing but the shared page is sent", async () => {
  const { practice, seen } = client(null, () => json(200, { data: { name: "x" } }));
  const lib = await practice.library();
  assert.equal(lib.ok, false);
  assert.equal(!lib.ok && lib.code, "not-signed-in");
  await everyCall(practice);
  assert.deepEqual(
    seen.map((s) => `${s.method} ${s.path}`),
    [`GET /api/v1/practice/shared/${TOKEN}`],
  );
});

test("share sends newLink only to replace the link", async () => {
  const { practice, seen } = client("t");
  await practice.share(DRILL, true);
  await practice.share(DRILL, true, true);
  await practice.share(DRILL, false);
  assert.deepEqual(
    seen.map((s) => s.body),
    [{ shared: true }, { shared: true, newLink: true }, { shared: false }],
  );
});

test("export reads GET /practice/export and delete-all is DELETE /practice with no body", async () => {
  const reply = { exportedAt: "2026-12-23T01:00:00.000Z", drills: [], sessions: [] };
  const { practice, seen } = client("t", (s) => json(200, { data: s.method === "GET" ? reply : { drills: 2, sessions: 5 } }));
  const exported = await practice.exportAll();
  assert.deepEqual(exported, { ok: true, data: reply, status: 200 });
  const forgot = await practice.forgetAll();
  assert.deepEqual(forgot, { ok: true, data: { drills: 2, sessions: 5 }, status: 200 });
  assert.deepEqual(
    seen.map((s) => [s.method, s.path, s.body]),
    [
      ["GET", "/api/v1/practice/export", undefined],
      ["DELETE", "/api/v1/practice", undefined],
    ],
  );
  assert.equal(practiceRoute("DELETE", seen[1].path)?.name, "DELETE /api/v1/practice");
});

test("a server refusal reaches the screen with its field and words", async () => {
  const { practice } = client("t", () => json(400, { error: { code: "invalid", message: "Give the drill a name.", fields: [{ path: "name" }] } }));
  const r = await practice.createDrill(drillBody);
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.field, "name");
  assert.equal(!r.ok && r.message, "Give the drill a name.");
});
