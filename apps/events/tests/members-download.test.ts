// The hall member list download button (components/members-download.tsx),
// drawn with tests/mini-react.ts and pressed for real: it asks the server once
// for the members shown (the page's status filter), saves exactly the file the
// server sent, says how many members went in, shows a refusal in the server's
// words and saves nothing then, and can't send twice while one is on its way.

import test from "node:test";
import assert from "node:assert/strict";
import { dataUrl, loadModule, Mini, nodes, reactStub, settle, text, type El } from "./mini-react.ts";

type Reply = { ok: true; data: { fileName: string; csv: string; rows: number } } | { ok: false; code: string; message: string; field: null; status: number };
type Mod = { MembersDownload: (p: Record<string, unknown>) => El };

const VENUE = "20000000-0000-4000-8000-000000000001";
const FILE = { fileName: "shy-lounge-members-2026-12-26.csv", csv: "\uFEFFName,Plan,Status,Started,Paid through,Ends\r\nAnn Lee,Monthly,Active,2026-12-17,2027-01-17,\r\n", rows: 1 };

async function draw(answer: () => Promise<Reply>, over: Record<string, unknown> = {}) {
  const holder: { current: Mini | null } = { current: null };
  const n = Math.random().toString(36).slice(2);
  const saved: { fileName: string; text: string }[] = [];
  const g = globalThis as Record<string, unknown>;
  g[`__save${n}`] = (fileName: string, text: string) => saved.push({ fileName, text });
  const mod = await loadModule<Mod>("components/members-download.tsx", {
    ...reactStub(holder),
    "@/lib/download": dataUrl(`export const saveTextFile = (...a) => globalThis.__save${n}(...a);`),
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
  const props = { venueId: VENUE, client, status: "", empty: false, onSay: (t: string) => said.push(t), onFail: (t: string) => failed.push(t), ...over };
  const m = new Mini(() => ({ type: mod.MembersDownload, props }));
  holder.current = m;
  m.render();
  await settle();
  const button = () => nodes(m.tree).find((x) => x.type === "button") as El;
  return { m, asked, said, failed, saved, button, press: () => (button().props.onClick as () => Promise<void>)() };
}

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
