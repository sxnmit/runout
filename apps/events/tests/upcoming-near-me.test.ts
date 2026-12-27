// What a Near me tap on /events (components/upcoming.tsx) reads, sends and writes, pinned by
// running the real component, not by matching its source. The .tsx is transpiled with
// TypeScript, React's hooks are stand-ins kept in slots, JSX comes back as { type, props },
// and the browser is a fake that logs every write it could take: the page address (history,
// location), storage (local, session, cookies), the router, the document, beacons and the
// console. The real upcoming-client and upcoming-view modules run underneath.
//
// So an added write fails here: a replaceState with the spot, a stored location, a console log
// of it, a second request, a router push. The rules:
// - the location is read only on the tap, rounded to 2 decimals, and sent once, with no
//   cookies or sign-in; the exact spot is never anywhere, the rounded one only in that request;
// - the only write is the address dropping the city (replaceState to pagePath(null, days));
// - a refused location clears the old Near me list and searches nothing;
// - leaving the page mid-search cancels the read, and its late answer changes nothing.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import type { UpcomingEvent, UpcomingReply } from "@runout/api/upcoming-contract";
import { LAST_CITY_KEY, LOCATION_REFUSED, NO_LOCATION } from "../lib/upcoming-view.ts";

const root = new URL("..", import.meta.url).pathname;
const repo = new URL("../../..", import.meta.url).pathname;

// The exact spot the fake browser gives, and the rounded one the request may carry.
const EXACT = { latitude: 43.653226, longitude: -79.383184 };
const ROUNDED = { latitude: "43.65", longitude: "-79.38" };
/** Any trace of the spot, rounded or exact. */
const ANY_SPOT = /43[.,]65|79[.,]38|43653|79383/;

const NOW = Date.parse("2026-12-19T01:00:00Z");

type Node = { type: unknown; props: Record<string, unknown> };
type Effect = { deps: unknown[] | undefined; run: () => void | (() => void) };
type Held = { deps: unknown[] | undefined; cleanup?: void | (() => void) };

/** React stand-in: hooks in slots, a render that expands function components and runs changed effects after it. */
class Harness {
  slots: unknown[] = [];
  at = 0;
  pending: { slot: number; effect: Effect }[] = [];
  tree: unknown = null;
  rendering = false;
  again = false;
  unmounted = false;
  /** setState calls after the page was left (React drops them; a correct page makes none). */
  lateSets = 0;
  draw: () => unknown;
  router: Record<string, (...a: unknown[]) => void>;
  constructor(draw: () => unknown, router: Record<string, (...a: unknown[]) => void>) {
    this.draw = draw;
    this.router = router;
  }

  useState<T>(init: T | (() => T)): [T, (v: T | ((p: T) => T)) => void] {
    const slot = this.at++;
    if (!(slot in this.slots)) this.slots[slot] = typeof init === "function" ? (init as () => T)() : init;
    const set = (v: T | ((p: T) => T)) => {
      if (this.unmounted) {
        this.lateSets++;
        return;
      }
      this.slots[slot] = typeof v === "function" ? (v as (p: T) => T)(this.slots[slot] as T) : v;
      this.render();
    };
    return [this.slots[slot] as T, set];
  }
  useRef<T>(init: T): { current: T } {
    const slot = this.at++;
    if (!(slot in this.slots)) this.slots[slot] = { current: init };
    return this.slots[slot] as { current: T };
  }
  useEffect(run: Effect["run"], deps?: unknown[]) {
    const slot = this.at++;
    const held = this.slots[slot] as Held | undefined;
    if (!held || !deps || !same(held.deps ?? [], deps)) this.pending.push({ slot, effect: { deps, run } });
  }
  useTransition(): [boolean, (fn: () => void) => void] {
    return [false, (fn) => fn()];
  }

  render() {
    if (this.unmounted) return;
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
      for (const { slot, effect } of this.pending) {
        const held = this.slots[slot] as Held | undefined;
        if (typeof held?.cleanup === "function") held.cleanup();
        this.slots[slot] = { deps: effect.deps, cleanup: effect.run() } satisfies Held;
      }
    } while (this.again);
    this.rendering = false;
  }

  /** Leaves the page: every effect's cleanup runs, and later state changes are counted, not drawn. */
  unmount() {
    for (const held of this.slots) {
      const cleanup = (held as Held | undefined)?.cleanup;
      if (held && typeof held === "object" && "deps" in held && typeof cleanup === "function") cleanup();
    }
    this.unmounted = true;
  }
}

const same = (a: unknown[], b: unknown[]) => a.length === b.length && a.every((x, i) => Object.is(x, b[i]));

/** Function components (Results, EventRow, Link) drawn into plain nodes. */
function expand(n: unknown): unknown {
  if (!n || typeof n !== "object") return n;
  if (Array.isArray(n)) return n.map(expand);
  const node = n as Node;
  if (typeof node.type === "function") return expand((node.type as (p: unknown) => unknown)(node.props));
  return { type: node.type, props: { ...node.props, children: expand(node.props?.children) } };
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
/** Every string and number in the drawn page, props included (an aria-label, a data- attribute, an href). */
function everything(n: unknown, out: string[] = []): string[] {
  if (n === null || n === undefined || typeof n === "boolean" || typeof n === "function") return out;
  if (typeof n === "string" || typeof n === "number") {
    out.push(String(n));
    return out;
  }
  if (Array.isArray(n)) {
    n.forEach((c) => everything(c, out));
    return out;
  }
  if (typeof n === "object") for (const v of Object.values(n as object)) everything(v, out);
  return out;
}

// ---------------------------------------------------------------------------
// The fake browser: every write it could take goes in `writes`.
// ---------------------------------------------------------------------------

type Write = [string, unknown[]];
type Sent = { url: string; init: RequestInit | undefined; answer: (reply: UpcomingReply) => void };
type GeoCall = { ok: (pos: unknown) => void; fail: (err: { code: number }) => void; options: unknown };

function fakeStorage(name: string, writes: Write[]) {
  const kept = new Map<string, string>();
  const api = {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => {
      writes.push([`${name}.setItem`, [k, v]]);
      kept.set(k, String(v));
    },
    removeItem: (k: string) => {
      writes.push([`${name}.removeItem`, [k]]);
      kept.delete(k);
    },
    clear: () => writes.push([`${name}.clear`, []]),
    key: () => null,
    get length() {
      return kept.size;
    },
  };
  const storage = new Proxy(api, {
    set(_t, k, v) {
      writes.push([`${name}.${String(k)}=`, [v]]);
      return true;
    },
  });
  return { storage, kept };
}

/** A proxy that logs every property set on it (window.name = ..., document.title = ...). */
function logged<T extends object>(name: string, target: T, writes: Write[]): T {
  return new Proxy(target, {
    set(t, k, v) {
      writes.push([`${name}.${String(k)}=`, [v]]);
      (t as Record<string | symbol, unknown>)[k] = v;
      return true;
    },
  });
}

function browser({ geolocation = true, stored = null as string | null } = {}) {
  const writes: Write[] = [];
  const sent: Sent[] = [];
  const geo: GeoCall[] = [];
  const local = fakeStorage("localStorage", writes);
  const session = fakeStorage("sessionStorage", writes);
  if (stored) local.kept.set(LAST_CITY_KEY, stored);
  const history = {
    replaceState: (...a: unknown[]) => writes.push(["history.replaceState", a]),
    pushState: (...a: unknown[]) => writes.push(["history.pushState", a]),
    back: () => writes.push(["history.back", []]),
    go: (...a: unknown[]) => writes.push(["history.go", a]),
    state: null,
    length: 1,
  };
  const location = logged(
    "location",
    {
      pathname: "/events",
      search: "?city=Toronto",
      hash: "",
      href: "https://runout.test/events?city=Toronto",
      origin: "https://runout.test",
      assign: (...a: unknown[]) => writes.push(["location.assign", a]),
      replace: (...a: unknown[]) => writes.push(["location.replace", a]),
      reload: () => writes.push(["location.reload", []]),
    },
    writes,
  );
  const document = logged(
    "document",
    {
      title: "Pool events in Toronto · Runout",
      get cookie() {
        return "";
      },
      set cookie(v: string) {
        writes.push(["document.cookie", [v]]);
      },
    },
    writes,
  );
  const navigator: Record<string, unknown> = {
    sendBeacon: (...a: unknown[]) => {
      writes.push(["navigator.sendBeacon", a]);
      return true;
    },
    userAgent: "test",
  };
  if (geolocation) {
    navigator.geolocation = {
      getCurrentPosition: (ok: GeoCall["ok"], fail: GeoCall["fail"], options: unknown) => geo.push({ ok, fail, options }),
      watchPosition: (...a: unknown[]) => {
        writes.push(["geolocation.watchPosition", a]);
        return 1;
      },
      clearWatch: () => undefined,
    };
  }
  const fetch = (url: string | URL | Request, init?: RequestInit) =>
    new Promise<Response>((resolve) => {
      // Answers when the test says, whatever the signal: a late answer must still be ignored.
      sent.push({ url: String(url), init, answer: (reply) => resolve(new Response(JSON.stringify({ data: reply }), { status: 200, headers: { "content-type": "application/json" } })) });
    });
  const window = logged(
    "window",
    { localStorage: local.storage, sessionStorage: session.storage, history, location, document, navigator, fetch, addEventListener: () => undefined, removeEventListener: () => undefined },
    writes,
  );
  const router = {
    push: (...a: unknown[]) => writes.push(["router.push", a]),
    replace: (...a: unknown[]) => writes.push(["router.replace", a]),
    refresh: (...a: unknown[]) => writes.push(["router.refresh", a]),
    prefetch: (...a: unknown[]) => writes.push(["router.prefetch", a]),
    back: () => writes.push(["router.back", []]),
  };

  // Install as globals for the component (and the real fetchUpcoming, which uses the global fetch).
  const g = globalThis as unknown as Record<string, unknown>;
  const names = ["window", "document", "localStorage", "sessionStorage", "history", "location", "fetch", "navigator"] as const;
  const before = new Map(names.map((n) => [n, Object.getOwnPropertyDescriptor(globalThis, n)]));
  const values: Record<(typeof names)[number], unknown> = { window, document, localStorage: local.storage, sessionStorage: session.storage, history, location, fetch, navigator };
  for (const n of names) Object.defineProperty(globalThis, n, { value: values[n], configurable: true, writable: true });
  const consoleBefore = { ...console };
  for (const level of ["log", "info", "warn", "error", "debug", "trace"] as const) {
    (console as unknown as Record<string, unknown>)[level] = (...a: unknown[]) => writes.push([`console.${level}`, a]);
  }
  const restore = () => {
    for (const n of names) {
      const d = before.get(n);
      if (d) Object.defineProperty(globalThis, n, d);
      else delete g[n];
    }
    Object.assign(console, consoleBefore);
  };
  return { writes, sent, geo, local, session, router, restore };
}

// ---------------------------------------------------------------------------
// Loading the real component.
// ---------------------------------------------------------------------------

let loads = 0;
async function loadPage(h: { current: Harness | null }) {
  const src = readFileSync(join(root, "components/upcoming.tsx"), "utf8");
  let js = ts.transpileModule(src, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const n = ++loads;
  (globalThis as unknown as Record<string, unknown>)[`__upcomingHarness${n}`] = h;
  const mod = (body: string) => `data:text/javascript,${encodeURIComponent(body)}`;
  const H = `globalThis.__upcomingHarness${n}.current`;
  const stand: Record<string, string> = {
    react: mod(
      `export const useState = (...a) => ${H}.useState(...a); export const useRef = (...a) => ${H}.useRef(...a);` +
        ` export const useEffect = (...a) => ${H}.useEffect(...a); export const useTransition = () => ${H}.useTransition();`,
    ),
    "react/jsx-runtime": mod(`export const jsx = (type, props) => ({ type, props }); export const jsxs = jsx; export const Fragment = "fragment";`),
    "next/link": mod(`export default function Link(props) { return { type: "a", props }; }`),
    "next/navigation": mod(`export const useRouter = () => ${H}.router;`),
    "@/components/site-nav": mod(`export function SiteHeader() { return null; }`),
    "@runout/api/upcoming-client": pathToFileURL(join(repo, "packages/api/src/upcoming-client.ts")).href,
    "@runout/api/hall-events-view": pathToFileURL(join(repo, "packages/api/src/hall-events-view.ts")).href,
    "@/lib/upcoming-view": pathToFileURL(join(root, "lib/upcoming-view.ts")).href,
  };
  // Style sheets draw nothing here.
  js = js.replace(/^import "[^"]+\.css";$/gm, "");
  js = js.replace(/from "([^"]+)"/g, (_m, spec: string) => {
    // A new import (an analytics or error library, say) is a new place the spot could go: give it a stand-in on purpose.
    if (!(spec in stand)) throw new Error(`components/upcoming.tsx imports ${spec}, which this test has no stand-in for`);
    return `from "${stand[spec]}"`;
  });
  assert.doesNotMatch(js, /^import "/m, "an import with no stand-in");
  return (await import(mod(js))) as { UpcomingEvents: (p: unknown) => unknown };
}

const event = (over: Partial<UpcomingEvent> = {}): UpcomingEvent => ({
  id: "ve-1",
  title: "Friday 9-ball",
  startsAt: new Date(NOW + 2 * 60 * 60 * 1000).toISOString(),
  endsAt: null,
  note: "",
  eventId: null,
  hall: { id: "hall-1", name: "Shy Lounge", addressLine: "1 King St W", city: "Toronto", region: "ON", timezone: "America/Toronto", distanceKm: null },
  runout: null,
  kind: "posted",
  day: null,
  ...over,
});
const cityReply: UpcomingReply = { mode: "city", city: "Toronto", events: [event({ id: "city-1", title: "Thursday 8-ball" })], truncated: false } as UpcomingReply;
const nearReply = (title: string): UpcomingReply =>
  ({ mode: "near", city: null, events: [event({ id: `near-${title}`, title, hall: { ...event().hall, distanceKm: 2.4 } })], truncated: false }) as UpcomingReply;

async function mount(opts: { city: string | null; days?: number; geolocation?: boolean; stored?: string | null }) {
  const b = browser({ geolocation: opts.geolocation, stored: opts.stored ?? null });
  const holder: { current: Harness | null } = { current: null };
  const { UpcomingEvents } = await loadPage(holder);
  const props = { city: opts.city, days: opts.days ?? 30, initial: opts.city ? { ok: true, data: cityReply } : null, now: NOW };
  const h = new Harness(() => ({ type: UpcomingEvents, props }), b.router);
  holder.current = h;
  h.render();
  const press = (label: string) => {
    const button = nodes(h.tree).find((x) => x.type === "button" && text(x).trim() === label);
    assert.ok(button, `no "${label}" button`);
    assert.notEqual(button.props.disabled, true, `"${label}" is disabled`);
    (button.props.onClick as () => void)();
  };
  return { ...b, h, press, page: () => text(h.tree) };
}

const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
};
const spot = () => ({ coords: { ...EXACT, accuracy: 12, altitude: null, altitudeAccuracy: null, heading: null, speed: null }, timestamp: NOW });

test("a Near me tap reads the location once, sends only the rounded spot, and writes nothing but the address without the city", async (t) => {
  const b = await mount({ city: "Toronto" });
  t.after(b.restore);
  assert.match(b.page(), /Thursday 8-ball/, "the city's list is drawn first");
  // Nothing is read or written before the tap.
  assert.equal(b.geo.length, 0);
  assert.deepEqual(b.writes, []);

  b.press("Use my location");
  assert.equal(b.geo.length, 1, "one location read, on the tap");
  assert.deepEqual(b.geo[0].options, { enableHighAccuracy: false, timeout: 15_000, maximumAge: 5 * 60_000 });
  assert.equal(b.sent.length, 0, "nothing sent before the browser answers");
  b.geo[0].ok(spot());
  await settle();

  // One request: the rounded spot, the distance and the window's end; no cookies, no headers, no body.
  assert.equal(b.sent.length, 1);
  const url = new URL(b.sent[0].url, "https://runout.test");
  assert.equal(url.pathname, "/api/v1/events/upcoming");
  assert.deepEqual([...url.searchParams.keys()].sort(), ["latitude", "longitude", "radiusKm", "to"]);
  assert.equal(url.searchParams.get("latitude"), ROUNDED.latitude);
  assert.equal(url.searchParams.get("longitude"), ROUNDED.longitude);
  assert.equal(url.searchParams.get("radiusKm"), "25");
  const init = b.sent[0].init ?? {};
  assert.deepEqual(Object.keys(init).sort(), ["credentials", "method", "signal"]);
  assert.equal(init.credentials, "omit");
  assert.equal(init.method, "GET");

  b.sent[0].answer(nearReply("Near tonight"));
  await settle();
  assert.match(b.page(), /Near tonight/);
  assert.match(b.page(), /1 event within 25 km of you/);
  assert.doesNotMatch(b.page(), /Thursday 8-ball/, "the city's list is gone");

  // A new window re-asks the same rounded spot; the address follows the window, still with no spot.
  b.press("7 days");
  await settle();
  assert.equal(b.sent.length, 2);
  const again = new URL(b.sent[1].url, "https://runout.test");
  assert.equal(again.searchParams.get("latitude"), ROUNDED.latitude);
  assert.equal(again.searchParams.get("longitude"), ROUNDED.longitude);
  b.sent[1].answer(nearReply("Near this week"));
  await settle();
  assert.match(b.page(), /Near this week/);
  assert.equal(b.geo.length, 1, "the location is not read again for a new window");

  // The only writes, exactly: the address drops the city each time. Any other write fails here.
  assert.deepEqual(b.writes, [
    ["history.replaceState", [null, "", "/events"]],
    ["history.replaceState", [null, "", "/events?days=7"]],
  ]);
  assert.deepEqual([...b.local.kept.entries()], [], "nothing stored");
  assert.deepEqual([...b.session.kept.entries()], [], "nothing stored");
  // The spot, rounded or exact, is nowhere but those two requests: not in a write, not on the page.
  for (const [what, args] of b.writes as Write[]) assert.doesNotMatch(JSON.stringify(args), ANY_SPOT, `${what} holds the spot`);
  assert.doesNotMatch(everything(b.h.tree).join("\n"), ANY_SPOT, "the page shows the spot");
  for (const s of b.sent) assert.doesNotMatch(s.url, /43\.653|79\.383/, "the exact spot was sent");
});

test("a refused location clears the old Near me list, says nothing was searched, and sends nothing", async (t) => {
  const b = await mount({ city: "Toronto" });
  t.after(b.restore);
  b.press("Use my location");
  b.geo[0].ok(spot());
  await settle();
  b.sent[0].answer(nearReply("Near tonight"));
  await settle();
  assert.match(b.page(), /Near tonight/);

  b.press("Use my location");
  assert.equal(b.geo.length, 2);
  b.geo[1].fail({ code: 1 });
  await settle();
  assert.equal(b.sent.length, 1, "nothing searched");
  const alert = nodes(b.h.tree).find((x) => x.props.role === "alert" && text(x) === LOCATION_REFUSED);
  assert.ok(alert, "the refusal is said in an alert");
  assert.doesNotMatch(b.page(), /Near tonight/, "the old Near me list would contradict 'nothing was searched'");
  assert.doesNotMatch(b.page(), /Thursday 8-ball/);
  assert.ok(!nodes(b.h.tree).some((x) => x.type === "button" && text(x) === "Try again"), "no retry of a search that never ran");
  assert.deepEqual(b.writes, [["history.replaceState", [null, "", "/events"]]]);
});

test("leaving the page mid-search cancels the read, and its late answer changes nothing", async (t) => {
  const b = await mount({ city: "Toronto" });
  t.after(b.restore);
  b.press("Use my location");
  b.geo[0].ok(spot());
  await settle();
  assert.equal(b.sent.length, 1);
  const signal = b.sent[0].init?.signal;
  assert.ok(signal);
  assert.equal(signal.aborted, false);

  b.h.unmount();
  assert.equal(signal.aborted, true, "the read is cancelled when the page goes");
  b.sent[0].answer(nearReply("Too late"));
  await settle();
  assert.equal(b.h.lateSets, 0, "a cancelled read's answer must not be applied");
  assert.deepEqual(b.writes, [["history.replaceState", [null, "", "/events"]]]);
});

test("a browser with no location says so and sends nothing", async (t) => {
  const b = await mount({ city: "Toronto", geolocation: false });
  t.after(b.restore);
  b.press("Use my location");
  await settle();
  assert.equal(b.sent.length, 0);
  assert.ok(nodes(b.h.tree).some((x) => x.props.role === "alert" && text(x) === NO_LOCATION));
  assert.match(b.page(), /Thursday 8-ball/, "the city's list stays");
  assert.deepEqual(b.writes, []);
});

test("a bare /events opens on the last typed city only, and never reads the location", async (t) => {
  const b = await mount({ city: null, stored: "Hamilton" });
  t.after(b.restore);
  assert.equal(b.geo.length, 0);
  assert.equal(b.sent.length, 0);
  assert.deepEqual(b.writes, [["router.replace", ["/events?city=Hamilton"]]]);
});
