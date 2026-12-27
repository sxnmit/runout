// Audit (privacy compliance): when the terms or the privacy notice change, the phone lets the person
// read them in the app and agree there, on the web's route and records, with the server's version
// checks. Pinned here:
//   - which documents changed comes only from the server (needsConsent and each record's `current`);
//   - the agree tap sends exactly what the web account page sends (the web's own agreeOnWeb over the
//     shared accountClient, run with the same fetch stand-in), in the same order, and nothing more;
//   - each yes names the version the card showed (the reply's `versions`); when a new version
//     deploys while the card is up, the server refuses, the screen reads the account again and the
//     card shows the new version;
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
import { CONSENT_CHANGED, CURRENT_VERSIONS } from "@runout/domain/accounts";
import { agreeOnWeb } from "../../events/lib/consent-agree.ts";
import { createApi } from "../lib/api.ts";
import { afterEdit, AGREED, agreeToChanges, changedDocuments, changedHeading, consentNote, reloadsAfter, type AccountState, type EditResult } from "../lib/account.ts";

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
  versions: { ...CURRENT_VERSIONS },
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

/**
 * The server agreeing, with its version check: a PUT whose version isn't the server's current one
 * (`current`, which a test can move on as a deploy would) is refused as the real route does (409
 * conflict on `version`, nothing recorded); otherwise it answers the account with that kind made
 * current. A GET answers the account as it stands, with the server's current versions.
 */
function agreeing(start: AccountReply, opts: { stillAsks?: boolean; current?: Record<Kind, string> } = {}) {
  const current = opts.current ?? { ...CURRENT_VERSIONS };
  let now = start;
  const recorded: { kind: Kind; version: string }[] = [];
  const view = (a: AccountReply): AccountReply => {
    const consents = a.consents.map((c) => ({ ...c, current: c.version === current[c.kind] }));
    const needs = opts.stillAsks ? true : !["terms", "privacy"].every((k) => consents.some((c) => c.kind === k && c.granted && c.current));
    return { ...a, consents, needsConsent: needs, versions: { ...current } };
  };
  const answer = (s: Seen) => {
    if (s.method === "GET") return json(200, { data: { account: view(now) } });
    const kind = s.path.split("/").pop() as Kind;
    const version = (s.body as { version?: string }).version;
    if (version !== current[kind]) {
      return json(409, { error: { code: "conflict", message: CONSENT_CHANGED[kind], requestId: "req-1", fields: [{ path: "version", message: CONSENT_CHANGED[kind] }] } });
    }
    recorded.push({ kind, version });
    now = view({ ...now, consents: now.consents.filter((c) => c.kind !== kind).concat([{ kind, version, granted: true, at: "2026-12-26T12:00:00.000Z", current: true }]) });
    return json(200, { data: { account: now } });
  };
  return Object.assign(answer, { recorded, current });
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

test("agree: sends exactly what the web account page sends, in the same order (the web's agreeOnWeb as the yardstick)", async () => {
  for (const start of [stalePrivacy, staleBoth]) {
    const phone = server(agreeing(start()));
    const r = await agreeToChanges(phone.api, start());
    assert.equal(r.ok, true);

    const web = server(agreeing(start()));
    const w = await agreeOnWeb(accountClient(TOKEN, { origin: BASE, fetch: web.fetch }), start());
    assert.equal(w.account?.needsConsent, false);

    const shape = (s: Seen) => ({ method: s.method, path: s.path, body: s.body, authorization: s.authorization });
    assert.deepEqual(phone.seen.map(shape), web.seen.map(shape));
    for (const s of phone.seen) assert.equal(ConsentBody.safeParse(s.body).success, true, "the server's own body rule takes it");
  }
  const phone = server(agreeing(staleBoth()));
  await agreeToChanges(phone.api, staleBoth());
  assert.deepEqual(phone.seen.map((s) => ({ method: s.method, path: s.path, body: s.body, authorization: s.authorization })), [
    { method: "PUT", path: "/api/v1/account/consents/terms", body: { granted: true, version: CURRENT_VERSIONS.terms }, authorization: `Bearer ${TOKEN}` },
    { method: "PUT", path: "/api/v1/account/consents/privacy", body: { granted: true, version: CURRENT_VERSIONS.privacy }, authorization: `Bearer ${TOKEN}` },
  ]);
});

test("agree: the web page draws its banner from the shared step (if the web changes, change the phone with it)", () => {
  const web = readFileSync(join(root, "../events/components/account.tsx"), "utf8");
  assert.match(web, /\{account\.needsConsent && <ConsentBanner client=\{client\} account=\{account\} onChange=\{onChange\} say=\{setNote\} \/>\}/);
  assert.doesNotMatch(web, /setConsent\("terms"/, "no second agree path on the web page");
});

test("agree: only the changed document is sent; the terms, already current, aren't agreed to again", async () => {
  const phone = server(agreeing(stalePrivacy()));
  const r = await agreeToChanges(phone.api, stalePrivacy());
  assert.deepEqual(phone.seen.map((s) => s.path), ["/api/v1/account/consents/privacy"]);
  assert.equal(r.ok && r.message, "Thanks. You agreed to the new privacy notice.");
});

test("agree: each yes sends the version the card showed (the reply's versions), never another", async () => {
  const shown = account({ ...staleBoth(), versions: { terms: "t-shown", privacy: "p-shown", marketing: "m" } });
  const srv = agreeing(shown, { current: { terms: "t-shown", privacy: "p-shown", marketing: "m" } });
  const phone = server(srv);
  const r = await agreeToChanges(phone.api, shown);
  assert.equal(r.ok, true);
  assert.deepEqual(phone.seen.map((s) => s.body), [{ granted: true, version: "t-shown" }, { granted: true, version: "p-shown" }]);
  assert.deepEqual(srv.recorded, [{ kind: "terms", version: "t-shown" }, { kind: "privacy", version: "p-shown" }]);
  if (r.ok) {
    assert.equal(r.account.needsConsent, false);
    assert.equal(r.message, AGREED);
  }
});

test("agree: a new version deploys while the card is up: refused, nothing recorded, the screen reads again and the card shows the new version", async () => {
  const card = stalePrivacy();
  const srv = agreeing(card);
  const phone = server(srv);
  srv.current.privacy = "2027-01-05-lawyer"; // the deploy, after the card was drawn
  const r = await agreeToChanges(phone.api, card);
  assert.equal(r.ok, false);
  assert.deepEqual(srv.recorded, [], "no agreement recorded for a version the person didn't see");
  assert.deepEqual(phone.seen.map((s) => s.body), [{ granted: true, version: CURRENT_VERSIONS.privacy }]);
  if (!r.ok) {
    assert.equal(r.code, "conflict");
    assert.equal(r.message, CONSENT_CHANGED.privacy);
  }
  assert.equal(reloadsAfter(r), true, "the screen reads the account again");
  assert.equal(consentNote(r), null, "no thanks");

  // The read again shows the new version; agreeing to it records exactly that.
  const reread = await phone.api.get<{ account: AccountReply }>("/account", { auth: "required" });
  assert.ok(reread.ok);
  const fresh = reread.ok ? reread.data.account : card;
  assert.equal(fresh.versions.privacy, "2027-01-05-lawyer");
  assert.deepEqual(changedDocuments(fresh), ["privacy"]);
  const again = await agreeToChanges(phone.api, fresh);
  assert.equal(again.ok, true);
  assert.deepEqual(srv.recorded, [{ kind: "privacy", version: "2027-01-05-lawyer" }]);
});

test("agree: on the web too, a newer version is refused, the page reads the account again and shows the new version", async () => {
  const card = staleBoth();
  const srv = agreeing(card);
  const web = server(srv);
  srv.current.privacy = "2027-01-05-lawyer";
  const w = await agreeOnWeb(accountClient(TOKEN, { origin: BASE, fetch: web.fetch }), card);
  assert.deepEqual(srv.recorded, [{ kind: "terms", version: CURRENT_VERSIONS.terms }], "the terms yes stands; no privacy yes recorded");
  assert.equal(w.note, CONSENT_CHANGED.privacy);
  assert.equal(w.account?.versions.privacy, "2027-01-05-lawyer");
  assert.deepEqual(web.seen.map((s) => s.method), ["PUT", "PUT", "GET"]);
});

test("agree: the server's reply decides; if it still asks, the card stays and says so", async () => {
  const phone = server(agreeing(staleBoth(), { stillAsks: true }));
  const r = await agreeToChanges(phone.api, staleBoth());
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
    const r = await agreeToChanges(phone.api, staleBoth());
    assert.equal(r.ok, false);
    assert.equal(phone.seen.length, 1, "privacy is never sent after terms failed");
    assert.equal(phone.seen[0].path, "/api/v1/account/consents/terms");
    if (!r.ok) assert.doesNotMatch(r.message, /terms saved/);
  }
});

test("agree: terms saved but privacy didn't: says only part saved; the next tap sends both again, as the web's", async () => {
  let n = 0;
  const phone = server((s) => (n++ === 0 ? agreeing(staleBoth())(s) : apiError(503, "unavailable", "Try again.")));
  const r = await agreeToChanges(phone.api, staleBoth());
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.message, /terms saved, but not to the privacy notice/);
  assert.equal(phone.seen.length, 2);
});

test("agree: signed out sends nothing; signed out on the second call reads the account again", async () => {
  const out = server(() => json(200, {}), null);
  const r = await agreeToChanges(out.api, staleBoth());
  assert.equal(r.ok, false);
  assert.equal(out.seen.length, 0);

  let n = 0;
  const half = server((s) => (n++ === 0 ? agreeing(staleBoth())(s) : apiError(401, "not-signed-in", "Sign in again.")));
  const r2 = await agreeToChanges(half.api, staleBoth());
  assert.equal(r2.ok, false);
  assert.equal(reloadsAfter(r2), true);
});

// ---- privacy: nobody else gets anything or learns anything -----------------------------------

test("privacy: the calls carry only { granted: true, version } and the person's own sign-in: no email, name, id or anyone else's", async () => {
  const phone = server(agreeing(staleBoth()));
  await agreeToChanges(phone.api, staleBoth());
  assert.equal(phone.seen.length, 2);
  for (const s of phone.seen) {
    assert.deepEqual(Object.keys(s.body as object), ["granted", "version"]);
    assert.ok(s.url.startsWith(`${BASE}/api/v1/account/consents/`), "only Runout's own server");
    assert.equal(new URL(s.url).search, "", "no query string");
    assert.equal(s.authorization, `Bearer ${TOKEN}`);
    const sent = `${s.url} ${JSON.stringify(s.body)}`;
    for (const secret of [EMAIL, "Ann", ANN, BOB, "p1"]) assert.ok(!sent.includes(secret), `${secret} never leaves the phone in an agree call`);
  }
});

test("privacy: the server's answer lands only on the screen showing that same signed-in account", async () => {
  const phone = server(agreeing(staleBoth()));
  const r = await agreeToChanges(phone.api, staleBoth());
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
  // The public rankings ask under the player records (tested in listing-ask-phone.test.ts).
  "@/components/rankings/listing-ask": nothing(["ListingAsk"]),
  "@/components/rankings/model": `export function myPlayerId(players) { return players && players[0] ? players[0].playerId : null; }`,
};
const REALS: Record<string, string> = {
  "@/lib/account": pathToFileURL(join(root, "lib/account.ts")).href,
  "@runout/domain/accounts": import.meta.resolve("@runout/domain/accounts"),
  "@runout/domain/claims": import.meta.resolve("@runout/domain/claims"),
  "@runout/api/account-consent": import.meta.resolve("@runout/api/account-consent"),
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
  assert.match(src, /onPress=\{\(\) => void edit\(\(\) => agreeToChanges\(deps\.api, account\)\)\}/);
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

test("screen: the card shows the version of each changed document, the button names only what it agrees to, and after a deploy it shows and sends the new one", async () => {
  const mod = await loadScreen();
  const srv = agreeing(stalePrivacy());
  const phone = server(srv);
  world.api = phone.api;
  world.hooks = { slots: [], i: 0 };
  const got: EditResult[] = [];
  let props = { account: stalePrivacy(), onDone: (r: EditResult) => got.push(r) };
  let card = render(mod.ConsentCard, props);
  const lines = (c: El) => all(c).filter(named("Text")).map(words);
  assert.ok(lines(card).includes(`Privacy notice: version ${CURRENT_VERSIONS.privacy}`));
  assert.ok(!lines(card).some((x) => x.startsWith("Terms of use: version")));
  buttonSaying(card, /^I agree to the new privacy notice$/);

  srv.current.privacy = "2027-01-05-lawyer";
  (buttonSaying(card, /^I agree to the new privacy notice$/).props.onPress as () => void)();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(got.length, 1);
  assert.equal(got[0].ok, false);
  assert.deepEqual(srv.recorded, []);

  // The screen read the account again (reloadsAfter): the card is drawn with the new reply.
  const reread = await phone.api.get<{ account: AccountReply }>("/account", { auth: "required" });
  props = { account: reread.ok ? reread.data.account : stalePrivacy(), onDone: (r: EditResult) => got.push(r) };
  world.hooks = { slots: [], i: 0 };
  card = render(mod.ConsentCard, props);
  assert.ok(lines(card).includes("Privacy notice: version 2027-01-05-lawyer"));
  (buttonSaying(card, /^I agree to the new privacy notice$/).props.onPress as () => void)();
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(srv.recorded, [{ kind: "privacy", version: "2027-01-05-lawyer" }]);
});

test("consent note: thanks only when the answer saved and the server stopped asking", () => {
  assert.deepEqual(consentNote({ ok: true, account: account(), message: AGREED }), { ok: true, message: AGREED });
  assert.equal(consentNote({ ok: true, account: staleBoth(), message: "Runout still needs your agreement" }), null);
  assert.equal(consentNote({ ok: false, message: CONSENT_CHANGED.privacy, field: null, code: "conflict" }), null);
  assert.equal(consentNote({ ok: false, message: "offline", field: null, code: "offline" }), null);
});

test("screen: the card's answer always reaches the account (applyEdit), and the screen's thanks shows only once the server stopped asking", async () => {
  const mod = await loadScreen();
  world.api = server(() => json(200, {})).api;
  world.state = { kind: "ready", email: EMAIL, account: staleBoth() };
  const answer = (r: EditResult) => {
    world.hooks = { slots: [], i: 0 };
    world.applied = [];
    const kids = (mod.default().props.children as unknown[]).flat();
    const card = kids.find((k) => isEl(k) && named("ConsentCard")(k)) as El;
    (card.props.onDone as (r: EditResult) => void)(r);
    world.hooks.i = 0;
    const again = (mod.default().props.children as unknown[]).flat();
    const line = again.find((k) => isEl(k) && named("StatusLine")(k)) as El;
    return { applied: [...world.applied], step: line.props.step };
  };
  const done: EditResult = { ok: true, account: account(), message: AGREED };
  assert.deepEqual(answer(done), { applied: [done], step: { ok: true, message: AGREED } });
  const still: EditResult = { ok: true, account: staleBoth(), message: "Runout still needs your agreement to the newest version." };
  assert.deepEqual(answer(still), { applied: [still], step: null });
  const changed: EditResult = { ok: false, message: CONSENT_CHANGED.privacy, field: null, code: "conflict" };
  assert.deepEqual(answer(changed), { applied: [changed], step: null });
  assert.equal(reloadsAfter(changed), true);
});
