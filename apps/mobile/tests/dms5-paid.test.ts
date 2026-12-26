// DMS5 test-first (tests/dms5-contract.md), A3: who has paid is recorded on the director's copy,
// saves through DMS1, and stays private: never in the public copy, the live view or an export.
// The app takes no payment and sends none: a toggle is a note of money taken at the door.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { cancelTournament, setPaid, updateSettings } from "@runout/domain/engine";
import { liveView } from "../lib/standings.ts";
import { gameRows, standingRows, summaryText, csvFile } from "../../events/components/results-export.ts";
import { PAID_OPTS, paidRows, paidStep } from "../components/director/payouts/payouts-view.ts";
import { event, held, idOf, phone, play, playDownTo, publishedCopy, serverCopy, started } from "./dms5-fixtures.ts";

test("A3: paid rows list every player in the event's order with the web's Paid / Not paid", () => {
  const t = event(3, { entryFee: 20 }, { paid: 1 });
  assert.deepEqual(paidRows(t), [
    { id: idOf(t, "Ann"), name: "Ann", paid: true, label: "Paid" },
    { id: idOf(t, "Bo"), name: "Bo", paid: false, label: "Not paid" },
    { id: idOf(t, "Cy"), name: "Cy", paid: false, label: "Not paid" },
  ]);
});

test("A3: the paid step is the engine's setPaid: it records the entry at the time, and keeps it after a fee change", () => {
  const t = event(2, { entryFee: 20 });
  const bo = idOf(t, "Bo");
  const paid = paidStep(bo, true)(t);
  assert.deepEqual({ ...paid, updatedAt: 0 }, { ...setPaid(t, bo, true), updatedAt: 0 });
  assert.equal(paid.players.find((p) => p.id === bo)?.paidAmount, 20);
  const raised = updateSettings(paid, { entryFee: 30 });
  assert.equal(raised.players.find((p) => p.id === bo)?.paidAmount, 20, "money already taken stays as recorded");
  assert.equal(paidStep(bo, true)(raised).players.find((p) => p.id === bo)?.paidAmount, 20, "marking paid again keeps the first amount");
  const unpaid = paidStep(bo, false)(raised);
  assert.equal(unpaid.players.find((p) => p.id === bo)?.paid, false);
  assert.equal("paidAmount" in (unpaid.players.find((p) => p.id === bo) ?? {}), false);
});

test("A3: a paid toggle saves through the open event once and is not an Undo step, as on the web", async () => {
  assert.deepEqual(PAID_OPTS, { undoable: false });
  const p = await phone(event(3, { entryFee: 20 }));
  const cy = idOf(held(p), "Cy");
  assert.deepEqual(await p.event.apply(paidStep(cy, true), PAID_OPTS), { ok: true });
  assert.equal(p.fake.saves().length, 1);
  assert.equal(serverCopy(p.fake, p.id).players.find((x) => x.id === cy)?.paid, true);
  assert.equal(serverCopy(p.fake, p.id).players.find((x) => x.id === cy)?.paidAmount, 20);
  assert.equal(p.event.canUndo(), false, "Undo takes back play, not a payment");
});

test("A3: paid toggles work on a running, a finished and a cancelled event, as the web's button", async () => {
  const running = play(started(event(4, { entryFee: 20 })), 1);
  const ann = idOf(running, "Ann");
  assert.equal(paidStep(ann, true)(running).players.find((x) => x.id === ann)?.paid, true);
  const p = await phone(running);
  assert.deepEqual(await p.event.apply(paidStep(ann, true), PAID_OPTS), { ok: true });
  const done = playDownTo(started(event(3, { entryFee: 20 }, { lives: 1 })), 1);
  assert.equal(done.status, "done");
  assert.equal(paidStep(idOf(done, "Bo"), true)(done).players.find((x) => x.name === "Bo")?.paid, true);
  const off = cancelTournament(event(2), "Hall closed", 1);
  assert.equal(paidStep(idOf(off, "Ann"), true)(off).players.find((x) => x.name === "Ann")?.paid, true);
});

test("the phone explains a locked receipt and refuses to change it without saving", async () => {
  const t = updateSettings(event(2, { entryFee: 30 }, { paid: 1, lives: 1 }), { entryFee: 40 });
  const done = play(started(t), 1);
  const p = await phone(done);
  const [ann, bo] = paidRows(done);
  assert.match(ann.lockedNote ?? "", /locked.*\$30/i);
  assert.equal(bo.lockedNote, undefined);
  assert.deepEqual(await p.event.apply(paidStep(ann.id, false), PAID_OPTS), { ok: false, message: ann.lockedNote });
  assert.equal(p.fake.saves().length, 0);
  assert.deepEqual(await p.event.apply(paidStep(bo.id, true), PAID_OPTS), { ok: true });
  assert.equal(serverCopy(p.fake, p.id).players[1].paidAmount, 40);
});

test("score Undo keeps later payments and corrections on the phone and server", async () => {
  const t = started(event(4, { entryFee: 30 }, { paid: 1 }));
  const p = await phone(t);
  await p.event.apply((x) => play(x, 1));
  await p.event.apply(paidStep(idOf(t, "Bo"), true), PAID_OPTS);
  await p.event.apply(paidStep(idOf(t, "Ann"), false), PAID_OPTS);
  assert.ok(await p.event.undo());
  for (const copy of [held(p), serverCopy(p.fake, p.id)]) {
    assert.deepEqual(copy.matches, t.matches);
    assert.equal(copy.players[0].paid, false);
    assert.equal("paidAmount" in copy.players[0], false);
    assert.equal(copy.players[1].paidAmount, 30);
  }
  assert.equal(p.event.canUndo(), false);
});

test("A3: who paid and what they paid never reach the public copy or the live view", async () => {
  const p = await phone(started(event(4, { entryFee: 20, houseFee: 5 })));
  for (const name of ["Ann", "Cy"]) await p.event.apply(paidStep(idOf(held(p), name), true), PAID_OPTS);
  const published = publishedCopy(p.fake, p.id);
  const text = JSON.stringify(published);
  assert.equal(/"paid"|paidAmount|houseFee|firstPct|seed/.test(text), false, text);
  const view = liveView(published);
  assert.ok(view && view.kind === "lives");
  assert.equal(/paid|Paid/.test(JSON.stringify(view)), false);
});

test("A3: exports (the web's results files, which DMS6 brings to the phone) carry no paid status or amounts", () => {
  let t = event(4, { entryFee: 37, houseFee: 9 }, { paid: 3 });
  t = updateSettings(t, { entryFee: 41 });
  t = play(started(t), 2);
  const files = [csvFile(gameRows(t)), csvFile(standingRows(t)), summaryText(t)].join("\n");
  assert.equal(/paid|Paid|\$|\b37\b|\b41\b|\b9\b/.test(files), false, files);
});

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
function files(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []));
  } catch {
    return [];
  }
}

test("A3: no player-facing screen reads the payouts module or a paid flag", () => {
  const player = ["app/(tabs)", "app/event", "app/live", "app/join", "app/signup", "app/me", "components/live-standings.tsx", "lib/standings.ts", "lib/public-event.ts"].flatMap(
    (path) => (path.endsWith(".tsx") || path.endsWith(".ts") ? [join(here, path)] : files(join(here, path))),
  );
  assert.ok(player.length > 5, "found the player screens");
  const found = player.filter((f) => /director\/payouts|paidAmount|\.paid\b|setPaid/.test(readFileSync(f, "utf8"))).map((f) => f.slice(here.length + 1));
  assert.deepEqual(found, []);
});
