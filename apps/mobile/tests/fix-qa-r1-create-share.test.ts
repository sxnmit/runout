// Director QA round 1, minor findings on New event and Share: F5 every field reason on New
// event ends with a full stop, F8 the copied note shows in the card that was tapped and the
// director link's warning shows once while it asks. The panel can't render in Node, so the
// tsx checks read the source.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { asSentence, readCreateForm, createDefaults } from "../components/director/create/create-event.ts";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string) => readFileSync(join(here, path), "utf8");

test("F5: New event shows every field's reason as a sentence", () => {
  const read1 = readCreateForm({ ...createDefaults(new Date(2026, 11, 23)), entryFee: "-5", firstPct: "101", tables: "0", date: "2026-02-30" });
  assert.equal(read1.ok, false);
  if (read1.ok) return;
  for (const reason of Object.values(read1.errors)) assert.match(asSentence(reason ?? ""), /\.$/, reason);
  assert.equal(asSentence("No more than 100"), "No more than 100.");
  assert.equal(asSentence("That date isn't on the calendar."), "That date isn't on the calendar.");
  assert.ok(read("components/director/create/create-form.tsx").includes("{asSentence(error)}"));
});

test("F8: the share note shows in the card of the link it is about, not at the bottom", () => {
  const panel = read("components/director/share/share-panel.tsx");
  assert.ok(panel.includes("note?.name === item.name"));
  assert.ok(panel.includes("setNote({ name, text:"));
  // The director link's card hides its own warning while the question repeats it.
  assert.ok(panel.includes('item.name === "director" && askDirector ? null : <CardDescription>{item.hint}</CardDescription>'));
});
