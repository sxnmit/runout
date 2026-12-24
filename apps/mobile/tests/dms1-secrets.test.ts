// DMS1 test-first (tests/dms1-contract.md): the director key is a credential. It lives only in
// the secure store, goes only in the Authorization header, and never reaches a log, an
// address, a route, Sentry or plain device storage.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { addPlayer, type Tournament } from "@runout/domain/engine";
import { createEventController } from "../lib/director/event-core.ts";
import { openDirectorLink, removeFromDevice } from "../lib/director/events-here.ts";
import { createDirectorServer } from "../lib/director/server.ts";
import { createDirectorStore } from "../lib/director/store.ts";
import { createDirectorSync } from "../lib/director/sync.ts";
import { LINK_HOST } from "../lib/links.ts";
import { consoleOutput, directorKey, everything, fakeServer, lives, memCopyStore, memKeyStore, saveIds, seeded } from "./dms1-fakes.ts";

const ORIGIN = "https://runout-dev.vercel.app";

/** A fetch that records every request and answers from `reply`. */
function recordingFetch(reply: (url: string, init: RequestInit) => { status: number; body: unknown }) {
  const seen: { url: string; headers: Record<string, string>; body: string }[] = [];
  const fetchFn = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    const headers = Object.fromEntries(Object.entries((init.headers as Record<string, string>) ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    seen.push({ url, headers, body: typeof init.body === "string" ? init.body : "" });
    const r = reply(url, init);
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { seen, fetchFn };
}

test("credentials: save, load and rev put the key only in the Authorization header, never in the address", async () => {
  const key = directorKey();
  const t = lives("Thursday Lives", ["Ann"]);
  const { seen, fetchFn } = recordingFetch((url, init) =>
    url.endsWith("/rev") ? { status: 200, body: { data: { rev: 4 } } } : init.method === "PUT" ? { status: 200, body: { data: { rev: 5 } } } : { status: 200, body: { data: { event: t, rev: 4 } } },
  );
  const server = createDirectorServer({ origin: ORIGIN, fetch: fetchFn });
  assert.deepEqual(await server.save({ id: t.id, key, event: t, baseRev: 4, saveId: "00000000-0000-4000-8000-000000000001" }), { status: "saved", rev: 5 });
  assert.equal((await server.load({ id: t.id, key })).status, "loaded");
  assert.deepEqual(await server.rev(t.id), { status: "rev", rev: 4 });
  assert.deepEqual(
    seen.map((s) => s.url),
    [`${ORIGIN}/api/v1/events/${t.id}`, `${ORIGIN}/api/v1/events/${t.id}`, `${ORIGIN}/api/v1/events/${t.id}/rev`],
  );
  for (const s of seen) {
    assert.equal(s.url.includes(key), false, s.url);
    assert.equal(s.body.includes(key), false, "the key is not in a body either");
  }
  assert.equal(seen[0].headers.authorization, `Bearer ${key}`);
  assert.equal(seen[0].headers["idempotency-key"], "00000000-0000-4000-8000-000000000001");
  assert.equal(seen[1].headers.authorization, `Bearer ${key}`);
  assert.equal(seen[2].headers.authorization, undefined, "the revision read sends no key");
});

test("credentials: a build with no server address sends nothing", async () => {
  const { seen, fetchFn } = recordingFetch(() => ({ status: 200, body: {} }));
  const server = createDirectorServer({ origin: null, fetch: fetchFn });
  assert.deepEqual(await server.save({ id: "abc123", key: directorKey(), event: { id: "abc123" }, baseRev: 0, saveId: "00000000-0000-4000-8000-000000000002" }), { status: "error" });
  assert.deepEqual(await server.rev("abc123"), { status: "error" });
  assert.equal(seen.length, 0);
});

test("credentials: a whole director session prints nothing with the key in it and stores it only in the secure store", async () => {
  const fake = fakeServer();
  const copies = memCopyStore();
  const keys = memKeyStore();
  const store = createDirectorStore({ copies, keys });
  const newSaveId = saveIds();
  const sync = createDirectorSync({ store, server: fake.server, newSaveId });
  const key = directorKey();
  const t = lives("Thursday Lives", ["Ann"]);
  fake.seed(t, key, 1);
  const printed = await consoleOutput(async () => {
    await openDirectorLink({ store, server: fake.server }, `https://${LINK_HOST}/t/${t.id}#k=${key}`);
    await openDirectorLink({ store, server: fake.server }, `https://${LINK_HOST}/t/${t.id}#k=${directorKey()}`);
    const event = createEventController<Tournament>({ id: t.id, store, sync, newSaveId });
    await event.open();
    fake.state.mode = "down";
    await event.apply((x) => addPlayer(x, { name: "Bo", rating: 500 }, seeded(2)));
    fake.state.mode = "up";
    fake.state.loseNextReplies = 1;
    await sync.flushAll();
    await sync.flushAll();
    fake.state.refuseNext = { code: "invalid", message: "This app sent a save the server can't read. Nothing was saved." };
    await event.apply((x) => addPlayer(x, { name: "Cy", rating: 500 }, seeded(3)));
    await event.undo();
    await sync.check(t.id);
    await removeFromDevice({ store }, t.id);
  });
  assert.equal(printed.includes(key), false, "the key reached the console");
  assert.equal(everything(copies).includes(key), false, "the key reached plain device storage");
});

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []));
}
const directorFiles = () => [...files(join(here, "lib", "director")), ...files(join(here, "components", "director")), ...files(join(here, "app", "director"))];

test("credentials: director code logs nothing, reports nothing to Sentry, and keeps no key in plain storage or a route", () => {
  const found: string[] = [];
  for (const file of directorFiles()) {
    const text = readFileSync(file, "utf8");
    const name = file.slice(here.length + 1);
    if (/\bconsole\.\w+\(/.test(text)) found.push(`${name}: console`);
    if (/@sentry\/|addBreadcrumb|captureException|captureMessage/.test(text)) found.push(`${name}: Sentry`);
    if (/\blocalStorage\b|AsyncStorage/.test(text) && !name.endsWith("device.ts")) found.push(`${name}: plain storage outside lib/director/device.ts`);
    if (/[?#&]k=|[?&]key=|params\.key|searchParams.*\bk\b/.test(text)) found.push(`${name}: key in an address or route`);
  }
  assert.deepEqual(found, []);
});

test("credentials: only lib/director/device.ts reaches the secure store, and it uses expo-secure-store for the key", () => {
  const users = directorFiles().filter((f) => /expo-secure-store|deviceStore\(/.test(readFileSync(f, "utf8")));
  assert.deepEqual(users.map((f) => f.slice(here.length + 1)), ["lib/director/device.ts"]);
});
