// Hall tools on the phone (lib/hall-tools/*, docs/decisions/0049-phone-hall-tools.md): each
// journey runs through the real controller over the real lib/api.ts with a recording fetch, so
// every test pins the exact call a step sends, and that a step the server would refuse sends
// nothing at all.
//   H  Your venues: venue accounts and hall pages, and when Me shows the row
//   S  a venue's staff: invite (link shown once), cancel invite, change role, remove, leave
//   P  memberships: plans (add, edit, close, reopen) and members (filter, cancel)
//   E  a hall page: edit, hide, list again
//   I  a venue invite: the link's token, waiting on the phone, peek and accept
//   X  privacy: someone not on a venue's staff (or not a hall page's owner) gets nothing and
//      learns nothing, the next person on a shared phone never sees the last one's venue, the
//      invite token never goes in an address, and nothing here pays or joins a plan.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { LAST_OWNER, type InviteToken } from "@runout/domain/venue-access";
import type { Plan } from "@runout/domain/membership";
import type { StaffListReply, StaffMemberReply } from "@runout/api/contract";
import type { VenueProfile } from "@runout/api/venue-finder-contract";
import { bodyOf, formOf } from "@runout/api/venue-form";
import { createApi } from "../lib/api.ts";
import type { KeyStore } from "../lib/session-store.ts";
import { HALL_PATHS, NOT_HALL_OWNER_WORDS, NOT_STAFF_WORDS, onAuthEvent, STALE_WORDS, type Load } from "../lib/hall-tools/common.ts";
import { accountRows, createHub, hubFrom, showsHallTools, type Hub } from "../lib/hall-tools/hub.ts";
import { createStaff, removeWords, staffCan, type StaffState } from "../lib/hall-tools/staff.ts";
import { cancelWords, createPlans, draftProblem, managesPlans, PRICE_WORDS, type MemberRow, type PlansState } from "../lib/hall-tools/plans.ts";
import { createHallPage, looseProblem, problemFor, type HallPageState } from "../lib/hall-tools/hall-page.ts";
import { createInvite, dropInvite, INVITE_SLOT, inviteTokenFrom, keepInvite, KEEP_MS, waitingInvite, type InviteState } from "../lib/hall-tools/invite.ts";

const BASE = "https://runout-dev.example";
const ORIGIN = "https://runout-dev.vercel.app";
const NOW = Date.UTC(2026, 11, 26, 12);
const DAY = 86_400_000;
const V = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const H = "33333333-3333-4333-8333-333333333333";
const TOKEN = "tok_abcdefghijklmnopqrstuvwxyz012345" as InviteToken;
const here = join(dirname(fileURLToPath(import.meta.url)), "..");

type Seen = { url: string; method: string; auth: string | undefined; body: unknown };
type Answer = Response | "offline" | ((s: Seen) => Response | "offline" | Promise<Response | "offline">);

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const ok = (data: unknown, status = 200) => json(status, { data });
const fail = (status: number, code: string, message: string, path?: string) =>
  json(status, { error: { code, message, requestId: "r", fields: path ? [{ path, message }] : [] } });

/** A server stand-in: answers by "METHOD path" (first match wins, each used once unless kept), records every request. */
function server(routes: [string, Answer, { keep?: boolean }?][], token: string | null = "tok-ann") {
  const seen: Seen[] = [];
  const box = { token };
  const left = routes.map((r) => ({ key: r[0], answer: r[1], keep: !!r[2]?.keep, used: false }));
  const fetch = (async (url: string, init: RequestInit) => {
    const s: Seen = {
      url: String(url),
      method: String(init.method),
      auth: (init.headers as Record<string, string>).authorization,
      body: init.body === undefined ? undefined : JSON.parse(String(init.body)),
    };
    seen.push(s);
    const key = `${s.method} ${s.url.slice(BASE.length + "/api/v1".length)}`;
    const r = left.find((x) => x.key === key && (x.keep || !x.used));
    if (!r) throw new Error(`no answer set for ${key}`);
    r.used = true;
    const a = typeof r.answer === "function" ? await r.answer(s) : r.answer;
    if (a === "offline") throw new TypeError("Network request failed");
    return a;
  }) as unknown as typeof globalThis.fetch;
  const api = createApi({ baseUrl: BASE, fetch, getToken: async () => box.token });
  return { api, seen, box };
}
const sent = (seen: Seen[]) => seen.map((s) => `${s.method} ${s.url.slice(BASE.length + "/api/v1".length)}`);

const accounts = (...venues: { venueId: string; name: string; role: "owner" | "manager" | "staff" }[]) => ok({ venues });
const member = (over: Partial<StaffMemberReply>): StaffMemberReply => ({
  userId: "u-ann",
  role: "owner",
  displayName: "Ann Lee",
  email: "ann@hall.example",
  joinedAt: "2026-12-01T00:00:00.000Z",
  you: true,
  ...over,
});
const staffList = (role: "owner" | "manager" | "staff", over: Partial<StaffListReply> = {}): StaffListReply => ({
  venueId: V,
  role,
  staff: [
    member({ role, you: true }),
    member({ userId: "u-bo", role: "staff", displayName: "Bo Diaz", email: "bo@hall.example", you: false }),
    ...(role === "owner" ? [] : [member({ userId: "u-cy", role: "owner", displayName: "Cy Park", email: "cy@hall.example", you: false })]),
  ],
  invites: role === "owner" ? [{ inviteId: "i-1", role: "staff", email: "dee@hall.example", createdAt: "2026-12-20T00:00:00.000Z", expiresAt: "2026-12-27T00:00:00.000Z", expired: false }] : [],
  ...over,
});

function memStore(): KeyStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    async getItemAsync(k) {
      return data.get(k) ?? null;
    },
    async setItemAsync(k, v) {
      data.set(k, v);
    },
    async deleteItemAsync(k) {
      data.delete(k);
    },
  };
}

// ---- H: Your venues --------------------------------------------------------------------------

test("H1: Your venues reads both lists with the sign-in token, and sorts each by name", async () => {
  const s = server([
    [`GET /venues`, accounts({ venueId: OTHER, name: "Zed Billiards", role: "staff" }, { venueId: V, name: "Shy Lounge", role: "owner" })],
    [`GET /venue-profiles/mine`, ok({ venues: [{ id: H, name: "Shy Lounge", city: "Toronto", hidden: true }], canCreate: true, createNote: null })],
  ]);
  const hub = createHub({ api: s.api, now: () => NOW, signInOn: true }, () => {});
  await hub.load();
  assert.deepEqual(sent(s.seen), ["GET /venues", "GET /venue-profiles/mine"]);
  assert.ok(s.seen.every((x) => x.auth === "Bearer tok-ann" && x.body === undefined));
  const st = hub.state().load as Extract<Load<Hub>, { kind: "ready" }>;
  assert.deepEqual(st.data.accounts.map((a) => [a.name, a.roleLabel, a.href]), [
    ["Shy Lounge", "Owner", `/venues/manage/${V}`],
    ["Zed Billiards", "Staff", `/venues/manage/${OTHER}`],
  ]);
  assert.deepEqual(st.data.halls.map((h) => [h.name, h.status, h.href]), [["Shy Lounge", "Hidden from the finder", `/venues/manage/hall/${H}`]]);
});

test("H2: one list failing still shows the other, with a line for the missing part", () => {
  const got = hubFrom(
    { ok: true, data: { venues: [{ venueId: V, name: "Shy Lounge", role: "manager" }] }, status: 200 },
    { ok: false, code: "unavailable", message: "Hall pages are resting.", field: null, status: 503 },
    { kind: "loading" },
  );
  assert.equal(got.kind, "ready");
  assert.equal((got as Extract<Load<Hub>, { kind: "ready" }>).data.hallsProblem, "Hall pages are resting.");
  assert.equal((got as Extract<Load<Hub>, { kind: "ready" }>).data.accounts.length, 1);
});

test("H3: Me shows Your venues only with a venue account, a hall page or an invite waiting here", () => {
  const ready = (a: number, h: number): Load<Hub> => ({
    kind: "ready",
    stale: null,
    data: {
      accounts: accountRows({ venues: Array.from({ length: a }, (_, i) => ({ venueId: `v${i}`, name: `V${i}`, role: "staff" as const })) }),
      halls: Array.from({ length: h }, (_, i) => ({ id: `h${i}`, name: `H${i}`, city: "", hidden: false, status: "Listed", href: "" })),
      accountsProblem: null,
      hallsProblem: null,
    },
  });
  assert.equal(showsHallTools(ready(0, 0), false), false);
  assert.equal(showsHallTools(ready(1, 0), false), true);
  assert.equal(showsHallTools(ready(0, 1), false), true);
  assert.equal(showsHallTools({ kind: "signed-out" }, false), false);
  assert.equal(showsHallTools({ kind: "error", message: "x" }, false), false);
  assert.equal(showsHallTools({ kind: "loading" }, true), true);
});

test("H4: signed out, Your venues sends nothing and shows Sign in", async () => {
  const s = server([], null);
  const hub = createHub({ api: s.api, now: () => NOW, signInOn: true }, () => {});
  await hub.load();
  assert.equal(s.seen.length, 0);
  assert.equal(hub.state().load.kind, "signed-out");
  const off = createHub({ api: s.api, now: () => NOW, signInOn: false }, () => {});
  await off.load();
  assert.equal(off.state().load.kind, "off");
  assert.equal(s.seen.length, 0);
});

test("H5: after an account change the hub drops the last person's venues at once, and a half-failed read for the next shows none of them", async () => {
  // Ann's hub: a venue account and a hall page.
  const ann = server([
    [`GET /venues`, accounts({ venueId: V, name: "Shy Lounge", role: "owner" })],
    [`GET /venue-profiles/mine`, ok({ venues: [{ id: H, name: "Shy Lounge", city: "Toronto", hidden: false }], canCreate: true, createNote: null })],
  ]);
  const annHub = createHub({ api: ann.api, now: () => NOW, signInOn: true }, () => {});
  await annHub.load();
  assert.equal(annHub.state().load.kind, "ready");
  // Bo signs in on the same phone: Bo's venue accounts come back, the hall pages read fails.
  const bo = server([
    [`GET /venues`, accounts({ venueId: OTHER, name: "Zed Billiards", role: "staff" })],
    [`GET /venue-profiles/mine`, fail(503, "unavailable", "Hall pages are resting.")],
  ]);
  const snaps: { kind: string; text: string }[] = [];
  const hub = createHub({ api: bo.api, now: () => NOW, signInOn: true }, (st) => snaps.push({ kind: st.load.kind, text: JSON.stringify(st) }), annHub.state());
  await hub.reset();
  assert.equal(snaps[0].kind, "loading", "the first thing shown after the change is loading, not Ann's list");
  assert.ok(snaps.every((x) => !x.text.includes("Shy Lounge")), "Ann's venue never shows to Bo, at any moment");
  const st = hub.state().load;
  assert.equal(st.kind, "ready");
  const data = (st as Extract<Load<Hub>, { kind: "ready" }>).data;
  assert.deepEqual(data.accounts.map((a) => a.name), ["Zed Billiards"]);
  assert.deepEqual(data.halls, [], "the failed part is empty, not Ann's");
  assert.equal(data.hallsProblem, "Hall pages are resting.");
});

// ---- S: a venue's staff ----------------------------------------------------------------------

function staffScreen(routes: [string, Answer, { keep?: boolean }?][], token: string | null = "tok-ann") {
  const s = server(routes, token);
  const states: StaffState[] = [];
  const c = createStaff({ api: s.api, now: () => NOW, signInOn: true, venueId: V, origin: ORIGIN }, (st) => states.push(st));
  return { c, ...s, states };
}
const READ_STAFF = (role: "owner" | "manager" | "staff", over: Partial<StaffListReply> = {}): [string, Answer, { keep: boolean }][] => [
  [`GET /venues/${V}/staff`, () => ok(staffList(role, over)), { keep: true }],
  [`GET /venues`, () => accounts({ venueId: V, name: "Shy Lounge", role }), { keep: true }],
];

test("S1: the staff screen reads the list and the venue's name, both with the sign-in token", async () => {
  const t = staffScreen(READ_STAFF("owner"));
  await t.c.load();
  assert.deepEqual(sent(t.seen), [`GET /venues/${V}/staff`, "GET /venues"]);
  const st = t.c.state().load;
  assert.equal(st.kind, "ready");
  assert.equal((st as Extract<typeof st, { kind: "ready" }>).data.name, "Shy Lounge");
});

test("S2: an owner's invite checks the email first, then sends one POST and shows the link once", async () => {
  const t = staffScreen([
    ...READ_STAFF("owner"),
    [`POST /venues/${V}/invites`, ok({ inviteId: "i-2", token: TOKEN, role: "manager", expiresAt: "2027-01-02T12:00:00.000Z", email: "eve@hall.example" }, 201)],
  ]);
  await t.c.load();
  t.seen.length = 0;
  assert.equal(await t.c.invite("not an email", "manager"), false);
  assert.equal(t.seen.length, 0, "a bad email sends nothing");
  assert.equal(t.c.state().problem?.field, "email");
  assert.equal(await t.c.invite("  Eve@Hall.example ", "manager"), true);
  assert.deepEqual(sent(t.seen).slice(0, 1), [`POST /venues/${V}/invites`]);
  assert.equal(t.seen[0].auth, "Bearer tok-ann");
  assert.equal(t.seen[0].body && (t.seen[0].body as { role: string }).role, "manager");
  assert.match(String((t.seen[0].body as { email: string }).email), /^eve@hall\.example$/i);
  assert.deepEqual(t.c.state().shown, { email: "eve@hall.example", link: `${ORIGIN}/venue-invite#${TOKEN}`, until: "Jan 2, 2027" });
  assert.ok(sent(t.seen).includes(`GET /venues/${V}/staff`), "the list is read again");
  t.c.hideLink();
  assert.equal(t.c.state().shown, null);
});

test("S3: a manager or plain staff sees the list but every owner step sends nothing", async () => {
  for (const role of ["manager", "staff"] as const) {
    const t = staffScreen(READ_STAFF(role));
    await t.c.load();
    t.seen.length = 0;
    assert.deepEqual(staffCan(role), { invite: false, changeRole: false, remove: false, seeInvites: false });
    assert.equal(await t.c.invite("eve@hall.example", "staff"), false);
    assert.equal(await t.c.setRole("u-bo", "manager"), false);
    t.c.askRemove("u-bo");
    assert.equal(t.c.state().ask, null);
    assert.equal(await t.c.cancelInvite("i-1"), false);
    assert.equal(t.seen.length, 0, `${role}: nothing sent`);
  }
  assert.deepEqual(staffCan("owner"), { invite: true, changeRole: true, remove: true, seeInvites: true });
});

test("S4: the last owner can't be made something else or removed: nothing is sent and the rule is said", async () => {
  const t = staffScreen(READ_STAFF("owner"));
  await t.c.load();
  t.seen.length = 0;
  assert.equal(await t.c.setRole("u-ann", "staff"), false);
  assert.equal(t.c.state().problem?.message, LAST_OWNER);
  t.c.askRemove("u-ann");
  assert.equal(t.c.state().ask, null);
  assert.equal(t.seen.length, 0);
});

test("S5: changing a role sends one PATCH with the new role and reads the list again", async () => {
  const t = staffScreen([...READ_STAFF("owner"), [`PATCH /venues/${V}/staff/u-bo`, ok({ userId: "u-bo", role: "manager" })]]);
  await t.c.load();
  t.seen.length = 0;
  assert.equal(await t.c.setRole("u-bo", "manager"), true);
  assert.deepEqual(sent(t.seen), [`PATCH /venues/${V}/staff/u-bo`, `GET /venues/${V}/staff`, "GET /venues"]);
  assert.deepEqual(t.seen[0].body, { role: "manager" });
  assert.equal(t.c.state().said, "Bo Diaz is now manager.");
  t.seen.length = 0;
  assert.equal(await t.c.setRole("u-bo", "staff"), false, "the role it already has sends nothing");
  assert.equal(t.seen.length, 0);
});

test("S6: removing someone opens a confirm first (nothing sent), then one DELETE; leaving goes back to Your venues", async () => {
  const two = staffList("owner", { staff: [member({}), member({ userId: "u-cy", role: "owner", displayName: "Cy Park", you: false }), member({ userId: "u-bo", role: "staff", displayName: "Bo Diaz", you: false })] });
  const t = staffScreen([
    [`GET /venues/${V}/staff`, () => ok(two), { keep: true }],
    [`GET /venues`, () => accounts({ venueId: V, name: "Shy Lounge", role: "owner" }), { keep: true }],
    [`DELETE /venues/${V}/staff/u-bo`, ok(null)],
    [`DELETE /venues/${V}/staff/u-ann`, ok(null)],
  ]);
  await t.c.load();
  t.seen.length = 0;
  t.c.askRemove("u-bo");
  assert.deepEqual(t.c.state().ask, { kind: "remove", userId: "u-bo" });
  assert.equal(t.seen.length, 0, "the first tap only asks");
  t.c.close();
  assert.equal(t.c.state().ask, null);
  t.c.askRemove("u-bo");
  assert.equal(await t.c.confirm(), true);
  assert.deepEqual(sent(t.seen).slice(0, 1), [`DELETE /venues/${V}/staff/u-bo`]);
  assert.equal(t.c.state().said, "Bo Diaz is off the staff.");
  t.seen.length = 0;
  t.c.askRemove("u-ann");
  assert.equal(removeWords(two.staff[0], "Shy Lounge").confirm, "Leave venue");
  assert.equal(await t.c.confirm(), true);
  assert.deepEqual(sent(t.seen), [`DELETE /venues/${V}/staff/u-ann`], "leaving reads nothing more");
  assert.equal(t.c.state().left, true);
});

test("S7: cancelling an open invite sends one DELETE for that invite", async () => {
  const t = staffScreen([...READ_STAFF("owner"), [`DELETE /venues/${V}/invites/i-1`, ok(null)]]);
  await t.c.load();
  t.seen.length = 0;
  assert.equal(await t.c.cancelInvite("nope"), false);
  assert.equal(t.seen.length, 0);
  assert.equal(await t.c.cancelInvite("i-1"), true);
  assert.equal(sent(t.seen)[0], `DELETE /venues/${V}/invites/i-1`);
  assert.equal(t.c.state().said, "Invite cancelled. Its link no longer works.");
});

test("S8: a refused step keeps the screen and says the server's words; a lapsed sign-in drops everything", async () => {
  const t = staffScreen([
    ...READ_STAFF("owner"),
    [`PATCH /venues/${V}/staff/u-bo`, fail(409, "conflict", "They changed just now.")],
    [`POST /venues/${V}/invites`, fail(409, "conflict", "Someone with this email is already on this venue's staff.", "email")],
  ]);
  await t.c.load();
  assert.equal(await t.c.setRole("u-bo", "manager"), false);
  assert.equal(t.c.state().problem?.message, "They changed just now.");
  assert.equal(await t.c.invite("bo@hall.example", "staff"), false);
  assert.deepEqual(t.c.state().problem, { message: "Someone with this email is already on this venue's staff.", field: "email" });
  t.box.token = null;
  assert.equal(await t.c.setRole("u-bo", "manager"), false);
  assert.equal(t.c.state().load.kind, "signed-out");
  assert.equal(t.c.state().shown, null);
});

// ---- P: memberships ----------------------------------------------------------------------------

const plan = (over: Partial<Plan> = {}): Plan => ({ id: "p-1", venueId: V, name: "Monthly", priceCents: 3000, interval: "month", eventDiscountPct: 20, currency: "CAD", active: true, ...over });
const row = (over: Partial<MemberRow> = {}): MemberRow => ({
  membershipId: "m-1",
  userId: "u-zoe",
  name: "Zoe Ng",
  planId: "p-1",
  planName: "Monthly",
  status: "active",
  periodEnd: NOW + 20 * DAY,
  cancelAt: null,
  ...over,
});

function plansScreen(role: "owner" | "manager" | "staff" | null, extra: [string, Answer, { keep?: boolean }?][] = [], token: string | null = "tok-ann") {
  const s = server(
    [
      ...extra,
      [`GET /venues`, () => (role ? accounts({ venueId: V, name: "Shy Lounge", role }) : accounts({ venueId: OTHER, name: "Elsewhere", role: "owner" })), { keep: true }],
      [`GET /memberships/venues/${V}/plans?all=1`, () => ok({ plans: [plan(), plan({ id: "p-2", name: "Yearly", priceCents: 30050, interval: "year", active: false })] }), { keep: true }],
      [`GET /memberships/venues/${V}/members`, () => ok({ members: [row(), row({ membershipId: "m-2", name: null, status: "past_due", periodEnd: NOW - DAY })] }), { keep: true }],
    ],
    token,
  );
  const c = createPlans({ api: s.api, now: () => NOW, signInOn: true, venueId: V }, () => {});
  return { c, ...s };
}

test("P1: memberships reads the caller's role first, then every plan and the members", async () => {
  const t = plansScreen("manager");
  await t.c.load();
  assert.deepEqual(sent(t.seen), ["GET /venues", `GET /memberships/venues/${V}/plans?all=1`, `GET /memberships/venues/${V}/members`]);
  const st = t.c.state().load as Extract<Load<unknown>, { kind: "ready" }>;
  assert.equal((st.data as { role: string }).role, "manager");
  assert.equal(managesPlans("manager"), true);
  assert.equal(managesPlans("staff"), false);
});

test("P2: plain staff see plans and members, and every change sends nothing", async () => {
  const t = plansScreen("staff");
  await t.c.load();
  t.seen.length = 0;
  assert.equal(await t.c.savePlan({ name: "Weekly", price: "10", interval: "month", discount: "0" }, null), false);
  assert.equal(await t.c.closePlan("p-1"), false);
  assert.equal(await t.c.reopenPlan("p-2"), false);
  t.c.askCancel("m-1");
  t.c.edit("p-1");
  assert.equal(t.c.state().ask, null);
  assert.equal(t.c.state().editing, null);
  assert.equal(t.seen.length, 0);
});

test("P3: a draft is checked before anything is sent, then a new plan goes as cents", async () => {
  const t = plansScreen("owner", [[`POST /memberships/venues/${V}/plans`, ok({ plan: plan({ id: "p-3", name: "Weekend" }) }, 201)]]);
  await t.c.load();
  t.seen.length = 0;
  for (const [d, field] of [
    [{ name: "Weekend", price: "ten", interval: "month", discount: "0" }, "priceCents"],
    [{ name: "  ", price: "10", interval: "month", discount: "0" }, "name"],
    [{ name: "Weekend", price: "10", interval: "month", discount: "150" }, "eventDiscountPct"],
    [{ name: "Weekend", price: "10", interval: "month", discount: "5.5" }, "eventDiscountPct"],
  ] as const) {
    assert.equal(await t.c.savePlan({ ...d }, null), false);
    assert.equal(t.c.state().problem?.field, field, JSON.stringify(d));
  }
  assert.equal(draftProblem({ name: "x", price: "1.234", interval: "month", discount: "0" })?.message, PRICE_WORDS);
  assert.equal(t.seen.length, 0);
  assert.equal(await t.c.savePlan({ name: " Weekend ", price: "$12.50", interval: "year", discount: "10" }, null), true);
  assert.equal(sent(t.seen)[0], `POST /memberships/venues/${V}/plans`);
  assert.deepEqual(t.seen[0].body, { name: "Weekend", priceCents: 1250, interval: "year", eventDiscountPct: 10 });
  assert.equal(t.c.state().said, "Added Weekend.");
});

test("P4: an edit sends name, price and discount only (never the renewal); close and reopen send their own call", async () => {
  const t = plansScreen("manager", [
    [`PATCH /memberships/venues/${V}/plans/p-1`, ok({ plan: plan({ name: "Monthly plus" }) })],
    [`DELETE /memberships/venues/${V}/plans/p-1`, ok({ plan: plan({ active: false }) })],
    [`PATCH /memberships/venues/${V}/plans/p-2`, ok({ plan: plan({ id: "p-2", active: true }) })],
  ]);
  await t.c.load();
  t.seen.length = 0;
  t.c.edit("p-1");
  assert.equal(t.c.state().editing, "p-1");
  assert.equal(await t.c.savePlan({ name: "Monthly plus", price: "35", interval: "year", discount: "25" }, "p-1"), true);
  assert.deepEqual(t.seen[0].body, { name: "Monthly plus", priceCents: 3500, eventDiscountPct: 25 });
  assert.equal(t.c.state().editing, null);
  assert.match(String(t.c.state().said), /new members only/);
  t.seen.length = 0;
  assert.equal(await t.c.reopenPlan("p-1"), false, "an open plan isn't reopened");
  assert.equal(await t.c.closePlan("p-2"), false, "a closed plan isn't closed again");
  assert.equal(t.seen.length, 0);
  assert.equal(await t.c.closePlan("p-1"), true);
  assert.equal(sent(t.seen)[0], `DELETE /memberships/venues/${V}/plans/p-1`);
  assert.equal(t.seen[0].body, undefined);
  t.seen.length = 0;
  assert.equal(await t.c.reopenPlan("p-2"), true);
  assert.deepEqual([sent(t.seen)[0], t.seen[0].body], [`PATCH /memberships/venues/${V}/plans/p-2`, { active: true }]);
});

test("P5: cancelling a member asks first (nothing sent), says when it ends, then sends one POST", async () => {
  const t = plansScreen("owner", [
    [`POST /memberships/venues/${V}/members/m-1/cancel`, ok({ membership: { status: "cancelling" } })],
    [`POST /memberships/venues/${V}/members/m-2/cancel`, ok({ membership: { status: "cancelled" } })],
  ]);
  await t.c.load();
  t.seen.length = 0;
  t.c.askCancel("m-1");
  assert.deepEqual(t.c.state().ask, { kind: "cancel-member", membershipId: "m-1" });
  assert.equal(t.seen.length, 0);
  assert.match(cancelWords(row(), "Shy Lounge", NOW).body, /until Jan 15, 2027/);
  assert.equal(await t.c.confirm(), true);
  assert.equal(sent(t.seen)[0], `POST /memberships/venues/${V}/members/m-1/cancel`);
  assert.equal(t.seen[0].body, undefined);
  assert.equal(t.c.state().said, "Zoe Ng's membership ends on Jan 15, 2027.");
  t.c.askCancel("m-2");
  assert.equal(cancelWords(row({ status: "past_due", periodEnd: NOW - DAY }), "Shy Lounge", NOW).confirm, "End membership");
  assert.equal(await t.c.confirm(), true);
  assert.equal(t.c.state().said, "The member's membership has ended. Stripe stops retrying the payment.");
});

test("P6: the member filter reads the list again with ?status=", async () => {
  const t = plansScreen("staff", [[`GET /memberships/venues/${V}/members?status=past_due`, ok({ members: [] })]]);
  await t.c.load();
  t.seen.length = 0;
  await t.c.setFilter("past_due");
  assert.ok(sent(t.seen).includes(`GET /memberships/venues/${V}/members?status=past_due`), sent(t.seen).join(", "));
  assert.equal(t.c.state().filter, "past_due");
});

// ---- E: a hall page ---------------------------------------------------------------------------

const hall = (over: Partial<VenueProfile> = {}): VenueProfile =>
  ({
    id: H,
    name: "Shy Lounge",
    addressLine: "1 Queen St W",
    city: "Toronto",
    region: "ON",
    postalCode: "M5H 2N2",
    country: "CA",
    latitude: 43.65,
    longitude: -79.38,
    timezone: "America/Toronto",
    hours: [null, { open: "18:00", close: "02:00" }, null, null, null, null, null],
    tables: { "9ft": 4, "8ft": 2, "7ft": 0, bar_box: 0 },
    photos: [],
    phone: "416-555-0100",
    email: "hello@shy.example",
    website: "https://shy.example",
    about: "Pool every night.",
    hidden: false,
    venueAccountId: null,
    updatedAt: "2026-12-25T00:00:00.000Z",
    ...over,
  }) as VenueProfile;

function hallScreen(canEdit: boolean, extra: [string, Answer, { keep?: boolean }?][] = []) {
  const s = server([...extra, [`GET /venue-profiles/${H}`, () => ok({ venue: hall(), events: [], openNow: false, canEdit }), { keep: true }]]);
  const c = createHallPage({ api: s.api, now: () => NOW, signInOn: true, hallId: H }, () => {});
  return { c, ...s };
}

test("E1: the owner gets the form from the server's copy; Save sends the whole page as the web's form does", async () => {
  const t = hallScreen(true, [[`PUT /venue-profiles/${H}`, ok({ id: H, hidden: false })]]);
  await t.c.load();
  assert.equal(t.seen[0].auth, "Bearer tok-ann");
  assert.deepEqual(t.c.state().form, formOf(hall()));
  t.c.change({ about: "Pool and darts.", days: formOf(hall()).days.map((d, i) => (i === 2 ? { open: true, from: " 12:00 ", to: "23:00" } : d)) });
  t.seen.length = 0;
  assert.equal(await t.c.save(), true);
  const expected = bodyOf({ ...formOf(hall()), about: "Pool and darts.", days: formOf(hall()).days.map((d, i) => (i === 2 ? { open: true, from: "12:00", to: "23:00" } : d)) });
  assert.deepEqual([sent(t.seen)[0], t.seen[0].body], [`PUT /venue-profiles/${H}`, JSON.parse(JSON.stringify(expected))]);
  assert.equal(t.c.state().said, "Saved. The public page shows it now.");
});

test("E2: a time that isn't HH:MM sends nothing and names the day; the server's field goes to its box", async () => {
  const t = hallScreen(true, [[`PUT /venue-profiles/${H}`, fail(400, "invalid", "Type a website that starts with https://.", "website")]]);
  await t.c.load();
  t.c.change({ days: formOf(hall()).days.map((d, i) => (i === 4 ? { open: true, from: "6pm", to: "23:00" } : d)) });
  t.seen.length = 0;
  assert.equal(await t.c.save(), false);
  assert.equal(t.seen.length, 0);
  assert.equal(t.c.state().problem?.field, "hours.4");
  assert.ok(problemFor(t.c.state().problem, "hours"));
  t.c.change({ days: formOf(hall()).days });
  assert.equal(await t.c.save(), false);
  assert.equal(problemFor(t.c.state().problem, "website"), "Type a website that starts with https://.");
  assert.equal(looseProblem(t.c.state().problem), null);
  assert.equal(looseProblem({ message: "Pick a country.", field: "country" }), "Pick a country.");
  assert.equal(problemFor({ message: "No.", field: "tables.9ft" }, "tables"), "No.");
});

test("E3: hide and list again send PUT .../hidden and keep what's typed", async () => {
  const t = hallScreen(true, [[`PUT /venue-profiles/${H}/hidden`, ok({ id: H, hidden: true })]]);
  await t.c.load();
  t.c.change({ about: "typing" });
  t.seen.length = 0;
  assert.equal(await t.c.setHidden(false), false, "already listed");
  assert.equal(t.seen.length, 0);
  assert.equal(await t.c.setHidden(true), true);
  assert.deepEqual([sent(t.seen)[0], t.seen[0].body], [`PUT /venue-profiles/${H}/hidden`, { hidden: true }]);
  assert.equal(t.c.state().form?.about, "typing");
});

test("E4: what the owner typed stays when the screen comes back into view (each focus rereads); Save then takes the server's copy", async () => {
  // The server's copy changes between reads, as when the owner looks at the public page and comes back.
  let reads = 0;
  const t = hallScreen(true, [
    [`GET /venue-profiles/${H}`, () => ok({ venue: hall({ about: `Server copy ${++reads}`, hidden: reads > 1 }), events: [], openNow: false, canEdit: true }), { keep: true }],
    [`PUT /venue-profiles/${H}`, ok({ id: H, hidden: true })],
  ]);
  await t.c.load();
  assert.equal(t.c.state().form?.about, "Server copy 1");
  // Nothing typed yet: a refocus takes the server's newer copy.
  await t.c.load();
  assert.equal(t.c.state().form?.about, "Server copy 2");
  // Typed, then "See the public page" and back: the focus reread keeps every box as typed.
  t.c.change({ about: "Pool and darts, every night.", phone: "416-555-0199" });
  const typed = t.c.state().form;
  await t.c.load();
  assert.deepEqual(t.c.state().form, typed, "the typing survives the reread");
  const st = t.c.state().load;
  assert.equal(st.kind === "ready" && st.data.venue.about, "Server copy 3", "the page itself is still reread");
  // Saved: the boxes take the server's copy again, and later rereads follow it.
  assert.equal(await t.c.save(), true);
  assert.equal(t.c.state().form?.about, "Server copy 4");
  await t.c.load();
  assert.equal(t.c.state().form?.about, "Server copy 5");
  // Someone else signing in drops the typing too, whatever was typed.
  t.c.change({ about: "Ann's draft" });
  await t.c.reset();
  assert.equal(t.c.state().form?.about, "Server copy 6");
});

// ---- I: a venue invite -------------------------------------------------------------------------

test("I1: the token comes only from Runout's own invite links (or a bare token)", () => {
  const hosts = new Set(["runout-dev.vercel.app"]);
  assert.equal(inviteTokenFrom(`https://runout-dev.vercel.app/venue-invite#${TOKEN}`, hosts), TOKEN);
  assert.equal(inviteTokenFrom(`https://runout-dev.vercel.app/venue-invite/#t=${TOKEN}`, hosts), TOKEN);
  assert.equal(inviteTokenFrom(`runout://venue-invite#${TOKEN}`, hosts), TOKEN);
  assert.equal(inviteTokenFrom(` ${TOKEN} `, hosts), TOKEN);
  for (const bad of [
    `https://runout-dev.vercel.app.evil.example/venue-invite#${TOKEN}`,
    `https://evil.example/venue-invite#${TOKEN}`,
    `http://runout-dev.vercel.app/venue-invite#${TOKEN}`,
    `https://runout-dev.vercel.app/join/venue-invite#${TOKEN}`,
    `https://runout-dev.vercel.app/venue-invite?t=${TOKEN}`,
    `https://me:pw@runout-dev.vercel.app/venue-invite#${TOKEN}`,
    `https://runout-dev.vercel.app/venue-invite#short`,
    "hello",
  ]) {
    assert.equal(inviteTokenFrom(bad, hosts), null, bad);
  }
});

test("I2: a token waits on the phone for a day; older, malformed or future ones are dropped", async () => {
  const store = memStore();
  await keepInvite(store, TOKEN, NOW);
  assert.equal(await waitingInvite(store, NOW + KEEP_MS), TOKEN);
  assert.equal(await waitingInvite(store, NOW + KEEP_MS + 1), null);
  assert.equal(store.data.has(INVITE_SLOT), false);
  store.data.set(INVITE_SLOT, "{not json");
  assert.equal(await waitingInvite(store, NOW), null);
  assert.equal(store.data.has(INVITE_SLOT), false);
  store.data.set(INVITE_SLOT, JSON.stringify({ token: TOKEN, at: NOW + 10 * 60_000 }));
  assert.equal(await waitingInvite(store, NOW), null);
  await keepInvite(store, TOKEN, NOW);
  await dropInvite(store);
  assert.equal(await waitingInvite(store, NOW), null);
});

function inviteScreen(routes: [string, Answer, { keep?: boolean }?][], token: string | null = "tok-ann") {
  const s = server(routes, token);
  const store = memStore();
  const states: InviteState[] = [];
  const c = createInvite({ api: s.api, now: () => NOW, signInOn: true, store }, (st) => states.push(st));
  return { c, store, ...s };
}

test("I3: open keeps the token, the read and the join send it in the body, and joining drops it from the phone", async () => {
  const t = inviteScreen([
    [`POST /invites/peek`, ok({ state: "open", venueName: "Shy Lounge", role: "staff", message: null })],
    [`POST /invites/accept`, ok({ venueId: V, role: "staff" })],
  ]);
  await t.c.open(TOKEN);
  assert.ok(t.store.data.get(INVITE_SLOT)?.includes(TOKEN));
  assert.equal(t.c.state().view.kind, "waiting");
  await t.c.read();
  assert.deepEqual(t.c.state().view, { kind: "open", venueName: "Shy Lounge", role: "staff" });
  await t.c.accept();
  assert.deepEqual(sent(t.seen), ["POST /invites/peek", "POST /invites/accept"]);
  for (const s of t.seen) {
    assert.deepEqual(s.body, { token: TOKEN });
    assert.equal(s.auth, "Bearer tok-ann");
  }
  assert.deepEqual(t.c.state().view, { kind: "joined", venueId: V, venueName: "Shy Lounge", role: "staff" });
  assert.equal(t.store.data.has(INVITE_SLOT), false);
});

test("I4: a used or expired invite is dropped; a wrong-email one waits for the right sign-in", async () => {
  for (const [state, kept] of [
    ["used", false],
    ["expired", false],
    ["already-staff", false],
    ["wrong-email", true],
  ] as const) {
    const t = inviteScreen([[`POST /invites/peek`, ok({ state, venueName: "Shy Lounge", role: "staff", message: `It's ${state}.` })]]);
    await t.c.open(TOKEN);
    await t.c.read();
    assert.equal(t.c.state().view.kind, "refused");
    assert.equal(t.store.data.has(INVITE_SLOT), kept, state);
  }
  const t = inviteScreen([[`POST /invites/peek`, ok({ state: "not-valid", message: null })]]);
  await t.c.open(TOKEN);
  await t.c.read();
  assert.deepEqual(t.c.state().view, { kind: "refused", state: "not-valid", message: "This invite link is not valid. Ask the venue for a new one.", venueName: null });
});

test("I5: signed out, nothing is read; the token waits for the sign-in", async () => {
  const t = inviteScreen([], null);
  await t.c.open(TOKEN);
  await t.c.read();
  assert.equal(t.seen.length, 0);
  assert.equal(t.c.state().view.kind, "waiting");
  const again = createInvite({ api: t.api, now: () => NOW + DAY / 2, signInOn: true, store: t.store }, () => {});
  await again.open(null);
  assert.equal(again.state().view.kind, "waiting", "the token from the last visit waits");
});

test("I6: two reads at once send one peek; an answer that lands after an account change is dropped", async () => {
  let release!: () => void;
  const t = inviteScreen([
    [`POST /invites/peek`, () => new Promise<Response>((r) => (release = () => r(ok({ state: "open", venueName: "Shy Lounge", role: "owner", message: null }))))],
  ]);
  await t.c.open(TOKEN);
  const a = t.c.read();
  const b = t.c.read();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(t.seen.length, 1);
  await t.c.reset();
  release();
  await Promise.all([a, b]);
  assert.equal(t.c.state().view.kind, "waiting", "the last person's answer never shows");
});

test("I7: a pasted link that isn't an invite says so and keeps nothing", async () => {
  const t = inviteScreen([]);
  assert.equal(await t.c.paste("https://evil.example/venue-invite#" + TOKEN), false);
  assert.equal(t.c.state().problem?.field, "link");
  assert.equal(t.store.data.size, 0);
  assert.equal(await t.c.paste(`runout://venue-invite#${TOKEN}`), true);
  assert.equal(t.c.state().view.kind, "waiting");
});

test("I8: a read started for the last person never holds up the next one's: after a reset, a new read sends its own peek and shows", async () => {
  let n = 0;
  let release!: () => void;
  const t = inviteScreen([
    [
      `POST /invites/peek`,
      // The first read (the last person's) answers only when released; the second answers at once.
      () =>
        ++n === 1
          ? new Promise<Response>((r) => (release = () => r(ok({ state: "open", venueName: "Old Hall", role: "owner", message: null }))))
          : ok({ state: "open", venueName: "Shy Lounge", role: "staff", message: null }),
      { keep: true },
    ],
  ]);
  await t.c.open(TOKEN);
  const first = t.c.read();
  await new Promise((r) => setTimeout(r, 0));
  await t.c.reset();
  const next = t.c.read();
  release();
  await Promise.all([first, next]);
  assert.equal(t.seen.length, 2, "the next person's read sends its own peek");
  assert.deepEqual(t.c.state().view, { kind: "open", venueName: "Shy Lounge", role: "staff" }, "not stuck on Checking the invite");
});

// ---- X: privacy -------------------------------------------------------------------------------

test("X1: someone not on a venue's staff learns nothing: the same words for a venue that exists and one that doesn't", async () => {
  for (const [status, code] of [
    [403, "forbidden"],
    [404, "not-found"],
  ] as const) {
    const t = staffScreen([
      [`GET /venues/${V}/staff`, fail(status, code, code === "forbidden" ? "You are not on this venue's staff." : "No such venue.")],
      [`GET /venues`, accounts()],
    ]);
    await t.c.load();
    assert.deepEqual(t.c.state().load, { kind: "not-allowed", message: NOT_STAFF_WORDS }, code);
    assert.ok(!JSON.stringify(t.c.state()).includes("Shy Lounge"));
  }
});

test("X2: memberships for a venue the caller isn't on: only their own venue list is read, never the plans or members", async () => {
  const t = plansScreen(null);
  await t.c.load();
  assert.deepEqual(sent(t.seen), ["GET /venues"]);
  assert.deepEqual(t.c.state().load, { kind: "not-allowed", message: NOT_STAFF_WORDS });
  assert.ok(!JSON.stringify(t.c.state()).includes("Zoe"), "no member's name");
});

test("X3: a hall page's editor never opens for someone who isn't its owner, though anyone may read the page", async () => {
  const t = hallScreen(false);
  await t.c.load();
  assert.deepEqual(t.c.state().load, { kind: "not-allowed", message: NOT_HALL_OWNER_WORDS });
  assert.equal(t.c.state().form, null);
  t.seen.length = 0;
  assert.equal(await t.c.save(), false);
  assert.equal(await t.c.setHidden(true), false);
  assert.equal(t.seen.length, 0);
});

test("X4: when someone else signs in, the last person's staff, invite link, members and hall page are gone before the reread", async () => {
  // Staff: the invite link shown to Ann must not survive into Bo's session, even when Bo's read gets no answer.
  const st = staffScreen([
    ...READ_STAFF("owner"),
    [`POST /venues/${V}/invites`, ok({ inviteId: "i-2", token: TOKEN, role: "staff", expiresAt: "2027-01-02T12:00:00.000Z", email: "eve@hall.example" }, 201)],
  ]);
  await st.c.load();
  await st.c.invite("eve@hall.example", "staff");
  assert.ok(st.c.state().shown);
  const snapshots: StaffState[] = [];
  const watch = createStaff({ api: server([[`GET /venues/${V}/staff`, "offline"], [`GET /venues`, "offline"]]).api, now: () => NOW, signInOn: true, venueId: V, origin: ORIGIN }, (s) => snapshots.push(s), st.c.state());
  await watch.reset();
  assert.ok(snapshots.every((s) => s.shown === null && s.load.kind !== "ready"), "nothing of Ann's shows, at any moment");
  assert.equal(watch.state().load.kind, "offline");

  // Memberships.
  const pl = plansScreen("owner");
  await pl.c.load();
  const plSnaps: PlansState[] = [];
  const pw = createPlans({ api: server([[`GET /venues`, "offline"]]).api, now: () => NOW, signInOn: true, venueId: V }, (s) => plSnaps.push(s), pl.c.state());
  await pw.reset();
  assert.ok(plSnaps.every((s) => s.load.kind !== "ready"));
  assert.ok(!JSON.stringify(pw.state()).includes("Zoe"));

  // Hall page.
  const hp = hallScreen(true);
  await hp.c.load();
  const hpSnaps: HallPageState[] = [];
  const hw = createHallPage({ api: server([[`GET /venue-profiles/${H}`, "offline"]]).api, now: () => NOW, signInOn: true, hallId: H }, (s) => hpSnaps.push(s), hp.c.state());
  await hw.reset();
  assert.ok(hpSnaps.every((s) => s.form === null && s.load.kind !== "ready"));

  // Your venues: Me's row goes with them.
  const hub = createHub({ api: server([[`GET /venues`, "offline"], [`GET /venue-profiles/mine`, "offline"]]).api, now: () => NOW, signInOn: true }, () => {}, {
    load: { kind: "ready", stale: null, data: { accounts: accountRows({ venues: [{ venueId: V, name: "Shy Lounge", role: "owner" }] }), halls: [], accountsProblem: null, hallsProblem: null } },
    refreshing: false,
  });
  hub.clear();
  assert.equal(showsHallTools(hub.state().load, false), false);
});

test("X5: a reread that gets no answer keeps what was loaded, marked as old; a refusal drops it", async () => {
  let calls = 0;
  const t = staffScreen([
    [`GET /venues/${V}/staff`, () => (++calls === 1 ? ok(staffList("owner")) : calls === 2 ? "offline" : fail(403, "forbidden", "You are not on this venue's staff.")), { keep: true }],
    [`GET /venues`, () => accounts({ venueId: V, name: "Shy Lounge", role: "owner" }), { keep: true }],
  ]);
  await t.c.load();
  await t.c.load(true);
  const st = t.c.state().load;
  assert.equal(st.kind, "ready");
  assert.equal((st as Extract<typeof st, { kind: "ready" }>).stale, STALE_WORDS);
  await t.c.load(true);
  assert.equal(t.c.state().load.kind, "not-allowed", "removed from the staff: the list goes");
});

test("X6: the invite token never goes into an address, and no hall screen pays, joins a plan or opens a checkout", () => {
  const files: string[] = [];
  const walk = (d: string) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.tsx?$/.test(f)) files.push(p);
    }
  };
  walk(join(here, "lib/hall-tools"));
  walk(join(here, "components/hall-tools"));
  walk(join(here, "app/venues/manage"));
  files.push(join(here, "app/venue-invite.tsx"));
  for (const f of files) {
    const src = readFileSync(f, "utf8").replace(/^\s*\/\/.*$/gm, "");
    assert.doesNotMatch(src, /\/join\b|checkout|payment_?method|openAuthSessionAsync|WebBrowser|stripe\.com/i, f);
    assert.doesNotMatch(src, /route`[^`]*\$\{token\}/, `${f}: a token in a path`);
  }
  for (const p of Object.values(HALL_PATHS)) {
    const path = typeof p === "function" ? (p as (...a: string[]) => string)(V, OTHER) : p;
    assert.ok(!path.includes("join") && !path.includes("checkout"), path);
  }
});

test("X7: which sign-in changes reset a hall screen: a sign-out or someone else, never a token refresh or the same person again", () => {
  const A = "user-a";
  const B = "user-b";
  // The first answer only says who is on screen.
  assert.deepEqual(onAuthEvent("INITIAL_SESSION", A, undefined), { reset: false, shown: A });
  assert.deepEqual(onAuthEvent("INITIAL_SESSION", null, undefined), { reset: false, shown: null });
  // The same person again (the web's SIGNED_IN on tab focus), a refresh or a profile update: nothing.
  assert.deepEqual(onAuthEvent("SIGNED_IN", A, A), { reset: false, shown: A });
  assert.deepEqual(onAuthEvent("TOKEN_REFRESHED", A, A), { reset: false, shown: A });
  assert.deepEqual(onAuthEvent("USER_UPDATED", A, A), { reset: false, shown: A });
  // A direct A-to-B switch (setSession sends SIGNED_IN for B with no SIGNED_OUT first) resets.
  assert.deepEqual(onAuthEvent("SIGNED_IN", B, A), { reset: true, shown: B });
  // Signing in after being signed out, or before the first answer, resets too.
  assert.deepEqual(onAuthEvent("SIGNED_IN", A, null), { reset: true, shown: A });
  assert.deepEqual(onAuthEvent("SIGNED_IN", A, undefined), { reset: true, shown: A });
  // A sign-out always resets.
  assert.deepEqual(onAuthEvent("SIGNED_OUT", null, A), { reset: true, shown: null });
});

test("X8: a staff read that is refused or finds the sign-in gone drops the shown invite link and any open confirm", async () => {
  for (const [status, code] of [
    [403, "forbidden"],
    [404, "not-found"],
    [401, "not-signed-in"],
  ] as const) {
    let calls = 0;
    const t = staffScreen([
      [`GET /venues/${V}/staff`, () => (++calls === 1 ? ok(staffList("owner")) : calls === 2 ? fail(status, code, "No.") : ok(staffList("owner"))), { keep: true }],
      [`GET /venues`, () => accounts({ venueId: V, name: "Shy Lounge", role: "owner" }), { keep: true }],
      [`POST /venues/${V}/invites`, ok({ inviteId: "i-2", token: TOKEN, role: "staff", expiresAt: "2027-01-02T12:00:00.000Z", email: "eve@hall.example" }, 201)],
    ]);
    await t.c.load();
    // Inviting rereads the list (call 2), which is the refusal.
    await t.c.invite("eve@hall.example", "staff");
    assert.equal(t.c.state().shown, null, `${code}: the link goes with the list`);
    assert.equal(t.c.state().ask, null);
    // A later good read never brings the link back.
    await t.c.load(true);
    assert.equal(t.c.state().shown, null, `${code}: still gone after a good read`);
  }
});

// ---- D: an owner deletes a venue account that keeps nothing (decision 0053) ---------------------

test("D1: deleting a venue account: owners only, its name first, one DELETE with the name, then back to Your venues", async () => {
  const { VENUE_DELETE_WORDS } = await import("@runout/domain/venue-close");
  const manager = staffScreen(READ_STAFF("manager"));
  await manager.c.load();
  manager.seen.length = 0;
  assert.equal(await manager.c.deleteVenue("Shy Lounge"), false);
  assert.equal(manager.seen.length, 0, "a manager sends nothing");

  const t = staffScreen([...READ_STAFF("owner"), [`DELETE /venues/${V}`, ok({ venueId: V, deleted: true })]]);
  await t.c.load();
  t.seen.length = 0;
  assert.equal(await t.c.deleteVenue("Shy Loung"), false);
  assert.equal(t.seen.length, 0, "a wrong name sends nothing");
  assert.deepEqual(t.c.state().problem, { message: VENUE_DELETE_WORDS.mismatch, field: "confirm" });
  assert.equal(await t.c.deleteVenue("  shy lounge "), true);
  assert.deepEqual(sent(t.seen), [`DELETE /venues/${V}`], "not read again: it's gone");
  assert.deepEqual(t.seen[0].body, { confirm: "  shy lounge " });
  assert.equal(t.seen[0].auth, "Bearer tok-ann");
  assert.equal(t.c.state().left, true);
  assert.equal(t.c.state().said, VENUE_DELETE_WORDS.done("Shy Lounge"));
});

test("D2: a venue that keeps records: the server's words show by the delete box, nothing else changes", async () => {
  const { VENUE_DELETE_WORDS } = await import("@runout/domain/venue-close");
  const t = staffScreen([...READ_STAFF("owner"), [`DELETE /venues/${V}`, fail(422, "refused", VENUE_DELETE_WORDS.hasRecords)]]);
  await t.c.load();
  assert.equal(await t.c.deleteVenue("Shy Lounge"), false);
  assert.deepEqual(t.c.state().problem, { message: VENUE_DELETE_WORDS.hasRecords, field: "confirm" });
  assert.equal(t.c.state().left, false);
  assert.equal(t.c.state().load.kind, "ready");
});

test("D3: the account screen's check reads GET /account/deletion with the sign-in token and keeps the server's answer", async () => {
  const { readDeletionCheck } = await import("../lib/account.ts");
  const { deleteGate } = await import("@runout/api/account-delete");
  const s = server([["GET /account/deletion", ok({ halls: [{ venueId: V, name: "Shy Lounge", removable: false }] })]]);
  const a = await readDeletionCheck({ api: s.api } as never);
  assert.deepEqual(sent(s.seen), ["GET /account/deletion"]);
  assert.equal(s.seen[0].auth, "Bearer tok-ann");
  const gate = deleteGate(a);
  assert.equal(gate.kind, "waits");
  assert.match(gate.kind === "waits" ? gate.halls[0].advice : "", /Shy Lounge's only owner.*can't be deleted here/);
  const off = server([["GET /account/deletion", "offline"]]);
  assert.equal(deleteGate(await readDeletionCheck({ api: off.api } as never)).kind, "unknown", "offline never blocks the delete");
});

// ---- L: leagues listed at the hall (the phone's hall editor, as the web's card) -----------------

async function leaguesCard(routes: [string, Answer, { keep?: boolean }?][], token: string | null = "tok-ann") {
  const { createHallLeagues } = await import("../lib/hall-tools/hall-leagues.ts");
  const s = server(routes, token);
  const c = createHallLeagues({ api: s.api, now: () => NOW, signInOn: true, hallId: "hall-1" }, () => {});
  return { c, ...s };
}
const LG = (id: string, name: string) => ({ id, name, archived: false, through: "hall" as const });

test("L1: the owner's list reads with the sign-in; anyone else's 404 (or a sign-out) hides the card, nothing of it kept", async () => {
  const t = await leaguesCard([["GET /leagues/halls/hall-1", ok({ leagues: [LG("lg-1", "Tuesday 8-ball")] })]]);
  await t.c.load();
  assert.deepEqual(sent(t.seen), ["GET /leagues/halls/hall-1"]);
  assert.equal(t.seen[0].auth, "Bearer tok-ann");
  assert.equal(t.c.state().kind, "ready");
  assert.deepEqual(t.c.state().leagues.map((l) => l.name), ["Tuesday 8-ball"]);
  const other = await leaguesCard([["GET /leagues/halls/hall-1", fail(404, "not-found", "There is no such hall.")]]);
  await other.c.load();
  assert.deepEqual([other.c.state().kind, other.c.state().leagues], ["hidden", []]);
  const out = await leaguesCard([], null);
  await out.c.load();
  assert.equal(out.c.state().kind, "hidden", "signed out: nothing is sent and nothing shows");
  assert.equal(out.seen.length, 0);
});

test("L2: Remove asks first; the yes sends one DELETE (a double tap too), then reads again and says it", async () => {
  const { removedNote } = await import("@runout/api/hall-leagues");
  let reads = 0;
  const t = await leaguesCard([
    ["GET /leagues/halls/hall-1", () => ok({ leagues: reads++ === 0 ? [LG("lg-1", "Tuesday 8-ball"), LG("lg-2", "Friday 9-ball")] : [LG("lg-2", "Friday 9-ball")] }), { keep: true }],
    ["DELETE /leagues/lg-1/hall", ok({ hall: null })],
  ]);
  await t.c.load();
  t.seen.length = 0;
  assert.equal(await t.c.confirm(), false, "no yes without asking");
  assert.equal(t.seen.length, 0);
  t.c.ask("lg-1");
  assert.equal(t.seen.length, 0, "asking sends nothing");
  const [a, b] = await Promise.all([t.c.confirm(), t.c.confirm()]);
  assert.deepEqual([a, b], [true, false]);
  assert.deepEqual(sent(t.seen), ["DELETE /leagues/lg-1/hall", "GET /leagues/halls/hall-1"]);
  assert.equal(t.seen[0].auth, "Bearer tok-ann", "the sign-in, no operator key");
  assert.deepEqual(t.c.state().leagues.map((l) => l.id), ["lg-2"]);
  assert.equal(t.c.state().said, removedNote("Tuesday 8-ball"));
  assert.equal(t.c.state().asking, null);
});

test("L3: a refused remove keeps the league and the sheet, with the server's words; Keep it closes it", async () => {
  const t = await leaguesCard([
    ["GET /leagues/halls/hall-1", ok({ leagues: [LG("lg-1", "Tuesday 8-ball")] }), { keep: true }],
    ["DELETE /leagues/lg-1/hall", fail(403, "forbidden", "Only this hall's owner can take a league off it.")],
  ]);
  await t.c.load();
  t.c.ask("lg-1");
  assert.equal(await t.c.confirm(), false);
  assert.deepEqual([t.c.state().asking, t.c.state().problem], ["lg-1", "Only this hall's owner can take a league off it."]);
  assert.equal(t.c.state().leagues.length, 1);
  t.c.cancel();
  assert.equal(t.c.state().asking, null);
});

test("L4: a sign-out or someone else signing in clears the list before reading again", async () => {
  const t = await leaguesCard([["GET /leagues/halls/hall-1", ok({ leagues: [LG("lg-1", "Tuesday 8-ball")] })], ["GET /leagues/halls/hall-1", fail(404, "not-found", "x")]]);
  await t.c.load();
  t.c.ask("lg-1");
  const seenStates: string[] = [];
  const reset = t.c.reset();
  seenStates.push(`${t.c.state().kind} ${t.c.state().leagues.length} ${t.c.state().asking}`);
  await reset;
  assert.deepEqual(seenStates, ["loading 0 null"]);
  assert.equal(t.c.state().kind, "hidden");
});
