// DMS7 test-first (tests/dms7-contract.md), A1: the Teams tab does what the web team director's
// Teams tab does (apps/events/components/team-director.tsx TeamsTab, TeamCard, TeamForm): the
// same order, words, buttons and steps, through the domain's own rules (@runout/domain/teams).
// A run of taps on the phone ends with the same event the web's steps make.
import test from "node:test";
import assert from "node:assert/strict";
import { addTeam, recordPayment, removeTeam, setWithdrawn, updateTeam, validateTeam, type TeamEvent } from "@runout/domain/teams";
import { cancelEvent } from "@runout/domain/lifecycle";
import {
  FORM_LABELS,
  TEAM_STATUS,
  blankDraft,
  draftFrom,
  draftInput,
  formStep,
  slText,
  teamForm,
  teamHeader,
  teamTabs,
  teamsTab,
  type TeamDraft,
} from "../components/director/team/team-view.ts";
import { seeded } from "./dms1-fakes.ts";
import { held, input, phone, serverCopy, shape, teamEvent, teamId, withTeams } from "./dms7-fixtures.ts";

/** Breakers paid in full, Rail Birds the deposit, Side Pocket nothing yet. */
const three = () => withTeams(teamEvent(), ["Breakers", "Rail Birds", "Side Pocket"], [180, 100, 0]);

const draftOf = (name: string, extra: Partial<TeamDraft> = {}): TeamDraft => {
  const i = input(name);
  return {
    name: i.name,
    captain: i.captain ?? "",
    contact: i.contact ?? "",
    notes: i.notes ?? "",
    players: i.players.map((p) => ({ name: p.name, sl: String(p.sl) })),
    ...extra,
  };
};

// DMS8 (tests/dms8-contract.md, B1): the web's team director gained a Sign-ups tab after Teams
// (PR 80), so the phone's does too; its count is the team requests waiting.
test("A1: the shell's tabs are the web's: Teams (count of teams not withdrawn), Sign-ups, Money, Settings", () => {
  const e = three();
  assert.deepEqual(teamTabs(e), [
    { name: "teams", label: "Teams (3)" },
    { name: "signups", label: "Sign-ups" },
    { name: "money", label: "Money" },
    { name: "settings", label: "Settings" },
  ]);
  assert.equal(teamTabs(e, 2)[1].label, "Sign-ups (2)", "the requests waiting are counted");
  const out = setWithdrawn(e, teamId(e, "Side Pocket"), true);
  assert.equal(teamTabs(out)[0].label, "Teams (2)", "a withdrawn team isn't counted");
  assert.equal(teamTabs(teamEvent())[0].label, "Teams (0)");
});

test("A1: the header says Registration, the spots held and the money in; Cancelled once called off", () => {
  const e = three();
  assert.deepEqual(teamHeader(e), { heading: "Registration", spotsLine: "2 of 24 spots", collectedLine: "$280 in" });
  assert.equal(teamHeader(cancelEvent(e, "Hall flooded")).heading, "Cancelled");
});

test("A1: team status labels and tones are the web's", () => {
  assert.deepEqual(TEAM_STATUS, {
    paid: { label: "Paid in full", tone: "ok" },
    deposit: { label: "Deposit paid", tone: "win" },
    pending: { label: "No deposit yet", tone: "warn" },
    withdrawn: { label: "Withdrawn", tone: "none" },
  });
});

test("A1: cards come pending, deposit, paid, withdrawn, oldest first in each, as the web sorts them", () => {
  let e = withTeams(teamEvent(), ["Breakers", "Rail Birds", "Side Pocket", "Cue Ball"], [180, 100, 0, 0]);
  e = setWithdrawn(e, teamId(e, "Breakers"), true);
  assert.deepEqual(
    teamsTab(e).cards.map((c) => [c.name, c.status]),
    [
      ["Side Pocket", "pending"],
      ["Cue Ball", "pending"],
      ["Rail Birds", "deposit"],
      ["Breakers", "withdrawn"],
    ],
  );
});

test("A1: a card shows the roster, SL total, the private line, what's paid and owed, with the web's words", () => {
  const e = three();
  const card = teamsTab(e).cards.find((c) => c.name === "Rail Birds");
  assert.ok(card);
  assert.deepEqual(
    { ...card, actions: undefined },
    {
      id: teamId(e, "Rail Birds"),
      name: "Rail Birds",
      status: "deposit",
      statusLabel: "Deposit paid",
      tone: "win",
      withdrawn: false,
      roster: [
        { name: "Di", sl: 3 },
        { name: "Ed", sl: 7 },
        { name: "Flo", sl: 5 },
      ],
      slTotal: 15,
      privateLine: "Captain: Di (captain) · 905-555-0142 · Pays at the door",
      paidLine: "Paid $100 of $180",
      owesLine: "owes $80",
      actions: undefined,
    },
  );
  const bare = withTeams(teamEvent(), [], []);
  const plain = addTeam(bare, { name: "Quiet", players: input("Breakers").players });
  assert.equal(teamsTab(plain).cards[0].privateLine, null, "no captain, contact or notes: no line");
  const onlyNotes = addTeam(bare, { name: "Notes", notes: "Late", players: input("Breakers").players });
  assert.equal(teamsTab(onlyNotes).cards[0].privateLine, "Late");
});

test("A1: each card's buttons are the web's, in its order, for each state", () => {
  let e = withTeams(teamEvent(), ["Breakers", "Rail Birds", "Side Pocket", "Cue Ball"], [180, 100, 0, 0]);
  e = setWithdrawn(e, teamId(e, "Cue Ball"), true);
  const buttons = (name: string) =>
    teamsTab(e)
      .cards.find((c) => c.name === name)
      ?.actions.map((a) => [a.id, a.label, a.danger, a.step === null]);
  assert.deepEqual(buttons("Side Pocket"), [
    ["deposit", "Take deposit $100", false, false],
    ["edit", "Edit", false, true],
    ["withdraw", "Withdraw", true, false],
    ["delete", "Delete", true, false],
  ]);
  assert.deepEqual(buttons("Rail Birds"), [
    ["balance", "Take balance $80", false, false],
    ["edit", "Edit", false, true],
    ["withdraw", "Withdraw", true, false],
  ]);
  assert.deepEqual(buttons("Breakers"), [
    ["edit", "Edit", false, true],
    ["withdraw", "Withdraw", true, false],
  ]);
  assert.deepEqual(buttons("Cue Ball"), [
    ["edit", "Edit", false, true],
    ["reinstate", "Reinstate", true, false],
    ["delete", "Delete", true, false],
  ]);
  const card = teamsTab(e).cards.find((c) => c.name === "Cue Ball");
  assert.equal(card?.owesLine, null, "a withdrawn team owes nothing on its card");
});

test("A1: each button's step is the domain's own: recordPayment, setWithdrawn, removeTeam", () => {
  const e = withTeams(teamEvent(), ["Rail Birds", "Side Pocket"], [100, 0]);
  const step = (name: string, id: string) => teamsTab(e).cards.find((c) => c.name === name)?.actions.find((a) => a.id === id)?.step;
  const rb = teamId(e, "Rail Birds");
  const sp = teamId(e, "Side Pocket");
  assert.deepEqual(shape(step("Rail Birds", "balance")!(e)), shape(recordPayment(e, rb, 80)));
  assert.deepEqual(shape(step("Side Pocket", "deposit")!(e)), shape(recordPayment(e, sp, 100)));
  assert.deepEqual(shape(step("Side Pocket", "withdraw")!(e)), shape(setWithdrawn(e, sp, true)));
  assert.deepEqual(shape(step("Side Pocket", "delete")!(e)), shape(removeTeam(e, sp)));
  const out = setWithdrawn(e, sp, true);
  const back = teamsTab(out).cards.find((c) => c.name === "Side Pocket")?.actions.find((a) => a.id === "reinstate")?.step;
  assert.deepEqual(shape(back!(out)), shape(setWithdrawn(out, sp, false)));
});

test("A1: the tab's top line, empty line and Add a team are the web's", () => {
  assert.deepEqual(
    { ...teamsTab(three()), cards: undefined },
    { canAdd: true, addLabel: "Add a team", fullNote: null, spotsLine: "22 of 24 spots left · 1 waiting on a deposit", emptyLine: null, cards: undefined },
  );
  const empty = teamsTab(teamEvent());
  assert.equal(empty.spotsLine, "24 of 24 spots left");
  assert.equal(empty.emptyLine, "No teams yet. A team holds a spot once its $100 deposit is in.");
  assert.equal(teamsTab(cancelEvent(three(), "")).canAdd, false, "no new teams while cancelled");
});

test("A1: with every spot held, Add a team still opens the form and says new teams join the waiting list", () => {
  const full = withTeams(teamEvent({ maxTeams: 2 }), ["Breakers", "Rail Birds"], [100, 100]);
  const tab = teamsTab(full);
  assert.equal(tab.canAdd, true);
  assert.equal(tab.fullNote, "All 2 spots are taken. New teams join the waiting list");
  assert.equal(tab.spotsLine, "0 of 2 spots left");
});

test("A1: the form's labels are the web's", () => {
  assert.equal(FORM_LABELS.name, "Team name");
  assert.equal(FORM_LABELS.player(0), "Player 1");
  assert.equal(FORM_LABELS.player(2), "Player 3");
  assert.deepEqual(
    [FORM_LABELS.sl, FORM_LABELS.total, FORM_LABELS.captain, FORM_LABELS.contact, FORM_LABELS.notes, FORM_LABELS.paid, FORM_LABELS.cancel],
    ["SL", "Combined skill level", "Captain (private)", "Phone or email (private)", "Notes (private)", "Paid today", "Cancel"],
  );
});

test("A1: a new form has one row per team player; Edit fills it from the team", () => {
  assert.deepEqual(blankDraft(3), {
    name: "",
    captain: "",
    contact: "",
    notes: "",
    players: [
      { name: "", sl: "" },
      { name: "", sl: "" },
      { name: "", sl: "" },
    ],
  });
  assert.equal(blankDraft(4).players.length, 4);
  const e = three();
  const t = e.teams.find((x) => x.name === "Breakers");
  assert.ok(t);
  assert.deepEqual(draftFrom(t), draftOf("Breakers"));
});

test("A1: an SL box keeps one digit; an empty SL is no number, so validateTeam names it", () => {
  assert.equal(slText("7"), "7");
  assert.equal(slText("a7b8"), "7");
  assert.equal(slText("12"), "1");
  assert.equal(slText("-"), "");
  const d = draftOf("Breakers");
  d.players[1].sl = "";
  const i = draftInput(d);
  assert.ok(Number.isNaN(i.players[1].sl));
  assert.equal(i.players[0].sl, 5);
  assert.ok(validateTeam(teamEvent(), i).includes("Player 2 needs a skill level from 1 to 9"));
});

test("A1: the form shows the SL total against the cap, the pay choices, and errors only once tried", () => {
  const e = teamEvent();
  const blank = teamForm(e, blankDraft(3), null, false);
  assert.deepEqual(
    { ...blank, errors: undefined },
    {
      heading: "New team",
      total: 0,
      cap: 16,
      over: false,
      totalLine: "0 / 16",
      errors: undefined,
      shownError: null,
      submit: "Add team",
      payOptions: [
        { value: 0, label: "Nothing" },
        { value: 100, label: "Deposit $100" },
        { value: 180, label: "Full $180" },
      ],
    },
  );
  assert.ok(blank.errors.length > 0);
  assert.equal(teamForm(e, blankDraft(3), null, true).shownError, "Team needs a name");
  const heavy = draftOf("Heavy", {
    name: "Heavy",
    players: [
      { name: "X", sl: "9" },
      { name: "Y", sl: "4" },
      { name: "Z", sl: "4" },
    ],
  });
  const f = teamForm(e, heavy, null, true);
  assert.deepEqual([f.total, f.over, f.totalLine, f.shownError], [17, true, "17 / 16", "Combined skill level is 17. The cap is 16"]);
});

test("A1: editing a team doesn't call its own name taken, offers no pay choice, and says Save team", () => {
  const e = three();
  const t = e.teams.find((x) => x.name === "Breakers");
  assert.ok(t);
  const f = teamForm(e, draftFrom(t), t, true);
  assert.deepEqual([f.heading, f.submit, f.payOptions, f.shownError, f.errors], ["Edit team", "Save team", null, null, []]);
});

test("A1: saving the form is refused with the domain's first problem, and is addTeam or updateTeam otherwise", () => {
  const e = three();
  assert.deepEqual(formStep(e, draftOf("Breakers"), null, 0), { ok: false, error: "Another team already has that name" });
  const clash = draftOf("Clash", {
    name: "Clash",
    players: [
      { name: "ann", sl: "2" },
      { name: "Moe", sl: "2" },
      { name: "Nan", sl: "2" },
    ],
  });
  assert.deepEqual(formStep(e, clash, null, 0), { ok: false, error: "ann is already on Breakers" });

  const fresh = formStep(e, draftOf("Cue Ball"), null, 100, seeded(3));
  assert.equal(fresh.ok, true);
  if (!fresh.ok) return;
  assert.deepEqual(shape(fresh.step(e)), shape(addTeam(e, input("Cue Ball"), 100, seeded(3))));

  const t = e.teams.find((x) => x.name === "Side Pocket");
  assert.ok(t);
  const renamed = formStep(e, { ...draftFrom(t), name: "Side Pockets", notes: "" }, t, 0);
  assert.equal(renamed.ok, true);
  if (!renamed.ok) return;
  assert.deepEqual(shape(renamed.step(e)), shape(updateTeam(e, t.id, { ...input("Side Pocket"), name: "Side Pockets", notes: "" })));
});

test("A1: the same taps on the phone and the web make the same event, saved once per tap", async () => {
  // The web: the domain's functions, in the order a director taps them.
  const rng = seeded(41);
  let web: TeamEvent = teamEvent();
  web = addTeam(web, input("Breakers"), 180, rng);
  web = addTeam(web, input("Rail Birds"), 100, rng);
  web = addTeam(web, input("Side Pocket"), 0, rng);
  web = recordPayment(web, teamId(web, "Rail Birds"), 80);
  web = setWithdrawn(web, teamId(web, "Side Pocket"), true);
  web = updateTeam(web, teamId(web, "Breakers"), { ...input("Breakers"), captain: "Bo" });

  // The phone: the same taps through the Teams tab's view and DMS1's apply.
  const p = await phone(teamEvent());
  const prng = seeded(41);
  const add = async (name: string, pay: number) => {
    const s = formStep(held(p), draftOf(name), null, pay, prng);
    assert.equal(s.ok, true, name);
    if (s.ok) assert.deepEqual(await p.event.apply(s.step), { ok: true });
  };
  const tap = async (name: string, id: string) => {
    const step = teamsTab(held(p)).cards.find((c) => c.name === name)?.actions.find((a) => a.id === id)?.step;
    assert.ok(step, `${name} ${id}`);
    assert.deepEqual(await p.event.apply(step), { ok: true });
  };
  await add("Breakers", 180);
  await add("Rail Birds", 100);
  await add("Side Pocket", 0);
  await tap("Rail Birds", "balance");
  await tap("Side Pocket", "withdraw");
  const b = held(p).teams.find((t) => t.name === "Breakers");
  assert.ok(b);
  const edit = formStep(held(p), { ...draftFrom(b), captain: "Bo" }, b, 0);
  assert.equal(edit.ok, true);
  if (edit.ok) await p.event.apply(edit.step);
  await p.sync.flushAll();

  assert.deepEqual(shape(serverCopy(p.fake, p.id)), shape(web));
  assert.equal(p.fake.writes.length, 6, "one save per tap");
  assert.equal(p.sync.state(p.id).status, "saved");
});

test("A1: the domain's refusals come back as the apply's message, and nothing is saved", async () => {
  const p = await phone(three());
  const before = p.fake.saves().length;
  const over = await p.event.apply((e) => recordPayment(e, teamId(e, "Breakers"), 10));
  assert.deepEqual(over, { ok: false, message: "That is more than the $180 team fee" });
  const paidDelete = await p.event.apply((e) => removeTeam(e, teamId(e, "Breakers")));
  assert.deepEqual(paidDelete, { ok: false, message: "This team has paid money. Withdraw them instead so the record stays" });
  const s = formStep(held(p), draftOf("Cue Ball"), null, 0);
  assert.equal(s.ok, true);
  await p.event.apply((e) => cancelEvent(e, ""));
  if (s.ok) assert.deepEqual(await p.event.apply(s.step), { ok: false, message: "This event is cancelled. Reopen it first." });
  assert.equal(p.fake.saves().length, before + 1, "only the cancel was saved");
});

test("A1: Undo takes back the last tap, as the web's Undo", async () => {
  const p = await phone(three());
  const step = teamsTab(held(p)).cards.find((c) => c.name === "Side Pocket")?.actions.find((a) => a.id === "deposit")?.step;
  assert.ok(step);
  await p.event.apply(step);
  assert.equal(held(p).teams.find((t) => t.name === "Side Pocket")?.paid, 100);
  assert.equal(await p.event.undo(), true);
  assert.equal(held(p).teams.find((t) => t.name === "Side Pocket")?.paid, 0);
  await p.sync.flushAll();
  assert.equal(serverCopy(p.fake, p.id).teams.find((t) => t.name === "Side Pocket")?.paid, 0);
});
