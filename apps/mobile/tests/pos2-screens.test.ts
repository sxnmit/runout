// POS2 test-first (tests/pos2-contract.md) W and K: the venue screens are wired to the tested
// modules, and customers' names on tabs never leave the screen. These read the source,
// since screens can't render in Node; the look is the QA walk listed in the contract.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string) => readFileSync(join(here, path), "utf8");
const files = (dir: string): string[] =>
  existsSync(join(here, dir))
    ? readdirSync(join(here, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []))
    : [];
const venueFiles = () => [...files("lib/venue"), ...files("app/venue"), ...files("components/venue")];

test("W the Me tab shows Venue staff only through venueEntry, behind the build flag", () => {
  const me = read("app/(tabs)/me.tsx");
  assert.match(me, /venueEntry\(/);
  assert.match(me, /venueModeOn\(/);
  assert.match(me, /myVenues\(/);
});

test("W the venue picker lists venueListView's rows and says when there are none", () => {
  const list = read("app/venue/index.tsx");
  assert.match(list, /venueListView\(/);
  assert.match(list, /NO_VENUES/);
  assert.match(list, /\.path/);
});

test("W the floor screen polls through useFloor and shows the tested view, line and buttons", () => {
  const floor = read("app/venue/[venueId]/floor.tsx");
  for (const name of ["useFloor", "floorView(", "freshnessLine(", "canAct(", "freeTables(", "Open a tab"]) assert.ok(floor.includes(name), name);
  assert.match(floor, /aria-live|accessibilityLiveRegion/, "action notes are announced");
  const hook = read("lib/venue/use-floor.ts");
  for (const name of ["AppState", "createFloorPoller(", "createFloorActions(", "createFloorClient("]) assert.ok(hook.includes(name), name);
});

test("W the tab screen shows tabView and renames, with Close tab present and disabled", () => {
  const tab = read("app/venue/[venueId]/tab/[tabId].tsx");
  for (const name of ["tabView(", "renameTab(", "Close tab", "closeTab"]) assert.ok(tab.includes(name), name);
  assert.match(tab, /disabled/);
});

test("W the phone changes no tables and no rates (setup is on the web venue app)", () => {
  const client = read("lib/venue/client.ts");
  assert.doesNotMatch(client, /\/tables|\/rates/);
});

test("K tab and player names never reach logs, Sentry or the device's storage", () => {
  const bad: string[] = [];
  for (const file of venueFiles()) {
    const text = readFileSync(join(here, file), "utf8");
    for (const [what, re] of [
      ["console", /\bconsole\./],
      ["Sentry", /sentry/i],
      ["secure store", /expo-secure-store|device-store|deviceStore/],
      ["file system", /expo-file-system/],
      ["browser storage", /localStorage|sessionStorage|AsyncStorage/],
    ] as const) {
      if (re.test(text)) bad.push(`${file}: ${what}`);
    }
  }
  assert.deepEqual(bad, []);
});

test("W venue screens use the dark kit only: no raw colours", () => {
  const bad: string[] = [];
  for (const file of [...files("app/venue"), ...files("components/venue")]) {
    const text = readFileSync(join(here, file), "utf8");
    if (/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(|\bcolor:\s*["'`]/.test(text)) bad.push(file);
  }
  assert.ok(files("app/venue").length >= 3, "picker, floor and tab screens exist");
  assert.deepEqual(bad, []);
});
