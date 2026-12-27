// Counter check on the web (audit Dec 27, item 6): the staff member list's Find a member box,
// the Member pill beside each name, and the member pass page a member shows from their phone's
// browser (/memberships/pass/[id]). The real components are drawn by tests/mini-react.ts with
// the memberships client stood in, so every request is recorded and nothing is sent anywhere.

import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { MemberRow, MyMembership } from "@runout/api/membership-client";
import { COUNTER_WORDS, PASS_FRESH_MS, STAFF_STATUS_WORDS, staffLine } from "@runout/domain/member-check";
import { dataUrl, fileUrl, loadModule, Mini, nodes, reactStub, settle, text, type El } from "./mini-react.ts";

const root = new URL("..", import.meta.url).pathname;
const NOW = Date.UTC(2026, 11, 27, 20);
const DAY = 86_400_000;
const VENUE = "20000000-0000-4000-8000-000000000001";

const row = (over: Partial<MemberRow> = {}): MemberRow => ({ membershipId: "m-1", userId: "u-zoe", name: "Zoe Ng", planId: "p-1", planName: "Monthly", status: "active", periodEnd: NOW + 20 * DAY, cancelAt: null, ...over });
const ROWS = [row(), row({ membershipId: "m-2", userId: "u-al", name: "Al Wu", status: "past_due", periodEnd: NOW - DAY }), row({ membershipId: "m-3", userId: "u-ann", name: "Ann Lee" })];
const mine = (over: Partial<MyMembership> = {}): MyMembership => ({
  id: "m-1",
  planId: "p-1",
  venueId: VENUE,
  userId: "u-ann",
  status: "active",
  priceCents: 3000,
  startedAt: NOW - 10 * DAY,
  periodEnd: NOW + 20 * DAY,
  cancelAt: null,
  planName: "Monthly",
  venueName: "Shy Lounge",
  ...over,
});

type Answer = { ok: true; data: unknown } | { ok: false; status: number; message: string };
type World = { sent: string[]; answers: Record<string, () => Answer>; now: number };

/** Stubs shared by the two components: the client records each call and answers from `world.answers`. */
function stubs(world: World, holder: { current: Mini | null }) {
  const g = globalThis as Record<string, unknown>;
  const n = Math.random().toString(36).slice(2);
  g[`__mc${n}`] = world;
  const W = `globalThis.__mc${n}`;
  const call = (name: string) => `${name}: async (...a) => { ${W}.sent.push("${name}" + (a.length ? " " + JSON.stringify(a) : "")); const f = ${W}.answers["${name}"]; return f ? f() : { ok: true, data: {} }; }`;
  return {
    ...reactStub(holder),
    "@/components/site-nav": dataUrl(`export function SiteHeader() { return null; }`),
    "@runout/domain/membership": import.meta.resolve("@runout/domain/membership"),
    "@runout/domain/member-check": import.meta.resolve("@runout/domain/member-check"),
    "@runout/api/plan-form": import.meta.resolve("@runout/api/plan-form"),
    "@runout/api/membership-client": dataUrl(
      `export const membershipClient = (token) => ({ ${["members", "allPlans", "venueEvents", "mine", "cancelMember", "cancel", "resume", "remove"].map(call).join(", ")} });`,
    ),
    "@/lib/event-venue": dataUrl(`export const parseDirectorLink = () => null;`),
    "@/lib/auth": dataUrl(
      `export const authEnabled = true; export const authClient = () => ({ auth: { getSession: async () => ({ data: { session: { access_token: "tok" } } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) } });`,
    ),
    "@/components/ui": dataUrl(`export const useNow = () => ${W}.now;`),
    "@/lib/membership-row": fileUrl("lib/membership-row.ts"),
    "@/components/hall-requests": dataUrl(`export function HallRequests() { return null; }`),
    "@/app/memberships.css": dataUrl(""),
  };
}

async function drawManage(rows: MemberRow[] = ROWS) {
  const world: World = {
    sent: [],
    now: NOW,
    answers: {
      members: () => ({ ok: true, data: { members: rows } }),
      allPlans: () => ({ ok: true, data: { plans: [] } }),
      venueEvents: () => ({ ok: true, data: { events: [] } }),
    },
  };
  const holder: { current: Mini | null } = { current: null };
  const mod = await loadModule<{ ManageMemberships: (p: { venueId: string }) => El; STATUS_WORDS: Record<string, string> }>("components/memberships.tsx", stubs(world, holder));
  // The web staff list's words are the pass's words, so the two lines read the same.
  assert.deepEqual(mod.STATUS_WORDS, STAFF_STATUS_WORDS);
  const m = new Mini(() => ({ type: mod.ManageMemberships, props: { venueId: VENUE } }));
  holder.current = m;
  m.render();
  await settle();
  return { m, world };
}

const memberList = (m: Mini) => nodes(m.tree).find((e) => e.type === "ul" && e.props["aria-label"] === "Members");
const namesShown = (m: Mini) => {
  const list = memberList(m);
  return list ? nodes(list).filter((e) => e.type === "strong").map((e) => text(e)) : [];
};
const searchBox = (m: Mini) => nodes(m.tree).find((e) => e.type === "input" && e.props.type === "search") as El;
const type = async (m: Mini, value: string) => {
  (searchBox(m).props.onChange as (e: unknown) => void)({ target: { value } });
  await settle();
};

test("W1: Find a member narrows the list staff already have, says how many fit, and sends nothing", async () => {
  const { m, world } = await drawManage();
  assert.deepEqual(namesShown(m), ["Zoe Ng", "Al Wu", "Ann Lee"]);
  const reads = world.sent.length;
  assert.ok(reads > 0 && world.sent.every((s) => /^(members|allPlans|venueEvents) /.test(s)), world.sent.join(" | "));

  await type(m, "an");
  assert.deepEqual(namesShown(m), ["Ann Lee"]);
  assert.match(text(m.tree), /1 of 3 members fit "an"\./);
  await type(m, "ZOE");
  assert.deepEqual(namesShown(m), ["Zoe Ng"]);
  await type(m, "nobody");
  assert.deepEqual(namesShown(m), []);
  assert.match(text(m.tree), /Nobody on this list is called "nobody"/);
  await type(m, "");
  assert.deepEqual(namesShown(m), ["Zoe Ng", "Al Wu", "Ann Lee"]);
  assert.equal(world.sent.length, reads, "typing sends no request");
  await type(m, "x".repeat(500));
  assert.equal(String(searchBox(m).props.value).length, 60, "a pasted page is cut");
  assert.equal(searchBox(m).props.maxLength, 60);
});

test("W2: each member's pill says Member or Not a member right now, by the same rule as the pass; no ids or contacts show", async () => {
  const { m } = await drawManage();
  const pills = nodes(memberList(m)).filter((e) => typeof e.props.className === "string" && (e.props.className as string).startsWith("memberships-counter"));
  assert.deepEqual(
    pills.map((p) => [text(p), p.props.className]),
    [
      [COUNTER_WORDS.member, "memberships-counter member"],
      [COUNTER_WORDS.not, "memberships-counter"],
      [COUNTER_WORDS.member, "memberships-counter member"],
    ],
  );
  const shown = text(memberList(m));
  for (const bit of ["u-zoe", "u-al", "u-ann", "m-1", "@"]) assert.ok(!shown.includes(bit), bit);
  assert.ok(shown.includes(`, paid through`), "the same status line as before");
});

async function drawPass(id: string, answers: Record<string, () => Answer>, now = NOW) {
  const world: World = { sent: [], now, answers };
  const holder: { current: Mini | null } = { current: null };
  const s = stubs(world, holder);
  const { moduleUrl } = await import("./mini-react.ts");
  const memberships = await moduleUrl("components/memberships.tsx", s);
  const mod = await loadModule<{ MemberPass: (p: { id: string }) => El }>("components/member-pass.tsx", { ...s, "@/components/memberships": memberships });
  const realNow = Date.now;
  Date.now = () => world.now;
  const m = new Mini(() => ({ type: mod.MemberPass, props: { id } }));
  holder.current = m;
  try {
    m.render();
    await settle();
  } finally {
    Date.now = realNow;
  }
  return { m, world };
}

const theirs = () => ({ ok: true as const, data: { memberships: [mine(), mine({ id: "m-9", venueName: "Corner Pocket", status: "cancelled", periodEnd: NOW - DAY })], holder: "Ann Lee" } });

test("W3: the pass shows the hall, the name, Member, the plan and the staff row's own line, read once from the member's own list", async () => {
  const { m, world } = await drawPass("m-1", { mine: theirs });
  assert.deepEqual(world.sent, ["mine"], "one read of the member's own list; nothing else");
  const shown = text(m.tree);
  for (const bit of ["Shy Lounge", "Ann Lee", COUNTER_WORDS.member, "Monthly", staffLine("active", NOW + 20 * DAY), "Checked with Runout just now"]) assert.ok(shown.includes(bit), `${bit} in ${shown}`);
  for (const bit of ["m-1", "u-ann", "p-1", VENUE, "Corner Pocket", "3000", "30.00"]) assert.ok(!shown.includes(bit), `no ${bit}`);
  const card = nodes(m.tree).find((e) => e.type === "section") as El;
  assert.equal(card.props.className, "card stack member-pass good");
});

test("W4: an ended membership, someone else's id and an old check are never shown as a good pass", async () => {
  const ended = await drawPass("m-9", { mine: theirs });
  assert.ok(text(ended.m.tree).includes(COUNTER_WORDS.not));
  assert.equal((nodes(ended.m.tree).find((e) => e.type === "section") as El).props.className, "card stack member-pass");

  const other = await drawPass("someone-elses", { mine: theirs });
  assert.ok(!text(other.m.tree).includes("Shy Lounge") && !text(other.m.tree).includes("Ann Lee"));
  assert.match(text(other.m.tree), /isn't in your memberships/);

  const late = await drawPass("m-1", { mine: theirs });
  late.world.now = NOW + PASS_FRESH_MS + 1;
  late.m.render();
  assert.equal((nodes(late.m.tree).find((e) => e.type === "section") as El).props.className, "card stack member-pass", "not green once the check is old");
  assert.match(text(late.m.tree), /Check again before you show it/);
});

test("W5: offline on open says staff can look them up; Check again reads once more and keeps the pass when it fails", async () => {
  const off = await drawPass("m-1", { mine: () => ({ ok: false, status: 0, message: "You're offline." }) });
  assert.match(text(off.m.tree), /Staff can still find you by name/);
  assert.equal(nodes(off.m.tree).filter((e) => e.type === "section").length, 0, "no pass is drawn without an answer");

  let answer: () => Answer = theirs;
  const p = await drawPass("m-1", { mine: () => answer() });
  answer = () => ({ ok: false, status: 0, message: "You're offline." });
  const again = nodes(p.m.tree).find((e) => e.type === "button" && text(e) === "Check again") as El;
  (again.props.onClick as () => void)();
  await settle();
  assert.deepEqual(p.world.sent, ["mine", "mine"]);
  assert.ok(text(p.m.tree).includes("Ann Lee"), "the pass stays");
  assert.ok(text(p.m.tree).includes("You're offline."), "and says the check failed");
});

test("W6: Your memberships links a running membership to its pass page, and the page exists", () => {
  const src = readFileSync(join(root, "components/memberships.tsx"), "utf8");
  assert.match(src, /showsPass\(m, now\) && \(\s*<Link className="btn primary" href=\{`\/memberships\/pass\/\$\{encodeURIComponent\(m\.id\)\}`\}>/);
  assert.ok(existsSync(join(root, "app/memberships/pass/[id]/page.tsx")));
  assert.match(readFileSync(join(root, "app/memberships/pass/[id]/page.tsx"), "utf8"), /robots: \{ index: false \}/);
});
