// The web's public rankings ask (components/listing-ask.tsx) and the Where card
// (components/event-where.tsx, lib/use-event-hall.ts), drawn and pressed for real in mini-react:
//   - the ask draws nothing until the shared rule says to ask, sends nothing until a button is
//     pressed, sends exactly one change per answer (a fast second press sends nothing), and
//     shows the line with a link to My rankings after;
//   - an answer read for one account never shows for another (filed under who asked);
//   - the Where card links the hall page with its street address, and a hall read for one event
//     never shows on another event's page.
import assert from "node:assert/strict";
import test from "node:test";
import type { ListingDeps } from "@runout/api/listing-ask";
import { dataUrl, fileUrl, loadModule, Mini, nodes, reactStub, settle, text, type El } from "./mini-react.ts";

const ANN = "11111111-1111-4111-8111-111111111111";
const BO = "44444444-4444-4444-8444-444444444444";
const REC = "22222222-2222-4222-8222-222222222222";

type AskMod = { ListingAsk: (p: Record<string, unknown>) => El | null };

async function drawAsk(profile: { public: boolean; mine: boolean } = { public: false, mine: true }, who = { userId: ANN, playerId: REC }) {
  const holder: { current: Mini | null } = { current: null };
  const mod = await loadModule<AskMod>("components/listing-ask.tsx", {
    ...reactStub(holder),
    "@runout/api/rankings-client": dataUrl(`export const profileFromServer = () => { throw new Error("the test passes deps"); }; export const setPublicOnServer = profileFromServer;`),
    "@runout/api/listing-ask": import.meta.resolve("@runout/api/listing-ask"),
    "@/lib/account-token": dataUrl(`export const tokenNow = () => null;`),
  });
  const sent: boolean[] = [];
  const kv = new Map<string, string>();
  let release: (() => void) | null = null;
  const deps: ListingDeps = {
    readProfile: async () => ({ ok: true, ...profile }),
    setPublic: async (isPublic) => {
      sent.push(isPublic);
      await new Promise<void>((r) => (release = r));
      return { ok: true };
    },
    asked: { has: async (u) => kv.has(u), mark: async (u) => void kv.set(u, "1") },
  };
  const props: Record<string, unknown> = { who, moment: "results", deps };
  const m = new Mini(() => ({ type: mod.ListingAsk, props }));
  holder.current = m;
  m.render();
  await settle();
  const buttons = () => nodes(m.tree).filter((x) => x.type === "button");
  const press = (label: RegExp) => (buttons().find((b) => label.test(text(b)))!.props.onClick as () => void)();
  return { m, sent, kv, props, buttons, press, shown: () => text(m.tree), finish: () => release?.() };
}

test("ask: two plain buttons, nothing chosen and nothing sent until one is pressed", async () => {
  const a = await drawAsk();
  assert.match(a.shown(), /Show you on public rankings\?/);
  assert.deepEqual(a.buttons().map((b) => text(b)), ["Yes, list me", "No, keep me off"]);
  assert.equal(nodes(a.m.tree).filter((x) => x.type === "input").length, 0, "no box to come pre-ticked");
  assert.deepEqual(a.sent, [], "drawing sends nothing");
  assert.equal(a.kv.size, 0);
});

test("ask: Yes sends one change even when pressed twice fast, then says so with a link to My rankings", async () => {
  const a = await drawAsk();
  a.press(/Yes/);
  a.press(/Yes/);
  a.press(/No/);
  await settle();
  assert.deepEqual(a.sent, [true], "one change while the first is on its way");
  a.finish();
  await settle(20);
  assert.match(a.shown(), /You're on public rankings\. You can change this any time on My rankings\./);
  const link = nodes(a.m.tree).find((x) => x.type === "a");
  assert.equal(link?.props.href, "/rankings/me");
  assert.ok(a.kv.has(ANN), "this account answered");
});

test("ask: No is sent as a No, and the ask is not drawn for someone already listed or for another's record", async () => {
  const a = await drawAsk();
  a.press(/No/);
  await settle();
  a.finish();
  await settle(20);
  assert.deepEqual(a.sent, [false]);
  assert.match(a.shown(), /You're staying off public rankings/);
  for (const profile of [{ public: true, mine: true }, { public: false, mine: false }]) {
    const b = await drawAsk(profile);
    assert.equal(b.buttons().length, 0, JSON.stringify(profile));
    assert.deepEqual(b.sent, []);
  }
});

test("ask: an ask worked out for one account is never shown once someone else is signed in", async () => {
  const a = await drawAsk();
  assert.equal(a.buttons().length, 2);
  // Bo signs in on this browser: Bo's own ask is worked out afresh (Bo has answered already here).
  a.kv.set(BO, "1");
  a.props.who = { userId: BO, playerId: REC };
  a.m.render();
  assert.equal(a.buttons().length, 0, "Ann's ask is gone at once");
  await settle();
  assert.equal(a.buttons().length, 0, "and Bo, who answered, isn't asked");
});

type WhereMod = { EventWhere: (p: Record<string, unknown>) => El | null };
type HookMod = { useEventHall: (id: string | null, read: unknown) => unknown };

const HALL = { id: "0c000000-0000-4000-8000-00000000a347", name: "Shy Lounge", addressLine: "1 King St W", city: "Toronto", region: "ON" };

test("Where card: the hall's name links its page, with the street address; no hall, no card", async () => {
  const holder: { current: Mini | null } = { current: null };
  const mod = await loadModule<WhereMod>("components/event-where.tsx", {
    ...reactStub(holder),
    "@runout/api/event-where": import.meta.resolve("@runout/api/event-where"),
  });
  const props: Record<string, unknown> = { hall: HALL };
  const m = new Mini(() => ({ type: mod.EventWhere, props }));
  holder.current = m;
  m.render();
  const link = nodes(m.tree).find((x) => x.type === "a")!;
  assert.equal(link.props.href, `/venues/${HALL.id}`);
  assert.match(text(m.tree), /Where/);
  assert.match(text(m.tree), /Shy Lounge/);
  assert.match(text(m.tree), /1 King St W, Toronto, ON/);
  props.hall = null;
  m.render();
  assert.equal(nodes(m.tree).length, 0);
});

test("Where hook: a hall read for one event never shows on another event's page", async () => {
  const holder: { current: Mini | null } = { current: null };
  const mod = await loadModule<HookMod>("lib/use-event-hall.ts", {
    ...reactStub(holder),
    "@runout/api/event-where": import.meta.resolve("@runout/api/event-where"),
  });
  const held = new Map<string, (v: unknown) => void>();
  const asked: string[] = [];
  const read = (id: string) => (asked.push(id), new Promise((r) => held.set(id, r)));
  let seen: unknown = undefined;
  const props: { id: string | null } = { id: "evtaaaa1" };
  const Probe = () => ((seen = mod.useEventHall(props.id, read)), null);
  const m = new Mini(() => ({ type: Probe, props: {} }));
  holder.current = m;
  m.render();
  await settle();
  // The page moves to another event before the first answer lands.
  props.id = "evtbbbb2";
  m.render();
  await settle();
  held.get("evtaaaa1")!({ status: "hall", hall: HALL });
  await settle();
  m.render();
  assert.equal(seen, null, "the first event's hall never shows on the second's page");
  held.get("evtbbbb2")!({ status: "hall", hall: null });
  await settle();
  m.render();
  assert.equal(seen, null);
  assert.deepEqual(asked, ["evtaaaa1", "evtbbbb2"]);
  // A null id (a team event) asks nothing.
  props.id = null;
  m.render();
  await settle();
  assert.deepEqual(asked, ["evtaaaa1", "evtbbbb2"]);
  void fileUrl;
});
