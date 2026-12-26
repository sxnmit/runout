// DMS3 test-first (tests/dms3-contract.md), W: the Sign-ups tab is wired to the tested
// modules. These read the source, since screens can't render in Node; how the tab looks and
// behaves on a phone is the QA walk listed in the contract.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string) => (existsSync(join(here, path)) ? readFileSync(join(here, path), "utf8") : "");
const tab = () => read("app/director/[id]/signups.tsx");

test("the tab reads the open event and the sign-ups hook, and is no longer the DMS1 stub", () => {
  const text = tab();
  assert.doesNotMatch(text, /DMS1 tab stub/);
  for (const name of ["useOpenDirectorEvent", "useSignups"]) assert.match(text, new RegExp(`\\b${name}\\(`), name);
});

test("the tab shows the four sections and the open switch's locked words", () => {
  const text = tab();
  for (const words of ["Confirmed", "Waiting list", "Cancelled by the player", "Removed", "view.locked"]) assert.match(text, new RegExp(words), words);
});

test("the spots field checks with parseSpots and keeps typed spots for the open tap", () => {
  const text = tab() + read("components/director/signups/settings.tsx");
  assert.match(text, /parseSpots\(/);
  assert.match(text, /toggle\(/);
  assert.match(text, /setSpots\(/);
});

test("Add to event and Remove from players change the event through apply (DMS1's save queue), never a save of their own", () => {
  const text = tab() + read("components/director/signups/actions.tsx");
  assert.match(text, /addRegistrations\(/);
  assert.match(text, /removePlayer\(/);
  assert.match(text, /\bapply\(/);
  // The Edit details form's corrector.save() sends a correction to the sign-ups route, not the event.
  assert.doesNotMatch(text, /saveEventOnServer|(?<!corrector)\.save\(/);
});

test("a row shows the contact line, its place in line and Moved up; its actions open in a bottom sheet by sign-up id", () => {
  const row = read("components/director/signups/row.tsx");
  assert.match(row, /contactLine\(/);
  assert.match(row, /\.place\b/);
  assert.match(row, /Moved up/);
  const sheet = read("components/director/signups/actions.tsx");
  for (const label of ["Move up", "Remove", "Restore", "Add to event", "Remove from players"]) assert.match(sheet, new RegExp(label), label);
  assert.match(sheet, /registration\.id/);
  assert.match(sheet, /accessibilityRole=["']button["']/);
});

test("the hook polls every SIGNUPS_POLL_MS in the foreground only and builds each view on the one on screen", () => {
  const hook = read("lib/director/use-signups.ts");
  for (const name of ["AppState", "SIGNUPS_POLL_MS", "createPoller(", "createSignupsController(", "createSignupServer(", "apiBaseFromEnv(", "signupsView("]) {
    assert.ok(hook.includes(name), name);
  }
  assert.match(hook, /useRef/, "the view on screen is kept to build the next one on");
  assert.doesNotMatch(hook, /DMS3: useSignups is not built yet/);
});
