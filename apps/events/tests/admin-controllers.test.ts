// The admin pages' steps (lib/admin/people.ts, lib/admin/audit.ts, gate.ts)
// with fake calls: who gets in, the question before every role change (one
// tap sends nothing; the yes sends once), the last-admin message, and the
// audit log's paging and filters. The screens drawing them are in
// admin-screens.test.ts; the routes in packages/api/tests/admin-routes.test.ts.

import test from "node:test";
import assert from "node:assert/strict";
import type { AccountCall } from "@runout/api/account-client";
import type { AccountReply, AuditEntry, AuditFilter, AuditReply, FindAccountsReply, FoundAccount, RoleReply } from "@runout/api/account-contract";
import { adminGate } from "../lib/admin/gate.ts";
import { LAST_ADMIN, NOTHING_FOUND, changesFor, describe, doneNote, peopleController, shortId, yesLabel, type PeopleView } from "../lib/admin/people.ts";
import { accountFromSearch, actionName, auditController, detailParts, entryView, labelFor, personName, whenText, type AuditView } from "../lib/admin/audit.ts";
import type { AccountState } from "../lib/use-account.ts";

const ANN = "00000000-0000-4000-8000-0000000000a1";
const BOB = "00000000-0000-4000-8000-0000000000b2";

const account = (roles: AccountReply["roles"]): AccountReply => ({
  userId: ANN,
  displayName: "Ann Lee",
  createdAt: "2026-12-17T20:00:00Z",
  updatedAt: "2026-12-17T20:00:00Z",
  roles,
  players: [],
  consents: [],
  needsConsent: false,
  versions: { terms: "v1", privacy: "v1", marketing: "v1" },
});
const ready = (roles: AccountReply["roles"]): AccountState => ({ kind: "ready", email: "ann@example.com", account: account(roles), client: {} as never, token: "t" });

test("gate: only a signed-in admin gets in; everyone else gets the same not-found, and loading waits", () => {
  assert.equal(adminGate(ready(["player", "admin"])), "admin");
  assert.equal(adminGate({ kind: "loading" }), "wait");
  for (const state of [
    ready(["player"]),
    ready(["player", "director", "venue_staff"]),
    { kind: "signed-out" } as AccountState,
    { kind: "off" } as AccountState,
    { kind: "new", email: "x@example.com", client: {} as never, token: "t", versions: { terms: "v", privacy: "v" } } as AccountState,
    { kind: "error", message: "down" } as AccountState,
  ]) {
    assert.equal(adminGate(state), "not-found", JSON.stringify(state.kind === "ready" ? state.account.roles : state.kind));
  }
});

const bob = (roles: FoundAccount["roles"]): FoundAccount => ({ userId: BOB, displayName: "Bob Ray", createdAt: "2026-12-18T10:00:00Z", roles, matchedBy: "name" });
const ann = (roles: FoundAccount["roles"]): FoundAccount => ({ userId: ANN, displayName: "Ann Lee", createdAt: "2026-12-17T20:00:00Z", roles, matchedBy: "email" });

function fakePeople(answers: { find?: AccountCall<FindAccountsReply>[]; role?: AccountCall<RoleReply>[] }) {
  const sent: string[] = [];
  let release: (() => void) | null = null;
  let hold = false;
  const next = <T>(queue: AccountCall<T>[] | undefined): AccountCall<T> => {
    if (!queue?.length) return { ok: false, code: "internal", message: "no answer set", field: null, status: 500 };
    return queue.length > 1 ? (queue.shift() as AccountCall<T>) : queue[0];
  };
  const calls = {
    async findAccounts(q: string) {
      sent.push(`find ${q}`);
      return next(answers.find);
    },
    async setRole(userId: string, role: string, grant: boolean) {
      sent.push(`${grant ? "grant" : "revoke"} ${role} ${userId}`);
      if (hold) await new Promise<void>((r) => (release = r));
      return next(answers.role);
    },
  };
  const views: PeopleView[] = [];
  const ctl = peopleController(calls, (v) => views.push(v));
  return { ctl, sent, views, holdNext: () => (hold = true), release: () => release?.() };
}

const found = (...accounts: FoundAccount[]): AccountCall<FindAccountsReply> => ({ ok: true, data: { accounts } });

test("people: a search shows what the server found; nothing found and a refusal say so in plain words", async () => {
  const t = fakePeople({ find: [found(bob(["player"])), found(), { ok: false, code: "invalid", message: "Type at least 2 letters of a name, or a whole email address (at most 200 characters).", field: "query", status: 400 }] });
  await t.ctl.search("  bob ");
  assert.deepEqual(t.sent, ["find bob"], "the words go trimmed");
  assert.deepEqual(t.ctl.view.found?.map((a) => a.displayName), ["Bob Ray"]);
  assert.equal(t.ctl.view.note, null);
  await t.ctl.search("zed");
  assert.deepEqual(t.ctl.view.found, []);
  assert.deepEqual(t.ctl.view.note, { kind: "error", text: NOTHING_FOUND });
  await t.ctl.search("x");
  assert.equal(t.ctl.view.found, null);
  assert.match((t.ctl.view.note as PeopleView["note"])?.text ?? "", /at least 2 letters/);
});

test("people: one tap only asks; cancel sends nothing; the yes sends once and reads the search again", async () => {
  const t = fakePeople({
    find: [found(bob(["player"])), found(bob(["player", "director"]))],
    role: [{ ok: true, data: { userId: BOB, role: "director", granted: true, changed: true } }],
  });
  await t.ctl.search("bob");
  const change = { userId: BOB, name: "Bob Ray", role: "director" as const, grant: true };
  t.ctl.ask(change);
  assert.deepEqual(t.sent, ["find bob"], "asking sends nothing");
  assert.deepEqual(t.ctl.view.asking, change);
  t.ctl.cancel();
  assert.equal(t.ctl.view.asking, null);
  assert.deepEqual(t.sent, ["find bob"], "cancel sends nothing");
  await t.ctl.confirm();
  assert.deepEqual(t.sent, ["find bob"], "a yes with no question open sends nothing");

  t.ctl.ask(change);
  t.holdNext();
  const first = t.ctl.confirm();
  const second = t.ctl.confirm();
  t.ctl.ask({ ...change, role: "admin" });
  t.ctl.cancel();
  assert.deepEqual(t.ctl.view.asking, change, "while it's on its way, the question can't change or close");
  await new Promise((r) => setTimeout(r, 0));
  t.release();
  await Promise.all([first, second]);
  assert.deepEqual(t.sent, ["find bob", `grant director ${BOB}`, "find bob"], "two taps on yes send the change once");
  assert.equal(t.ctl.view.asking, null);
  assert.deepEqual(t.ctl.view.found?.[0].roles, ["player", "director"], "the roles shown are the server's, read again");
  assert.deepEqual(t.ctl.view.note, { kind: "done", text: "Bob Ray is now a director." });
});

test("people: the last admin can't be removed, and the screen says so plainly; other refusals show the server's words", async () => {
  const t = fakePeople({
    find: [found(ann(["player", "admin"]))],
    role: [
      { ok: false, code: "refused", message: "Runout needs at least one admin. Make someone else an admin first.", field: null, status: 422 },
      { ok: false, code: "forbidden", message: "Only an admin can do this.", field: null, status: 403 },
    ],
  });
  await t.ctl.search("ann@example.com");
  t.ctl.ask({ userId: ANN, name: "Ann Lee", role: "admin", grant: false });
  await t.ctl.confirm();
  assert.deepEqual(t.ctl.view.note, { kind: "error", text: LAST_ADMIN });
  assert.equal(t.ctl.view.asking, null);
  assert.deepEqual(t.ctl.view.found?.[0].roles, ["player", "admin"], "nothing changed on screen");
  t.ctl.ask({ userId: ANN, name: "Ann Lee", role: "director", grant: true });
  await t.ctl.confirm();
  assert.deepEqual(t.ctl.view.note, { kind: "error", text: "Only an admin can do this." });
  assert.deepEqual(t.sent, ["find ann@example.com", `revoke admin ${ANN}`, `grant director ${ANN}`], "a refusal doesn't read the search again");
});

test("people: only the signed-in admin's own admin removal runs lostAdmin; every other change reads the search again", async () => {
  const lost: string[] = [];
  const sent: string[] = [];
  const answers: AccountCall<RoleReply>[] = [
    { ok: true, data: { userId: BOB, role: "admin", granted: false, changed: true } },
    { ok: true, data: { userId: ANN, role: "director", granted: false, changed: true } },
    { ok: true, data: { userId: ANN, role: "admin", granted: false, changed: false } },
  ];
  const ctl = peopleController(
    {
      async findAccounts(q) {
        sent.push(`find ${q}`);
        return found(ann(["player", "admin"]), bob(["player", "admin"]));
      },
      async setRole(userId, role, grant) {
        sent.push(`${grant ? "grant" : "revoke"} ${role} ${userId}`);
        return answers.shift() as AccountCall<RoleReply>;
      },
    },
    () => {},
    undefined,
    { self: ANN, lostAdmin: () => lost.push("lost") },
  );
  await ctl.search("lee");
  ctl.ask({ userId: BOB, name: "Bob Ray", role: "admin", grant: false });
  await ctl.confirm();
  ctl.ask({ userId: ANN, name: "Ann Lee", role: "director", grant: false });
  await ctl.confirm();
  assert.deepEqual(lost, [], "someone else's admin role, or your own other role: the pages stay");
  assert.deepEqual(sent, ["find lee", `revoke admin ${BOB}`, "find lee", `revoke director ${ANN}`, "find lee"]);
  ctl.ask({ userId: ANN, name: "Ann Lee", role: "admin", grant: false });
  await ctl.confirm();
  assert.deepEqual(lost, ["lost"], "your own admin role: once, even when the server says nothing changed");
  assert.equal(sent.at(-1), `revoke admin ${ANN}`, "no search after it");
  assert.equal(ctl.view.found, null);
  assert.equal(ctl.view.busy, false);
});

test("people: each question says who, which role and what it means; the buttons grant what's missing and remove what's held", () => {
  assert.equal(describe({ userId: BOB, name: "Bob Ray", role: "director", grant: true }, ANN), "Make Bob Ray a director? They will be able to run events: set them up, take sign-ups and record results.");
  assert.equal(describe({ userId: BOB, name: "Bob Ray", role: "admin", grant: true }, ANN), "Make Bob Ray an admin? They will be able to change anyone's roles and read the audit log.");
  assert.equal(describe({ userId: BOB, name: "Bob Ray", role: "venue_staff", grant: false }, ANN), "Remove Bob Ray's venue staff role? They will no longer be able to work the venue screens for the venues that add them.");
  assert.match(describe({ userId: ANN, name: "Ann Lee", role: "admin", grant: false }, ANN), /^Remove your own admin role\? .*these pages will close for you\.$/);
  assert.equal(yesLabel({ userId: BOB, name: "Bob Ray", role: "admin", grant: true }), "Yes, make an admin");
  assert.equal(yesLabel({ userId: BOB, name: "Bob Ray", role: "director", grant: false }), "Yes, remove director");
  assert.equal(doneNote({ userId: BOB, name: "Bob Ray", role: "director", grant: true }, false), "Bob Ray was already a director. Nothing changed.");
  assert.equal(doneNote({ userId: BOB, name: "Bob Ray", role: "admin", grant: false }, true), "Bob Ray is no longer an admin.");
  assert.deepEqual(changesFor(bob(["player", "director"])), [
    { role: "director", grant: false },
    { role: "venue_staff", grant: true },
    { role: "admin", grant: true },
  ]);
  assert.equal(shortId(BOB), "00000000");
  assert.equal(shortId("a1b2c3d4-0000-4000-8000-000000000000"), "a1b2c3d4");
});

const entry = (id: number, action: string, over: Partial<AuditEntry> = {}): AuditEntry => ({
  id,
  at: "2026-12-24T15:30:00Z",
  actor: ANN,
  subject: BOB,
  action,
  detail: {},
  actorName: "Ann Lee",
  subjectName: "Bob Ray",
  ...over,
});
const pageOf = (entries: AuditEntry[], nextBefore: number | null, actions = ["account.created", "role.granted", "role.revoked"]): AccountCall<AuditReply> => ({
  ok: true,
  data: { entries, nextBefore, actions },
});

function fakeAudit(answer: (limit: number | undefined, before: number | undefined, filter: AuditFilter) => AccountCall<AuditReply>) {
  const sent: { before?: number; action: string | null; account: string | null }[] = [];
  const holds: (() => void)[] = [];
  let holding = false;
  const calls = {
    async audit(limit?: number, before?: number, filter: AuditFilter = {}) {
      sent.push({ ...(before === undefined ? {} : { before }), action: filter.action ?? null, account: filter.account ?? null });
      if (holding) await new Promise<void>((r) => holds.push(r));
      return answer(limit, before, filter);
    },
  };
  const views: AuditView[] = [];
  const ctl = auditController(calls, (v) => views.push(v));
  return { ctl, sent, views, hold: (on: boolean) => (holding = on), releaseAll: async () => {
      // The newest call answers first, then the older one: the older answer must not replace it.
      for (const r of holds.splice(0).reverse()) {
        r();
        await new Promise((done) => setTimeout(done, 0));
      }
    } };
}

test("audit: newest first a page at a time; Show older reads before the last one shown and keeps the filter", async () => {
  const t = fakeAudit((_limit, before) => (before === undefined ? pageOf([entry(9, "role.granted"), entry(8, "role.granted")], 8) : pageOf([entry(5, "role.granted")], null)));
  await t.ctl.setAction("role.granted");
  assert.deepEqual(t.sent, [{ action: "role.granted", account: null }]);
  assert.deepEqual(t.ctl.view.entries.map((e) => e.id), [9, 8]);
  assert.equal(t.ctl.view.nextBefore, 8);
  assert.deepEqual(t.ctl.view.actions, ["account.created", "role.granted", "role.revoked"]);
  await t.ctl.more();
  assert.deepEqual(t.sent.at(-1), { before: 8, action: "role.granted", account: null }, "the next page keeps the filter");
  assert.deepEqual(t.ctl.view.entries.map((e) => e.id), [9, 8, 5], "added below");
  assert.equal(t.ctl.view.nextBefore, null);
  await t.ctl.more();
  assert.equal(t.sent.length, 2, "nothing older to read: no call");
});

test("audit: a filter change starts again from the newest; an answer for the old filter is dropped", async () => {
  const t = fakeAudit((_l, _b, filter) => pageOf(filter.account === BOB ? [entry(4, "role.revoked")] : [entry(9, "role.granted"), entry(8, "account.created", { subject: ANN, subjectName: "Ann Lee" })], null));
  await t.ctl.load();
  assert.equal(t.ctl.view.entries.length, 2);
  t.hold(true);
  const slow = t.ctl.setAction("account.created");
  const fast = t.ctl.setAccount({ id: BOB, label: "Bob Ray" });
  t.hold(false);
  await t.releaseAll();
  await Promise.all([slow, fast]);
  assert.deepEqual(t.sent.slice(1), [
    { action: "account.created", account: null },
    { action: "account.created", account: BOB },
  ]);
  assert.deepEqual(t.ctl.view.entries.map((e) => e.id), [4], "only the newest filter's answer shows");
  await t.ctl.setAccount(null);
  await t.ctl.setAction(null);
  assert.deepEqual(t.sent.at(-1), { action: null, account: null }, "both filters off");
});

test("audit: Show older for the old filter is dropped when the filter changes while it loads", async () => {
  const t = fakeAudit((_l, before, filter) => {
    if (before === 8) return pageOf([entry(5, "role.granted")], null);
    if (filter.action === "role.revoked") return pageOf([entry(4, "role.revoked")], null);
    return pageOf([entry(9, "role.granted"), entry(8, "role.granted")], 8);
  });
  await t.ctl.load();
  assert.deepEqual(t.ctl.view.entries.map((e) => e.id), [9, 8]);
  t.hold(true);
  const older = t.ctl.more();
  assert.equal(t.ctl.view.busy, true);
  // While Show older loads, the action filter still works (the screen leaves it on).
  const changed = t.ctl.setAction("role.revoked");
  t.hold(false);
  const seenFrom = t.views.length;
  // The new filter's page answers first, then the old filter's older page.
  await t.releaseAll();
  await Promise.all([older, changed]);
  assert.deepEqual(t.sent.slice(1), [
    { before: 8, action: null, account: null },
    { action: "role.revoked", account: null },
  ]);
  assert.deepEqual(t.ctl.view.entries.map((e) => e.id), [4], "only the new filter's entries, none of the old filter's older page");
  assert.equal(t.ctl.view.action, "role.revoked");
  assert.equal(t.ctl.view.nextBefore, null);
  assert.equal(t.ctl.view.busy, false);
  for (const v of t.views.slice(seenFrom)) {
    assert.equal(v.entries.some((e) => e.id === 5), false, "the old page never shows under the new filter, even for a moment");
  }
});

test("audit: an account from the address gets its name from the entries, else a short id; a failed read says so", async () => {
  const t = fakeAudit(() => pageOf([entry(3, "role.granted")], null));
  await t.ctl.setAccount({ id: BOB, label: `Account ${shortId(BOB)}` });
  assert.deepEqual(t.ctl.view.account, { id: BOB, label: "Bob Ray" });
  assert.equal(labelFor("0000dead-0000-4000-8000-000000000000", [entry(1, "x.y")]), "Account 0000dead");
  assert.equal(accountFromSearch(`?account=${BOB.toUpperCase()}`), BOB);
  assert.equal(accountFromSearch("?account=nope"), null);
  assert.equal(accountFromSearch(""), null);
  const down = fakeAudit(() => ({ ok: false, code: "offline", message: "Couldn't reach Runout. Check your connection and try again.", field: null, status: 0 }));
  await down.ctl.load();
  assert.equal(down.ctl.view.error, "Couldn't reach Runout. Check your connection and try again.");
  assert.equal(down.ctl.view.loaded, true);
});

test("audit entries read as who, to whom, what and when, with ids in a short form only", () => {
  const v = entryView(
    entry(7, "player.linked", { detail: { playerId: "11111111-2222-4333-8444-555555555555", eventId: "ev1abc" }, actorName: null, subjectName: null }),
    "America/Toronto",
  );
  assert.equal(v.who, "Account 00000000");
  assert.equal(v.whom, "Account 00000000");
  assert.equal(v.what, "Linked a player record");
  assert.deepEqual(v.details, ["playerId: 11111111", "eventId: ev1abc"]);
  assert.equal(v.when, whenText("2026-12-24T15:30:00Z", "America/Toronto"));
  assert.match(v.when, /Dec 24, 2026.*10:30/);
  assert.equal(JSON.stringify(v).includes("2222-4333"), false, "no whole id");
  assert.equal(personName(null, null), "Runout", "the retention job has no actor");
  assert.equal(entryView(entry(1, "audit.purged", { subject: null, subjectName: null })).whom, null);
  assert.equal(actionName("role.revoked"), "Took a role away");
  assert.equal(actionName("venue.staff_added"), "Venue: staff added", "actions added later still read");
  assert.deepEqual(detailParts({ role: "director" }), ["role: director"]);
  assert.deepEqual(detailParts({ fields: ["displayName"], granted: false, n: 2, empty: null }), ["fields: displayName", "granted: false", "n: 2"]);
  assert.deepEqual(detailParts(null), []);
  assert.deepEqual(detailParts(["a"]), []);
});
