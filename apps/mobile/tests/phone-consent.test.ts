// Audit (privacy compliance): when the terms or the privacy notice change, the phone lets the person
// read them in the app and agree there, on the web's route and records, with the server's version
// checks. Pinned here:
//   - which documents changed comes only from the server (needsConsent and each record's `current`);
//   - the agree tap sends exactly what the web account page sends (the shared accountClient, run with
//     the same fetch stand-in), in the same order, and nothing more;
//   - a failure on the first call sends nothing else; a failure on the second says only part saved;
//   - the server's reply decides whether the card goes;
//   - privacy: the calls carry only { granted: true } and the person's own sign-in, never their
//     email, name, id or anyone else's, and the card shows only for the person's own account;
//   - the real screen: no "go to the web" step is left, the card shows only on needsConsent, its
//     agree button goes through agreeToChanges once on a fast double tap, and its read links open
//     the terms and privacy pages in the app.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { ConsentBody, type AccountReply } from "@runout/api/account-contract";
import { accountClient } from "@runout/api/account-client";
import { CURRENT_VERSIONS } from "@runout/domain/accounts";
import { createApi } from "../lib/api.ts";
import { afterEdit, AGREED, agreeToChanges, changedDocuments, changedHeading, reloadsAfter, type AccountState } from "../lib/account.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const BASE = "https://runout-dev.vercel.app";
const TOKEN = "eyJhbGciOiJIUzI1NiJ9.ann-own-token.sig";
const ANN = "11111111-1111-4111-8111-111111111111";
const BOB = "22222222-2222-4222-8222-222222222222";
const EMAIL = "ann@example.com";

type Kind = "terms" | "privacy" | "marketing";
const rec = (kind: Kind, granted: boolean, current = true) => ({
  kind,
  version: current ? CURRENT_VERSIONS[kind] : "2026-01-01-old",
  granted,
  at: "2026-12-18T15:00:00.000Z",
  current,
});

const account = (a: Partial<AccountReply> = {}): AccountReply => ({
  userId: ANN,
  displayName: "Ann Lee",
  createdAt: "2026-12-18T15:00:00.000Z",
  updatedAt: "2026-12-18T15:00:00.000Z",
  roles: ["player"],
  players: [{ playerId: "p1", name: "Ann L.", linkedAt: "2026-12-19T01:00:00.000Z" }],
  consents: [rec("terms", true), rec("privacy", true), rec("marketing", false)],
  needsConsent: false,
  ...a,
});
const stalePrivacy = () => account({ consents: [rec("terms", true), rec("privacy", true, false)], needsConsent: true });
const staleBoth = () => account({ consents: [rec("terms", true, false), rec("privacy", true, false)], needsConsent: true });

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const apiError = (status: number, code: string, message: string) => json(status, { error: { code, message, requestId: "req-1" } });

type Seen = { method: string; path: string; body: unknown; authorization: string | null; url: string };

/** A Runout server stand-in that records every request. Throwing in `answer` means no answer reached the phone. */
function server(answer: (s: Seen) => Response, token: string | null = TOKEN) {
  const seen: Seen[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    const s: Seen = {
      url,
      method: init.method ?? "GET",
      path: new URL(url, BASE).pathname,
      body: typeof init.body === "string" ? JSON.parse(init.body) : undefined,
      authorization: new Headers(init.headers).get("authorization"),
    };
    seen.push(s);
    return answer(s);
  }) as unknown as typeof globalThis.fetch;
  return { seen, fetch, api: createApi({ baseUrl: BASE, fetch, getToken: async () => token, timeoutMs: 50 }) };
}

/** The server agreeing: each PUT answers the account with that kind made current. */
function agreeing(start: AccountReply, opts: { stillAsks?: boolean } = {}) {
  let now = start;
  return (s: Seen) => {
    const kind = s.path.split("/").pop() as Kind;
    const consents = now.consents.filter((c) => c.kind !== kind).concat([{ ...rec(kind, true), at: "2026-12-26T12:00:00.000Z" }]);
    const needs = opts.stillAsks ? true : !["terms", "privacy"].every((k) => consents.some((c) => c.kind === k && c.granted && c.current));
    now = { ...now, consents, needsConsent: needs };
    return json(200, { data: { account: now } });
  };
}

// ---- which documents changed: the server's word only ----------------------------------------

test("changed: nothing when the server doesn't ask, even if a record looks old", () => {
  assert.deepEqual(changedDocuments(account()), []);
  assert.deepEqual(changedDocuments(account({ consents: [rec("terms", true, false), rec("privacy", true)], needsConsent: false })), []);
});

test("changed: names the one that changed, or both, in the web's order", () => {
  assert.deepEqual(changedDocuments(stalePrivacy()), ["privacy"]);
  assert.equal(changedHeading(stalePrivacy()), "The privacy notice changed");
  assert.deepEqual(changedDocuments(account({ consents: [rec("terms", true, false), rec("privacy", true)], needsConsent: true })), ["terms"]);
  assert.equal(changedHeading(account({ consents: [rec("terms", true, false), rec("privacy", true)], needsConsent: true })), "The terms of use changed");
  assert.deepEqual(changedDocuments(staleBoth()), ["terms", "privacy"]);
  assert.equal(changedHeading(staleBoth()), "The terms and privacy notice changed");
});

test("changed: a missing or withdrawn record counts as changed; needsConsent with nothing stale asks for both", () => {
  assert.deepEqual(changedDocuments(account({ consents: [rec("terms", true)], needsConsent: true })), ["privacy"]);
  assert.deepEqual(changedDocuments(account({ consents: [rec("terms", false), rec("privacy", true)], needsConsent: true })), ["terms"]);
  assert.deepEqual(changedDocuments(account({ needsConsent: true })), ["terms", "privacy"]);
});

// ---- the agree tap: the web's route, records and order --------------------------------------

test("agree: sends exactly what the web account page sends, in the same order (the shared accountClient as the yardstick)", async () => {
  const phone = server(agreeing(stalePrivacy()));
  const r = await agreeToChanges(phone.api);
  assert.equal(r.ok, true);

  // The web's Profile banner: setConsent("terms", true), then setConsent("privacy", true) only if that worked.
  const web = server(agreeing(stalePrivacy()));
  const client = accountClient(TOKEN, { origin: BASE, fetch: web.fetch });
  const a = await client.setConsent("terms", true);
  if (a.ok) await client.setConsent("privacy", true);

  const shape = (s: Seen) => ({ method: s.method, path: s.path, body: s.body, authorization: s.authorization });
  assert.deepEqual(phone.seen.map(shape), web.seen.map(shape));
  assert.deepEqual(phone.seen.map(shape), [
    { method: "PUT", path: "/api/v1/account/consents/terms", body: { granted: true }, authorization: `Bearer ${TOKEN}` },
    { method: "PUT", path: "/api/v1/account/consents/privacy", body: { granted: true }, authorization: `Bearer ${TOKEN}` },
  ]);
  for (const s of phone.seen) assert.equal(ConsentBody.safeParse(s.body).success, true, "the server's own body rule takes it");
});

test("agree: the web page still sends terms then privacy (if the web changes, change the phone with it)", () => {
  const web = readFileSync(join(root, "../events/components/account.tsx"), "utf8");
  assert.match(web, /const a = await client\.setConsent\("terms", true\); return a\.ok \? client\.setConsent\("privacy", true\) : a;/);
  assert.match(web, /\{account\.needsConsent && \(/);
});

test("agree: the phone never sends a version; the server records its own current one", async () => {
  const phone = server(agreeing(staleBoth()));
  const r = await agreeToChanges(phone.api);
  assert.equal(r.ok, true);
  for (const s of phone.seen) assert.deepEqual(Object.keys(s.body as object), ["granted"]);
  if (r.ok) {
    assert.equal(r.account.needsConsent, false);
    assert.equal(r.account.consents.find((c) => c.kind === "privacy")?.version, CURRENT_VERSIONS.privacy);
    assert.equal(r.message, AGREED);
  }
});

test("agree: the server's reply decides; if it still asks, the card stays and says so", async () => {
  const phone = server(agreeing(staleBoth(), { stillAsks: true }));
  const r = await agreeToChanges(phone.api);
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.account.needsConsent, true);
    assert.match(r.message, /still needs your agreement to the newest version/);
    assert.notEqual(r.message, AGREED);
  }
});

test("agree: a refused or unanswered first call sends nothing else and says nothing changed", async () => {
  for (const answer of [() => apiError(503, "unavailable", "Runout couldn't save that just now."), () => { throw new TypeError("network down"); }]) {
    const phone = server(answer);
    const r = await agreeToChanges(phone.api);
    assert.equal(r.ok, false);
    assert.equal(phone.seen.length, 1, "privacy is never sent after terms failed");
    assert.equal(phone.seen[0].path, "/api/v1/account/consents/terms");
    if (!r.ok) assert.doesNotMatch(r.message, /terms saved/);
  }
});

test("agree: terms saved but privacy didn't: says only part saved; the next tap sends both again, as the web's", async () => {
  let n = 0;
  const phone = server((s) => (n++ === 0 ? agreeing(stalePrivacy())(s) : apiError(503, "unavailable", "Try again.")));
  const r = await agreeToChanges(phone.api);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.message, /terms saved, but not to the privacy notice/);
  assert.equal(phone.seen.length, 2);
});

test("agree: signed out sends nothing; signed out on the second call reads the account again", async () => {
  const out = server(() => json(200, {}), null);
  const r = await agreeToChanges(out.api);
  assert.equal(r.ok, false);
  assert.equal(out.seen.length, 0);

  let n = 0;
  const half = server((s) => (n++ === 0 ? agreeing(stalePrivacy())(s) : apiError(401, "not-signed-in", "Sign in again.")));
  const r2 = await agreeToChanges(half.api);
  assert.equal(r2.ok, false);
  assert.equal(reloadsAfter(r2), true);
});

// ---- privacy: nobody else gets anything or learns anything -----------------------------------

test("privacy: the calls carry only { granted: true } and the person's own sign-in: no email, name, id or anyone else's", async () => {
  const phone = server(agreeing(staleBoth()));
  await agreeToChanges(phone.api);
  assert.equal(phone.seen.length, 2);
  for (const s of phone.seen) {
    assert.ok(s.url.startsWith(`${BASE}/api/v1/account/consents/`), "only Runout's own server");
    assert.equal(new URL(s.url).search, "", "no query string");
    assert.equal(s.authorization, `Bearer ${TOKEN}`);
    const sent = `${s.url} ${JSON.stringify(s.body)}`;
    for (const secret of [EMAIL, "Ann", ANN, BOB, "p1"]) assert.ok(!sent.includes(secret), `${secret} never leaves the phone in an agree call`);
  }
});

test("privacy: the server's answer lands only on the screen showing that same signed-in account", async () => {
  const phone = server(agreeing(staleBoth()));
  const r = await agreeToChanges(phone.api);
  const mine: AccountState = { kind: "ready", email: EMAIL, account: staleBoth() };
  const after1 = afterEdit(mine, r);
  assert.equal(after1.kind === "ready" && after1.account.needsConsent, false);
  // A screen that's signed out or loading by the time the answer comes shows nothing of it.
  for (const s of [{ kind: "signed-out" } as AccountState, { kind: "loading" } as AccountState]) assert.deepEqual(afterEdit(s, r), s);
});

// ---- the real screen, compiled with stand-ins ------------------------------------------------

type El = { type: unknown; props: Record<string, unknown> };
type World = { hooks: { slots: unknown[]; i: number }; opened: string[]; state: AccountState; api: unknown; applied: unknown[] };
const world: World = { hooks: { slots: [], i: 0 }, opened: [], state: { kind: "loading" }, api: null, applied: [] };
(globalThis as unknown as { __consent: World }).__consent = world;
const W = "globalThis.__consent";
const nothing = (names: string[]) => names.map((n) => `export function ${n}() { return null; }`).join("\n");

const STUBS: Record<string, string> = {
  react: `export function useState(init) {
  const s = ${W}.hooks; const k = s.i++;
  if (!(k in s.slots)) s.slots[k] = typeof init === "function" ? init() : init;
  return [s.slots[k], (v) => { s.slots[k] = typeof v === "function" ? v(s.slots[k]) : v; }];
}
export function useMemo(fn) { return fn(); }`,
  "react/jsx-runtime": `export const Fragment = "Fragment";
export function jsx(type, props) { return { type, props }; }
export const jsxs = jsx;`,
  "react-native": `export const View = "View"; export const ActivityIndicator = "ActivityIndicator";
export const Platform = { OS: "ios" }; export const Share = { share: async () => ({ action: "dismissedAction" }) };`,
  "expo-router": `export const router = { push() {}, replace() {} };`,
  "@/components/account/parts": `${nothing(["CheckRow", "Field", "LinkRow", "StatusLine"])}
export async function openPage(url) { ${W}.opened.push(url); }`,
  "@/components/account/sign-in-email": nothing(["SignInEmail"]),
  "@/components/screen": nothing(["Screen"]),
  "@/components/ui/button": nothing(["Button"]),
  "@/components/ui/card": nothing(["Card", "CardHeader", "CardTitle", "CardDescription", "CardContent"]),
  "@/components/ui/text": nothing(["Text"]),
  "@/components/ui/input": nothing(["Input"]),
  "@/lib/account-auth": `export const accountPageUrl = (p) => "https://runout.test/" + p;`,
  "@/lib/use-account": `export function accountDeps() { return { api: ${W}.api, auth: null }; }
export function useAccount() { return { state: ${W}.state, reload: async () => {}, applyEdit: (r) => { ${W}.applied.push(r); } }; }`,
  "@/lib/use-link-signups": `export async function forgetUnlinked() {}`,
  "@/lib/claim": `export async function claimPastResults() { throw new Error("not in this test"); }`,
};
const REALS: Record<string, string> = {
  "@/lib/account": pathToFileURL(join(root, "lib/account.ts")).href,
  "@runout/domain/accounts": import.meta.resolve("@runout/domain/accounts"),
  "@runout/domain/claims": import.meta.resolve("@runout/domain/claims"),
};

const dir = mkdtempSync(join(tmpdir(), "phone-consent-"));
after(() => rmSync(dir, { recursive: true, force: true }));
let n = 0;

async function loadScreen(): Promise<{ default: () => El; ConsentCard: (p: Record<string, unknown>) => El }> {
  const src = readFileSync(join(root, "app/account/index.tsx"), "utf8");
  const out = ts.transpileModule(src, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const unknown: string[] = [];
  const code = out.replace(/from\s+["']([^"']+)["']/g, (_m, spec: string) => {
    if (REALS[spec]) return `from ${JSON.stringify(REALS[spec])}`;
    if (STUBS[spec] !== undefined) {
      const stub = join(dir, `stub-${n++}.mjs`);
      writeFileSync(stub, STUBS[spec]);
      return `from ${JSON.stringify(pathToFileURL(stub).href)}`;
    }
    unknown.push(spec);
    return `from ${JSON.stringify(spec)}`;
  });
  assert.deepEqual(unknown, [], "app/account/index.tsx imports something this test doesn't stub: add it to STUBS");
  const file = join(dir, `screen-${n++}.mjs`);
  writeFileSync(file, `${code}\nexport { ConsentCard };\n`);
  return import(pathToFileURL(file).href);
}

const isEl = (v: unknown): v is El => typeof v === "object" && v !== null && "props" in v && "type" in v;
function all(node: unknown, out: El[] = []): El[] {
  if (Array.isArray(node)) node.forEach((x) => all(x, out));
  else if (isEl(node)) {
    out.push(node);
    for (const v of Object.values(node.props)) all(v, out);
  }
  return out;
}
function words(node: unknown): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(words).join("");
  if (isEl(node)) return words(node.props.children);
  return "";
}
const named = (name: string) => (e: El) => typeof e.type === "function" && (e.type as { name: string }).name === name;
const buttonSaying = (tree: unknown, text: RegExp) => {
  const b = all(tree).filter((e) => typeof e.type === "function" && (e.type as { name: string }).name === "Button" && text.test(words(e)));
  assert.equal(b.length, 1, `one button saying ${text}`);
  return b[0];
};
const render = (fn: (p: Record<string, unknown>) => El, props: Record<string, unknown>) => {
  world.hooks.i = 0;
  return fn(props);
};

test("screen: no step sends the person to the web account page any more", () => {
  const src = readFileSync(join(root, "app/account/index.tsx"), "utf8");
  assert.doesNotMatch(src, /web account page to keep using/);
  assert.doesNotMatch(src, /accountPageUrl\("account"\)/);
  assert.match(src, /onPress=\{\(\) => void edit\(\(\) => agreeToChanges\(deps\.api\)\)\}/);
});

test("screen: the card shows only when the server says needsConsent, at the top, under the person's name", async () => {
  const mod = await loadScreen();
  world.api = server(() => json(200, {})).api;
  world.state = { kind: "ready", email: EMAIL, account: account() };
  world.hooks = { slots: [], i: 0 };
  assert.equal(all(mod.default()).filter(named("ConsentCard")).length, 0);

  world.state = { kind: "ready", email: EMAIL, account: stalePrivacy() };
  world.hooks = { slots: [], i: 0 };
  const screen = mod.default();
  const kids = (screen.props.children as unknown[]).flat();
  const at = kids.findIndex((k) => isEl(k) && named("ConsentCard")(k));
  assert.equal(at, 1, "right after the heading, before the screen's status line and every section");
  assert.equal(((kids[at] as El).props.account as AccountReply).userId, ANN);
});

test("screen: read links open the changed pages in the app; agree sends the web's two calls once on a double tap and the card's answer applies", async () => {
  const mod = await loadScreen();
  const phone = server(agreeing(staleBoth()));
  world.api = phone.api;
  world.opened = [];
  world.applied = [];
  const got: unknown[] = [];
  world.hooks = { slots: [], i: 0 };
  const props = { account: staleBoth(), onDone: (r: unknown) => got.push(r) };
  let card = render(mod.ConsentCard, props);
  assert.equal(words(all(card).find(named("CardTitle"))), "The terms and privacy notice changed");

  (buttonSaying(card, /^Read the terms$/).props.onPress as () => void)();
  (buttonSaying(card, /^Read the privacy notice$/).props.onPress as () => void)();
  assert.deepEqual(world.opened, ["https://runout.test/terms", "https://runout.test/privacy"]);
  assert.equal(phone.seen.length, 0, "reading sends nothing");

  const agree = buttonSaying(card, /^I agree to the new terms and privacy notice$/).props.onPress as () => void;
  agree();
  agree();
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(phone.seen.map((s) => s.path), ["/api/v1/account/consents/terms", "/api/v1/account/consents/privacy"], "a double tap sends one agreement");
  assert.equal(got.length, 1);
  assert.equal((got[0] as { ok: boolean }).ok, true);

  card = render(mod.ConsentCard, props);
  const line = all(card).find(named("StatusLine"));
  assert.deepEqual(line?.props.step, { ok: true, message: AGREED });
});

test("screen: only the changed document's read link shows", async () => {
  const mod = await loadScreen();
  world.api = server(() => json(200, {})).api;
  world.hooks = { slots: [], i: 0 };
  const card = render(mod.ConsentCard, { account: stalePrivacy(), onDone: () => {} });
  const texts = all(card).filter((e) => typeof e.type === "function" && (e.type as { name: string }).name === "Button").map(words);
  assert.ok(texts.includes("Read the privacy notice"));
  assert.ok(!texts.includes("Read the terms"));
});

test("screen: a failed agree keeps the card and shows why; nothing else on the screen is turned off while waiting", async () => {
  const mod = await loadScreen();
  const phone = server(() => apiError(503, "unavailable", "Runout couldn't save that just now."));
  world.api = phone.api;
  world.hooks = { slots: [], i: 0 };
  const props = { account: staleBoth(), onDone: () => {} };
  const card = render(mod.ConsentCard, props);
  (buttonSaying(card, /I agree/).props.onPress as () => void)();
  await new Promise((r) => setTimeout(r, 20));
  const again = render(mod.ConsentCard, props);
  const line = all(again).find(named("StatusLine"));
  assert.equal((line?.props.step as { ok: boolean }).ok, false);

  // Same as the web: the rest of the account screen is all still there while the person hasn't agreed.
  world.state = { kind: "ready", email: EMAIL, account: staleBoth() };
  world.hooks = { slots: [], i: 0 };
  const screen = all(mod.default());
  for (const part of ["NameCard", "PlayersCard", "EmailsCard", "SignInEmail"]) assert.ok(screen.some(named(part)), `${part} still shows`);
});
