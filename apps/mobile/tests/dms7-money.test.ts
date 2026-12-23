// DMS7 test-first (tests/dms7-contract.md), A1: the Money and Settings tabs do what the web team
// director's MoneyTab and SettingsTab do: the domain's money() figures with the web's words, and
// every field committed the way the web's NumberField and TextField commit (parseWhole's rules
// and words, then updateEvent). The phone shows money only: it takes and sends none.
import test from "node:test";
import assert from "node:assert/strict";
import { MAX_DOLLARS, parseWhole } from "@runout/domain/money";
import { setWithdrawn, updateEvent } from "@runout/domain/teams";
import { LINK_HOST, directorLink } from "../lib/links.ts";
import { SHARE_FAILED } from "../components/director/export/export-view.ts";
import {
  LINKS,
  TEAM_NUMBER_FIELDS,
  TEAM_TEXT_FIELDS,
  numberChange,
  prizeChange,
  prizeLabel,
  shareTeamLink,
  teamLinks,
  teamMoneyView,
  textChange,
} from "../components/director/team/team-view.ts";
import { directorKey } from "./dms1-fakes.ts";
import { fakeSharer } from "./dms6-fixtures.ts";
import { held, phone, shape, teamEvent, teamId, withTeams } from "./dms7-fixtures.ts";

const MINUS = "\u2212";
const three = () => withTeams(teamEvent(), ["Breakers", "Rail Birds", "Side Pocket"], [180, 100, 0]);

test("A1: the Money tab's figures are money()'s, with the web's words and signs", () => {
  const v = teamMoneyView(three());
  assert.deepEqual(v.top, [
    { label: "Collected so far", amount: "$280", tone: "plain" },
    { label: "Still owed by teams with a spot", amount: "$80", tone: "plain" },
  ]);
  assert.equal(v.standLabel, "Where you stand");
  assert.deepEqual(v.lines, [
    { label: "2 teams × $180", amount: "$360", tone: "plain" },
    { label: "Prizes", amount: `${MINUS}$2500`, tone: "plain" },
    { label: "Other costs", amount: `${MINUS}$0`, tone: "plain" },
    { label: "Left over today", amount: `${MINUS}$2140`, tone: "warn" },
  ]);
  assert.equal(v.breakEvenLine, "You break even at 14 teams. A full field of 24 brings in $4320, leaving $1820.");
  assert.deepEqual([v.costsLabel, v.owingLabel], ["Costs", "Who owes what"]);
  assert.equal(v.heldLine, null);
});

test("A1: left over today is green when it isn't below zero", () => {
  const e = updateEvent(withTeams(teamEvent({ maxTeams: 4 }), ["Breakers", "Rail Birds"], [180, 180]), { prizes: [200, 100, 0] });
  const left = teamMoneyView(e).lines[3];
  assert.deepEqual(left, { label: "Left over today", amount: "$60", tone: "ok" });
});

test("A1: who owes what is money()'s list, most owed first, with the contact for the director", () => {
  const e = three();
  assert.deepEqual(teamMoneyView(e).owing, [
    { id: teamId(e, "Side Pocket"), name: "Side Pocket", contact: "905-555-0142", owes: "$180" },
    { id: teamId(e, "Rail Birds"), name: "Rail Birds", contact: "905-555-0142", owes: "$80" },
  ]);
  const quiet = withTeams(teamEvent(), [], []);
  assert.deepEqual(teamMoneyView(quiet).owing, []);
});

test("A1: money held from a team that withdrew is said apart and not counted above", () => {
  const e = setWithdrawn(three(), teamId(three(), "Rail Birds"), true);
  const v = teamMoneyView(e);
  assert.equal(v.heldLine, "You are holding $100 from teams that withdrew. It is not counted above.");
  assert.equal(v.top[0].amount, "$180", "collected counts teams still in");
});

test("A1: prize fields are labelled 1st, 2nd, 3rd, then th", () => {
  assert.deepEqual([0, 1, 2, 3, 10].map(prizeLabel), ["1st prize ($)", "2nd prize ($)", "3rd prize ($)", "4th prize ($)", "11th prize ($)"]);
});

test("A1: a prize field commits like the web's money field: empty or same is nothing, a typo shows parseWhole's words", () => {
  const e = three();
  assert.deepEqual(prizeChange(e, 0, ""), { kind: "none" });
  assert.deepEqual(prizeChange(e, 0, "1500"), { kind: "none" });
  const typo = parseWhole("12.50", { money: true, max: MAX_DOLLARS });
  assert.equal(typo.ok, false);
  if (!typo.ok) assert.deepEqual(prizeChange(e, 1, "12.50"), { kind: "error", error: typo.error });
  const big = parseWhole(String(MAX_DOLLARS + 1), { money: true, max: MAX_DOLLARS });
  if (!big.ok) assert.deepEqual(prizeChange(e, 1, String(MAX_DOLLARS + 1)), { kind: "error", error: big.error });
  const c = prizeChange(e, 1, "900");
  assert.equal(c.kind, "save");
  if (c.kind === "save") {
    assert.deepEqual(c.step(e).prizes, [1500, 900, 300]);
    assert.deepEqual(shape(c.step(e)), shape(updateEvent(e, { prizes: [1500, 900, 300] })));
  }
});

test("A1: the number fields have the web's labels and rules", () => {
  assert.deepEqual(TEAM_NUMBER_FIELDS, {
    teamFee: { label: "Team fee ($)", rule: { money: true, max: MAX_DOLLARS } },
    deposit: { label: "Deposit ($)", rule: { money: true, max: MAX_DOLLARS } },
    maxTeams: { label: "Team cap", rule: { min: 2, max: 999 } },
    slCap: { label: "Max combined SL", rule: { min: 1, max: 99 } },
    otherCosts: { label: "Other costs: table time, door prizes, raffles ($)", rule: { money: true, max: MAX_DOLLARS } },
  });
});

test("A1: a number field commits through updateEvent, and parseWhole's words come back for a typo", () => {
  const e = three();
  assert.deepEqual(numberChange(e, "teamFee", "  "), { kind: "none" });
  assert.deepEqual(numberChange(e, "teamFee", "180"), { kind: "none" });
  for (const [field, text] of [
    ["teamFee", "abc"],
    ["maxTeams", "1"],
    ["slCap", "100"],
    ["deposit", "1e3"],
  ] as const) {
    const typed = parseWhole(text, TEAM_NUMBER_FIELDS[field].rule);
    assert.equal(typed.ok, false, `${field} ${text}`);
    if (!typed.ok) assert.deepEqual(numberChange(e, field, text), { kind: "error", error: typed.error });
  }
  const fee = numberChange(e, "teamFee", "200");
  assert.equal(fee.kind, "save");
  if (fee.kind === "save") assert.deepEqual(shape(fee.step(e)), shape(updateEvent(e, { teamFee: 200 })));
  const dep = numberChange(e, "deposit", "500");
  if (dep.kind === "save") assert.equal(dep.step(e).deposit, 180, "updateEvent keeps the deposit at most the fee");
  const costs = numberChange(e, "otherCosts", "250");
  if (costs.kind === "save") assert.equal(costs.step(e).otherCosts, 250);
});

test("A1: a cap below the teams holding spots is refused with updateEvent's words, and nothing saves", async () => {
  const p = await phone(withTeams(teamEvent(), ["Breakers", "Rail Birds", "Side Pocket"], [100, 100, 100]));
  const c = numberChange(held(p), "maxTeams", "2");
  assert.equal(c.kind, "save");
  const before = p.fake.saves().length;
  if (c.kind === "save") assert.deepEqual(await p.event.apply(c.step), { ok: false, message: "That would leave 3 teams holding 2 spots" });
  assert.equal(p.fake.saves().length, before);
  assert.equal(held(p).maxTeams, 24);
});

test("A1: the text fields have the web's labels and commit any change through updateEvent", () => {
  assert.deepEqual(TEAM_TEXT_FIELDS, {
    name: "Event name",
    date: "Date",
    startTime: "Start time",
    venue: "Venue",
    format: "Format, shown on the sign-up page",
    registerInfo: "How to register, shown on the sign-up page",
  });
  const e = three();
  assert.deepEqual(textChange(e, "venue", e.venue), { kind: "none" });
  const venue = textChange(e, "venue", "Shy Lounge");
  assert.equal(venue.kind, "save");
  if (venue.kind === "save") assert.deepEqual(shape(venue.step(e)), shape(updateEvent(e, { venue: "Shy Lounge" })));
  const blank = textChange(e, "name", "   ");
  if (blank.kind === "save") assert.equal(blank.step(e).name, "Friday Teams", "updateEvent keeps the name when it is emptied");
  const date = textChange(e, "date", "2027-01-15");
  if (date.kind === "save") assert.equal(date.step(e).date, "2027-01-15");
});

test("A1: the Links section has the web's words, and says what the sign-up page keeps private", () => {
  assert.equal(LINKS.label, "Links");
  assert.equal(LINKS.shareSignup, "Share sign-up page");
  assert.equal(LINKS.shareDirector, "Share director link");
  assert.equal(
    LINKS.privacyNote,
    "The sign-up page shows team names, players and skill levels. Captains, contacts, notes, payments and your budget stay private.",
  );
  assert.match(LINKS.directorNote, /anyone with (it|this link|the director link) can run/i);
});

test("A1: the sign-up page is /live/<id> and the director link is /team/<id> with the key after the hash, as the web's", () => {
  const key = directorKey();
  const links = teamLinks("abc12345", key);
  assert.equal(links.signup, `https://${LINK_HOST}/live/abc12345`);
  assert.equal(links.director, `https://${LINK_HOST}/team/abc12345#k=${key}`);
  assert.equal(links.signup.includes(key), false);
  assert.deepEqual(directorLink(links.director), { eventId: "abc12345", key, kind: "team" }, "the phone reads its own link back");
});

test("A1: a link goes to the share sheet as text; a sheet that can't open says so", async () => {
  const ok = fakeSharer("shared");
  assert.equal(await shareTeamLink(ok.sharer, "https://example.test/live/abc12345"), null);
  assert.deepEqual(ok.texts, ["https://example.test/live/abc12345"]);
  assert.deepEqual(ok.files, []);
  assert.equal(await shareTeamLink(fakeSharer("dismissed").sharer, "x"), null);
  assert.equal(await shareTeamLink(fakeSharer("failed").sharer, "x"), SHARE_FAILED);
});
