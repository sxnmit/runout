// The hall member list download button (components/members-download.tsx),
// drawn with tests/mini-react.ts and pressed for real: it asks the server once
// for the members shown (the page's status filter), saves exactly the file the
// server sent, says how many members went in, shows a refusal in the server's
// words and saves nothing then, and can't send twice while one is on its way.
// It shows only to the hall's owner or a manager: it reads the caller's role
// (GET /api/v1/venues through the real venueStaffClient call shape) and draws
// nothing for plain staff, someone not on the staff, a failed read, or while
// the read is still on its way, and never uses a role read for another account.

import test from "node:test";
import assert from "node:assert/strict";
import { dataUrl, loadModule, Mini, nodes, reactStub, settle, text, type El } from "./mini-react.ts";

type Reply = { ok: true; data: { fileName: string; csv: string; rows: number } } | { ok: false; code: string; message: string; field: null; status: number };
type Mod = { MembersDownload: (p: Record<string, unknown>) => El; canDownloadMembers: (role: string | null) => boolean };
type VenuesReply = { ok: true; data: { venues: { venueId: string; name: string; role: string }[] } } | { ok: false; code: string; message: string; field: null; status: number };

const VENUE = "20000000-0000-4000-8000-000000000001";
const OTHER_VENUE = "20000000-0000-4000-8000-000000000002";
const FILE = { fileName: "shy-lounge-members-2026-12-26.csv", csv: "\uFEFFName,Plan,Status,Paid through,Ends\r\nAnn Lee,Monthly,Active,2027-01-17,\r\n", rows: 1 };
const mine = (role: string, venueId = VENUE): VenuesReply => ({ ok: true, data: { venues: [{ venueId, name: "Shy Lounge", role }] } });

async function draw(answer: () => Promise<Reply>, over: Record<string, unknown> = {}, venues: (token: string) => Promise<VenuesReply> = async () => mine("owner")) {
  const holder: { current: Mini | null } = { current: null };
  const n = Math.random().toString(36).slice(2);
  const saved: { fileName: string; text: string }[] = [];
  const roleReads: string[] = [];
  const g = globalThis as Record<string, unknown>;
  g[`__save${n}`] = (fileName: string, text: string) => saved.push({ fileName, text });
  g[`__venues${n}`] = (token: string) => {
    roleReads.push(token);
    return venues(token);
  };
  const mod = await loadModule<Mod>("components/members-download.tsx", {
    ...reactStub(holder),
    "@/lib/download": dataUrl(`export const saveTextFile = (...a) => globalThis.__save${n}(...a);`),
    "@runout/api/venue-staff-client": dataUrl(`export const venueStaffClient = (token) => ({ myVenues: () => globalThis.__venues${n}(token) });`),
  });
  const asked: unknown[][] = [];
  const said: string[] = [];
  const failed: string[] = [];
  const client = {
    exportMembers: (...a: unknown[]) => {
      asked.push(a);
      return answer();
    },
  };
  const props: Record<string, unknown> = { venueId: VENUE, token: "token-owner", client, status: "", empty: false, onSay: (t: string) => said.push(t), onFail: (t: string) => failed.push(t), ...over };
  const m = new Mini(() => ({ type: mod.MembersDownload, props }));
  holder.current = m;
  m.render();
  await settle();
  const button = () => nodes(m.tree).find((x) => x.type === "button") as El;
  const redraw = async (more: Record<string, unknown>) => {
    Object.assign(props, more);
    m.render();
    await settle();
  };
  return { m, mod, asked, said, failed, saved, roleReads, button, redraw, press: () => (button().props.onClick as () => Promise<void>)() };
}

const shown = (d: { m: Mini }) => nodes(d.m.tree).some((x) => x.type === "button");


test("a download asks once for the members shown and saves exactly the server's file", async () => {
  const d = await draw(async () => ({ ok: true, data: FILE }));
  assert.equal(text(d.button()), "Download list (CSV)");
  assert.match(text(d.m.tree), /no emails or phone numbers/);
  assert.match(text(d.m.tree), /Keep the file private/);
  await d.press();
  await settle();
  assert.deepEqual(d.asked, [[VENUE, undefined]], "no filter: the whole list");
  assert.deepEqual(d.saved, [{ fileName: FILE.fileName, text: FILE.csv }]);
  assert.deepEqual(d.said, ["Downloaded 1 member as shy-lounge-members-2026-12-26.csv."]);
  assert.deepEqual(d.failed, []);
});

test("the page's status filter goes with the download; the count reads in plural", async () => {
  const d = await draw(async () => ({ ok: true, data: { ...FILE, rows: 3 } }), { status: "past_due" });
  await d.press();
  await settle();
  assert.deepEqual(d.asked, [[VENUE, "past_due"]]);
  assert.deepEqual(d.said, [`Downloaded 3 members as ${FILE.fileName}.`]);
});

test("a refusal shows the server's words and saves nothing; the button works again after", async () => {
  const words = "Only the hall's owner or a manager can download the member list.";
  const d = await draw(async () => ({ ok: false, code: "forbidden", message: words, field: null, status: 403 }));
  await d.press();
  await settle();
  assert.deepEqual(d.failed, [words]);
  assert.deepEqual(d.saved, []);
  assert.deepEqual(d.said, []);
  assert.equal(d.button().props.disabled, false);
});

test("one download at a time: a second press while the first is on its way sends nothing", async () => {
  let release: (r: Reply) => void = () => {};
  const d = await draw(() => new Promise<Reply>((r) => (release = r)));
  const stale = d.button().props.onClick as () => Promise<void>;
  const first = d.press();
  void stale(); // a double click: the second press reaches the handler drawn before the first took effect
  await settle();
  assert.equal(d.button().props.disabled, true);
  assert.equal(text(d.button()), "Downloading");
  // A press on a disabled button never reaches the handler in a browser; the handler is the guard too.
  assert.equal(d.asked.length, 1);
  release({ ok: true, data: FILE });
  await first;
  await settle();
  assert.equal(d.button().props.disabled, false);
  assert.equal(d.saved.length, 1);
});

test("nothing to download: the button is off while the list is empty or still loading", async () => {
  const d = await draw(async () => ({ ok: true, data: FILE }), { empty: true });
  assert.equal(d.button().props.disabled, true);
  assert.deepEqual(d.asked, []);
});

test("owners and managers see the download; the role is read once with the page's token", async () => {
  for (const role of ["owner", "manager"]) {
    const d = await draw(async () => ({ ok: true, data: FILE }), {}, async () => mine(role));
    assert.ok(shown(d), role);
    assert.equal(text(d.button()), "Download list (CSV)");
    assert.deepEqual(d.roleReads, ["token-owner"]);
  }
});

test("plain staff never see the download: no button, no privacy line, nothing asked of the server", async () => {
  const d = await draw(async () => ({ ok: true, data: FILE }), {}, async () => mine("staff"));
  assert.equal(shown(d), false);
  assert.equal(d.m.tree, null, "nothing drawn at all");
  assert.doesNotMatch(text(d.m.tree), /download|spreadsheet/i);
  assert.deepEqual(d.asked, []);
  assert.equal(d.mod.canDownloadMembers("staff"), false);
  assert.equal(d.mod.canDownloadMembers(null), false);
  assert.equal(d.mod.canDownloadMembers("owner"), true);
  assert.equal(d.mod.canDownloadMembers("manager"), true);
});

test("an unknown role is no: still reading, a failed read, not on this hall's staff, or a role at another hall", async () => {
  const reading = await draw(async () => ({ ok: true, data: FILE }), {}, () => new Promise<VenuesReply>(() => {}));
  assert.equal(shown(reading), false, "hidden until the role is known");
  const failed = await draw(async () => ({ ok: true, data: FILE }), {}, async () => ({ ok: false, code: "unavailable", message: "Try again.", field: null, status: 503 }));
  assert.equal(shown(failed), false, "a failed read hides it; the server would refuse anyway");
  const none = await draw(async () => ({ ok: true, data: FILE }), {}, async () => ({ ok: true, data: { venues: [] } }));
  assert.equal(shown(none), false);
  const elsewhere = await draw(async () => ({ ok: true, data: FILE }), {}, async () => mine("owner", OTHER_VENUE));
  assert.equal(shown(elsewhere), false, "owning another hall doesn't show it here");
});

test("a new account on the page reads its own role: an owner's button goes when a staff account signs in, and the old answer is never used", async () => {
  let release: (r: VenuesReply) => void = () => {};
  const d = await draw(async () => ({ ok: true, data: FILE }), {}, (token) => (token === "token-owner" ? Promise.resolve(mine("owner")) : new Promise<VenuesReply>((r) => (release = r))));
  assert.ok(shown(d));
  await d.redraw({ token: "token-staff" });
  assert.deepEqual(d.roleReads, ["token-owner", "token-staff"]);
  assert.equal(shown(d), false, "the owner's role is not used while the staff account's is read");
  release(mine("staff"));
  await settle();
  assert.equal(shown(d), false);
  // Another hall on the same page reads again too.
  await d.redraw({ token: "token-owner", venueId: OTHER_VENUE });
  assert.equal(shown(d), false, "owner of VENUE, nothing at OTHER_VENUE");
});
