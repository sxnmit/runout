// DMS5 fix (PR 354 review): a good amount saves once on a device. The Payouts tab's setting field
// commits on Return and on blur, and a single-line TextInput blurs on Return, so both handlers run
// in the same tick with the same render's draft and event copy. These tests drive the screen's own
// commit callback that way, on DMS1's real store, sync and controller, and read the screen source
// so it keeps going through draft-commit.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Tournament } from "@runout/domain/engine";
import { createDraftCommit } from "../components/director/payouts/draft-commit.ts";
import { settingChange, type SettingField } from "../components/director/payouts/payouts-view.ts";
import { event, held, phone, serverCopy } from "./dms5-fixtures.ts";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const PAYOUTS = "app/director/[id]/payouts.tsx";

type Phone = Awaited<ReturnType<typeof phone>>;

/** The SettingInput's save callback, as the screen builds it in one render (t is that render's copy). */
function screenSave(p: Phone, t: Tournament, field: SettingField, errors: string[]) {
  return async (text: string) => {
    const change = settingChange(t, field, text);
    if (change.kind === "error") {
      errors.push(change.error);
      return false;
    }
    return change.kind === "none" || (await p.event.apply(change.step)).ok;
  };
}

test("A2 on a device: Return then blur on one typed amount makes one save and one Undo step", async () => {
  const p = await phone(event(3, { entryFee: 20, houseFee: 5, firstPct: 70 }));
  const draft = createDraftCommit();
  const t = held(p);
  const undoBefore = p.event.current()?.undo.length ?? 0;
  draft.typed("$7");
  const save = screenSave(p, t, "houseFee", []);
  // onSubmitEditing and onBlur in the same tick, both with this render's closure.
  const [ret, blur] = await Promise.all([draft.commit(save), draft.commit(save)]);
  assert.deepEqual([ret, blur], ["saved", "none"]);
  assert.equal(p.fake.saves().length, 1);
  assert.equal(serverCopy(p.fake, p.id).houseFee, 7);
  assert.equal((p.event.current()?.undo.length ?? 0) - undoBefore, 1, "one edit, one Undo step");
  // A blur after the save finished, still on the old render, saves nothing more.
  assert.equal(await draft.commit(save), "none");
  assert.equal(p.fake.saves().length, 1);
});

test("A2 on a device: a refused amount on Return and blur saves nothing and keeps the text", async () => {
  const p = await phone(event(3, { entryFee: 20, houseFee: 5, firstPct: 70 }));
  const draft = createDraftCommit();
  const errors: string[] = [];
  draft.typed("12.5");
  const save = screenSave(p, held(p), "entryFee", errors);
  const outcomes = await Promise.all([draft.commit(save), draft.commit(save)]);
  assert.deepEqual(outcomes, ["kept", "none"]);
  assert.equal(errors.length, 1);
  assert.equal(p.fake.saves().length, 0);
  assert.equal(draft.text(), "12.5", "the typed text stays in the field");
});

test("draft-commit: a failed save puts the text back, but not over newer typing", async () => {
  const draft = createDraftCommit();
  draft.typed("30");
  assert.equal(await draft.commit(async () => false), "kept");
  assert.equal(draft.text(), "30");

  let release: (ok: boolean) => void = () => {};
  const pending = draft.commit(() => new Promise<boolean>((r) => (release = r)));
  assert.equal(draft.text(), null, "taken before the save runs");
  draft.typed("35");
  release(false);
  assert.equal(await pending, "kept");
  assert.equal(draft.text(), "35");

  draft.typed("40");
  await assert.rejects(draft.commit(async () => Promise.reject(new Error("offline"))));
  assert.equal(draft.text(), "40", "a throwing save keeps the text too");
  assert.equal(await createDraftCommit().commit(async () => true), "none", "nothing typed, nothing saved");
});

test("the Payouts tab's setting field commits through draft-commit, so Return and blur save once", () => {
  const path = join(here, PAYOUTS);
  assert.ok(existsSync(path));
  const src = readFileSync(path, "utf8");
  assert.ok(src.includes("createDraftCommit"), `${PAYOUTS} uses createDraftCommit`);
  assert.ok(src.includes("pending.commit("), `${PAYOUTS} commits through the draft-commit`);
  assert.ok(src.includes("pending.typed("), `${PAYOUTS} tells the draft-commit what was typed`);
  assert.equal(/if \(draft == null\) return;/.test(src), false, "no commit straight from the render's draft");
});
