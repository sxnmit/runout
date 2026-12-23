// DMS6 test-first (tests/dms6-contract.md), A4 and A5: the results files on the phone are the
// web's files byte for byte (made with the moved @runout/domain/director/results-export), hold
// no phone, email, paid status, money amount, seed or key, escape spreadsheet formulas, and go
// to the share sheet as a CSV file. The web file is imported by relative path to compare.
import test from "node:test";
import assert from "node:assert/strict";
import { addPlayer, createTournament, finishWith, start, type Tournament } from "@runout/domain/engine";
import * as web from "../../events/components/results-export.ts";
import { SHARE_FAILED, exportFile, exportView, loadFargoIds, needsFargoIds, shareExport, type FargoIds } from "../components/director/export/export-view.ts";
import { cancelStep, endStep } from "../components/director/manage/manage-view.ts";
import { directorKey, seeded } from "./dms1-fakes.ts";
import { event, play, playDownTo, started } from "./dms5-fixtures.ts";
import { fakeSharer, fakeSignups, listOf, registration } from "./dms6-fixtures.ts";

const ENTRY = 4321;
const CUT = 1234;

/** A finished event with every private thing set: sign-ups with phone and email, paid amounts, a seed, a key. */
function everythingSet() {
  const rng = seeded(21);
  let t = createTournament({ name: "Friday 9-Ball Lives", date: "2026-12-18", tables: 2, entryFee: ENTRY, houseFee: CUT, firstPct: 70 }, rng);
  const names = ["Ann", "Bo", "Cy", "Di", "Ed"];
  names.forEach((name, i) => {
    t = addPlayer(t, { name, rating: 500, paid: i < 3, registrationId: `reg${i}` }, rng);
  });
  t = start(t, rng);
  t = playDownTo(t, 2, 31);
  const left = t.players.filter((p) => p.lives > 0);
  t = finishWith(t, left[0].id, left[1].id, "Final at the bar");
  const registrations = names.map((name, i) => registration(`reg${i}`, name, { phone: `905-555-01${40 + i}`, fargoId: i === 4 ? null : `FR${7000 + i}` }));
  return { t, registrations, key: directorKey() };
}

const ready = (ids: Map<string, string>): FargoIds => ({ status: "ready", ids });

test("A4: the files are the web's files, byte for byte, for the same event and Fargo IDs", () => {
  const { t, registrations } = everythingSet();
  const ids = web.fargoIdsFrom(registrations);
  const games = exportFile(t, "games", ids);
  const standings = exportFile(t, "standings", ids);
  assert.deepEqual(games, { kind: "games", name: web.exportFileName(t, "games"), text: web.csvFile(web.gameRows(t, ids)), mime: "text/csv" });
  assert.deepEqual(standings, { kind: "standings", name: web.exportFileName(t, "standings"), text: web.csvFile(web.standingRows(t)), mime: "text/csv" });
  assert.equal(games.name, "friday-9-ball-lives-2026-12-18-games.csv");
  assert.ok(games.text.startsWith("\uFEFF"), "a byte order mark, so Excel reads accents");
  assert.ok(games.text.endsWith("\r\n"));
  assert.ok(games.text.includes("FR7000"), "Fargo IDs from the sign-up form are in, by design");
});

test("A4: no file or summary holds a phone, an email, paid status, a money amount, the seed or the key", () => {
  const { t, registrations, key } = everythingSet();
  const ids = web.fargoIdsFrom(registrations);
  const view = exportView(t, ready(ids));
  assert.ok(view);
  const out = [exportFile(t, "games", ids).text, exportFile(t, "standings", ids).text, view.summary, view.playedLine].join("\n");
  const banned = [
    ...registrations.flatMap((r) => [r.phone, r.email ?? "", r.phone.replace(/\D/g, "")]),
    "@example.com",
    "aid",
    "$",
    String(ENTRY),
    String(CUT),
    t.seed,
    key,
  ];
  for (const b of banned) assert.equal(out.includes(b), false, `found ${JSON.stringify(b)}`);
});

test("A4: a name a spreadsheet would run as a formula is written as text", () => {
  const rng = seeded(8);
  let t = createTournament({ name: "Formula night", date: "2026-12-18" }, rng);
  const tricky = ["=HYPERLINK(\"http://x\",\"y\")", "+1 Ann", "-Bo", "@Cy", "=1+1"];
  for (const name of [...tricky, "Ed"]) t = addPlayer(t, { name, rating: 500 }, rng);
  t = play(start(t, rng), 2);
  for (const kind of ["games", "standings"] as const) {
    const text = exportFile(t, kind, new Map()).text;
    for (const line of text.replace(/^\uFEFF/, "").split("\r\n")) {
      for (const cell of line.split(",")) assert.equal(/^"?[=+\-@\t\r]/.test(cell), false, `${kind}: ${JSON.stringify(cell)} would run as a formula`);
    }
    if (kind === "standings") assert.ok(text.includes("'-Bo"), "a quote in front, as the web");
  }
});

test("A4: Fargo IDs are read once from the sign-up list with the key, keeping only the IDs", async () => {
  const { t, registrations, key } = everythingSet();
  const signups = fakeSignups(listOf(registrations));
  assert.equal(needsFargoIds(t), true);
  const got = await loadFargoIds(signups.read, t, key);
  assert.deepEqual(signups.asked, [{ id: t.id, key }]);
  assert.equal(got.status, "ready");
  assert.deepEqual([...got.ids.entries()], [...web.fargoIdsFrom(registrations).entries()]);
  assert.equal([...got.ids.values()].join(" ").includes("555"), false, "no phone kept");
});

test("A4: no sign-ups means nothing is read; a refused or lost read leaves the IDs blank", async () => {
  const plain = started(event(4));
  const none = fakeSignups(listOf([]));
  assert.equal(needsFargoIds(plain), false);
  assert.deepEqual(await loadFargoIds(none.read, plain, directorKey()), { status: "none", ids: new Map() });
  assert.equal(none.asked.length, 0);
  const { t, key } = everythingSet();
  for (const answer of [{ status: "error" }, { status: "use-legacy" }, { status: "refused", code: "wrong-key", message: "That is not the director key for this event." }] as const) {
    assert.deepEqual(await loadFargoIds(fakeSignups(answer).read, t, key), { status: "failed", ids: new Map() }, answer.status);
  }
});

test("A4: the results section uses the web's words, with Share for Download, and is hidden in setup", () => {
  assert.equal(exportView(event(4), ready(new Map())), null);
  const t = play(started(event(4)), 3);
  const view = exportView(t, ready(new Map()));
  assert.deepEqual(view, {
    title: "Results",
    note: "Files are made on this device from your copy. No phone numbers, emails or payments are in them.",
    gamesButton: "Share games list (CSV)",
    gamesReady: true,
    playedLine: "3 games so far, in the order played.",
    standingsButton: "Share standings (CSV)",
    summaryButton: "Share summary",
    summary: web.summaryText(t),
  });
  assert.equal(exportView(play(started(event(4)), 1), ready(new Map()))?.playedLine, "1 game so far, in the order played.");
  const loading = exportView(t, { status: "loading", ids: new Map() });
  assert.equal(loading?.gamesButton, "Getting Fargo IDs from sign-ups");
  assert.equal(loading?.gamesReady, false, "the games list waits, so no file leaves out an ID only because the list was on its way");
  assert.equal(
    exportView(t, { status: "failed", ids: new Map() })?.playedLine,
    "3 games so far, in the order played. Sign-ups did not load, so Fargo IDs are blank. Reopen this screen to try again.",
  );
});

test("A4: the summary is the web's for every state", () => {
  const running = play(started(event(5)), 2);
  const states: Tournament[] = [running, cancelStep("Snow")(running), endStep("Bar closing")(playDownTo(started(event(5)), 3)), everythingSet().t];
  for (const t of states) assert.equal(exportView(t, ready(new Map()))?.summary, web.summaryText(t), t.status);
  assert.equal(exportView(states[1], ready(new Map()))?.summary.includes("cancelled"), true);
});

test("A5: Share hands the share sheet the CSV file itself, and the summary as text", async () => {
  const { t, registrations } = everythingSet();
  const ids = web.fargoIdsFrom(registrations);
  const share = fakeSharer("shared");
  const games = exportFile(t, "games", ids);
  assert.equal(await shareExport(share.sharer, games), null);
  assert.deepEqual(share.files, [games]);
  assert.equal(share.files[0].mime, "text/csv");
  assert.equal(share.files[0].name.endsWith(".csv"), true);
  const summary = web.summaryText(t);
  assert.equal(await shareExport(share.sharer, { summary }), null);
  assert.deepEqual(share.texts, [summary]);
});

test("A5: a dismissed share sheet says nothing; one that can't open says so", async () => {
  const file = exportFile(play(started(event(4)), 1), "standings", new Map());
  assert.equal(await shareExport(fakeSharer("dismissed").sharer, file), null);
  assert.equal(await shareExport(fakeSharer("failed").sharer, file), SHARE_FAILED);
  assert.ok(SHARE_FAILED.length > 0);
  assert.match(SHARE_FAILED, /share/i);
});
