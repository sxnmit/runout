// Every screen pushed on the root stack has a way back (UI QA F1, PR 329): the root stack
// draws components/stack-header.tsx on every screen but the tabs, the control goes Back or,
// with nothing underneath, Home, and its tap target is the kit's 44 px.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { backTarget, HOME_PATH, screenTopPadding, TABS_ROUTE } from "../lib/back.ts";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (file: string) => readFileSync(join(here, file), "utf8");

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []));
}

test("Back goes to the screen underneath; with nothing underneath it goes Home", () => {
  assert.deepEqual(backTarget(true), { kind: "back", label: "Back" });
  assert.deepEqual(backTarget(false), { kind: "home", label: "Home", href: "/" });
  assert.equal(HOME_PATH, "/");
});

test("a screen under the header adds only its 16 px edge; a tab clears the status bar itself", () => {
  assert.equal(screenTopPadding(true, 47), 16);
  assert.equal(screenTopPadding(false, 47), 63);
  assert.equal(screenTopPadding(false, 0), 16);
});

test("the root stack draws the shared header, and only the tabs turn it off", () => {
  const layout = read("app/_layout.tsx");
  assert.match(layout, /screenOptions=\{\{\s*header: \(props\) => <StackHeader \{\.\.\.props\} \/>/);
  assert.match(layout, /<Stack\.Screen name=\{TABS_ROUTE\} options=\{\{ headerShown: false \}\} \/>/);
  assert.ok(existsSync(join(here, "app", TABS_ROUTE, "_layout.tsx")), "the tabs group is app/(tabs)");
  // No screen opts out of the header on its own, so none can become a dead end again.
  const optOuts = files(join(here, "app"))
    .filter((f) => /headerShown:\s*false/.test(readFileSync(f, "utf8")))
    .map((f) => f.slice(here.length + 1));
  assert.deepEqual(optOuts, ["app/_layout.tsx"]);
  assert.equal(layout.match(/headerShown:\s*false/g)?.length, 1);
});

test("the Back control is the kit's ghost Button at 44 px, and screens read whether a header shows", () => {
  const header = read("components/stack-header.tsx");
  assert.match(header, /<Button\s+variant="ghost"\s+size="sm"/);
  assert.match(header, /navigation\.goBack\(\)/);
  assert.match(header, /router\.replace\(target\.href\)/);
  assert.match(header, /paddingTop: insets\.top/);
  // size sm is min-h-11 (44 px) in the kit's Button.
  assert.match(read("components/ui/button.tsx"), /sm: "min-h-11 /);
  const screen = read("components/screen.tsx");
  assert.match(screen, /use\(HeaderShownContext\)/);
  assert.match(screen, /screenTopPadding\(headerShown, insets\.top\)/);
});

test("a screen on the stack never pads for the status bar itself: the shared header does (PL5 x PH7)", () => {
  // A stack screen that clears insets.top on its own sits a status bar lower than the rest under
  // the header. Screens that can't use components/screen.tsx (a pull-to-refresh list) use
  // screenTopPadding with the header context, like it does.
  const stackScreens = files(join(here, "app")).filter((f) => !f.includes(join("app", TABS_ROUTE)) && !f.endsWith("_layout.tsx"));
  const ownPadding = stackScreens
    .filter((f) => /insets\.top/.test(readFileSync(f, "utf8")))
    .filter((f) => !/screenTopPadding\(headerShown, insets\.top\)/.test(readFileSync(f, "utf8")) || !/use\(HeaderShownContext\)/.test(readFileSync(f, "utf8")))
    .map((f) => f.slice(here.length + 1));
  assert.deepEqual(ownPadding, []);
});
