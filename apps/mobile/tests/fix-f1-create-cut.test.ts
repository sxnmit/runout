// QA F1 (director phone QA, Dec 23), New event side: with entry 30 and cut 50 the form made the
// event, and its Payouts tab then showed $0 for 1st and 2nd. The New event form now refuses a cut
// above the entry on the cut field, in the Payouts tab's words (cutProblem in @runout/domain/money),
// and keeps nothing on the phone. A free event (entry $0) is still allowed with any cut, as on Payouts.
import test from "node:test";
import assert from "node:assert/strict";
import { cutProblem } from "@runout/domain/money";
import { newKey, secureRandom } from "@runout/domain/random";
import { createDefaults, createEvent, readCreateForm, type CreateFields } from "../components/director/create/create-event.ts";
import { createDirectorStore } from "../lib/director/store.ts";
import { createDirectorSync } from "../lib/director/sync.ts";
import { fakeServer, memCopyStore, memKeyStore, saveIds } from "./dms1-fakes.ts";

const NOW = new Date(2026, 11, 23, 20, 30);
const form = (over: Partial<CreateFields> = {}): CreateFields => ({ ...createDefaults(NOW), ...over });

test("F1: New event refuses a cut above the entry, on the cut field, in the Payouts tab's words", () => {
  const read = readCreateForm(form({ entryFee: "30", houseFee: "50" }));
  assert.equal(read.ok, false);
  if (read.ok) return;
  assert.deepEqual(read.errors, { houseFee: "Your cut can't be more than the entry fee ($30)" });
  assert.equal(read.first, "houseFee");
  assert.equal(read.errors.houseFee, cutProblem("houseFee", 30, 50), "the same helper as Payouts");

  // A $3 entry with the starting $5 cut is the same problem.
  const small = readCreateForm(form({ entryFee: "3" }));
  assert.equal(!small.ok && small.errors.houseFee, "Your cut can't be more than the entry fee ($3)");
  const grouped = readCreateForm(form({ entryFee: "1,500", houseFee: "2000" }));
  assert.equal(!grouped.ok && grouped.errors.houseFee, "Your cut can't be more than the entry fee ($1,500)");
});

test("F1: a cut up to the whole entry, and a free event with any cut, are still made", () => {
  for (const [entryFee, houseFee] of [["30", "30"], ["30", "0"], ["$20", "5"], ["0", "5"], ["0", "50"]]) {
    const read = readCreateForm(form({ entryFee, houseFee }));
    assert.equal(read.ok, true, `entry ${entryFee} cut ${houseFee}`);
  }
  // A bad amount keeps its own reason; the cut check only runs on two good amounts.
  const typo = readCreateForm(form({ entryFee: "12.50", houseFee: "50" }));
  assert.deepEqual(!typo.ok && typo.errors, { entryFee: "Whole dollars only, like 20" });
});

test("F1 on a device: the refused form keeps nothing and sends nothing", async () => {
  const fake = fakeServer();
  const copies = memCopyStore();
  const keys = memKeyStore();
  const store = createDirectorStore({ copies, keys });
  const newSaveId = saveIds();
  const sync = createDirectorSync({ store, server: fake.server, newSaveId });
  const result = await createEvent({ store, sync, rng: secureRandom, newKey, newSaveId }, form({ entryFee: "30", houseFee: "50" }));
  assert.equal(result.ok, false);
  assert.equal(!result.ok && result.errors.houseFee, "Your cut can't be more than the entry fee ($30)");
  await sync.flushAll();
  assert.equal(fake.saves().length, 0, "the server saw no save");
  assert.equal(copies.map.size, 0, "no copy on the phone");
  assert.equal(keys.map.size, 0, "no key on the phone");
});
