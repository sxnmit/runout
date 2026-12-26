// DMS8 test-first (tests/dms8-contract.md), part C: a player opens a team event's shared link
// (/live/<id>) on the phone and sends a team request, as the web's team page does
// (apps/events/components/team-public.tsx, PR 80): the same checks (@runout/domain/team-signup),
// the same database function (register_team), the same words.
import test from "node:test";
import assert from "node:assert/strict";
import { cancelEvent } from "@runout/domain/lifecycle";
import { teamSignupProblems } from "@runout/domain/team-signup";
import { toPublic, type PublicTeamEvent } from "@runout/domain/teams";
import { parseEvent } from "../components/live/model.ts";
import {
  JOIN,
  TEAM_INFO_POLL_MS,
  blankJoin,
  createTeamJoin,
  joinBanner,
  joinForm,
  joinInput,
  readTeamPage,
  sentBanner,
  slDigit,
  waitingForHost,
  type TeamJoinDraft,
} from "../lib/team-signup.ts";
import { TEAM_UNREACHABLE, createTeamSignupServer, type TeamSignupInfo } from "../lib/team-signup-server.ts";
import { consoleOutput, directorKey, lives } from "./dms1-fakes.ts";
import { teamEvent, withTeams } from "./dms7-fixtures.ts";
import { CONFIG, captain, fakeTeamDb } from "./dms8-fakes.ts";

const info = (over: Partial<TeamSignupInfo> = {}): TeamSignupInfo => ({ open: true, name: "Friday Teams", date: "2027-01-08", spotsLeft: 23, requested: [], ...over });

/** A board with Breakers on it (no deposit yet), registerInfo set. */
function page(over: Partial<Parameters<typeof teamEvent>[0]> = {}, paid: number[] = [0]): PublicTeamEvent {
  return toPublic(withTeams(teamEvent({ registerInfo: "E-transfer to the hall.", ...over }), ["Breakers"], paid));
}

/** A filled form for Cue Crew, as typed. */
function filled(p: PublicTeamEvent): TeamJoinDraft {
  const d = blankJoin(p);
  const c = captain("Cue Crew", [
    ["Gus", 4],
    ["Hal", 4],
    ["Ivy", 4],
  ]);
  return { ...d, teamName: c.teamName, captainName: c.captainName, captainPhone: c.captainPhone, email: c.email, players: c.players.map((x) => ({ name: x.name, sl: String(x.sl) })) };
}

function join(p: PublicTeamEvent, settings: { open: boolean } | null = { open: true }) {
  const db = fakeTeamDb();
  db.seed(p.id, directorKey(), () => p, settings);
  const server = createTeamSignupServer({ config: CONFIG, request: db.request });
  return { db, server, form: createTeamJoin({ id: p.id, server }) };
}

test("C1: the web's words and an 8 s poll for the summary", () => {
  assert.equal(TEAM_INFO_POLL_MS, 8000);
  assert.deepEqual(JOIN, {
    register: "Register your team",
    full: "Field is full",
    toRegister: "To register",
    joinWaiting: "Join the waiting list",
    send: "Send registration",
    sending: "Sending",
    cancel: "Cancel",
    contactNote: "Only the host sees the phone and email. Everyone else sees the team and player names.",
    closed: "Sign-ups have closed, so this can't be sent right now. What you typed stays here in case the host opens them again.",
    fullText: "New teams can join the waiting list.",
    fullClosedText: "New teams can still join the waiting list.",
  });
});

test("C1: the team page comes from the public copy only; a director's full copy is made public first", () => {
  const e = withTeams(teamEvent(), ["Breakers", "Rail Birds"], [100, 0]);
  assert.deepEqual(readTeamPage(toPublic(e)), toPublic(e));
  const fromFull = readTeamPage(JSON.parse(JSON.stringify(e)));
  assert.deepEqual(fromFull, toPublic(e));
  const text = JSON.stringify(fromFull);
  for (const secret of ["905-555-0142", "Pays at the door", "(captain)"]) assert.equal(text.includes(secret), false, secret);
  assert.equal(readTeamPage(lives("Thursday Lives")), null);
  assert.equal(readTeamPage({ kind: "team", name: "Doubles" }), null, "too little to show a page");
  assert.equal(readTeamPage(null), null);
});

test("C1: the event screen's copy carries the team page; a bare team copy reads as before", () => {
  const p = page();
  const parsed = parseEvent(p) as { kind: string; page?: unknown };
  assert.equal(parsed.kind, "team");
  assert.deepEqual(parsed.page, p);
  assert.deepEqual(parseEvent({ kind: "team", name: "Doubles", updatedAt: 5 }), { kind: "team", name: "Doubles", updatedAt: 5 });
});

test("C1: how to register: the button while open, the host's note while closed or unknown, the notice when cancelled", () => {
  const p = page();
  assert.deepEqual(joinBanner(p, info()), { kind: "open", label: JOIN.register, text: `A $${p.deposit} deposit holds your team's spot. E-transfer to the hall.`, button: JOIN.register });
  const closed = { kind: "closed", label: JOIN.toRegister, text: `A $${p.deposit} deposit holds your team's spot. E-transfer to the hall.` };
  assert.deepEqual(joinBanner(p, info({ open: false })), closed);
  assert.deepEqual(joinBanner(p, null), closed, "never took sign-ups");
  assert.deepEqual(joinBanner(p, undefined), closed, "not answered yet");
  assert.deepEqual(joinBanner(toPublic(cancelEvent(withTeams(teamEvent(), ["Breakers"]), "Hall closed")), info()), { kind: "cancelled" });
  const noInfo = page({ registerInfo: "" });
  assert.equal((joinBanner(noInfo, info()) as { text: string }).text, `A $${noInfo.deposit} deposit holds your team's spot.`);
});

test("C1: a full field offers the waiting list", () => {
  const full = page({ maxTeams: 2 }, [100, 100]);
  const two = toPublic(withTeams(teamEvent({ maxTeams: 2, registerInfo: "" }), ["Breakers", "Rail Birds"], [100, 100]));
  assert.deepEqual(joinBanner(two, info({ spotsLeft: 0 })), { kind: "open", label: JOIN.full, text: JOIN.fullText, button: JOIN.joinWaiting });
  assert.deepEqual(joinBanner(two, info({ open: false })), { kind: "closed", label: JOIN.full, text: JOIN.fullClosedText });
  assert.equal(joinBanner(full, info()).kind, "open", "one secured of two is not full");
});

test("C1: teams waiting for the host are listed by name only", () => {
  assert.deepEqual(waitingForHost(info({ requested: ["Cue Crew", "Pocket Aces"] })), { heading: "Waiting for the host (2)", names: ["Cue Crew", "Pocket Aces"] });
  assert.equal(waitingForHost(info()), null);
  assert.equal(waitingForHost(undefined), null);
});

test("C2: the form: one row per player, SL boxes keep one digit, an empty SL is not a number", () => {
  const p = page();
  const d = blankJoin(p);
  assert.deepEqual(d, { teamName: "", captainName: "", captainPhone: "", email: "", players: [{ name: "", sl: "" }, { name: "", sl: "" }, { name: "", sl: "" }] });
  assert.equal(slDigit("a12"), "1");
  assert.equal(slDigit("x"), "");
  const input = joinInput({ ...d, teamName: "Cue Crew", players: [{ name: "Gus", sl: "4" }, { name: "Hal", sl: "" }, { name: "Ivy", sl: "9" }] });
  assert.equal(input.teamName, "Cue Crew");
  assert.deepEqual(
    input.players.map((x) => x.sl),
    [4, NaN, 9],
  );
});

test("C2: the form's lines: heading, players note, SL total against the cap, button and closed note", () => {
  const p = page();
  const d = filled(p);
  const f = joinForm(p, d, [], false, false);
  assert.deepEqual(f, {
    heading: JOIN.register,
    playersNote: `All 3 players with their skill level (SL), the captain too if they play. Combined SL can be up to ${p.slCap}.`,
    total: `12 / ${p.slCap}`,
    overCap: false,
    submitLabel: JOIN.send,
    submitDisabled: false,
    closedNote: null,
    summary: null,
  });
  assert.equal(joinForm(p, d, [], false, true).submitLabel, JOIN.sending);
  assert.equal(joinForm(p, d, [], false, true).submitDisabled, true);
  const shut = joinForm(p, d, [{ field: null, message: JOIN.closed }], true, false);
  assert.deepEqual([shut.closedNote, shut.submitDisabled, shut.summary], [JOIN.closed, true, null]);
  const over = { ...d, players: d.players.map((x) => ({ ...x, sl: "9" })) };
  assert.deepEqual([joinForm(p, over, [], false, false).total, joinForm(p, over, [], false, false).overCap], [`27 / ${p.slCap}`, true]);
  const two = teamSignupProblems(joinInput(blankJoin(p)), p).slice(0, 2);
  assert.equal(joinForm(p, d, two, false, false).summary, `${two[0].message} (and 1 more above)`);
  const full = toPublic(withTeams(teamEvent({ maxTeams: 2 }), ["Breakers", "Rail Birds"], [100, 100]));
  assert.deepEqual([joinForm(full, blankJoin(full), [], false, false).heading, joinForm(full, blankJoin(full), [], false, false).submitLabel], [JOIN.joinWaiting, JOIN.joinWaiting]);
});

test("C2: a request is checked before it's sent: a player already on a board team stops it, nothing sent", async () => {
  const p = page();
  const s = join(p);
  const d = filled(p);
  d.players[0].name = "ann";
  const r = await s.form.send(p, d, false);
  assert.deepEqual(r, { kind: "problems", problems: teamSignupProblems(joinInput(d), p, p.teams), closed: false });
  assert.equal(r.kind === "problems" ? r.problems[0].message : "", "ann is already on Breakers");
  assert.equal(s.db.calls.length, 0);
});

test("C2: a good request goes once to register_team and answers sent, with the team's name as typed and trimmed", async () => {
  const p = page();
  const s = join(p);
  const d = { ...filled(p), teamName: "  Cue Crew " };
  assert.deepEqual(await s.form.send(p, d, false), { kind: "sent", reply: { status: "requested" }, team: "Cue Crew" });
  assert.equal(s.db.of("register_team").length, 1);
  assert.equal(s.db.requests(p.id)[0].teamName, "Cue Crew");
  assert.deepEqual(sentBanner(p, { reply: { status: "requested" }, team: "Cue Crew" }), {
    label: "Registration sent",
    text: `Cue Crew is pending until the host confirms it and the $${p.deposit} deposit is paid. The host will contact you to arrange it. Nothing is paid here.`,
  });
});

test("C2: the waiting list and a phone that already asked get the web's answers", async () => {
  const full = toPublic(withTeams(teamEvent({ maxTeams: 1 }), ["Breakers"], [100]));
  const s = join(full);
  const d = filled(full);
  const first = await s.form.send(full, d, false);
  assert.deepEqual(first, { kind: "sent", reply: { status: "waitlisted" }, team: "Cue Crew" });
  assert.deepEqual(sentBanner(full, { reply: { status: "waitlisted" }, team: "Cue Crew" }), {
    label: "You're on the waiting list",
    text: "The field is full, so Cue Crew is on the waiting list. The host will contact you if a spot opens up.",
  });
  const again = await s.form.send(full, { ...d, teamName: "Other Name", players: d.players.map((x) => ({ ...x, name: `${x.name} Two` })) }, false);
  assert.deepEqual(again, { kind: "sent", reply: { status: "listed" }, team: "Other Name" });
  assert.deepEqual(sentBanner(full, { reply: { status: "listed" }, team: "Other Name" }), {
    label: "Already registered",
    text: "This phone number has already registered a team for this event. Ask the host if you're not sure about your spot.",
  });
});

test("C2: closed on screen sends nothing; closed at the server keeps the form and says so", async () => {
  const p = page();
  const shown = join(p);
  assert.deepEqual(await shown.form.send(p, filled(p), true), { kind: "closed" });
  assert.equal(shown.db.calls.length, 0);
  const raced = join(p, { open: false });
  assert.deepEqual(await raced.form.send(p, filled(p), false), { kind: "problems", problems: [{ field: null, message: JOIN.closed }], closed: true });
});

test("C2: the server's other refusals are tied to their field; no answer says so", async () => {
  const p = page();
  const s = join(p);
  // Another captain is already asking with Gus on their team.
  s.db.ask(
    p.id,
    captain("Pocket Aces", [
      ["Gus", 2],
      ["Ned", 3],
      ["Oz", 3],
    ]),
  );
  const r = await s.form.send(p, filled(p), false);
  assert.deepEqual(r, { kind: "problems", problems: [{ field: "player-1-name", message: "Gus is already on Pocket Aces." }], closed: false });
  s.db.state.mode = "down";
  const d = { ...filled(p), teamName: "Fresh Team", players: [{ name: "Pat", sl: "2" }, { name: "Quin", sl: "2" }, { name: "Rex", sl: "2" }] };
  assert.deepEqual(await s.form.send(p, d, false), { kind: "problems", problems: [{ field: null, message: TEAM_UNREACHABLE }], closed: false });
});

test("C2: a second send while the first is on its way does nothing", async () => {
  const p = page();
  const s = join(p);
  const one = s.form.send(p, filled(p), false);
  assert.deepEqual(await s.form.send(p, filled(p), false), { kind: "busy" });
  assert.equal((await one).kind, "sent");
  assert.equal(s.db.of("register_team").length, 1);
});

test("P: the captain's phone and email go only to register_team, never to the console", async () => {
  const p = page();
  const s = join(p);
  const d = filled(p);
  const printed = await consoleOutput(async () => {
    await s.server.info(p.id);
    await s.form.send(p, d, false);
    s.db.state.mode = "down";
    await s.form.send(p, d, false);
  });
  const bits = [d.captainPhone, d.email];
  for (const bit of bits) {
    assert.equal(printed.includes(bit), false, `${bit} reached the console`);
    for (const c of s.db.calls) if (c.fn !== "register_team") assert.equal(c.body.includes(bit), false, `${bit} in ${c.fn}`);
    assert.equal(s.db.calls.some((c) => c.url.includes(bit)), false, `${bit} in an address`);
  }
});
