// DMS1 test-first (tests/dms1-contract.md): the director screens are wired to the tested
// modules. These read the source, since screens can't render in Node; how they look and
// behave on a phone is the browser QA walk listed in the contract.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DIRECTOR_TABS } from "../lib/director/tabs.ts";
import { REV_POLL_MS } from "../lib/director/sync.ts";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string) => readFileSync(join(here, path), "utf8");

test("the event shell has four tabs in order, one route file each", () => {
  assert.deepEqual(
    DIRECTOR_TABS.map((t) => [t.name, t.label]),
    [
      ["players", "Players"],
      ["signups", "Sign-ups"],
      ["round", "Round"],
      ["payouts", "Payouts"],
    ],
  );
  for (const t of DIRECTOR_TABS) assert.ok(existsSync(join(here, "app", "director", "[id]", `${t.name}.tsx`)), t.name);
  const layout = read("app/director/[id]/_layout.tsx");
  assert.match(layout, /DIRECTOR_TABS/);
  assert.match(layout, /SaveStateChip/);
  assert.match(layout, /useDirectorEvent/);
});

test("the Me tab has a Run an event row that opens the director area", () => {
  const me = read("app/(tabs)/me.tsx");
  assert.match(me, /Run an event/);
  assert.match(me, /["'`]\/director["'`]/);
});

test("the chip shows saveStateLabel's word and the state's message", () => {
  const chip = read("components/director/save-state.tsx");
  assert.match(chip, /saveStateLabel\(/);
  assert.match(chip, /state\.message/);
});

test("the events list reads this phone's events, opens a pasted link and removes from this device", () => {
  const list = read("app/director/index.tsx");
  for (const name of ["openDirectorLink", "removeFromDevice", "EventRow", "directorPath", "Open a director link"]) assert.match(list, new RegExp(name), name);
  assert.match(read("components/director/event-row.tsx"), /saveStateLabel\(|SaveStateChip/);
});

test("an open director screen polls every REV_POLL_MS in the foreground only, and sends unsent events when the app comes back", () => {
  assert.equal(REV_POLL_MS, 5000);
  const hook = read("lib/director/use-director-event.ts");
  assert.match(hook, /AppState/);
  assert.match(hook, /flushAll\(/);
  assert.match(hook, /createEventController\(/);
  assert.match(hook, /REV_POLL_MS/);
});
