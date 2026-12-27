// A hall's one upcoming list on the phone: the hall screen (app/venues/[id].tsx) draws each
// row with components/finder/hall-event-row.tsx, pressed here in Node with its imports swapped
// for stand-ins. Each row says its kind (a Runout event at the hall, or posted by the hall), a
// Runout event with only a day shows its day and no time, and a Runout event opens its event
// screen, where players sign up. The Events tab row and Home's Near you read the same rows.

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import type { VenueDetailReply, VenueEvent, FinderResult } from "@runout/api/venue-finder-contract";
import type { UpcomingEvent } from "@runout/api/upcoming-contract";
import { NO_TIME } from "@runout/api/hall-events-view";
import { dayLabel, localDay, nearWhen, nearYou } from "../components/home/model.ts";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const TO = "America/Toronto";

const row = (over: Partial<VenueEvent>): VenueEvent => ({
  id: "p1",
  title: "League night",
  startsAt: "2026-12-19T23:00:00.000Z",
  endsAt: null,
  eventId: null,
  note: "",
  kind: "posted",
  day: null,
  postedIds: ["p1"],
  ...over,
});
const sunday = row({ id: "runout-sunday01", title: "Sunday 9-Ball", startsAt: "2026-12-20T05:00:00.000Z", eventId: "sunday01", kind: "runout", day: "2026-12-20", postedIds: [], note: "Cash only" });

type El = { type: unknown; props: Record<string, unknown> };
const named = (names: string[]) => names.map((n) => `export function ${n}() { return null; }`).join("\n");
const STUBS: Record<string, string> = {
  "react/jsx-runtime": `export const Fragment = "Fragment"; export function jsx(type, props) { return { type, props }; } export const jsxs = jsx;`,
  "react-native": `export const View = "View"; export const Pressable = "Pressable";`,
  "lucide-react-native": named(["ChevronRight"]),
  "expo-router": `export const router = { push: (p) => globalThis.__hallRowPushed.push(p) };`,
  "./badge": named(["Badge"]),
  "@/components/ui/icon": named(["Icon"]),
  "@/components/ui/text": named(["Text"]),
};
const REALS: Record<string, string> = {
  "@runout/api/hall-events-view": pathToFileURL(join(here, "../../packages/api/src/hall-events-view.ts")).href,
};
const dir = mkdtempSync(join(tmpdir(), "hall-events-"));
after(() => rmSync(dir, { recursive: true, force: true }));
let n = 0;

type RowMod = {
  HallEventRow: (p: { event: VenueEvent; timezone: string }) => El;
  hallEventTarget: (e: Pick<VenueEvent, "eventId">) => string | null;
  hallEventLabel: (e: VenueEvent, tz: string) => string;
};

async function loadRow(): Promise<RowMod> {
  const out = ts.transpileModule(readFileSync(join(here, "components/finder/hall-event-row.tsx"), "utf8"), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const code = out.replace(/from\s+["']([^"']+)["']/g, (_m, spec: string) => {
    if (REALS[spec]) return `from ${JSON.stringify(REALS[spec])}`;
    assert.ok(spec in STUBS, `the row imports ${spec}, which this test doesn't know`);
    const stub = join(dir, `stub-${n++}.mjs`);
    writeFileSync(stub, STUBS[spec]);
    return `from ${JSON.stringify(pathToFileURL(stub).href)}`;
  });
  const file = join(dir, `row-${n++}.mjs`);
  writeFileSync(file, code);
  return (await import(pathToFileURL(file).href)) as RowMod;
}

const isEl = (v: unknown): v is El => typeof v === "object" && v !== null && "type" in v && "props" in v;
function all(node: unknown, out: El[] = []): El[] {
  if (Array.isArray(node)) node.forEach((x) => all(x, out));
  else if (isEl(node)) {
    out.push(node);
    for (const v of Object.values(node.props)) if (v && typeof v === "object") all(v, out);
  }
  return out;
}
const textOf = (node: unknown): string =>
  typeof node === "string" ? node : Array.isArray(node) ? node.map(textOf).join(" ") : isEl(node) ? textOf(node.props.children) : "";
const kind = (e: El) => (typeof e.type === "function" ? e.type.name : String(e.type));

test("a Runout row: its kind on a filled badge, only its day, its note, Sign up, and a tap opens its event screen", async () => {
  const { HallEventRow } = await loadRow();
  const pushed: string[] = [];
  (globalThis as Record<string, unknown>).__hallRowPushed = pushed;
  const tree = HallEventRow({ event: sunday, timezone: TO });
  assert.equal(tree.type, "Pressable");
  assert.equal(tree.props.role, "link");
  const shown = textOf(tree);
  assert.match(shown, /Sunday 9-Ball/);
  assert.match(shown, /Runout event/);
  assert.match(shown, /Sun, Dec 20/);
  assert.doesNotMatch(shown, /12:00/, "never a made-up midnight");
  assert.match(shown, /Cash only/);
  assert.match(shown, /Sign up/);
  const badge = all(tree).find((e) => kind(e) === "Badge")!;
  assert.equal(badge.props.variant, "default");
  assert.equal(tree.props.accessibilityLabel, "Sunday 9-Ball, Runout event, Sun, Dec 20, Cash only");
  assert.equal(tree.props.accessibilityHint, "Opens the event, where you can sign up");
  (tree.props.onPress as () => void)();
  assert.deepEqual(pushed, ["/event/sunday01"]);
});

test("a post: outline badge, its time, no Sign up; it opens only when it links a Runout event", async () => {
  const { HallEventRow, hallEventTarget } = await loadRow();
  const pushed: string[] = [];
  (globalThis as Record<string, unknown>).__hallRowPushed = pushed;
  const plain = HallEventRow({ event: row({}), timezone: TO });
  assert.equal(plain.type, "View");
  assert.equal(plain.props.onPress, undefined);
  assert.match(textOf(plain), /Posted by the hall/);
  assert.match(textOf(plain), /Sat, Dec 19, 6:00/);
  assert.doesNotMatch(textOf(plain), /Sign up/);
  assert.equal(all(plain).find((e) => kind(e) === "Badge")!.props.variant, "outline");
  const linked = HallEventRow({ event: row({ eventId: "garage01" }), timezone: TO });
  assert.equal(linked.type, "Pressable");
  assert.doesNotMatch(textOf(linked), /Sign up/);
  (linked.props.onPress as () => void)();
  assert.deepEqual(pushed, ["/event/garage01"]);
  assert.equal(hallEventTarget({ eventId: "a/b?c" }), "/event/a%2Fb%3Fc");
  assert.equal(hallEventTarget({ eventId: null }), null);
});

test("a Runout row that is live says Live now, not Sign up; a bad hall zone still draws the row", async () => {
  const { HallEventRow } = await loadRow();
  const live = HallEventRow({ event: { ...sunday, live: true }, timezone: TO });
  assert.match(textOf(live), /Live now/);
  assert.doesNotMatch(textOf(live), /Sign up/);
  assert.equal(live.props.accessibilityHint, "Opens the event");
  // A post (never live) and a Runout row that isn't live keep their words.
  assert.match(textOf(HallEventRow({ event: sunday, timezone: TO })), /Sign up/);
  // A stored zone that isn't one reads as the default (Toronto), never a RangeError.
  const odd = HallEventRow({ event: row({}), timezone: "Mars/Olympus_Mons" });
  assert.match(textOf(odd), /Sat, Dec 19, 6:00/);
});

test("the hall screen draws every event with the shared row and tells its owner what to post", () => {
  const src = readFileSync(join(here, "app/venues/[id].tsx"), "utf8");
  assert.match(src, /events\.map\(\(e\) => <HallEventRow key=\{e\.id\} event=\{e\} timezone=\{v\.timezone\} \/>\)/);
  assert.match(src, /canEdit \? <Text variant="caption">\{POST_HINT\}/);
  assert.doesNotMatch(src, /eventWhen\(/, "no second way of writing when");
});

test("the Events tab row: a day-only Runout event says Time not set, a post says Posted by the hall", () => {
  const src = readFileSync(join(here, "components/finder/event-row.tsx"), "utf8");
  assert.match(src, /const time = hallEventTime\(event, event\.hall\.timezone\);/);
  assert.match(src, /event\.kind === "posted" && !event\.eventId \?/);
  assert.equal(NO_TIME, "Time not set");
});

const hall = (id: string, timezone = TO): FinderResult => ({ id, name: `Hall ${id}`, city: "Toronto", timezone, distanceKm: 1.2, upcomingEvents: 1, openNow: true }) as FinderResult;
const detail = (v: FinderResult, events: VenueEvent[]): VenueDetailReply => ({ venue: v, events, openNow: true, canEdit: false, undatedRunout: 0 });

test("Home's Near you keeps a day-only Runout event all its day at the hall, and says only the day", () => {
  const h = hall("h1");
  const details = new Map([[h.id, { ok: true as const, data: detail(h, [sunday]) }]]);
  // Sunday 22:00 in Toronto: still listed (a 6-hour rule from midnight would have dropped it at 06:00).
  const late = new Date("2026-12-21T03:00:00Z");
  const items = nearYou([h], details as never, late);
  assert.deepEqual(items.map((i) => [i.title, i.day, i.eventId]), [["Sunday 9-Ball", "2026-12-20", "sunday01"]]);
  // Only the day, in the phone's own words for it (Today, a weekday or a date), never a time.
  assert.equal(nearWhen(items[0], late, "en-CA"), dayLabel("2026-12-20", localDay(late), "en-CA"));
  assert.doesNotMatch(nearWhen(items[0], late, "en-CA") ?? "", /\d:\d\d/);
  // Monday 00:01 in Toronto: over.
  assert.deepEqual(nearYou([h], details as never, new Date("2026-12-21T05:01:00Z")), []);
  // A timed row keeps its time.
  const timed = nearYou([h], new Map([[h.id, { ok: true as const, data: detail(h, [row({})]) }]]) as never, new Date("2026-12-19T20:00:00Z"));
  assert.equal(timed[0].day, null);
  assert.match(nearWhen(timed[0], new Date("2026-12-19T20:00:00Z"), "en-CA") ?? "", /\d:\d\d/);
});

test("the upcoming contract's rows carry the hall page's kind and day", () => {
  const e: UpcomingEvent = { ...sunday, hall: { id: "h", name: "Shy", addressLine: "", city: "Toronto", region: "ON", timezone: TO, distanceKm: null }, runout: null };
  assert.deepEqual([e.kind, e.day], ["runout", "2026-12-20"]);
});
