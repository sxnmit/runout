// QA F11 follow-up (Reviewer, PR 356): the date check runs only when a date is saved. A team event
// saved with "2026-02-30" before the check still opens on the phone and shows its date as stored,
// with a note under the Settings Date field, so the director can fix it there.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { savedTextProblem, textChange } from "../components/director/team/team-view.ts";
import { held, phone, serverCopy, teamEvent } from "./dms7-fixtures.ts";

const here = dirname(fileURLToPath(import.meta.url));
const read = (path: string) => readFileSync(join(here, "..", path), "utf8");
const NOTE = "That date isn't on the calendar. Fix the date to save changes to this event.";

test("F11: an old impossible or odd date gets a note under the Date field; good dates and other fields get none", () => {
  assert.equal(savedTextProblem(teamEvent({ date: "2026-02-30" }), "date"), NOTE);
  assert.equal(savedTextProblem(teamEvent({ date: "Jan 8" }), "date"), "Enter the date like 2026-12-23. Fix the date to save changes to this event.");
  for (const date of ["", "2027-01-15", "2028-02-29"]) assert.equal(savedTextProblem(teamEvent({ date }), "date"), null, date);
  assert.equal(savedTextProblem(teamEvent({ date: "2026-02-30" }), "venue"), null);
});

test("F11 on a device: an old team event with a bad date opens as stored, and fixing the date saves it", async () => {
  const p = await phone(teamEvent({ date: "2026-02-30" }));
  assert.equal(held(p).date, "2026-02-30", "opens, the date as stored");
  assert.equal(savedTextProblem(held(p), "date"), NOTE);
  // Leaving the field with the same text changes nothing; a real day saves.
  assert.deepEqual(textChange(held(p), "date", "2026-02-30"), { kind: "none" });
  const fix = textChange(held(p), "date", "2026-02-28");
  assert.equal(fix.kind, "save");
  if (fix.kind === "save") await p.event.apply(fix.step);
  await p.sync.flushAll();
  assert.equal(held(p).date, "2026-02-28");
  assert.equal(serverCopy(p.fake, p.id).date, "2026-02-28");
  assert.equal(savedTextProblem(held(p), "date"), null, "the note goes once the date is fixed");
});

test("F11: the Settings screen shows the note under each text field, and the field shows it only when nothing typed has a reason", () => {
  const settings = read("app/director/team/[id]/settings.tsx");
  assert.match(settings, /savedProblem=\{savedTextProblem\(e, field\)\}/);
  const field = read("components/director/team/team-fields.tsx");
  assert.match(field, /error \? \([\s\S]*?\) : savedProblem && draft === null \?/);
});
