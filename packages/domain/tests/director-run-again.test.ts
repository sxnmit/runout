// "Run this again" (docs/decisions/0045-run-this-again.md): the copy keeps the settings and
// nothing else, the date rule, the review lines, and that nobody else gets or learns anything.
import test from "node:test";
import assert from "node:assert/strict";
import { addPlayer, createTournament, reportWinner, start, updateSettings, type Tournament } from "../src/engine.ts";
import { addTeam, createTeamEvent, recordPayment, type TeamEvent } from "../src/teams.ts";
import { secureRandom } from "../src/random.ts";
import {
  againCopy,
  canRunAgain,
  carryOver,
  copiedSettings,
  DATE_GONE,
  NAME_MISSING,
  NAME_TOO_LONG,
  NO_NEW_ID,
  NO_ROOM_HERE,
  NOT_AGAIN,
  PICK_DATE,
  pickProblems,
  readCarried,
  runAgain,
  startOpen,
  suggestedDate,
  UNREAD_HALL,
  UNREAD_SIGNUPS,
  type AgainEvent,
  type Carried,
  type FollowIo,
  type ReadIo,
  type RunAgainIo,
} from "../src/director/run-again.ts";

const TODAY = "2026-12-25";
const OLD_KEY = "old-director-key-0123456789abcdef";

/** Last Friday's finished lives event: two players with phones on their sign-ups, paid, one result. */
function finishedLives(): Tournament {
  let t = createTournament({ name: "Friday 9-Ball", date: "2026-12-18", entryFee: 25, houseFee: 4, firstPct: 60, tables: 3 }, secureRandom);
  t = updateSettings(t, { depositToHold: true });
  t = addPlayer(t, { name: "Ann Lee", rating: 512, lives: 1, paid: true, registrationId: "reg-ann-4165550101" }, secureRandom);
  t = addPlayer(t, { name: "Bob Ray", rating: 433, lives: 1, paid: true, registrationId: "reg-bob-4165550102" }, secureRandom);
  t = start(t, secureRandom);
  const m = t.matches[0];
  t = reportWinner(t, m.id, m.a, secureRandom);
  assert.equal(t.status, "done");
  return t;
}

function pastTeamEvent(): TeamEvent {
  let e = createTeamEvent(
    {
      name: "Scotch Doubles",
      date: "2026-12-12",
      startTime: "7:30 PM",
      venue: "Shy Lounge",
      format: "Scotch doubles, race to 3",
      teamFee: 60,
      deposit: 20,
      maxTeams: 12,
      slCap: 11,
      teamSize: 2,
      prizes: [400, 150],
      registerInfo: "Text the hall to get on the list",
      otherCosts: 35,
    },
    secureRandom,
  );
  e = addTeam(e, { name: "Cue Tips", captain: "Cara Moss", contact: "416-555-0199", notes: "late", players: [{ name: "Cara Moss", sl: 5 }, { name: "Dev Shah", sl: 6 }] }, 0, secureRandom);
  e = recordPayment(e, e.teams[0].id, 60);
  return e;
}

// ---------------------------------------------------------------------------
// Which events show "Run this again"
// ---------------------------------------------------------------------------

test("a finished lives event or any past event can be run again; a future or undated running one can't", () => {
  assert.equal(canRunAgain(finishedLives(), TODAY), true, "finished");
  assert.equal(canRunAgain(pastTeamEvent(), TODAY), true, "team event in the past");
  const today = createTournament({ name: "Tonight", date: TODAY }, secureRandom);
  assert.equal(canRunAgain(today, TODAY), false, "today's event is not past yet");
  assert.equal(canRunAgain(createTournament({ name: "Next week", date: "2027-01-01" }, secureRandom), TODAY), false);
  assert.equal(canRunAgain(createTournament({ name: "Undated", date: "" }, secureRandom), TODAY), false, "no date and not finished");
  assert.equal(canRunAgain(createTeamEvent({ name: "Undated team" }, secureRandom), TODAY), false);
  const finishedUndated = { ...finishedLives(), date: "" };
  assert.equal(canRunAgain(finishedUndated, TODAY), true, "finished with no date");
  assert.equal(canRunAgain(createTournament({ name: "Past", date: "2026-12-24" }, secureRandom), TODAY), true, "yesterday's, not finished");
  assert.equal(canRunAgain(createTournament({ name: "Broken", date: "2026-02-30" }, secureRandom), TODAY), false, "a date that isn't a day");
});

// ---------------------------------------------------------------------------
// The date
// ---------------------------------------------------------------------------

test("the suggested date: exact cases", () => {
  // A week after Friday the 18th is Friday the 25th, today.
  assert.equal(suggestedDate("2026-12-18", "2026-12-25"), "2026-12-25");
  assert.equal(suggestedDate("2026-12-18", "2026-12-22"), "2026-12-25");
  // A month-old event moves on whole weeks to the next Friday from today.
  assert.equal(suggestedDate("2026-11-27", "2026-12-26"), "2027-01-01");
  assert.equal(suggestedDate("2026-11-27", "2026-12-25"), "2026-12-25");
  // Across a leap day and a year end.
  assert.equal(suggestedDate("2028-02-24", "2028-02-25"), "2028-03-02");
  assert.equal(suggestedDate("2026-12-28", "2026-12-29"), "2027-01-04");
  // Finished tonight: next week, not tonight again.
  assert.equal(suggestedDate("2026-12-25", "2026-12-25"), "2027-01-01");
  // No date: today. No usable today: nothing.
  assert.equal(suggestedDate("", TODAY), TODAY);
  assert.equal(suggestedDate("2026-13-01", TODAY), TODAY);
  assert.equal(suggestedDate("2026-12-18", ""), "");
  for (const [old, now] of [["2026-01-05", "2026-12-25"], ["2025-06-30", "2026-03-01"], ["2026-12-24", "2026-12-25"]]) {
    const got = suggestedDate(old, now);
    const days = (Date.parse(got) - Date.parse(old)) / 86_400_000;
    assert.ok(got >= now, `${got} is today or later`);
    assert.equal(days % 7, 0, "same weekday");
    assert.ok(days >= 7 && Date.parse(got) - Date.parse(now) < 7 * 86_400_000, "the first such day");
  }
});

test("the review fields: a name, and a real date today or later", () => {
  assert.deepEqual(pickProblems({ name: "Friday 9-Ball", date: TODAY }, TODAY), {});
  assert.deepEqual(pickProblems({ name: "  ", date: "" }, TODAY), { name: NAME_MISSING, date: PICK_DATE });
  assert.deepEqual(pickProblems({ name: "x".repeat(61), date: "2026-12-24" }, TODAY), { name: NAME_TOO_LONG, date: DATE_GONE });
  assert.equal(pickProblems({ name: "x".repeat(60), date: "2027-02-29" }, TODAY).date, "That date isn't on the calendar.");
  assert.equal(pickProblems({ name: "ok", date: "12/31/2026" }, TODAY).date, "Enter the date like 2026-12-23.");
  assert.equal(pickProblems({ name: "ok", date: " 2026-12-31 " }, TODAY).date, undefined, "spaces are trimmed");
});

// ---------------------------------------------------------------------------
// The copy
// ---------------------------------------------------------------------------

test("lives: the copy keeps every setting and nothing else", () => {
  const old = finishedLives();
  const made = againCopy(old, { name: " Friday 9-Ball ", date: "2027-01-01" }, secureRandom) as Tournament;
  assert.equal(made.name, "Friday 9-Ball");
  assert.equal(made.date, "2027-01-01");
  for (const k of ["entryFee", "houseFee", "firstPct", "tables", "depositToHold", "v"] as const) assert.equal(made[k], old[k], k);
  assert.equal(made.status, "setup");
  assert.equal(made.round, 0);
  assert.equal(made.outSeq, 0);
  assert.deepEqual([made.players, made.matches, made.draws], [[], [], []]);
  assert.notEqual(made.id, old.id, "new id");
  assert.notEqual(made.seed, old.seed, "new seed: last week's draws tell nothing about this week's");
  assert.equal(made.cancelled, undefined);
  assert.equal(made.ended, undefined);
  assert.equal(made.finished, undefined);
  // A deposit note that was off stays off (not even the key appears).
  const plain = againCopy({ ...old, depositToHold: undefined }, { name: "x", date: TODAY }, secureRandom);
  assert.equal("depositToHold" in plain, false);
});

test("team: the copy keeps every setting and no team, captain, contact or payment", () => {
  const old = pastTeamEvent();
  const made = againCopy(old, { name: "Scotch Doubles", date: "2026-12-26" }, secureRandom) as TeamEvent;
  for (const k of ["startTime", "venue", "format", "teamFee", "deposit", "maxTeams", "slCap", "teamSize", "registerInfo", "otherCosts", "kind", "v"] as const) {
    assert.equal(made[k], old[k], k);
  }
  assert.deepEqual(made.prizes, old.prizes);
  assert.notEqual(made.prizes, old.prizes, "its own list, so a change to one never changes the other");
  assert.deepEqual(made.teams, []);
  assert.notEqual(made.id, old.id);
  assert.equal(made.cancelled, undefined);
});

test("a called-off event's copy is not called off", () => {
  const old = { ...finishedLives(), cancelled: { at: 1, reason: "snow" } };
  const made = againCopy(old, { name: "Again", date: TODAY }, secureRandom);
  assert.equal(made.cancelled, undefined);
  assert.ok(!JSON.stringify(made).includes("snow"));
});

test("privacy: nothing about last week's people, money or draws is in the copy", () => {
  for (const old of [finishedLives(), pastTeamEvent()] as AgainEvent[]) {
    const made = againCopy(old, { name: "Next", date: TODAY }, secureRandom);
    const text = JSON.stringify(made);
    for (const secret of ["Ann Lee", "Bob Ray", "reg-ann", "4165550101", "Cara Moss", "Dev Shah", "416-555-0199", "Cue Tips", "late", "paidAmount", "\"paid\":true"]) {
      assert.ok(!text.includes(secret), `${secret} not copied`);
    }
    if (!("kind" in old)) {
      assert.ok(!text.includes(old.seed), "old seed not copied");
      for (const m of old.matches) assert.ok(!text.includes(m.id), "no match id");
      for (const p of old.players) assert.ok(!text.includes(p.id), "no player id");
    }
    assert.ok(!text.includes(old.id), "the old event's id isn't in the copy");
  }
});

test("the review lists what's copied, in plain words", () => {
  assert.deepEqual(copiedSettings(finishedLives()), [
    { label: "Format", value: "Lives tournament" },
    { label: "Start time", value: "Not set" },
    { label: "Entry", value: "$25" },
    { label: "Your cut", value: "$4 a player" },
    { label: "First place", value: "60% of the prize pool" },
    { label: "Tables", value: "3" },
    { label: "Deposit to hold a spot", value: "Yes" },
  ]);
  const free = createTournament({ name: "Free", entryFee: 0, houseFee: 0 }, secureRandom);
  assert.equal(copiedSettings(free).find((l) => l.label === "Entry")?.value, "Free");
  const team = copiedSettings(pastTeamEvent());
  assert.deepEqual(team[0], { label: "Format", value: "Team event, Scotch doubles, race to 3" });
  assert.deepEqual(team.find((l) => l.label === "Prizes"), { label: "Prizes", value: "$400, $150" });
  assert.deepEqual(copiedSettings(createTeamEvent({ name: "T" }, secureRandom)).find((l) => l.label === "Where"), { label: "Where", value: "Not set" });
  const lines = JSON.stringify([...copiedSettings(finishedLives()), ...team]);
  assert.ok(!lines.includes("Ann") && !lines.includes("Cara") && !lines.includes("416"), "no people in the review");
});

// ---------------------------------------------------------------------------
// Reading the old event: public reads only
// ---------------------------------------------------------------------------

function reads(over: Partial<ReadIo> = {}) {
  const calls: unknown[][] = [];
  const io: ReadIo = {
    signups: async (...a) => (calls.push(["signups", ...a]), { open: false, cap: 24 }),
    teamSignups: async (...a) => (calls.push(["teamSignups", ...a]), { open: true }),
    hall: async (...a) => (calls.push(["hall", ...a]), { venueId: "v-1", venueName: "Shy Lounge" }),
    ...over,
  };
  return { io, calls };
}

test("reading the old event: its sign-up spots and hall, with its id alone (never a key)", async () => {
  const old = finishedLives();
  const { io, calls } = reads();
  const found = await readCarried(io, old);
  assert.deepEqual(found, { carried: { signups: { cap: 24 }, hall: { venueId: "v-1", venueName: "Shy Lounge" } }, unread: [] });
  assert.deepEqual(calls, [["signups", old.id], ["hall", old.id, 2500]]);
  assert.equal(startOpen(found.carried), true, "it took sign-ups, so the new one starts with them open");
  const team = pastTeamEvent();
  const t = reads();
  const got = await readCarried(t.io, team);
  assert.deepEqual(got.carried.signups, { cap: null });
  assert.deepEqual(t.calls, [["teamSignups", team.id], ["hall", team.id, 6000]]);
});

test("reading: an event that took no sign-ups and is at no hall carries neither", async () => {
  const { io } = reads({ signups: async () => null, hall: async () => null });
  const found = await readCarried(io, finishedLives());
  assert.deepEqual(found, { carried: { signups: null, hall: null }, unread: [] });
  assert.equal(startOpen(found.carried), false);
});

test("reading: a failed read is said, never guessed", async () => {
  const { io } = reads({ signups: async () => "error", hall: async () => { throw new Error("offline"); } });
  const found = await readCarried(io, finishedLives());
  assert.deepEqual(found, { carried: { signups: null, hall: null }, unread: [UNREAD_SIGNUPS, UNREAD_HALL] });
});

// ---------------------------------------------------------------------------
// Making it
// ---------------------------------------------------------------------------

type Call = { what: string; id: string; key: string; rest: unknown };

function device(over: Partial<RunAgainIo> = {}, follow: Partial<FollowIo> = {}) {
  const kept: { e: AgainEvent; key: string }[] = [];
  const sent: string[] = [];
  const calls: Call[] = [];
  let n = 0;
  const io: RunAgainIo = {
    rng: secureRandom,
    newKey: () => `new-key-${++n}-0123456789abcdef`,
    heldHere: async () => false,
    keep: async (e, key) => (kept.push({ e, key }), true),
    publish: async (id) => (sent.push(id), "saved"),
    follow: {
      setSignups: async (id, key, s) => (calls.push({ what: "signups", id, key, rest: s }), { ok: true }),
      setTeamSignups: async (id, key, open) => (calls.push({ what: "team-signups", id, key, rest: open }), { ok: true }),
      setHall: async (id, key, venueId) => (calls.push({ what: "hall", id, key, rest: venueId }), { ok: true }),
      ...follow,
    },
    ...over,
  };
  return { io, kept, sent, calls };
}

const CARRIED: Carried = { signups: { cap: 24 }, hall: { venueId: "v-1", venueName: "Shy Lounge" } };

test("making it: kept here, sent once, then sign-ups and the hall set with the NEW key on the NEW event", async () => {
  const old = finishedLives();
  const d = device();
  const r = await runAgain(d.io, old, { name: "Friday 9-Ball", date: "2027-01-01", openSignups: true }, CARRIED, TODAY);
  assert.ok(r.ok);
  assert.equal(r.published, true);
  assert.equal(r.kind, "lives");
  assert.equal(d.kept.length, 1);
  assert.equal(d.kept[0].e.id, r.id);
  assert.equal(d.kept[0].key, r.key);
  assert.deepEqual(d.sent, [r.id]);
  assert.deepEqual(d.calls, [
    { what: "signups", id: r.id, key: r.key, rest: { open: true, cap: 24 } },
    { what: "hall", id: r.id, key: r.key, rest: "v-1" },
  ]);
  assert.deepEqual(r.lines, [
    { ok: true, text: "Sign-ups are open, with 24 spots." },
    { ok: true, text: "It's at Shy Lounge, like last time." },
  ]);
  assert.notEqual(r.key, OLD_KEY);
  assert.notEqual(r.id, old.id);
});

test("making it: closed sign-ups keep the spots; closed with no limit sends nothing", async () => {
  const d = device();
  const r = await runAgain(d.io, finishedLives(), { name: "F", date: TODAY, openSignups: false }, { signups: { cap: 16 }, hall: null }, TODAY);
  assert.ok(r.ok);
  assert.deepEqual(d.calls.map((c) => c.rest), [{ open: false, cap: 16 }]);
  assert.deepEqual(r.lines, [{ ok: true, text: "Sign-ups are closed. Open them on the Sign-ups tab when you're ready." }]);
  const e = device();
  const r2 = await runAgain(e.io, finishedLives(), { name: "F", date: TODAY, openSignups: false }, { signups: { cap: null }, hall: null }, TODAY);
  assert.ok(r2.ok);
  assert.deepEqual(e.calls, [], "nothing to send");
  const f = device();
  const r3 = await runAgain(f.io, finishedLives(), { name: "F", date: TODAY, openSignups: true }, { signups: null, hall: null }, TODAY);
  assert.ok(r3.ok);
  assert.deepEqual(f.calls, [], "it never took sign-ups: the switch can't open them");
  assert.deepEqual(r3.lines, []);
});

test("making it: a team event opens team sign-ups and goes to the hall", async () => {
  const d = device();
  const r = await runAgain(d.io, pastTeamEvent(), { name: "Scotch Doubles", date: "2026-12-26", openSignups: true }, { signups: { cap: null }, hall: CARRIED.hall }, TODAY);
  assert.ok(r.ok);
  assert.equal(r.kind, "team");
  assert.deepEqual(d.calls.map((c) => [c.what, c.id, c.key, c.rest]), [["team-signups", r.id, r.key, true], ["hall", r.id, r.key, "v-1"]]);
});

test("making it: a refused hall or sign-up step is said, and the event is still made", async () => {
  const d = device({}, {
    setSignups: async () => ({ ok: false, message: "Couldn't reach Runout" }),
    setHall: async () => { throw new Error("boom"); },
  });
  const r = await runAgain(d.io, finishedLives(), { name: "F", date: TODAY, openSignups: true }, CARRIED, TODAY);
  assert.ok(r.ok && r.published);
  assert.deepEqual(r.lines, [
    { ok: false, text: "Sign-ups weren't set up. Couldn't reach Runout. Set them on the Sign-ups tab." },
    { ok: false, text: "It isn't at Shy Lounge yet. Couldn't reach Runout. Ask the hall from the Hall card on the Sign-ups tab." },
  ]);
  const busy = device({}, { setHall: async () => ({ ok: false, message: "That hall has too many requests waiting." }) });
  const r2 = await runAgain(busy.io, finishedLives(), { name: "F", date: TODAY, openSignups: false }, { signups: null, hall: CARRIED.hall }, TODAY);
  assert.ok(r2.ok);
  assert.deepEqual(r2.lines, [{ ok: false, text: "It isn't at Shy Lounge yet. That hall has too many requests waiting. Ask the hall from the Hall card on the Sign-ups tab." }]);
  // Nothing tells the director to hand the director link to the hall's people (decision 0050).
  assert.doesNotMatch(JSON.stringify([r.ok && r.lines, r2.lines]), /director link/);
});

test("making it: a director who doesn't run the hall leaves a request, and is told the hall answers in the app", async () => {
  const d = device({}, { setHall: async () => ({ ok: true, waiting: true }) });
  const r = await runAgain(d.io, finishedLives(), { name: "F", date: TODAY, openSignups: false }, { signups: null, hall: CARRIED.hall }, TODAY);
  assert.ok(r.ok);
  assert.deepEqual(r.lines, [
    { ok: true, text: "Asked Shy Lounge to take it, like last time. Its owner or a manager says yes or no in the app; the Hall card on the Sign-ups tab shows the answer." },
  ]);
});

test("making it offline: kept here, nothing else sent, and it says what's still to set up", async () => {
  const d = device({ publish: async () => "later" });
  const r = await runAgain(d.io, finishedLives(), { name: "F", date: TODAY, openSignups: true }, CARRIED, TODAY);
  assert.ok(r.ok);
  assert.equal(r.published, false);
  assert.deepEqual(d.calls, [], "no sign-up or hall call before the server has the event");
  assert.deepEqual(r.lines, [{ ok: false, text: "It's kept on this device and goes online as soon as there's a connection. Set up sign-ups and the hall once it's online." }]);
  const refused = device({ publish: async () => ({ refused: "Too many events today" }) });
  const r2 = await runAgain(refused.io, finishedLives(), { name: "F", date: TODAY, openSignups: true }, { signups: null, hall: null }, TODAY);
  assert.ok(r2.ok);
  assert.deepEqual(r2.lines, [{ ok: false, text: "The server didn't take it yet: Too many events today. It's kept on this device." }]);
  const thrown = device({ publish: async () => { throw new Error("x"); } });
  assert.equal((await runAgain(thrown.io, finishedLives(), { name: "F", date: TODAY, openSignups: true }, CARRIED, TODAY)).ok, true);
  assert.deepEqual(thrown.calls, []);
});

test("making it: bad fields, a not-finished event or a full device make nothing", async () => {
  const d = device();
  const bad = await runAgain(d.io, finishedLives(), { name: "", date: "2026-12-01", openSignups: true }, CARRIED, TODAY);
  assert.deepEqual(bad, { ok: false, problems: { name: NAME_MISSING, date: DATE_GONE }, message: null });
  const future = await runAgain(d.io, createTournament({ name: "Soon", date: "2027-01-01" }, secureRandom), { name: "x", date: "2027-01-08", openSignups: true }, CARRIED, TODAY);
  assert.deepEqual(future, { ok: false, problems: {}, message: NOT_AGAIN });
  assert.deepEqual([d.kept, d.sent, d.calls], [[], [], []]);
  const full = device({ keep: async () => false });
  assert.deepEqual(await runAgain(full.io, finishedLives(), { name: "x", date: TODAY, openSignups: true }, CARRIED, TODAY), { ok: false, problems: {}, message: NO_ROOM_HERE });
  assert.deepEqual([full.sent, full.calls], [[], []]);
});

test("making it: an id already on this device is picked again, and it gives up after a few tries", async () => {
  let asked = 0;
  const d = device({ heldHere: async () => ++asked === 1 });
  const r = await runAgain(d.io, finishedLives(), { name: "x", date: TODAY, openSignups: false }, { signups: null, hall: null }, TODAY);
  assert.ok(r.ok);
  assert.equal(asked, 2);
  const always = device({ heldHere: async () => true });
  assert.deepEqual(await runAgain(always.io, finishedLives(), { name: "x", date: TODAY, openSignups: false }, CARRIED, TODAY), { ok: false, problems: {}, message: NO_NEW_ID });
  assert.deepEqual(always.kept, []);
});

test("privacy: across a whole run, no call carries the old key, the old id or anyone's details", async () => {
  const old = finishedLives();
  const seen: string[] = [];
  const spy = <A extends unknown[], R>(f: (...a: A) => Promise<R>) => async (...a: A) => (seen.push(JSON.stringify(a)), f(...a));
  const d = device();
  const io: RunAgainIo = {
    ...d.io,
    heldHere: spy(d.io.heldHere),
    keep: spy(d.io.keep),
    publish: spy(d.io.publish),
    follow: { setSignups: spy(d.io.follow.setSignups), setTeamSignups: spy(d.io.follow.setTeamSignups), setHall: spy(d.io.follow.setHall) },
  };
  const r = await runAgain(io, old, { name: "Friday 9-Ball", date: "2027-01-01", openSignups: true }, CARRIED, TODAY);
  assert.ok(r.ok);
  const all = seen.join("\n");
  assert.ok(!all.includes(OLD_KEY));
  assert.ok(!all.includes(old.id), "nothing is sent for the old event");
  for (const s of ["Ann Lee", "Bob Ray", "4165550101", old.seed]) assert.ok(!all.includes(s), `${s} never leaves`);
  assert.ok(!JSON.stringify(r).includes(old.id), "the answer names only the new event");
});

test("carryOver never throws, whatever the calls do", async () => {
  const made = againCopy(finishedLives(), { name: "x", date: TODAY }, secureRandom);
  const boom = async () => { throw new Error("no"); };
  const lines = await carryOver({ setSignups: boom, setTeamSignups: boom, setHall: boom }, made, "k".repeat(20), CARRIED, true);
  assert.equal(lines.length, 2);
  assert.ok(lines.every((l) => !l.ok));
});
