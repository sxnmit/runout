// The web account page's delete card and a venue account's own delete
// (components/account-delete.tsx, components/venue-delete.tsx, decision 0053),
// pressed for real in the mini-react harness:
//   - while the check is out, the button waits; while the person is a venue's
//     only owner, each venue is listed with its way through, a link to its
//     staff page, and the button and box stay off;
//   - with nothing in the way, one press sends one delete;
//   - a refused delete shows the server's words and reads the list again;
//   - a failed check never blocks the delete (the server has the last word);
//   - the venue delete shows only for its owners, needs its name, and shows
//     the server's refusal in place.
import assert from "node:assert/strict";
import test from "node:test";
import type { AccountCall } from "@runout/api/account-client";
import type { DeletionCheckReply } from "@runout/api/account-contract";
import { CHECK_FAILED } from "@runout/api/account-delete";
import { VENUE_DELETE_WORDS, lastOwnerDeleteMessage, soleOwnerAdvice } from "@runout/domain/venue-close";
import { dataUrl, loadModule, Mini, nodes, reactStub, settle, text, type El } from "./mini-react.ts";

const RACK = "11111111-0000-4000-8000-000000000001";
const rack = (removable = true) => ({ venueId: RACK, name: "The Rack", removable });
const okCheck = (halls: ReturnType<typeof rack>[]): AccountCall<DeletionCheckReply> => ({ ok: true, data: { halls } });

type Mod = { DeleteAccount: (p: Record<string, unknown>) => El | null };

async function drawAccount(checks: AccountCall<DeletionCheckReply>[], removeAnswer: AccountCall<unknown>, gate?: Promise<void>) {
  const holder: { current: Mini | null } = { current: null };
  const mod = await loadModule<Mod>("components/account-delete.tsx", {
    ...reactStub(holder),
    "@runout/domain/accounts": import.meta.resolve("@runout/domain/accounts"),
    "@runout/api/account-delete": import.meta.resolve("@runout/api/account-delete"),
  });
  const sent: string[] = [];
  let deleted = 0;
  const client = {
    deletionCheck: async () => {
      sent.push("check");
      if (gate) await gate;
      return checks.length > 1 ? checks.shift()! : checks[0];
    },
    remove: async (confirm: string) => {
      sent.push(`remove ${confirm}`);
      await new Promise((r) => setTimeout(r, 1));
      return removeAnswer;
    },
  };
  const m = new Mini(() => ({ type: mod.DeleteAccount, props: { client, onDeleted: async () => void deleted++ } }));
  holder.current = m;
  m.render();
  const button = () => nodes(m.tree).filter((x) => x.type === "button")[0];
  const input = () => nodes(m.tree).filter((x) => x.type === "input")[0];
  const type = (v: string) => (input().props.onChange as (e: { target: { value: string } }) => void)({ target: { value: v } });
  return {
    m,
    sent,
    deleted: () => deleted,
    button,
    input,
    type,
    press: async () => {
      (button().props.onClick as () => void)();
      await settle(20);
    },
    shown: () => text(m.tree),
    links: () => nodes(m.tree).filter((x) => x.type === "a").map((a) => [text(a), a.props.href]),
  };
}

test("delete card: waits for the check before the button works", async () => {
  let open = () => {};
  const d = await drawAccount([okCheck([])], { ok: true, data: { deleted: true, signInRemoved: true } }, new Promise<void>((r) => (open = r)));
  assert.equal(text(d.button()), "Checking your venues");
  assert.equal(d.button().props.disabled, true);
  open();
  await settle();
  assert.equal(text(d.button()), "Delete my account");
});

test("delete card: the only owner sees each venue's way through, and can't press delete", async () => {
  const d = await drawAccount([okCheck([rack(true), { venueId: "v2", name: "Pocket Lounge", removable: false }])], { ok: true, data: { deleted: true, signInRemoved: true } });
  await settle();
  assert.match(d.shown(), /Before you delete your account/);
  assert.match(d.shown(), new RegExp(soleOwnerAdvice(rack(true)).replace(/[()]/g, "\\$&")));
  assert.match(d.shown(), /Pocket Lounge's only owner.*can't be deleted here/);
  assert.deepEqual(d.links(), [["Hand on or delete The Rack", `/account/venues/${RACK}`], ["Hand on Pocket Lounge", "/account/venues/v2"]]);
  d.type("delete my account");
  await settle();
  assert.equal(d.input().props.disabled, true);
  assert.equal(d.button().props.disabled, true);
  assert.deepEqual(d.sent, ["check"], "nothing sent");
});

test("delete card: nothing in the way, one press sends one delete; a double click sends one", async () => {
  const d = await drawAccount([okCheck([])], { ok: true, data: { deleted: true, signInRemoved: true } });
  await settle();
  assert.equal(d.button().props.disabled, true, "needs the words first");
  d.type("Delete my account");
  await settle();
  assert.equal(d.button().props.disabled, false);
  (d.button().props.onClick as () => void)();
  await settle(0);
  assert.equal(d.button().props.disabled, true, "busy at once");
  await settle(20);
  assert.deepEqual(d.sent, ["check", "remove Delete my account"]);
  assert.equal(d.deleted(), 1);
});

test("delete card: a refused delete shows the server's words and reads the list again", async () => {
  const refused: AccountCall<unknown> = { ok: false, code: "refused", message: lastOwnerDeleteMessage(["The Rack"]), field: null, status: 422 };
  const d = await drawAccount([okCheck([]), okCheck([rack()])], refused);
  await settle();
  d.type("delete my account");
  await settle();
  await d.press();
  assert.deepEqual(d.sent, ["check", "remove delete my account", "check"]);
  assert.match(d.shown(), /You are The Rack's only owner\. Make someone else an owner/);
  assert.deepEqual(d.links(), [["Hand on or delete The Rack", `/account/venues/${RACK}`]]);
  assert.equal(d.button().props.disabled, true);
  assert.equal(d.deleted(), 0);
});

test("delete card: a failed check says so and leaves the delete to the server", async () => {
  const d = await drawAccount([{ ok: false, code: "offline", message: "x", field: null, status: 0 }], { ok: true, data: { deleted: true, signInRemoved: true } });
  await settle();
  assert.match(d.shown(), new RegExp(CHECK_FAILED.replace(/[.]/g, "\\.")));
  d.type("delete my account");
  await settle();
  assert.equal(d.button().props.disabled, false);
});

type VMod = { DeleteVenue: (p: Record<string, unknown>) => El | null };

async function drawVenue(role: string, answer: AccountCall<unknown>) {
  const holder: { current: Mini | null } = { current: null };
  const pushed: string[] = [];
  const sent: string[] = [];
  (globalThis as Record<string, unknown>).__venueDelete = {
    myVenues: async () => ({ ok: true, data: { venues: [{ venueId: RACK, name: "The Rack", role }] } }),
    deleteVenue: async (id: string, confirm: string) => {
      sent.push(`${id} ${confirm}`);
      return answer;
    },
  };
  (globalThis as Record<string, unknown>).__venuePush = (p: string) => pushed.push(p);
  const mod = await loadModule<VMod>("components/venue-delete.tsx", {
    ...reactStub(holder),
    "next/navigation": dataUrl("export const useRouter = () => ({ push: (p) => globalThis.__venuePush(p) });"),
    "@runout/domain/venue-close": import.meta.resolve("@runout/domain/venue-close"),
    "@runout/api/venue-staff-client": dataUrl("export const venueStaffClient = () => globalThis.__venueDelete;"),
  });
  const m = new Mini(() => ({ type: mod.DeleteVenue, props: { token: "t", venueId: RACK } }));
  holder.current = m;
  m.render();
  await settle();
  const button = () => nodes(m.tree).filter((x) => x.type === "button")[0];
  const type = (v: string) => (nodes(m.tree).filter((x) => x.type === "input")[0].props.onChange as (e: { target: { value: string } }) => void)({ target: { value: v } });
  return { m, sent, pushed, button, type, shown: () => text(m.tree) };
}

test("venue delete: only owners see it", async () => {
  for (const role of ["manager", "staff"]) assert.equal((await drawVenue(role, { ok: true, data: {} })).m.tree, null, role);
});

test("venue delete: needs the venue's name; one press sends it; then back to the venue list", async () => {
  const v = await drawVenue("owner", { ok: true, data: { venueId: RACK, deleted: true } });
  assert.match(v.shown(), /Delete this venue account/);
  assert.match(v.shown(), /Type the venue's name to confirm: The Rack/);
  assert.equal(v.button().props.disabled, true);
  v.type("The Rac");
  await settle();
  assert.equal(v.button().props.disabled, true);
  v.type("the rack");
  await settle();
  (v.button().props.onClick as () => void)();
  await settle(20);
  assert.deepEqual(v.sent, [`${RACK} the rack`]);
  assert.deepEqual(v.pushed, ["/account/venues?deleted=The%20Rack"]);
});

test("venue delete: a venue that keeps records says so in place, nothing else happens", async () => {
  const v = await drawVenue("owner", { ok: false, code: "refused", message: VENUE_DELETE_WORDS.hasRecords, field: null, status: 422 });
  v.type("The Rack");
  await settle();
  (v.button().props.onClick as () => void)();
  await settle(20);
  assert.match(v.shown(), /keeps members, results or table records/);
  assert.deepEqual(v.pushed, []);
});
