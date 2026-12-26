// The admin pages themselves (components/admin.tsx), drawn by a small harness
// (after tests/hall-leagues-card.test.ts on PR 381): the .tsx is transpiled
// with TypeScript, React's hooks are stand-ins kept in slots, JSX comes back
// as plain { type, props } objects and function components are drawn in
// place, so a test can type, submit and press buttons the way an admin would.
// It pins what source checks can't: a non-admin gets the app's not-found page
// and no call is made; one tap on a role button only asks (nothing is sent
// until the yes); the last-admin refusal shows plainly; and the audit log's
// filter and Show older buttons send what they say.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import type { AccountReply, AuditEntry, AuditReply, FindAccountsReply, FoundAccount, RoleReply } from "@runout/api/account-contract";
import type { AccountState } from "../lib/use-account.ts";
import { LAST_ADMIN, describe } from "../lib/admin/people.ts";

const root = new URL("..", import.meta.url).pathname;
const ANN = "00000000-0000-4000-8000-0000000000a1";
const BOB = "b0b00000-0000-4000-8000-0000000000b2";

type Node = { type: unknown; props: Record<string, unknown> };
type Effect = { deps: unknown[] | undefined; run: () => void | (() => void) };

/** React stand-in: hooks in slots, function components drawn in place, changed effects run after each render. */
class Harness {
  slots: unknown[] = [];
  at = 0;
  pending: { slot: number; effect: Effect }[] = [];
  tree: unknown = null;
  focused: string | null = null;
  rendering = false;
  again = false;
  draw: () => unknown;
  constructor(draw: () => unknown) {
    this.draw = draw;
  }
  useState<T>(init: T | (() => T)): [T, (v: T | ((p: T) => T)) => void] {
    const slot = this.at++;
    if (!(slot in this.slots)) this.slots[slot] = typeof init === "function" ? (init as () => T)() : init;
    const set = (v: T | ((p: T) => T)) => {
      this.slots[slot] = typeof v === "function" ? (v as (p: T) => T)(this.slots[slot] as T) : v;
      this.render();
    };
    return [this.slots[slot] as T, set];
  }
  useMemo<T>(make: () => T, deps: unknown[]): T {
    const slot = this.at++;
    const held = this.slots[slot] as { deps: unknown[]; value: T } | undefined;
    if (held && same(held.deps, deps)) return held.value;
    const value = make();
    this.slots[slot] = { deps, value };
    return value;
  }
  useRef<T>(init: T): { current: T } {
    const slot = this.at++;
    if (!(slot in this.slots)) this.slots[slot] = { current: init };
    return this.slots[slot] as { current: T };
  }
  useEffect(run: Effect["run"], deps?: unknown[]) {
    const slot = this.at++;
    const held = this.slots[slot] as { deps: unknown[] | undefined } | undefined;
    if (!held || !deps || !same(held.deps ?? [], deps)) this.pending.push({ slot, effect: { deps, run } });
  }
  render() {
    if (this.rendering) {
      this.again = true;
      return;
    }
    this.rendering = true;
    do {
      this.again = false;
      this.at = 0;
      this.pending = [];
      this.tree = expand(this.draw());
      this.attachRefs(this.tree);
      for (const { slot, effect } of this.pending) {
        this.slots[slot] = { deps: effect.deps };
        effect.run();
      }
    } while (this.again);
    this.rendering = false;
  }
  attachRefs(n: unknown) {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach((c) => this.attachRefs(c));
    const node = n as Node;
    const ref = node.props?.ref;
    if (ref) {
      const el = { focus: () => (this.focused = label(node)) };
      if (typeof ref === "function") ref(el);
      else (ref as { current: unknown }).current = el;
    }
    this.attachRefs(node.props?.children);
  }
}

const same = (a: unknown[], b: unknown[]) => a.length === b.length && a.every((x, i) => Object.is(x, b[i]));

/** Draws function components in place, depth first, so their hooks run in this render. */
function expand(n: unknown): unknown {
  if (!n || typeof n !== "object") return n;
  if (Array.isArray(n)) return n.map(expand);
  const node = n as Node;
  if (typeof node.type === "function") return expand((node.type as (p: unknown) => unknown)(node.props));
  if (node.props && "children" in node.props) return { ...node, props: { ...node.props, children: expand(node.props.children) } };
  return node;
}

function nodes(n: unknown, out: Node[] = []): Node[] {
  if (!n || typeof n !== "object") return out;
  if (Array.isArray(n)) {
    n.forEach((c) => nodes(c, out));
    return out;
  }
  out.push(n as Node);
  nodes((n as Node).props?.children, out);
  return out;
}
function text(n: unknown): string {
  if (n === null || n === undefined || typeof n === "boolean") return "";
  if (typeof n === "string" || typeof n === "number") return String(n);
  if (Array.isArray(n)) return n.map(text).join("");
  return text((n as Node).props?.children);
}
function label(n: Node): string {
  if (n.type === "button") return `button:${String(n.props["aria-label"] ?? text(n))}`;
  return `${String(n.type)}${n.props.role ? `[${String(n.props.role)}]` : ""}`;
}

const NOT_FOUND = "NOT FOUND PAGE";
let loads = 0;
async function loadScreens(h: { current: Harness | null }, state: () => AccountState, reload: () => void) {
  const src = readFileSync(join(root, "components/admin.tsx"), "utf8");
  const js = ts.transpileModule(src, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const g = globalThis as unknown as Record<string, unknown>;
  const n = ++loads;
  g[`__adminHarness${n}`] = h;
  g[`__adminState${n}`] = state;
  g[`__adminReload${n}`] = reload;
  const mod = (body: string) => `data:text/javascript,${encodeURIComponent(body)}`;
  const H = `globalThis.__adminHarness${n}.current`;
  const file = (p: string) => pathToFileURL(join(root, p)).href;
  const stubs: Record<string, string> = {
    react: mod(
      `export const useState = (i) => ${H}.useState(i); export const useMemo = (f, d) => ${H}.useMemo(f, d); export const useRef = (i) => ${H}.useRef(i); export const useEffect = (f, d) => ${H}.useEffect(f, d);`,
    ),
    "react/jsx-runtime": mod(`export const jsx = (type, props) => ({ type, props }); export const jsxs = jsx; export const Fragment = "fragment";`),
    "next/link": mod(`export default function Link(props) { return { type: "a", props }; }`),
    "@/app/not-found": mod(`export default function NotFound() { return { type: "main", props: { children: ${JSON.stringify(NOT_FOUND)} } }; }`),
    "@/components/account": mod(
      `export function Page(p) { return { type: "main", props: { children: [{ type: "span", props: { children: p.eyebrow } }, { type: "h1", props: { children: p.title } }, p.children] } }; }`,
    ),
    // One reload function for every render, as useAccount's useCallback gives.
    "@/lib/use-account": mod(`const reload = () => globalThis.__adminReload${n}(); export const useAccount = () => ({ state: globalThis.__adminState${n}(), reload, show() {} });`),
    "@/lib/admin/gate": file("lib/admin/gate.ts"),
    "@/lib/admin/people": file("lib/admin/people.ts"),
    "@/lib/admin/audit": file("lib/admin/audit.ts"),
    "@/app/admin.css": mod(""),
    // Pressed on its own in claims-screens.test.ts.
    "@/components/remove-link": mod(`export function RemoveLink(p) { return { type: "remove-link", props: p }; }`),
  };
  const wired = js.replace(/(from\s+|import\s+)"([^"]+)"/g, (_whole, lead: string, spec: string) => {
    assert.ok(spec in stubs, `admin.tsx imports ${spec}, which the harness doesn't know`);
    return `${lead}"${stubs[spec]}"`;
  });
  return (await import(mod(wired))) as { AdminPeople: () => unknown; AdminAudit: () => unknown };
}

const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
};

type Answer<T> = { ok: true; data: T } | { ok: false; code: string; message: string; field: string | null; status: number };

const me = (roles: AccountReply["roles"]): AccountReply => ({
  userId: ANN,
  displayName: "Ann Lee",
  createdAt: "2026-12-17T20:00:00Z",
  updatedAt: "2026-12-17T20:00:00Z",
  roles,
  players: [],
  consents: [],
  needsConsent: false,
  versions: { terms: "v1", privacy: "v1", marketing: "v1" },
});
const bob = (roles: FoundAccount["roles"]): FoundAccount => ({ userId: BOB, displayName: "Bob Ray", createdAt: "2026-12-18T10:00:00Z", roles, matchedBy: "name" });
const annFound = (roles: FoundAccount["roles"]): FoundAccount => ({ userId: ANN, displayName: "Ann Lee", createdAt: "2026-12-17T20:00:00Z", roles, matchedBy: "email" });

/** A fake account client: every call is recorded; answers come from queues (the last one repeats). */
function fakeClient(answers: { find?: Answer<FindAccountsReply>[]; role?: Answer<RoleReply>[]; audit?: ((before?: number, filter?: { action?: string | null; account?: string | null }) => Answer<AuditReply>) }) {
  const sent: string[] = [];
  const next = <T>(q: Answer<T>[] | undefined): Answer<T> => (!q?.length ? { ok: false, code: "internal", message: "no answer set", field: null, status: 500 } : q.length > 1 ? (q.shift() as Answer<T>) : q[0]);
  const client = {
    async findAccounts(q: string) {
      sent.push(`find ${q}`);
      return next(answers.find);
    },
    async setRole(userId: string, role: string, grant: boolean) {
      sent.push(`${grant ? "PUT" : "DELETE"} ${role} ${userId}`);
      return next(answers.role);
    },
    async audit(_limit?: number, before?: number, filter: { action?: string | null; account?: string | null } = {}) {
      sent.push(`audit before=${before ?? "-"} action=${filter.action ?? "-"} account=${filter.account ?? "-"}`);
      return answers.audit ? answers.audit(before, filter) : next<AuditReply>(undefined);
    },
  };
  return { client, sent };
}

/** `afterReload`: the account useAccount reads again when the screen asks it to (none: it stays as it was). */
async function draw(which: "AdminPeople" | "AdminAudit", state: AccountState, afterReload?: () => AccountState) {
  const ref: { current: Harness | null } = { current: null };
  let now = state;
  const reloads = { count: 0 };
  const screens = await loadScreens(
    ref,
    () => now,
    () => {
      reloads.count++;
      if (afterReload) {
        now = afterReload();
        ref.current?.render();
      }
    },
  );
  const h = new Harness(() => screens[which]());
  ref.current = h;
  h.render();
  await settle();
  const all = () => nodes(h.tree);
  const button = (words: string) => {
    const found = all().filter((n) => n.type === "button" && (text(n) === words || n.props["aria-label"] === words));
    assert.equal(found.length, 1, `one "${words}" button`);
    return found[0];
  };
  const press = async (words: string) => {
    const b = button(words);
    assert.notEqual(b.props.disabled, true, `"${words}" is disabled`);
    (b.props.onClick as () => void)();
    await settle();
  };
  const type = async (value: string) => {
    const input = all().find((n) => n.type === "input");
    assert.ok(input, "a search box");
    (input.props.onChange as (e: unknown) => void)({ target: { value } });
    await settle();
  };
  const submit = async () => {
    const form = all().find((n) => n.type === "form");
    assert.ok(form, "a search form");
    (form.props.onSubmit as (e: unknown) => void)({ preventDefault() {} });
    await settle();
  };
  const choose = async (value: string) => {
    const select = all().find((n) => n.type === "select");
    assert.ok(select, "an action filter");
    (select.props.onChange as (e: unknown) => void)({ target: { value } });
    await settle();
  };
  return { h, all, button, press, type, submit, choose, reloads, shown: () => text(h.tree) };
}

const ready = (roles: AccountReply["roles"], client: unknown): AccountState => ({ kind: "ready", email: "ann@example.com", account: me(roles), client: client as never, token: "t" });

(globalThis as unknown as { window: unknown }).window = { location: { search: "" } };

test("a non-admin, a signed-out visitor and a build without accounts all get the app's not-found page, and nothing is asked of the server", async () => {
  for (const which of ["AdminPeople", "AdminAudit"] as const) {
    const { client, sent } = fakeClient({});
    for (const state of [
      ready(["player", "director", "venue_staff"], client),
      { kind: "signed-out" } as AccountState,
      { kind: "off" } as AccountState,
      { kind: "new", email: "x@example.com", client: client as never, token: "t", versions: { terms: "v", privacy: "v" } } as AccountState,
      { kind: "error", message: "down" } as AccountState,
    ]) {
      const t = await draw(which, state);
      assert.equal(t.shown(), NOT_FOUND, `${which}, ${state.kind}`);
    }
    const waiting = await draw(which, { kind: "loading" });
    assert.equal(waiting.shown(), "", "while loading: an empty page, not the admin screen");
    assert.deepEqual(sent, [], `${which}: no admin call for a non-admin`);
  }
});

test("people: find, then one tap on Make director only asks; Cancel sends nothing and gives focus back; the yes sends once", async () => {
  const { client, sent } = fakeClient({
    find: [{ ok: true, data: { accounts: [bob(["player"])] } }, { ok: true, data: { accounts: [bob(["player", "director"])] } }],
    role: [{ ok: true, data: { userId: BOB, role: "director", granted: true, changed: true } }],
  });
  const t = await draw("AdminPeople", ready(["player", "admin"], client));
  assert.match(t.shown(), /People and roles/);
  assert.equal(t.button("Find").props.disabled, true, "nothing typed: Find waits");
  await t.type("bob");
  await t.submit();
  assert.deepEqual(sent, ["find bob"]);
  assert.match(t.shown(), /Bob Ray/);
  assert.match(t.shown(), /Account b0b00000/, "the id only in a short form");

  await t.press("Make director: Bob Ray");
  assert.deepEqual(sent, ["find bob"], "one tap sends nothing");
  const ask = describe({ userId: BOB, name: "Bob Ray", role: "director", grant: true }, ANN);
  assert.ok(t.shown().includes(ask), "the question says what changes");
  assert.equal(t.h.focused, "button:Yes, make a director", "the question takes focus");
  assert.equal(t.all().filter((n) => n.props.role === "alertdialog").length, 1);
  assert.equal(t.button("Make admin: Bob Ray").props.disabled, true, "no second question while one is open");

  await t.press("Cancel");
  assert.deepEqual(sent, ["find bob"], "Cancel sends nothing");
  assert.equal(t.all().filter((n) => n.props.role === "alertdialog").length, 0);
  assert.equal(t.h.focused, "button:Make director: Bob Ray", "focus goes back to the button that asked");

  await t.press("Make director: Bob Ray");
  const yes = t.button("Yes, make a director");
  (yes.props.onClick as () => void)();
  (yes.props.onClick as () => void)();
  await settle();
  assert.deepEqual(sent, ["find bob", `PUT director ${BOB}`, "find bob"], "two taps on the yes send the change once, then read the search again");
  assert.match(t.shown(), /Bob Ray is now a director\./);
  assert.match(t.shown(), /Remove director/, "the roles shown are the server's");
  assert.equal(t.h.focused, "p[status]", "the result takes focus");
  assert.equal(t.reloads.count, 0, "a change to someone else doesn't read your own account again");

  // Grant and remove buttons look different: remove has the destructive style, grant doesn't.
  const classes = (words: string) => String(t.button(words).props.className).split(" ");
  assert.ok(classes("Remove director: Bob Ray").includes("danger"), "remove is destructive");
  for (const grant of ["Make venue staff: Bob Ray", "Make admin: Bob Ray"]) assert.equal(classes(grant).includes("danger"), false, grant);
  assert.notDeepEqual(classes("Remove director: Bob Ray"), classes("Make admin: Bob Ray"));
});

test("people: removing your own admin role closes these pages at once, without a reload, and doesn't search again", async () => {
  const { client, sent } = fakeClient({
    find: [{ ok: true, data: { accounts: [annFound(["player", "admin"]), bob(["player", "admin"])] } }],
    role: [{ ok: true, data: { userId: ANN, role: "admin", granted: false, changed: true } }],
  });
  const t = await draw("AdminPeople", ready(["player", "admin"], client), () => ready(["player"], client));
  await t.type("lee");
  await t.submit();
  await t.press("Remove admin: Ann Lee");
  assert.match(t.shown(), /these pages will close for you/);
  assert.equal(t.reloads.count, 0, "asking reads nothing");
  await t.press("Yes, remove admin");
  assert.deepEqual(sent, ["find lee", `DELETE admin ${ANN}`], "no search after: it would be refused");
  assert.equal(t.reloads.count, 1, "the account is read again once");
  assert.equal(t.shown(), NOT_FOUND, "the page is closed: the same not-found page as any non-admin");
});

test("people: removing the last admin shows the plain last-admin message and leaves the roles as they were", async () => {
  const { client, sent } = fakeClient({
    find: [{ ok: true, data: { accounts: [annFound(["player", "admin"])] } }],
    role: [{ ok: false, code: "refused", message: "Runout needs at least one admin. Make someone else an admin first.", field: null, status: 422 }],
  });
  const t = await draw("AdminPeople", ready(["player", "admin"], client));
  await t.type("ann@example.com");
  await t.submit();
  assert.match(t.shown(), /Ann Lee \(you\)/);
  assert.match(t.shown(), /found by email/);
  assert.equal(t.shown().includes("ann@example.com"), false, "the email is never shown back");
  await t.press("Remove admin: Ann Lee");
  assert.match(t.shown(), /Remove your own admin role\?/);
  await t.press("Yes, remove admin");
  assert.deepEqual(sent, ["find ann@example.com", `DELETE admin ${ANN}`]);
  assert.ok(t.shown().includes(LAST_ADMIN));
  assert.equal(t.h.focused, "p[alert]");
  t.button("Remove admin: Ann Lee");
});

const entry = (id: number, action: string, over: Partial<AuditEntry> = {}): AuditEntry => ({
  id,
  at: "2026-12-24T15:30:00Z",
  actor: ANN,
  subject: BOB,
  action,
  detail: { role: "director" },
  actorName: "Ann Lee",
  subjectName: "Bob Ray",
  ...over,
});

test("audit: newest first, Show older reads the next page, the action filter and a name filter send what they say", async () => {
  const { client, sent } = fakeClient({
    audit: (before, filter) => {
      if (filter?.account === BOB) return { ok: true, data: { entries: [entry(4, "role.revoked")], nextBefore: null, actions: ["role.granted", "role.revoked"] } };
      if (before === undefined) return { ok: true, data: { entries: [entry(9, "role.granted"), entry(8, "role.granted", { actor: null, actorName: null, subject: null, subjectName: null, action: "audit.purged", detail: { purged: 3 } })], nextBefore: 8, actions: ["audit.purged", "role.granted", "role.revoked"] } };
      return { ok: true, data: { entries: [entry(5, "role.revoked", { subjectName: null })], nextBefore: null, actions: ["audit.purged", "role.granted", "role.revoked"] } };
    },
  });
  const t = await draw("AdminAudit", ready(["player", "admin"], client));
  assert.deepEqual(sent, ["audit before=- action=- account=-"], "the first page reads once it is drawn");
  const shown = t.shown();
  assert.match(shown, /Gave a role/);
  assert.match(shown, /By Ann Lee to Bob Ray/);
  assert.match(shown, /role: director/);
  assert.match(shown, /By Runout/, "the retention job");
  assert.match(shown, /Cleared old log entries/);
  const list = text(t.all().find((n) => n.type === "ol"));
  assert.ok(list.indexOf("Gave a role") < list.indexOf("Cleared old log entries"), "newest first");
  const options = t.all().filter((n) => n.type === "option").map((n) => text(n));
  assert.deepEqual(options, ["All actions", "Cleared old log entries", "Gave a role", "Took a role away"]);

  await t.press("Show older entries");
  assert.deepEqual(sent.at(-1), "audit before=8 action=- account=-");
  assert.match(t.shown(), /Account b0b00000/, "a gone account shows by its short id");
  assert.equal(t.all().filter((n) => n.type === "button" && text(n) === "Show older entries").length, 0, "the end of the log");

  await t.choose("role.granted");
  assert.deepEqual(sent.at(-1), "audit before=- action=role.granted account=-");
  await t.press("Show only entries for Bob Ray");
  assert.deepEqual(sent.at(-1), "audit before=- action=role.granted account=" + BOB, "the name filter keeps the action filter");
  assert.match(t.shown(), /Only entries for Bob Ray/);
  assert.equal(t.h.focused, "h2", "focus moves to the list's heading");
  await t.press("Show everyone");
  assert.deepEqual(sent.at(-1), "audit before=- action=role.granted account=-");
  const text0 = JSON.stringify(t.h.tree);
  assert.equal(text0.includes(BOB), false, "no whole id anywhere on the page");
});

test("audit: an account in the address (?account=, from People and roles) filters from the first read", async () => {
  (globalThis as unknown as { window: { location: { search: string } } }).window.location.search = `?account=${BOB}`;
  const { client, sent } = fakeClient({ audit: () => ({ ok: true, data: { entries: [entry(4, "role.revoked")], nextBefore: null, actions: ["role.revoked"] } }) });
  const t = await draw("AdminAudit", ready(["player", "admin"], client));
  (globalThis as unknown as { window: { location: { search: string } } }).window.location.search = "";
  assert.deepEqual(sent, [`audit before=- action=- account=${BOB}`]);
  assert.match(t.shown(), /Only entries for Bob Ray/, "named from the entries");
});
