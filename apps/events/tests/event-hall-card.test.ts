// The director's hall card and the hall's request list on the web (decision 0050), drawn by
// tests/mini-react.ts and pressed for real. Every call goes to a fake that logs it, so the
// tests check exactly what each tap sends, with which token, and that nothing else is sent.

import test from "node:test";
import assert from "node:assert/strict";
import { dataUrl, fileUrl, loadModule, Mini, nodes, reactStub, settle, text, type El } from "./mini-react.ts";

const EVENT = "evtfri01";
const KEY = "director-key-friday-0123456789abcdef";
const SHY_ACCOUNT = "20000000-0000-4000-8000-000000000001";
const TOKEN = "token-of-bob";

type View = { venue: { venueId: string; venueName: string } | null; request: Record<string, unknown> | null };
type Sent = { client: string; token: string | null; call: string; args: unknown[] };

const FOUND = [
  { id: "page-none", name: "No Account Billiards", city: "Toronto", addressLine: "9 King St", venueAccountId: null },
  { id: "page-shy", name: "Shy Lounge", city: "Toronto", addressLine: "1 Queen St W", venueAccountId: SHY_ACCOUNT },
];

/** Draws EventHallCard (or HallRequests) with fake clients; `answers` decides what each call answers. */
async function draw(
  what: "card" | "requests",
  opts: { signedIn: boolean; view?: View; answers?: Record<string, (args: unknown[]) => unknown>; requestsProps?: Record<string, unknown> },
) {
  const holder: { current: Mini | null } = { current: null };
  const react = reactStub(holder);
  const n = Math.random().toString(36).slice(2);
  const g = globalThis as Record<string, unknown>;
  const sent: Sent[] = [];
  let view: View = opts.view ?? { venue: null, request: null };
  const answers: Record<string, (args: unknown[]) => unknown> = {
    eventHall: () => ({ ok: true, data: view }),
    askHall: () => ({ ok: true, data: { status: "waiting", eventId: EVENT, venueId: SHY_ACCOUNT, venueName: "Shy Lounge" } }),
    withdrawHall: () => ({ ok: true, data: { status: "withdrawn" } }),
    setEventVenue: () => ({ ok: true, data: { eventId: EVENT, venueId: null, venueName: null } }),
    find: () => ({ ok: true, data: { mode: "city", city: "Toronto", results: FOUND } }),
    // Bob runs no hall unless a test says so.
    myVenues: () => ({ ok: true, data: { venues: [] } }),
    hallRequests: () => ({ ok: true, data: { requests: [{ eventId: EVENT, name: "Friday 9-ball", date: "2027-02-06", askedAt: Date.UTC(2027, 1, 1) }] } }),
    answerHall: (a) => ({ ok: true, data: { status: a[2] ? "accepted" : "refused", eventId: a[1], venueId: a[0] } }),
    ...opts.answers,
  };
  g[`__hall${n}`] = {
    log: (client: string, token: string | null, call: string, args: unknown[]) => {
      sent.push({ client, token, call, args });
      return Promise.resolve(answers[call](args));
    },
    token: () => (opts.signedIn ? TOKEN : null),
    state: () => (opts.signedIn ? { kind: "in", token: TOKEN, userId: "u-bob" } : { kind: "signed-out" }),
  };
  const H = `globalThis.__hall${n}`;
  const client = (name: string, calls: string[]) =>
    `export const ${name} = (token) => ({ ${calls.map((c) => `${c}: (...a) => ${H}.log(${JSON.stringify(name)}, token, ${JSON.stringify(c)}, a)`).join(", ")} });`;
  const stubs = {
    ...react,
    "@runout/api/membership-client": dataUrl(client("membershipClient", ["eventHall", "askHall", "withdrawHall", "setEventVenue", "hallRequests", "answerHall"])),
    "@runout/api/venue-finder-client": dataUrl(client("venueClient", ["find"])),
    "@runout/api/venue-staff-client": dataUrl(client("venueStaffClient", ["myVenues"])),
    "@runout/domain/director/event-hall": fileUrl("../../packages/domain/src/director/event-hall.ts"),
    "@/lib/account-token": dataUrl(
      `export const useSignIn = () => ${H}.state(); export const tokenNow = () => ${H}.token(); export const signInKey = (s) => s.kind === "in" ? "in:" + s.userId : s.kind;`,
    ),
    "@/app/event-hall.css": dataUrl(""),
  };
  const file = what === "card" ? "components/event-hall-card.tsx" : "components/hall-requests.tsx";
  const mod = await loadModule<Record<string, (p: Record<string, unknown>) => El>>(file, stubs);
  const props = what === "card" ? { eventId: EVENT, directorKey: KEY } : { venueId: SHY_ACCOUNT, token: TOKEN, hallName: "this venue", ...opts.requestsProps };
  const m = new Mini(() => ({ type: what === "card" ? mod.EventHallCard : mod.HallRequests, props }));
  holder.current = m;
  m.render();
  await settle();
  const all = () => nodes(m.tree);
  const button = (words: string | RegExp) => {
    const found = all().filter((x) => x.type === "button" && (typeof words === "string" ? text(x) === words : words.test(text(x))));
    assert.equal(found.length, 1, `one button ${String(words)} in: ${text(m.tree)}`);
    return found[0];
  };
  const press = async (words: string | RegExp) => {
    (button(words).props.onClick as () => void)();
    await settle();
  };
  const has = (words: string | RegExp) => all().some((x) => x.type === "button" && (typeof words === "string" ? text(x) === words : words.test(text(x))));
  const setView = (v: View) => (view = v);
  return { m, sent, press, has, button, shown: () => text(m.tree), all, setView };
}

test("the card reads with the director key alone, no sign-in, and says the event is at no hall", async () => {
  const c = await draw("card", { signedIn: true });
  assert.deepEqual(c.sent, [{ client: "membershipClient", token: null, call: "eventHall", args: [EVENT, KEY] }]);
  assert.match(c.shown(), /Not at a hall/);
  assert.ok(c.has("Pick a hall"));
  assert.ok(!c.has(/Take it off/));
});

test("signed out: Pick a hall asks them to sign in and sends nothing", async () => {
  const c = await draw("card", { signedIn: false });
  await c.press("Pick a hall");
  assert.match(c.shown(), /Sign in to ask a hall\. The hall sees the event's name and date, never who you are\./);
  const signIn = c.all().find((x) => x.type === "a" && text(x) === "Sign in");
  assert.ok(signIn, "a Sign in link");
  assert.match(String(signIn.props.href), /^\/account\/sign-in/);
  assert.deepEqual(c.sent.map((s) => s.call), ["eventHall"]);
});

test("signed in: search a city, halls without an account can't be picked, asking sends the hall's venue account with the token", async () => {
  const c = await draw("card", { signedIn: true });
  await c.press("Pick a hall");
  const input = c.all().find((x) => x.type === "input");
  assert.ok(input);
  (input.props.onChange as (e: unknown) => void)({ target: { value: "  Toronto " } });
  await settle();
  const form = c.all().find((x) => x.type === "form");
  (form?.props.onSubmit as (e: unknown) => void)({ preventDefault() {} });
  await settle();
  // The finder is read with no sign-in and the city alone.
  assert.deepEqual(c.sent[1], { client: "venueClient", token: null, call: "find", args: [{ city: "Toronto" }] });
  assert.match(c.shown(), /Shy Lounge/);
  assert.match(c.shown(), /No Account Billiards.*Can't take Runout events yet/);
  assert.ok(!c.has("Ask No Account Billiards"));
  // Shy Lounge (it can) is listed first.
  assert.ok(c.shown().indexOf("Shy Lounge") < c.shown().indexOf("No Account Billiards"));

  c.setView({ venue: null, request: { venueId: SHY_ACCOUNT, venueName: "Shy Lounge", status: "waiting", askedAt: Date.UTC(2027, 1, 1), answeredAt: null } });
  const ask = c.button("Ask Shy Lounge");
  (ask.props.onClick as () => void)();
  (ask.props.onClick as () => void)();
  await settle();
  const asks = c.sent.filter((s) => s.call === "askHall");
  assert.deepEqual(asks, [{ client: "membershipClient", token: TOKEN, call: "askHall", args: [EVENT, SHY_ACCOUNT, KEY] }], "one ask, the venue account (not the page id), with the token");
  assert.match(c.shown(), /Waiting for Shy Lounge/);
  assert.match(c.shown(), /Asked Shy Lounge\. Its owner or a manager says yes or no in the app\. Nobody is emailed or texted\./);
  assert.ok(c.has("Take the request back"));
  assert.ok(c.has("Ask another hall"));
});

test("a refusal from the server is shown and the picker stays open", async () => {
  const c = await draw("card", {
    signedIn: true,
    answers: { askHall: () => ({ ok: false, code: "conflict", message: "That hall turned this event down in the last day.", field: "refused-recently", status: 409 }) },
  });
  await c.press("Pick a hall");
  const input = c.all().find((x) => x.type === "input");
  (input?.props.onChange as (e: unknown) => void)({ target: { value: "Toronto" } });
  await settle();
  (c.all().find((x) => x.type === "form")?.props.onSubmit as (e: unknown) => void)({ preventDefault() {} });
  await settle();
  await c.press("Ask Shy Lounge");
  assert.match(c.shown(), /That hall turned this event down in the last day\./);
  assert.ok(c.has("Ask Shy Lounge"), "still picking");
});

test("at a hall: Take it off asks first; the first tap sends nothing; Take it off sends the key with the token", async () => {
  const c = await draw("card", { signedIn: true, view: { venue: { venueId: SHY_ACCOUNT, venueName: "Shy Lounge" }, request: null } });
  assert.match(c.shown(), /At Shy Lounge/);
  await c.press("Take it off Shy Lounge");
  assert.deepEqual(c.sent.map((s) => s.call), ["eventHall"], "asking first sends nothing");
  assert.match(c.shown(), /Its members then pay the full entry/);
  await c.press("Keep it there");
  assert.deepEqual(c.sent.map((s) => s.call), ["eventHall"]);
  await c.press("Take it off Shy Lounge");
  c.setView({ venue: null, request: null });
  await c.press("Take it off");
  assert.deepEqual(c.sent.filter((s) => s.call === "setEventVenue"), [{ client: "membershipClient", token: TOKEN, call: "setEventVenue", args: [EVENT, null, KEY] }]);
  assert.match(c.shown(), /It's no longer at Shy Lounge/);
  assert.match(c.shown(), /Not at a hall/);
});

test("waiting: Take the request back sends the key with the token", async () => {
  const c = await draw("card", {
    signedIn: true,
    view: { venue: null, request: { venueId: SHY_ACCOUNT, venueName: "Shy Lounge", status: "waiting", askedAt: Date.UTC(2027, 1, 1), answeredAt: null } },
  });
  c.setView({ venue: null, request: null });
  await c.press("Take the request back");
  assert.deepEqual(c.sent.filter((s) => s.call === "withdrawHall"), [{ client: "membershipClient", token: TOKEN, call: "withdrawHall", args: [EVENT, KEY] }]);
  assert.match(c.shown(), /Took the request to Shy Lounge back/);
});

test("the hall's list: each event's name, date and when it asked; Accept and Turn down send only the hall and the event", async () => {
  const c = await draw("requests", { signedIn: true });
  assert.deepEqual(c.sent, [{ client: "membershipClient", token: TOKEN, call: "hallRequests", args: [SHY_ACCOUNT] }]);
  assert.match(c.shown(), /Events asking to play here/);
  assert.match(c.shown(), /Friday 9-ball/);
  assert.match(c.shown(), /2027-02-06\. Asked/);
  const accept = c.button("Accept");
  (accept.props.onClick as () => void)();
  (accept.props.onClick as () => void)();
  await settle();
  assert.deepEqual(c.sent.filter((s) => s.call === "answerHall"), [{ client: "membershipClient", token: TOKEN, call: "answerHall", args: [SHY_ACCOUNT, EVENT, true] }]);
  assert.match(c.shown(), /Friday 9-ball is at this venue now/);
  await c.press("Turn down");
  assert.deepEqual(c.sent.filter((s) => s.call === "answerHall").at(-1)?.args, [SHY_ACCOUNT, EVENT, false]);
  assert.match(c.shown(), /Turned down/);
});

test("plain staff (403) see no list; on the staff page an empty list shows nothing", async () => {
  const staff = await draw("requests", { signedIn: true, answers: { hallRequests: () => ({ ok: false, code: "forbidden", message: "Only this venue's staff can do that.", field: null, status: 403 }) } });
  assert.equal(staff.shown(), "");
  const quiet = await draw("requests", { signedIn: true, requestsProps: { quietWhenEmpty: true }, answers: { hallRequests: () => ({ ok: true, data: { requests: [] } }) } });
  assert.equal(quiet.shown(), "");
  const loud = await draw("requests", { signedIn: true, answers: { hallRequests: () => ({ ok: true, data: { requests: [] } }) } });
  assert.match(loud.shown(), /No events are asking right now/);
});

async function search(c: Awaited<ReturnType<typeof draw>>) {
  await c.press("Pick a hall");
  (c.all().find((x) => x.type === "input")?.props.onChange as (e: unknown) => void)({ target: { value: "Toronto" } });
  await settle();
  (c.all().find((x) => x.type === "form")?.props.onSubmit as (e: unknown) => void)({ preventDefault() {} });
  await settle();
}

test("the picker says Put it here for a hall the director owns or manages; plain staff still Ask", async () => {
  const owner = await draw("card", {
    signedIn: true,
    answers: {
      myVenues: () => ({ ok: true, data: { venues: [{ venueId: SHY_ACCOUNT, name: "Shy Lounge", role: "manager" }] } }),
      askHall: () => ({ ok: true, data: { status: "linked", eventId: EVENT, venueId: SHY_ACCOUNT, venueName: "Shy Lounge" } }),
    },
  });
  await search(owner);
  assert.deepEqual(owner.sent.find((x) => x.call === "myVenues"), { client: "venueStaffClient", token: TOKEN, call: "myVenues", args: [] });
  assert.ok(!owner.has("Ask Shy Lounge"));
  assert.equal(owner.button("Put it here").props["aria-label"], "Put it at Shy Lounge");
  owner.setView({ venue: { venueId: SHY_ACCOUNT, venueName: "Shy Lounge" }, request: null });
  await owner.press("Put it here");
  assert.match(owner.shown(), /It's at Shy Lounge now\. You run that hall, so it went straight there\./);

  const staff = await draw("card", { signedIn: true, answers: { myVenues: () => ({ ok: true, data: { venues: [{ venueId: SHY_ACCOUNT, name: "Shy Lounge", role: "staff" }] } }) } });
  await search(staff);
  assert.ok(staff.has("Ask Shy Lounge"));
  assert.ok(!staff.has("Put it here"));
  const unread = await draw("card", { signedIn: true, answers: { myVenues: () => ({ ok: false, code: "unavailable", message: "x", field: null, status: 503 }) } });
  await search(unread);
  assert.ok(unread.has("Ask Shy Lounge"), "when the account's halls can't be read, it asks");
});

test("dates on the card and the hall's list are on Toronto's clock, and an unanswered request expires", async () => {
  // 03:30 UTC on Feb 2 is still Feb 1 in Toronto.
  const late = Date.UTC(2027, 1, 2, 3, 30);
  const waiting = await draw("card", { signedIn: true, view: { venue: null, request: { venueId: SHY_ACCOUNT, venueName: "Shy Lounge", status: "waiting", askedAt: late, answeredAt: null } } });
  assert.match(waiting.shown(), /Asked Feb\.? 1\./);
  const list = await draw("requests", { signedIn: true, answers: { hallRequests: () => ({ ok: true, data: { requests: [{ eventId: EVENT, name: "Friday 9-ball", date: "2027-02-06", askedAt: late }] } }) } });
  assert.match(list.shown(), /Asked Feb\.? 1\./);
  const expired = await draw("card", { signedIn: true, view: { venue: null, request: { venueId: SHY_ACCOUNT, venueName: "Shy Lounge", status: "expired", askedAt: late, answeredAt: null } } });
  assert.match(expired.shown(), /Shy Lounge didn't answer/);
  assert.match(expired.shown(), /Requests wait 14 days\. Ask them again, or ask another hall\./);
  assert.ok(expired.has("Pick a hall"));
  assert.ok(!expired.has("Take the request back"));
});
