// PR 366 review: the marketing box's tap is a Law 25 consent, so the exact request it sends is
// pinned here, both ways, along with what the box shows after the server answers (the server's
// state on success, the state before on any failure). Also pinned: the tick box's own press
// (CheckRow, rendered from its source), one edit at a time on fast double taps, an unlink that
// fails leaving the phone's sign-up list alone, and the facts card not repeating the edit cards.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { ConsentBody, type AccountReply } from "@runout/api/account-contract";
import { CURRENT_VERSIONS, MARKETING_BOX } from "@runout/domain/accounts";
import { createApi } from "../lib/api.ts";
import {
  accountFacts,
  afterEdit,
  EDITED_FACTS,
  marketingTap,
  oneAtATime,
  reloadsAfter,
  screenFacts,
  tapMarketing,
  unlinkAndForget,
  wantsMarketing,
  type AccountState,
  type EditResult,
} from "../lib/account.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const BASE = "https://runout-dev.vercel.app";
const TOKEN = "eyJhbGciOiJIUzI1NiJ9.tok-secret-value.sig";
const ANN = "11111111-1111-4111-8111-111111111111";

const consent = (kind: "terms" | "privacy" | "marketing", granted: boolean) => ({
  kind,
  version: CURRENT_VERSIONS[kind],
  granted,
  at: "2026-12-18T15:00:00.000Z",
  current: true,
});

const account = (marketing: boolean | null, a: Partial<AccountReply> = {}): AccountReply => ({
  userId: ANN,
  displayName: "Ann Lee",
  createdAt: "2026-12-18T15:00:00.000Z",
  updatedAt: "2026-12-18T15:00:00.000Z",
  roles: ["player"],
  players: [{ playerId: "p1", name: "Ann L.", linkedAt: "2026-12-19T01:00:00.000Z" }],
  consents: [consent("terms", true), consent("privacy", true), ...(marketing === null ? [] : [consent("marketing", marketing)])],
  needsConsent: false,
  versions: { terms: "v1", privacy: "v1", marketing: "v1" },
  ...a,
});

const ready = (a: AccountReply): AccountState => ({ kind: "ready", email: "ann@example.com", account: a });

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const apiError = (status: number, code: string, message: string) => json(status, { error: { code, message, requestId: "req-1" } });

type Seen = { method: string; path: string; body: unknown; authorization: string | null };

/** A Runout server stand-in. Throwing in `answer` means no answer reached the phone; "hang" never answers. */
function server(answer: ((s: Seen) => Response) | "hang", token: string | null = TOKEN) {
  const seen: Seen[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    const s: Seen = {
      method: init.method ?? "GET",
      path: new URL(url).pathname,
      body: typeof init.body === "string" ? JSON.parse(init.body) : undefined,
      authorization: new Headers(init.headers).get("authorization"),
    };
    seen.push(s);
    if (answer === "hang") {
      return new Promise<Response>((_ok, fail) => init.signal?.addEventListener("abort", () => fail(new DOMException("aborted", "AbortError"))));
    }
    return answer(s);
  }) as unknown as typeof globalThis.fetch;
  return { seen, api: createApi({ baseUrl: BASE, fetch, getToken: async () => token, timeoutMs: 50 }) };
}

/** A server that records the choice it was sent and answers with it. */
const honest = () => server((x) => json(200, { data: { account: account((x.body as { granted: boolean }).granted) } }));

// ---------------------------------------------------------------------------
// The exact request a tap sends
// ---------------------------------------------------------------------------

test("tap: the new choice is the opposite of what the account has now; no record counts as off", () => {
  assert.equal(marketingTap(account(false)), true);
  assert.equal(marketingTap(account(true)), false);
  assert.equal(marketingTap(account(null)), true);
});

test("tap: turning on sends exactly one PUT /api/v1/account/consents/marketing { granted: true, version } with the sign-in", async () => {
  for (const before of [account(false), account(null)]) {
    const s = honest();
    const r = await tapMarketing(s.api, before);
    assert.equal(s.seen.length, 1, "one call, nothing else");
    assert.equal(s.seen[0]!.method, "PUT");
    assert.equal(s.seen[0]!.path, "/api/v1/account/consents/marketing");
    // The yes names the version of the words the box showed (D-A12).
    assert.deepEqual(s.seen[0]!.body, { granted: true, version: MARKETING_BOX.version });
    assert.ok(ConsentBody.safeParse(s.seen[0]!.body).success);
    assert.equal(s.seen[0]!.authorization, `Bearer ${TOKEN}`);
    assert.ok(r.ok);
  }
});

test("tap: turning off sends exactly one PUT /api/v1/account/consents/marketing { granted: false }", async () => {
  const s = honest();
  const r = await tapMarketing(s.api, account(true));
  assert.equal(s.seen.length, 1);
  assert.equal(s.seen[0]!.method, "PUT");
  assert.equal(s.seen[0]!.path, "/api/v1/account/consents/marketing");
  assert.deepEqual(s.seen[0]!.body, { granted: false });
  assert.ok(ConsentBody.safeParse(s.seen[0]!.body).success);
  assert.ok(r.ok);
});

test("tap: on, off, on again sends true, false, true as the box goes round", async () => {
  const s = honest();
  let state = ready(account(false));
  for (let i = 0; i < 3; i++) {
    if (state.kind !== "ready") throw new Error("not ready");
    state = afterEdit(state, await tapMarketing(s.api, state.account));
  }
  assert.deepEqual(
    s.seen.map((x) => (x.body as { granted: boolean }).granted),
    [true, false, true],
  );
  assert.ok(state.kind === "ready" && wantsMarketing(state.account));
});

test("tap: signed out sends nothing", async () => {
  const s = server(() => json(200, { data: { account: account(true) } }), null);
  const r = await tapMarketing(s.api, account(false));
  assert.equal(s.seen.length, 0);
  assert.equal(r.ok, false);
});

// ---------------------------------------------------------------------------
// What the box shows after the answer
// ---------------------------------------------------------------------------

test("shown: on success the box shows the server's answer, not what was asked for", async () => {
  // The server answers off (say another device turned it off first): the box shows off.
  const s = server(() => json(200, { data: { account: account(false, { displayName: "Ann from the server" }) } }));
  const before = ready(account(false));
  const r = await tapMarketing(s.api, account(false));
  assert.deepEqual(s.seen[0]!.body, { granted: true, version: MARKETING_BOX.version });
  const after = afterEdit(before, r);
  assert.ok(after.kind === "ready");
  assert.equal(wantsMarketing(after.account), false, "the server said off");
  assert.equal(after.account.displayName, "Ann from the server", "the whole account is the server's");
  assert.equal(after.email, "ann@example.com");

  const yes = afterEdit(before, await tapMarketing(honest().api, account(false)));
  assert.ok(yes.kind === "ready" && wantsMarketing(yes.account), "the server said on");
});

test("shown: any failure leaves the box as it was (no change to roll back)", async () => {
  const cases: [string, ReturnType<typeof server>][] = [
    ["rate limited", server(() => apiError(429, "rate-limited", "Too many changes. Try again in a minute."))],
    ["server error", server(() => apiError(500, "internal", "Something went wrong."))],
    [
      "offline",
      server(() => {
        throw new TypeError("Network request failed");
      }),
    ],
    ["timeout", server("hang")],
    ["signed out", server(() => json(200, {}), null)],
    ["reply without an account", server(() => json(200, { data: {} }))],
  ];
  for (const was of [false, true]) {
    for (const [name, s] of cases) {
      const before = ready(account(was));
      const r = await tapMarketing(s.api, account(was));
      assert.equal(r.ok, false, name);
      const after = afterEdit(before, r);
      assert.equal(after, before, `${name}: the same state, untouched`);
      assert.ok(after.kind === "ready" && wantsMarketing(after.account) === was, `${name}: still ${was ? "on" : "off"}`);
    }
  }
});

test("shown: an edit result never fills a screen that isn't showing an account", () => {
  const ok: EditResult = { ok: true, account: account(true), message: "x" };
  for (const s of [{ kind: "loading" }, { kind: "off" }] as AccountState[]) assert.equal(afterEdit(s, ok), s);
});

test("shown: the account is read again only when the server says signed out or gone", () => {
  const fail = (code: string): EditResult => ({ ok: false, message: "x", field: null, code });
  assert.equal(reloadsAfter(fail("not-signed-in")), true);
  assert.equal(reloadsAfter(fail("not-found")), true);
  for (const code of ["rate-limited", "offline", "timeout", "invalid", "bad-reply"]) assert.equal(reloadsAfter(fail(code)), false, code);
  assert.equal(reloadsAfter({ ok: true, account: account(true), message: "x" }), false);
});

// ---------------------------------------------------------------------------
// The tick box's own press, rendered from components/account/parts.tsx
// ---------------------------------------------------------------------------

type El = { type: unknown; props: Record<string, unknown> & { children?: unknown } };

async function loadCheckRow(): Promise<{ CheckRow: (p: Record<string, unknown>) => El; cleanup: () => void }> {
  const src = readFileSync(join(root, "components/account/parts.tsx"), "utf8");
  const out = ts.transpileModule(src, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, verbatimModuleSyntax: false },
  }).outputText;
  const dir = mkdtempSync(join(tmpdir(), "check-row-"));
  const stub = join(dir, "stub.mjs");
  writeFileSync(
    stub,
    [
      "export const router = { push() {}, back() {} };",
      "export async function openBrowserAsync() {}",
      "export const Platform = { OS: 'web' };",
      "export function cn(...a) { return a.filter(Boolean).join(' '); }",
      ...["Check", "ChevronRight", "Pressable", "View", "Icon", "Input", "Text"].map((n) => `export function ${n}() { return null; }`),
    ].join("\n"),
  );
  const req = createRequire(join(root, "package.json"));
  const stubbed = new Set(["expo-router", "expo-web-browser", "lucide-react-native", "react-native", "@/components/ui/icon", "@/components/ui/input", "@/components/ui/text", "@/lib/utils"]);
  const unknown: string[] = [];
  const code = out.replace(/from\s+["']([^"']+)["']/g, (_m, spec: string) => {
    if (spec === "react/jsx-runtime") return `from ${JSON.stringify(pathToFileURL(req.resolve("react/jsx-runtime")).href)}`;
    if (stubbed.has(spec)) return `from ${JSON.stringify(pathToFileURL(stub).href)}`;
    unknown.push(spec);
    return `from ${JSON.stringify(spec)}`;
  });
  assert.deepEqual(unknown, [], "parts.tsx imports something this test doesn't stub: add it to loadCheckRow");
  const file = join(dir, "parts.mjs");
  writeFileSync(file, code);
  const mod = (await import(pathToFileURL(file).href)) as { CheckRow: (p: Record<string, unknown>) => El };
  return { CheckRow: mod.CheckRow, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

function findBox(el: unknown): El | null {
  if (!el || typeof el !== "object") return null;
  if (Array.isArray(el)) {
    for (const c of el) {
      const f = findBox(c);
      if (f) return f;
    }
    return null;
  }
  const e = el as El;
  if (e.props?.role === "checkbox") return e;
  return findBox(e.props?.children);
}

test("CheckRow: a press on an unticked box gives true, on a ticked box false, and the box says which it is", async () => {
  const { CheckRow, cleanup } = await loadCheckRow();
  try {
    for (const checked of [false, true]) {
      const got: boolean[] = [];
      const box = findBox(CheckRow({ checked, onChange: (v: boolean) => got.push(v), children: "Email me" }));
      assert.ok(box, "a checkbox is rendered");
      assert.equal(box.props["aria-checked"], checked);
      (box.props.onPress as () => void)();
      assert.deepEqual(got, [!checked]);
    }
    const off = findBox(CheckRow({ checked: false, disabled: true, onChange: () => {}, children: "x" }));
    assert.equal(off?.props.disabled, true, "a busy box can't be pressed");
    assert.equal(off?.props["aria-disabled"], true);
    const on = findBox(CheckRow({ checked: false, onChange: () => {}, children: "x" }));
    assert.ok(!on?.props.disabled, "not disabled unless asked");
  } finally {
    cleanup();
  }
});

// ---------------------------------------------------------------------------
// One edit at a time, and unlink only touching the phone's list on a yes
// ---------------------------------------------------------------------------

test("one at a time: a second tap before the first answers sends nothing; the next tap after it does", async () => {
  const once = oneAtATime();
  let calls = 0;
  let finish: () => void = () => {};
  const slow = () =>
    new Promise<string>((ok) => {
      calls++;
      finish = () => ok("done");
    });
  const first = once(slow);
  const second = await once(slow);
  assert.equal(second, null);
  assert.equal(calls, 1);
  finish();
  assert.equal(await first, "done");
  const third = once(slow);
  assert.equal(calls, 2, "free again after the answer");
  finish();
  await third;
  // A throw frees it too.
  await assert.rejects(
    once(async () => {
      throw new Error("x");
    }),
  );
  assert.equal(await once(async () => "ok"), "ok");
});

test("unlink: the phone's sign-up list is touched only when the server said yes", async () => {
  const player = { playerId: "p1", name: "Ann L." };
  const forgot: [string, string][] = [];
  const forget = async (u: string, p: string) => void forgot.push([u, p]);

  for (const s of [
    server(() => apiError(404, "not-found", "That player isn't linked to your account.")),
    server(() => {
      throw new TypeError("Network request failed");
    }),
    server(() => json(200, {}), null),
  ]) {
    const r = await unlinkAndForget(s.api, ANN, player, forget);
    assert.equal(r.ok, false);
  }
  assert.deepEqual(forgot, [], "no failed unlink forgets anything");

  const ok = server(() => json(200, { data: { account: account(false, { players: [] }) } }));
  const r = await unlinkAndForget(ok.api, ANN, player, forget);
  assert.ok(r.ok);
  assert.deepEqual(forgot, [[ANN, "p1"]]);

  const broken = await unlinkAndForget(ok.api, ANN, player, async () => {
    throw new Error("storage");
  });
  assert.ok(broken.ok, "the account is unlinked even if the phone's list can't be updated");
});

// ---------------------------------------------------------------------------
// The facts card beside the edit cards
// ---------------------------------------------------------------------------

test("facts: the screen's facts card drops the rows the edit cards already show", () => {
  const a = account(true, { roles: ["player", "director"] });
  const all = accountFacts("ann@example.com", a);
  for (const label of EDITED_FACTS) assert.ok(all.some((f) => f.label === label), `${label} is a real facts row`);
  const shown = screenFacts("ann@example.com", a);
  assert.deepEqual(
    shown.map((f) => f.label),
    all.map((f) => f.label).filter((l) => !EDITED_FACTS.includes(l)),
  );
  for (const want of ["Email", "Roles", "Terms", "Privacy notice", "Account made"]) assert.ok(shown.some((f) => f.label === want), want);
});

// ---------------------------------------------------------------------------
// The screen and hook use the pinned pieces
// ---------------------------------------------------------------------------

const screen = readFileSync(join(root, "app/account/index.tsx"), "utf8");
const hook = readFileSync(join(root, "lib/use-account.ts"), "utf8");

test("screen: the box's tap goes through tapMarketing with the shown account, and nothing else sends a consent", () => {
  assert.match(screen, /<CheckRow checked=\{on\} disabled=\{busy\} onChange=\{\(\) => void edit\(\(\) => tapMarketing\(deps\.api, account\)\)\}/);
  assert.match(screen, /const on = wantsMarketing\(account\);/);
  assert.doesNotMatch(screen, /setMarketing\(/, "the screen never picks the value itself");
});

test("screen: every edit card applies the server's answer through useAccount's applyEdit", () => {
  for (const card of ["NameCard", "PlayersCard", "EmailsCard"]) assert.match(screen, new RegExp(`<${card} key="\\w+" account=\\{account\\} onDone=\\{applyEdit\\} />`));
  assert.match(hook, /setState\(\(s\) => afterEdit\(s, r\)\);/);
  assert.match(hook, /if \(reloadsAfter\(r\)\) void reload\(\);/);
});

test("screen: edits are one at a time by a closure guard, unlink goes through unlinkAndForget, facts through screenFacts", () => {
  assert.match(screen, /const \[once\] = useState\(oneAtATime\);/);
  assert.match(screen, /const edit = \(fn: \(\) => Promise<EditResult>\) => once\(\(\) => run\(fn\)\);/);
  assert.match(screen, /unlinkAndForget\(deps\.api, account\.userId, player, forgetUnlinked\)/);
  assert.doesNotMatch(screen, /unlinkPlayer\(/);
  assert.match(screen, /screenFacts\(email, account\)\.map/);
  assert.doesNotMatch(screen, /accountFacts\(/);
});
