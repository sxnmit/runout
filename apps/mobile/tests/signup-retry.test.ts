// PH2 acceptance 5, against the real server: retrying a sign-up after a lost answer
// never makes a second entry. The phone's sender (lib/signup.ts) talks to the real
// /api/v1 handler (@runout/api/server) over PGlite built from the real migrations,
// with a fetch stand-in that can lose an answer after the server has acted.
// The plan asks for this on staging; staging can't be reached from the build machine,
// so this is the closest check here. Needs node --conditions=react-server (package.json).
import assert from "node:assert/strict";
import test from "node:test";
import type { PGlite } from "@electric-sql/pglite";
import { freshDatabase, pgliteStore } from "@runout/db/local";
import { handle, type Deps } from "@runout/api/server";
import { createApi } from "../lib/api.ts";
import type { KeyStore } from "../lib/session-store.ts";
import { createSignupCodes } from "../lib/signup-codes.ts";
import { createSignupSender, emptyForm, type SignupForm } from "../lib/signup.ts";

const KEY = "k".repeat(24);
const ID = "ph2retry1";

function memoryStore(): KeyStore {
  const values = new Map<string, string>();
  return {
    getItemAsync: async (k) => values.get(k) ?? null,
    setItemAsync: async (k, v) => void values.set(k, v),
    deleteItemAsync: async (k) => void values.delete(k),
  };
}

async function setup(cap: number | null) {
  const pg = await freshDatabase();
  await pg.exec("set role anon");
  const pub = { id: ID, name: "Thursday 9-Ball", date: "2026-12-24", entryFee: 30, status: "setup", updatedAt: 1 };
  await pg.query("select public.save_tournament($1, $2, $3, $4, 0)", [ID, KEY, JSON.stringify(pub), JSON.stringify({ ...pub, secret: "director only" })]);
  await pg.query("select public.set_signup($1, $2, $3, $4)", [ID, KEY, true, cap]);
  await pg.exec("reset role");
  const deps: Deps = { store: pgliteStore(pg), limits: { secret: "test-only limits secret, 32 chars or more" }, now: () => Date.now(), log: () => {} };
  return { pg, deps };
}

const entries = async (pg: PGlite) =>
  (await pg.query<{ status: string }>("select status from public.registrations where event_id = $1 and source = 'signup'", [ID])).rows;

/** A fetch into the real handler. `lose(n)` true: the server acts on request n, but its answer never reaches the phone. */
function wire(deps: Deps, lose: (n: number, method: string) => boolean) {
  let n = 0;
  const fetch = (async (url: string, init: RequestInit) => {
    n += 1;
    const headers = { ...(init.headers as Record<string, string>), "x-real-ip": "203.0.113.7" };
    const response = await handle(new Request(String(url), { method: init.method, headers, body: init.body as string | undefined }), deps);
    if (lose(n, String(init.method))) throw new TypeError("Network request failed");
    return response;
  }) as unknown as typeof globalThis.fetch;
  return createApi({ baseUrl: "https://runout-dev.vercel.app", fetch });
}

const ann: SignupForm = { ...emptyForm(), name: "Ann Lee", phone: "905-555-0101" };

test("a sign-up whose answer was lost, sent again with the same body, makes one entry", async () => {
  const { pg, deps } = await setup(16);
  const api = wire(deps, (n, method) => method === "POST" && n === 1);
  const result = await createSignupSender({ api, codes: createSignupCodes(memoryStore()), wait: async () => {} }).send(ID, ann);
  assert.equal(result.kind, "done");
  assert.equal(result.kind === "done" && result.reply.status, "listed", "the second try finds the first");
  assert.equal((await entries(pg)).length, 1);
  await pg.close();
});

test("two answers lost in a row on a full event still make one waiting-list entry", async () => {
  const { pg, deps } = await setup(1);
  await createSignupSender({ api: wire(deps, () => false), codes: createSignupCodes(memoryStore()), wait: async () => {} }).send(ID, {
    ...emptyForm(),
    name: "Bo Diaz",
    phone: "905-555-0199",
  });
  let posts = 0;
  const api = wire(deps, (_n, method) => method === "POST" && ++posts <= 2);
  const result = await createSignupSender({ api, codes: createSignupCodes(memoryStore()), wait: async () => {} }).send(ID, ann);
  assert.equal(result.kind, "done");
  const rows = await entries(pg);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((r) => r.status).sort(), ["confirmed", "waitlisted"]);
  await pg.close();
});

test("an answer that arrives saves the code the real server made", async () => {
  const { pg, deps } = await setup(16);
  const codes = createSignupCodes(memoryStore());
  const result = await createSignupSender({ api: wire(deps, () => false), codes, wait: async () => {} }).send(ID, ann);
  assert.equal(result.kind === "done" && result.reply.status, "confirmed");
  const saved = await codes.get(ID);
  assert.match(saved?.code ?? "", /^[0-9a-f]{32}$/);
  await pg.close();
});
