// DMS8 test-first (tests/dms8-contract.md), part B: the team event's Sign-ups tab on the phone,
// the web's TeamSignupsTab (apps/events/components/team-signups.tsx, PR 80). Same database
// functions, same rules (0226_team_signups.sql through tests/dms8-fakes.ts), same words.
import test from "node:test";
import assert from "node:assert/strict";
import { CANCELLED, cancelEvent } from "@runout/domain/lifecycle";
import { requestToTeam } from "@runout/domain/team-signup";
import { addTeam, toPublic, updateEvent, type TeamEvent } from "@runout/domain/teams";
import { teamTabs } from "../components/director/team/team-view.ts";
import {
  TEAM_SIGNUPS_POLL_MS,
  TEAM_SIGNUP_WORDS,
  afterShareNote,
  askingCount,
  createTeamSignupsController,
  declineQuestion,
  signupsTabLabel,
  teamSignupsView,
} from "../lib/director/team-signups.ts";
import { TEAM_UNREACHABLE, TEAM_WRONG_KEY, createTeamSignupServer, type TeamSignupAdmin } from "../lib/team-signup-server.ts";
import { consoleOutput, directorKey } from "./dms1-fakes.ts";
import { held, phone, publishedCopy, teamEvent, withTeams } from "./dms7-fixtures.ts";
import { CONFIG, captain, captainBits, fakeTeamDb, settle } from "./dms8-fakes.ts";

const CUE = captain("Cue Crew", [
  ["Gus", 4],
  ["Hal", 4],
  ["Ivy", 4],
]);
const RAIL = captain(
  "Rail Riders",
  [
    ["Jo", 6],
    ["Kai", 6],
    ["Lu", 6],
  ],
  { email: "" },
);
const POCKET = captain("Pocket Aces", [
  ["Mo", 2],
  ["Ned", 3],
  ["Oz", 3],
]);

/** A team event on a phone (DMS1's real save path), the database's team sign-ups, and the tab's controller. */
async function setup(opts: { e?: TeamEvent; open?: boolean } = {}) {
  const e0 = opts.e ?? withTeams(teamEvent(), ["Breakers"], [0]);
  const p = await phone(e0);
  const db = fakeTeamDb();
  // The database's board is what the save route last published from the phone's saves.
  db.seed(p.id, p.key, () => publishedCopy(p.fake, p.id), { open: opts.open ?? true });
  const server = createTeamSignupServer({ config: CONFIG, request: db.request });
  const tab = createTeamSignupsController({ id: p.id, key: p.key, server });
  const apply = (fn: (e: TeamEvent) => TeamEvent) => p.event.apply(fn);
  const requestId = (team: string) => {
    const r = db.requests(p.id).find((x) => x.teamName === team);
    if (!r) throw new Error(`no request from ${team}`);
    return r.id;
  };
  return { p, db, server, tab, apply, requestId, e: () => held(p) };
}

// UI QA on PR 363: "open" says "Tap to close" like the phone's lives tab (minor 7), and the
// noneWaiting and saving words are new (minor 6, M1). The rest are the web's words.
test("B1: the web's words, and a 6 s poll", () => {
  assert.equal(TEAM_SIGNUPS_POLL_MS, 6000);
  assert.deepEqual(TEAM_SIGNUP_WORDS, {
    label: "Team sign-up",
    open: "Sign-ups are open. Tap to close",
    closed: "Sign-ups are closed. Tap to open",
    share: "Share the sign-up page",
    openHelp: "Captains register from the sign-up page with each player's name and SL. A team you add here waits on its deposit like any other.",
    closedHelp: "While sign-ups are closed, the sign-up page shows your teams and how to register, with no form.",
    privateNote: "Only you see a captain's phone and email.",
    cancelled: "This event is cancelled, so the sign-up page takes no new teams and none can be added or restored here. Reopen the event to add teams again.",
    none: "No team has asked yet.",
    noneWaiting: "No team is waiting.",
    declinedNote: "The captain of a declined team can ask again from the sign-up page. Restore puts a team back in line where it was.",
    add: "Add team",
    decline: "Decline",
    yesDecline: "Yes, decline",
    keep: "Keep it",
    restore: "Restore",
    waitlist: "Waiting list",
    loading: "Loading sign-ups",
    saving: "Saving the event...",
    savingHelp: "Team sign-ups show here as soon as it's saved.",
    notSavedHelp: "Team sign-ups show here once the event is saved.",
    sharedWhileClosed: "Sign-ups are closed, so players who open that link can't register yet. Open them in the Sign-ups tab.",
  });
  assert.equal(declineQuestion("Cue Crew"), "Decline Cue Crew? The captain can ask again, and you can restore it from the declined list.");
});

test("B1: the shell's Sign-ups tab counts the teams asking", () => {
  const admin = (statuses: string[]): TeamSignupAdmin => ({
    open: true,
    requests: statuses.map((status, i) => ({ id: `r${i}`, teamName: `T${i}`, captainName: "C", phone: "905-555-0100", email: null, players: [], waitlist: false, status: status as "new", at: i })),
  });
  assert.equal(askingCount(null), 0);
  assert.equal(askingCount(admin(["new", "added", "declined", "new"])), 2);
  assert.equal(signupsTabLabel(0), "Sign-ups");
  assert.equal(signupsTabLabel(2), "Sign-ups (2)");
  const e = teamEvent();
  assert.equal(teamTabs(e, 2)[1].label, "Sign-ups (2)");
});

test("B1: sharing the sign-up page while sign-ups are closed says so; open or not loaded says nothing", () => {
  assert.equal(afterShareNote({ open: false, requests: [] }), TEAM_SIGNUP_WORDS.sharedWhileClosed);
  assert.equal(afterShareNote({ open: true, requests: [] }), null);
  assert.equal(afterShareNote(null), null);
});

test("B1: the list as the web shows it: asking oldest first with roster, SL, captain line and the waiting-list tag", async () => {
  const e = withTeams(teamEvent({ maxTeams: 2, slCap: 18 }), ["Breakers"], [100]);
  const s = await setup({ e });
  s.db.ask(s.p.id, CUE);
  s.db.ask(s.p.id, RAIL);
  s.db.ask(s.p.id, POCKET);
  // The director lowers the cap after Rail Riders asked.
  assert.deepEqual(await s.apply((x) => updateEvent(x, { slCap: 16 })), { ok: true });
  assert.equal(await s.tab.refresh(), "shown");
  const admin = s.tab.state().admin;
  assert.ok(admin);
  const v = teamSignupsView(s.e(), admin);
  assert.equal(v.open, true);
  assert.equal(v.toggleLabel, TEAM_SIGNUP_WORDS.open);
  assert.equal(v.help, `${TEAM_SIGNUP_WORDS.openHelp} ${TEAM_SIGNUP_WORDS.privateNote}`);
  assert.equal(v.askingHeading, "Asking to join (3)");
  assert.equal(v.empty, null);
  assert.deepEqual(
    v.asking.map((c) => [c.teamName, c.waitlist, c.slTotal, c.overCap, c.canAdd]),
    [
      ["Cue Crew", false, 12, null, true],
      ["Rail Riders", true, 18, "Over your SL cap of 16", true],
      ["Pocket Aces", true, 8, null, true],
    ],
  );
  assert.deepEqual(v.asking[0].roster, CUE.players);
  assert.equal(v.asking[0].contactLine, `Captain: ${CUE.captainName} · ${CUE.captainPhone} · ${CUE.email}`);
  assert.equal(v.asking[1].contactLine, `Captain: ${RAIL.captainName} · ${RAIL.captainPhone}`, "no email, left out");
  assert.equal(v.addedLine, null);
  assert.equal(v.declinedHeading, null);
});

test("B1: closed, empty, added and declined sections", async () => {
  const s = await setup({ open: false });
  assert.equal(await s.tab.refresh(), "shown");
  const closed = teamSignupsView(s.e(), s.tab.state().admin as TeamSignupAdmin);
  assert.equal(closed.toggleLabel, TEAM_SIGNUP_WORDS.closed);
  assert.equal(closed.help, `${TEAM_SIGNUP_WORDS.closedHelp} ${TEAM_SIGNUP_WORDS.privateNote}`);
  assert.equal(closed.askingHeading, "Asking to join (0)");
  assert.equal(closed.empty, TEAM_SIGNUP_WORDS.none);
  const admin: TeamSignupAdmin = {
    open: true,
    requests: [
      { id: "a1", teamName: "Cue Crew", captainName: "Gus Captain", phone: "905-555-0101", email: "gus@example.test", players: CUE.players, waitlist: false, status: "added", at: 1 },
      { id: "d1", teamName: "Pocket Aces", captainName: "Mo Captain", phone: "905-555-0102", email: null, players: POCKET.players, waitlist: false, status: "declined", at: 2 },
    ],
  };
  const v = teamSignupsView(s.e(), admin);
  assert.equal(v.addedLine, "1 added to your teams");
  assert.equal(v.declinedHeading, "Declined (1)");
  assert.deepEqual(v.declined, [{ id: "d1", teamName: "Pocket Aces", rosterLine: "Mo (2), Ned (3), Oz (3) · SL 8", contactLine: "Captain: Mo Captain · 905-555-0102", canRestore: true }]);
  assert.equal(v.cancelledNote, null);
});

test("B1: Add team puts the team on the event through apply (waiting on its deposit) and marks the request added", async () => {
  const s = await setup();
  s.db.ask(s.p.id, CUE);
  await s.tab.refresh();
  const id = s.requestId("Cue Crew");
  assert.deepEqual(await s.tab.add(s.e(), id, s.apply), { ok: true });
  const team = s.e().teams.find((t) => t.name === "Cue Crew");
  assert.ok(team);
  const expected = addTeam(teamEvent(), requestToTeam({ id, teamName: "Cue Crew", captainName: CUE.captainName, phone: CUE.captainPhone, email: CUE.email, players: CUE.players, waitlist: false, status: "new", at: 0 })).teams[0];
  assert.deepEqual([team.captain, team.contact, team.players, team.paid], [expected.captain, expected.contact, expected.players, 0]);
  assert.equal(s.db.requests(s.p.id)[0].status, "added");
  assert.equal(s.tab.state().admin?.requests[0].status, "added", "the list is read again");
  await s.p.sync.flushAll();
  assert.ok(
    (publishedCopy(s.p.fake, s.p.id).teams as { name: string }[]).some((t) => t.name === "Cue Crew"),
    "it saves like any other change",
  );
});

test("B1: one change at a time: a second tap while the first is on its way does nothing", async () => {
  const s = await setup();
  s.db.ask(s.p.id, CUE);
  s.db.ask(s.p.id, POCKET);
  await s.tab.refresh();
  const first = s.tab.add(s.e(), s.requestId("Cue Crew"), s.apply);
  const second = await s.tab.decline(s.requestId("Pocket Aces"));
  assert.equal(second.ok, false);
  assert.equal(second.ok ? null : second.reason, "busy");
  assert.equal(s.tab.state().busy, s.requestId("Cue Crew"));
  assert.deepEqual(await first, { ok: true });
  assert.equal(s.tab.state().busy, null);
  assert.equal(s.db.of("set_team_request_status").length, 1);
  assert.equal(s.e().teams.filter((t) => t.name === "Cue Crew").length, 1);
});

test("B1: a team already on the list (the mark failed before) is only marked, never added twice", async () => {
  const s = await setup();
  s.db.ask(s.p.id, CUE);
  await s.tab.refresh();
  const id = s.requestId("Cue Crew");
  s.db.state.mode = "down";
  const lost = await s.tab.add(s.e(), id, s.apply);
  assert.deepEqual(lost, { ok: false, reason: "not-added", message: `Cue Crew is on your team list, but the request could not be marked added: ${TEAM_UNREACHABLE}` });
  assert.equal(s.e().teams.filter((t) => t.name === "Cue Crew").length, 1, "the team went on, offline");
  s.db.state.mode = "up";
  assert.deepEqual(await s.tab.add(s.e(), id, s.apply), { ok: true });
  assert.equal(s.e().teams.filter((t) => t.name === "Cue Crew").length, 1);
  assert.equal(s.db.requests(s.p.id)[0].status, "added");
});

test("B1: when the event refuses the team, nothing is marked and the domain's words come back", async () => {
  const s = await setup();
  s.db.ask(s.p.id, CUE);
  await s.tab.refresh();
  // The director typed a team with one of the same players before adding the request.
  assert.deepEqual(await s.apply((x) => addTeam(x, { name: "Walk-ins", captain: "", contact: "", notes: "", players: [{ name: "Gus", sl: 3 }, { name: "Pat", sl: 3 }, { name: "Quin", sl: 3 }] })), { ok: true });
  const r = await s.tab.add(s.e(), s.requestId("Cue Crew"), s.apply);
  assert.equal(r.ok, false);
  assert.equal(r.ok ? null : r.reason, "refused");
  assert.match(r.ok ? "" : r.message, /Gus/);
  assert.equal(s.db.of("set_team_request_status").length, 0);
  assert.equal(s.db.requests(s.p.id)[0].status, "new");
});

test("B1: Decline marks the request declined; Restore puts it back in line; a refused restore names the team", async () => {
  const s = await setup();
  s.db.ask(s.p.id, CUE);
  await s.tab.refresh();
  const id = s.requestId("Cue Crew");
  assert.deepEqual(await s.tab.decline(id), { ok: true });
  assert.equal(s.db.requests(s.p.id)[0].status, "declined");
  assert.deepEqual(await s.tab.restore(s.e(), id), { ok: true });
  assert.equal(s.db.requests(s.p.id)[0].status, "new");
  await s.tab.decline(id);
  // Another captain takes the name while it's declined.
  s.db.ask(s.p.id, { ...POCKET, teamName: "Cue Crew" });
  await s.tab.refresh();
  const r = await s.tab.restore(s.e(), id);
  assert.deepEqual(r, { ok: false, reason: "refused", message: "Could not restore Cue Crew: Another team already has that name." });
});

test("B2: on a cancelled event Add and Restore are hidden and refused unsent; Decline still works", async () => {
  const s = await setup();
  s.db.ask(s.p.id, CUE);
  s.db.ask(s.p.id, POCKET);
  assert.deepEqual(await s.apply((x) => cancelEvent(x, "Hall closed")), { ok: true });
  await s.tab.refresh();
  const v = teamSignupsView(s.e(), s.tab.state().admin as TeamSignupAdmin);
  assert.equal(v.cancelledNote, TEAM_SIGNUP_WORDS.cancelled);
  assert.deepEqual(
    v.asking.map((c) => c.canAdd),
    [false, false],
  );
  const before = s.db.calls.length;
  assert.deepEqual(await s.tab.add(s.e(), s.requestId("Cue Crew"), s.apply), { ok: false, reason: "cancelled", message: CANCELLED });
  assert.equal(s.db.calls.length, before);
  assert.equal(s.e().teams.some((t) => t.name === "Cue Crew"), false);
  assert.deepEqual(await s.tab.decline(s.requestId("Pocket Aces")), { ok: true });
  await s.tab.refresh();
  const declined = teamSignupsView(s.e(), s.tab.state().admin as TeamSignupAdmin).declined;
  assert.deepEqual(
    declined.map((d) => d.canRestore),
    [false],
  );
  const calls = s.db.calls.length;
  assert.deepEqual(await s.tab.restore(s.e(), s.requestId("Pocket Aces")), { ok: false, reason: "cancelled", message: CANCELLED });
  assert.equal(s.db.calls.length, calls);
});

test("B1: the open switch flips the setting and reads the list again; before the list loads nothing is sent", async () => {
  const s = await setup({ open: false });
  const early = await s.tab.toggle();
  assert.equal(early.ok ? null : early.reason, "loading");
  assert.equal(s.db.calls.length, 0);
  await s.tab.refresh();
  assert.deepEqual(await s.tab.toggle(), { ok: true });
  assert.deepEqual(s.db.settingsOf(s.p.id), { open: true });
  assert.equal(s.tab.state().admin?.open, true);
  assert.deepEqual(
    s.db.calls.map((c) => c.fn),
    ["load_team_requests", "set_team_signup", "load_team_requests"],
  );
  s.db.state.mode = "down";
  assert.deepEqual(await s.tab.toggle(), { ok: false, reason: "no-answer", message: TEAM_UNREACHABLE });
});

test("B3: offline keeps the last list with a note; a read while one is on its way is skipped", async () => {
  const s = await setup();
  s.db.ask(s.p.id, CUE);
  await s.tab.refresh();
  s.db.state.mode = "down";
  assert.equal(await s.tab.refresh(), "offline");
  assert.equal(s.tab.state().admin?.requests.length, 1);
  assert.equal(s.tab.state().problem, TEAM_UNREACHABLE);
  s.db.state.mode = "up";
  const one = s.tab.refresh();
  assert.equal(await s.tab.refresh(), "skipped");
  assert.equal(await one, "shown");
  assert.equal(s.tab.state().problem, null);
});

test("B3: a wrong key drops the list, says so, and asks nothing more", async () => {
  const s = await setup();
  s.db.ask(s.p.id, CUE);
  const wrong = createTeamSignupsController({ id: s.p.id, key: directorKey(), server: s.server });
  assert.equal(await wrong.refresh(), "refused");
  assert.deepEqual(wrong.state(), { admin: null, problem: TEAM_WRONG_KEY, notDirector: true, busy: null });
  const calls = s.db.calls.length;
  assert.equal(await wrong.refresh(), "skipped");
  const t = await wrong.toggle();
  assert.equal(t.ok ? null : t.reason, "not-director");
  assert.equal(s.db.calls.length, calls);
});

test("B1: end to end, a team added on the phone holds its name: the next captain can't take it, and the board shows no contact", async () => {
  const s = await setup();
  s.db.ask(s.p.id, CUE);
  await s.tab.refresh();
  await s.tab.add(s.e(), s.requestId("Cue Crew"), s.apply);
  await s.p.sync.flushAll();
  await settle();
  const copycat = captain("cue  crew", [
    ["Rex", 2],
    ["Sal", 2],
    ["Tom", 2],
  ]);
  assert.throws(() => s.db.ask(s.p.id, copycat), /another team already has that name/);
  const board = JSON.stringify(publishedCopy(s.p.fake, s.p.id));
  for (const bit of captainBits([CUE])) assert.equal(board.includes(bit), false, `${bit} on the public board`);
  assert.deepEqual(toPublic(s.e()).teams.map((t) => t.name).sort(), ["Breakers", "Cue Crew"]);
});

test("P: a whole session prints nothing private, no message holds a phone or email, and no call but the request carries one", async () => {
  const s = await setup();
  const said: (string | null)[] = [];
  const printed = await consoleOutput(async () => {
    s.db.ask(s.p.id, CUE);
    s.db.ask(s.p.id, POCKET);
    await s.tab.refresh();
    const admin = s.tab.state().admin;
    if (admin) teamSignupsView(s.e(), admin);
    const note = (r: { ok: true } | { ok: false; message: string }) => said.push(r.ok ? null : r.message);
    note(await s.tab.add(s.e(), s.requestId("Cue Crew"), s.apply));
    note(await s.tab.decline(s.requestId("Pocket Aces")));
    note(await s.tab.restore(s.e(), "8d000000-0000-4000-8000-999999999999"));
    s.db.state.mode = "down";
    await s.tab.refresh();
    said.push(s.tab.state().problem);
    note(await s.tab.toggle());
  });
  for (const bit of captainBits([CUE, POCKET])) {
    assert.equal(printed.includes(bit), false, `${bit} reached the console`);
    assert.equal(said.join("\n").includes(bit), false, `${bit} in a message`);
    for (const c of s.db.calls) assert.equal(c.body.includes(bit), false, `${bit} sent in ${c.fn}`);
  }
});
