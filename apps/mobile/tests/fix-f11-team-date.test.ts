// QA F11 (director phone QA, Dec 23): a team event's date was never checked, so 2026-02-30 and
// 2026-13-01 were saved and shown on the sign-up page. The create form and the Settings Date
// field now check it as the lives create form does: YYYY-MM-DD and a real day, or no date.
import test from "node:test";
import assert from "node:assert/strict";
import type { TeamEvent } from "@runout/domain/teams";
import { createTeam } from "../components/director/team/create-team.ts";
import { textChange } from "../components/director/team/team-view.ts";
import { createDirectorStore } from "../lib/director/store.ts";
import { directorKey, memCopyStore, memKeyStore, seeded } from "./dms1-fakes.ts";
import { held, phone, serverCopy, teamEvent } from "./dms7-fixtures.ts";

const NO_SUCH_DATE = "That date isn't on the calendar.";
const DATE_SHAPE = "Enter the date like 2026-12-23.";

test("F11: create refuses a day that isn't on the calendar, or another shape, and keeps nothing", async () => {
  const store = createDirectorStore({ copies: memCopyStore(), keys: memKeyStore() });
  for (const [date, words] of [["2026-02-30", NO_SUCH_DATE], ["2026-13-01", NO_SUCH_DATE], ["2027-02-29", NO_SUCH_DATE], ["Feb 7", DATE_SHAPE], ["2026-2-7", DATE_SHAPE]] as const) {
    assert.deepEqual(await createTeam({ store, rng: seeded(5), newKey: directorKey }, { name: "QA Team Event", date }), { ok: false, message: words }, date);
  }
  assert.deepEqual(await store.list(), []);
  const leap = await createTeam({ store, rng: seeded(6), newKey: directorKey }, { name: "Leap", date: " 2028-02-29 " });
  assert.equal(leap.ok, true);
  if (leap.ok) assert.equal((await store.load<TeamEvent>(leap.id))?.t.date, "2028-02-29");
});

test("F11: the Settings Date field refuses an impossible day with the lives form's words", () => {
  const e = teamEvent({ date: "2027-01-15" });
  assert.deepEqual(textChange(e, "date", "2026-02-30"), { kind: "error", error: NO_SUCH_DATE });
  assert.deepEqual(textChange(e, "date", "2026-13-01"), { kind: "error", error: NO_SUCH_DATE });
  assert.deepEqual(textChange(e, "date", "next Friday"), { kind: "error", error: DATE_SHAPE });
  assert.deepEqual(textChange(e, "date", " 2027-01-15 "), { kind: "none" });
  const cleared = textChange(e, "date", "");
  assert.equal(cleared.kind, "save", "no date is still allowed");
  if (cleared.kind === "save") assert.equal(cleared.step(e).date, "");
});

test("F11 on a device: a refused date saves nothing and players keep the old date", async () => {
  const p = await phone(teamEvent({ date: "2027-01-15" }));
  const before = p.fake.saves().length;
  const change = textChange(held(p), "date", "2026-02-30");
  // What the field does on leaving it: only a "save" is applied.
  if (change.kind === "save") await p.event.apply(change.step);
  assert.equal(change.kind, "error");
  assert.equal(p.fake.saves().length, before);
  assert.equal(held(p).date, "2027-01-15");
  assert.equal(serverCopy(p.fake, p.id).date, "2027-01-15");
});
