// DMS3 test-first (tests/dms3-contract.md), acceptance 7 and P: players' phone numbers,
// emails and Fargo IDs are personal data. The phone shows them only to the director, on the
// Sign-ups tab, holds them in memory only, and never logs, stores, shares or sends them on.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createSignupServer } from "../lib/director/signup-server.ts";
import { createSignupsController, signupsView } from "../lib/director/signups.ts";
import { consoleOutput, directorKey, lives } from "./dms1-fakes.ts";
import { fakeSignupServer, person, privateBits, type Person } from "./dms3-fakes.ts";

const ORIGIN = "https://runout-dev.vercel.app";

/** A fetch that records every request and answers from `reply`. */
function recordingFetch(reply: (url: string, init: RequestInit) => { status: number; body: unknown }) {
  const seen: { url: string; method: string; headers: Record<string, string>; body: string }[] = [];
  const fetchFn = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    const headers = Object.fromEntries(Object.entries((init.headers as Record<string, string>) ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    seen.push({ url, method: init.method ?? "GET", headers, body: typeof init.body === "string" ? init.body : "" });
    const r = reply(url, init);
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { seen, fetchFn };
}

test("P: the three sign-up calls put the key only in the Authorization header; addresses and bodies carry no key and no contact details", async () => {
  const key = directorKey();
  const ann: Person = person("Ann");
  const registration = { id: "5e300000-0000-4000-8000-000000000001", playerId: "5e310000-0000-4000-8000-000000000001", ...ann, status: "confirmed", at: 1_766_500_000_000, cancelledAt: null };
  const summary = { open: true, cap: 10, name: "Thursday Lives", date: "2026-12-24", entryFee: 20, started: false, confirmed: ["Ann"], waitlisted: 0 };
  const { seen, fetchFn } = recordingFetch((_url, init) =>
    init.method === "PUT" ? { status: 200, body: { data: summary } } : init.method === "PATCH" ? { status: 200, body: { data: null } } : { status: 200, body: { data: { open: true, cap: 10, registrations: [registration] } } },
  );
  const server = createSignupServer({ origin: ORIGIN, fetch: fetchFn });
  const list = await server.list({ id: "thu2412ab", key });
  assert.equal(list.status, "list");
  assert.equal((await server.settings({ id: "thu2412ab", key, open: true, cap: 10 })).status, "changed");
  assert.equal((await server.status({ id: "thu2412ab", key, registrationId: registration.id, status: "withdrawn" })).status, "changed");
  assert.deepEqual(
    seen.map((s) => [s.method, s.url]),
    [
      ["GET", `${ORIGIN}/api/v1/events/thu2412ab/signups`],
      ["PUT", `${ORIGIN}/api/v1/events/thu2412ab/signup-settings`],
      ["PATCH", `${ORIGIN}/api/v1/events/thu2412ab/signups/${registration.id}`],
    ],
  );
  assert.deepEqual(seen.map((s) => s.body), ["", JSON.stringify({ open: true, cap: 10 }), JSON.stringify({ status: "withdrawn" })]);
  for (const s of seen) {
    assert.equal(s.headers.authorization, `Bearer ${key}`);
    for (const secret of [key, ...privateBits([ann])]) {
      assert.equal(s.url.includes(secret), false, `${secret} in ${s.url}`);
      assert.equal(s.body.includes(secret), false, `${secret} in a body`);
    }
  }
});

test("P: a build with no server address sends nothing", async () => {
  const { seen, fetchFn } = recordingFetch(() => ({ status: 200, body: {} }));
  const server = createSignupServer({ origin: null, fetch: fetchFn });
  assert.deepEqual(await server.list({ id: "thu2412ab", key: directorKey() }), { status: "error" });
  assert.deepEqual(await server.settings({ id: "thu2412ab", key: directorKey(), open: true, cap: null }), { status: "error" });
  assert.deepEqual(await server.status({ id: "thu2412ab", key: directorKey(), registrationId: "5e300000-0000-4000-8000-000000000001", status: "confirmed" }), { status: "error" });
  assert.equal(seen.length, 0);
});

test("P: a whole Sign-ups session (reads, changes, offline, a lost reply, refusals, a wrong key) prints nothing private and no message holds it", async () => {
  const fake = fakeSignupServer();
  const key = directorKey();
  const t = lives("Thursday Lives");
  fake.seed(t.id, key, { open: true, cap: 2 });
  const ps = [person("Ann"), person("Bo"), person("Cy")];
  for (const p of ps) fake.signUp(t.id, p);
  const signups = createSignupsController({ id: t.id, key, server: fake.server });
  const messages: (string | null)[] = [];
  signups.subscribe((s) => messages.push(s.problem));
  const note = (r: { ok: true } | { ok: false; message: string }) => messages.push(r.ok ? null : r.message);
  const printed = await consoleOutput(async () => {
    await signups.refresh();
    const ids = fake.regs(t.id).map((r) => r.id);
    const list = signups.state().list;
    if (list) signupsView(t, list);
    note(await signups.move(ids[0], "withdrawn"));
    note(await signups.move("5e300000-0000-4000-8000-999999999999", "confirmed"));
    fake.state.mode = "down";
    await signups.refresh();
    note(await signups.toggle(true, null));
    fake.state.mode = "up";
    fake.state.loseNextReply = true;
    note(await signups.move(ids[0], "waitlisted"));
    note(await signups.setSpots(900));
    const wrong = createSignupsController({ id: t.id, key: directorKey(), server: fake.server });
    await wrong.refresh();
    messages.push(wrong.state().problem);
  });
  for (const secret of [key, ...privateBits(ps)]) {
    assert.equal(printed.includes(secret), false, `${secret} reached the console`);
    assert.equal(messages.join("\n").includes(secret), false, `${secret} in a message the director reads`);
  }
});

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
function files(dir: string): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []));
}
const rel = (f: string) => f.slice(here.length + 1);
const appFiles = () => ["app", "components", "lib"].flatMap((d) => files(join(here, d)));
/**
 * The files DMS3 owns, and DMS8's team sign-up files (tests/dms8-contract.md): the only ones that may
 * hold or show sign-up contact details. DMS8's check-in files sit under components/director/signups/
 * and lib/director/ but must not touch them (tests/dms8-privacy.test.ts checks).
 */
const isSignupsFile = (name: string) =>
  name === "app/director/[id]/signups.tsx" ||
  name.startsWith("components/director/signups/") ||
  ["lib/director/signups.ts", "lib/director/signup-server.ts", "lib/director/use-signups.ts"].includes(name) ||
  [
    "lib/director/team-signups.ts",
    "lib/director/use-team-signups.ts",
    "app/director/team/[id]/signups.tsx",
    "components/director/team/team-signups-context.tsx",
    "components/director/team/request-card.tsx",
  ].includes(name);

test("P: only the director's sign-up code reads the director's sign-up list from the server", () => {
  const users = appFiles().filter((f) => /signupsFromServer|registrationStatusOnServer|signupSettingsOnServer/.test(readFileSync(f, "utf8")));
  assert.deepEqual(users.map(rel), ["lib/director/signup-server.ts"]);
});

test("P: in the director area, contact details are only touched by the Sign-ups tab's files", () => {
  const found: string[] = [];
  for (const f of ["app/director", "components/director", "lib/director"].flatMap((d) => files(join(here, d)))) {
    const name = rel(f);
    if (isSignupsFile(name)) continue;
    const text = readFileSync(f, "utf8");
    if (/\.phone\b|\.email\b|\bfargoId\b|\bcontactLine\b/.test(text)) found.push(name);
  }
  assert.deepEqual(found, []);
});

test("P: the Sign-ups files store nothing on the phone, log nothing, report nothing to Sentry, and never share or copy a contact", () => {
  const owned = appFiles().filter((f) => isSignupsFile(rel(f)));
  assert.ok(owned.some((f) => rel(f) === "app/director/[id]/signups.tsx"));
  const found: string[] = [];
  for (const f of owned) {
    const text = readFileSync(f, "utf8");
    const name = rel(f);
    if (/\bsetItem(Async)?\(|\bCopyStore\b|deviceStore|expo-secure-store|expo-file-system|AsyncStorage|\blocalStorage\b|\.store\.save\(/.test(text)) found.push(`${name}: device storage`);
    if (/\bconsole\.\w+\(/.test(text)) found.push(`${name}: console`);
    if (/@sentry\/|addBreadcrumb|captureException|captureMessage/.test(text)) found.push(`${name}: Sentry`);
    if (/expo-sharing|expo-clipboard|\bClipboard\b|\bShare\.share\(|from "react-native"[^;]*\bShare\b/.test(text)) found.push(`${name}: share or clipboard`);
  }
  assert.deepEqual(found, []);
});
