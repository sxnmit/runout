// A hall's one upcoming list on the web (components/hall-events.tsx), pressed for real with
// tests/mini-react.ts: the hall page marks each row's kind, shows a day-only Runout event by
// its day, and sends players to sign up; the staff editor never offers to remove a Runout
// event, removes an old post folded into one, says when Runout events wait for a date, and
// shows the server's refusal when a Runout event is typed in by hand. The shared words
// (@runout/api/hall-events-view) are checked on their own too.

import test from "node:test";
import assert from "node:assert/strict";
import type { VenueEvent, VenueProfile } from "@runout/api/venue-finder-contract";
import {
  CODE_LABEL,
  dayText,
  hallEventTime,
  hallEventWhen,
  kindText,
  NO_TIME,
  ownerRowText,
  POST_HINT,
  REMOVE_POST,
  undatedText,
} from "@runout/api/hall-events-view";
import { dataUrl, fileUrl, loadModule, Mini, nodes, reactStub, settle, text, type El } from "./mini-react.ts";

const TO = "America/Toronto";
const HALL = "e0000000-0000-4000-8000-0000000000e1";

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
const sunday = row({ id: "runout-sunday01", title: "Sunday 9-Ball", startsAt: "2026-12-20T05:00:00.000Z", eventId: "sunday01", kind: "runout", day: "2026-12-20", postedIds: [] });
const folded = row({ id: "runout-monday01", title: "Monday Scotch", startsAt: "2026-12-22T00:00:00.000Z", eventId: "monday01", kind: "runout", note: "Cash only", postedIds: ["old1", "old2"] });
const linkedPost = row({ id: "p2", title: "Garage Open", eventId: "garage01", postedIds: ["p2"] });

test("the shared words: a day-only Runout event shows its day and no time; kinds and owner notes in plain words", () => {
  assert.equal(dayText("2026-12-20"), "Sun, Dec 20");
  assert.equal(hallEventWhen(sunday, TO), "Sun, Dec 20");
  assert.equal(hallEventWhen(sunday, "Asia/Tokyo"), "Sun, Dec 20", "a day is the hall's day, whatever zone reads it");
  assert.match(hallEventWhen(row({}), TO), /^Sat, Dec 19, 6:00/);
  assert.equal(hallEventTime(sunday, TO), NO_TIME);
  assert.match(hallEventTime(row({}), TO), /^6:00/);
  assert.equal(kindText(sunday), "Runout event");
  assert.equal(kindText(row({})), "Posted by the hall");
  assert.match(ownerRowText(sunday), /listed by itself/);
  assert.match(ownerRowText(folded), /earlier post of it is folded in/);
  assert.match(ownerRowText(linkedPost), /at no hall yet/);
  assert.equal(ownerRowText(row({})), "Posted by you.");
  assert.equal(undatedText(0), null);
  assert.equal(undatedText(1), "1 Runout event at this hall has no date yet, so it isn't listed. It shows here once its director adds one.");
  assert.equal(undatedText(3), "3 Runout events at this hall have no date yet, so they aren't listed. They show here once their directors add one.");
  for (const words of [POST_HINT, CODE_LABEL, REMOVE_POST, NO_TIME]) assert.doesNotMatch(words, /\u2014/, "no em dashes");
});

type Mod = {
  HallEventsList: (p: { events: VenueEvent[]; timezone: string; statuses: Record<string, string> }) => El;
  EventsEditor: (p: { venue: VenueProfile; events: VenueEvent[]; undated: number; api: unknown; onChange: () => Promise<void> }) => El;
};

async function load() {
  const holder: { current: Mini | null } = { current: null };
  const mod = await loadModule<Mod>("components/hall-events.tsx", {
    ...reactStub(holder),
    "next/link": dataUrl(`export default function Link(props) { return { type: "a", props }; }`),
    "@runout/api/hall-events-view": fileUrl("../../packages/api/src/hall-events-view.ts"),
    "@/lib/venue-form": fileUrl("lib/venue-form.ts"),
    "@/lib/venue-event-link": fileUrl("lib/venue-event-link.ts"),
  });
  return { mod, holder };
}

test("hall page: each row says its kind; a Runout event links to its sign-up page with a Sign up link, a post doesn't", async () => {
  const { mod, holder } = await load();
  const m = new Mini(() => ({ type: mod.HallEventsList, props: { events: [row({}), sunday, linkedPost], timezone: TO, statuses: {} } }));
  holder.current = m;
  m.render();
  const shown = text(m.tree);
  assert.match(shown, /League night.*Posted by the hall.*Sat, Dec 19, 6:00/);
  assert.match(shown, /Sunday 9-Ball.*Runout event.*Sun, Dec 20/);
  assert.doesNotMatch(shown, /Sun, Dec 20, 12:00/, "never a made-up midnight");
  const links = nodes(m.tree).filter((x) => x.type === "a");
  assert.deepEqual(
    links.map((l) => [text(l), l.props.href]),
    [
      ["Sunday 9-Ball", "/join/sunday01"],
      ["Sign up", "/join/sunday01"],
      ["Garage Open", "/join/garage01"],
    ],
  );
  assert.equal(nodes(m.tree).find((x) => x.type === "a" && text(x) === "Sign up")?.props["aria-label"], "Sign up for Sunday 9-Ball");
  // Once it has started, the row opens the live view and says so, with no Sign up.
  const live = new Mini(() => ({ type: mod.HallEventsList, props: { events: [sunday], timezone: TO, statuses: { sunday01: "running" } } }));
  holder.current = live;
  live.render();
  assert.deepEqual(nodes(live.tree).filter((x) => x.type === "a").map((l) => [text(l), l.props.href]), [["Sunday 9-Ball", "/live/sunday01"]]);
  assert.match(text(live.tree), /Live now/);
  // An empty hall says so.
  const none = new Mini(() => ({ type: mod.HallEventsList, props: { events: [], timezone: TO, statuses: {} } }));
  holder.current = none;
  none.render();
  assert.equal(text(none.tree), "Nothing coming up here yet.");
});

type Call = { name: string; args: unknown[] };

async function editor(events: VenueEvent[], undated: number, answers: { add?: unknown; remove?: (id: string) => unknown } = {}) {
  const { mod, holder } = await load();
  const calls: Call[] = [];
  let reloads = 0;
  const api = {
    addEvent: async (...args: unknown[]) => (calls.push({ name: "addEvent", args }), answers.add ?? { ok: true, data: { id: "new1" } }),
    removeEvent: async (...args: unknown[]) => (calls.push({ name: "removeEvent", args }), answers.remove?.(args[1] as string) ?? { ok: true, data: { id: args[1], deleted: true } }),
  };
  const venue = { id: HALL, timezone: TO } as VenueProfile;
  const m = new Mini(() => ({ type: mod.EventsEditor, props: { venue, events, undated, api, onChange: async () => void reloads++ } }));
  holder.current = m;
  m.render();
  const buttons = () => nodes(m.tree).filter((x) => x.type === "button");
  const press = async (label: string) => {
    const b = buttons().find((x) => text(x) === label);
    assert.ok(b, `no ${label} button`);
    await (b.props.onClick as () => Promise<void> | void)();
    await settle();
  };
  return { m, calls, buttons, press, reloads: () => reloads };
}

test("editor: Runout rows have no Remove; a post folded into one is removed with its own button, by the post ids only", async () => {
  const e = await editor([row({}), sunday, folded], 0);
  const shown = text(e.m.tree);
  assert.match(shown, new RegExp(POST_HINT.replace(/[.,:]/g, ".")));
  assert.match(shown, /Sunday 9-Ball.*Runout event.*listed by itself/);
  // One Remove (the post) and one Remove your old post (the folded row); nothing for the plain Runout row.
  assert.deepEqual(e.buttons().map((b) => [text(b), b.props["aria-label"]]).filter(([t]) => t !== "Post event"), [
    ["Remove", "Remove League night"],
    [REMOVE_POST, `${REMOVE_POST} of Monday Scotch`],
  ]);
  await e.press(REMOVE_POST);
  assert.deepEqual(e.calls, [
    { name: "removeEvent", args: [HALL, "old1"] },
    { name: "removeEvent", args: [HALL, "old2"] },
  ]);
  assert.equal(e.reloads(), 1);
  await e.press("Remove");
  assert.deepEqual(e.calls.at(-1), { name: "removeEvent", args: [HALL, "p1"] });
  // No call ever names a Runout row's id.
  assert.ok(e.calls.every((c) => !String(c.args[1]).startsWith("runout-")));
});

test("editor: a refused removal stops there and says why; nothing reloads", async () => {
  const e = await editor([folded], 0, { remove: (id) => (id === "old1" ? { ok: false, message: "That event isn't on this venue's list any more.", field: null } : undefined) });
  await e.press(REMOVE_POST);
  assert.deepEqual(e.calls.map((c) => c.args[1]), ["old1"]);
  assert.match(text(e.m.tree), /isn't on this venue's list any more/);
  assert.equal(e.reloads(), 0);
});

test("editor: Runout events with no date are counted for staff; none, no line", async () => {
  assert.match(text((await editor([], 2)).m.tree), /2 Runout events at this hall have no date yet/);
  assert.doesNotMatch(text((await editor([], 0)).m.tree), /no date yet/);
});

test("editor: typing in a Runout event that is at a hall shows the server's refusal and keeps the form", async () => {
  const refusal = { ok: false, message: "That Runout event is at this hall, so it's already on the hall's list by itself. Post here only what Runout doesn't run.", field: "eventId" };
  const e = await editor([], 0, { add: refusal });
  assert.match(text(e.m.tree), new RegExp(CODE_LABEL.replace(/[()]/g, ".")));
  const inputs = nodes(e.m.tree).filter((x) => x.type === "input");
  // Name, starts, ends, code, note, in that order.
  const type = (i: number, value: string) => (inputs[i].props.onChange as (ev: { target: { value: string } }) => void)({ target: { value } });
  type(0, "Sunday nine ball");
  type(1, "2026-12-20T19:00");
  type(3, "sunday01");
  e.m.render();
  const form = nodes(e.m.tree).find((x) => x.type === "form")!;
  await (form.props.onSubmit as (ev: { preventDefault(): void }) => Promise<void>)({ preventDefault() {} });
  await settle();
  assert.equal(e.calls.length, 1);
  const [venueId, body] = e.calls[0].args as [string, Record<string, unknown>];
  assert.equal(venueId, HALL);
  assert.deepEqual(body, { title: "Sunday nine ball", startsAt: "2026-12-21T00:00:00.000Z", endsAt: null, eventId: "sunday01", note: "" });
  assert.match(text(e.m.tree), /already on the hall's list by itself/);
  assert.equal(e.reloads(), 0);
  // The typed values stay, so the owner can change them.
  assert.equal(nodes(e.m.tree).filter((x) => x.type === "input")[3].props.value, "sunday01");
});
