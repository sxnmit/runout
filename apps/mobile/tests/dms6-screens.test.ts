// DMS6 test-first (tests/dms6-contract.md), W: the manage screen, the cancelled banner and the
// export section are wired to the tested modules and change the event only through the open
// event's apply; the delete goes only through lib/director/delete.ts. These read the source,
// since screens can't render in Node; how they look is the QA walk in the contract.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string) => (existsSync(join(here, path)) ? readFileSync(join(here, path), "utf8") : "");
const MANAGE = "app/director/[id]/manage.tsx";
const BANNER = "components/director/manage/cancelled-banner.tsx";
const LEFT_RUNNING = "components/director/finish/left-running-banner.tsx";
const SHELL = "app/director/[id]/_layout.tsx";
const DEVICE = "lib/director/device.ts";
const PLAIN = ["components/director/manage/manage-view.ts", "components/director/export/export-view.ts", "lib/director/delete.ts"];

const uses = (file: string, names: string[]) => {
  const src = read(file);
  assert.ok(src.length > 0, `${file} exists`);
  for (const name of names) assert.ok(src.includes(name), `${file} uses ${name}`);
};

test("the manage screen reads the open event and uses the manage view for every question", () => {
  uses(MANAGE, [
    "useOpenDirectorEvent",
    "useLocalSearchParams",
    "manageMenu(",
    "startQuestion(",
    "cancelQuestion(",
    "cancelStep(",
    "reopenStep(",
    "endPreview(",
    "endQuestion(",
    "endStep(",
    "removeQuestion(",
    "removeHere(",
    "deleteQuestion(",
    "deleteEverywhere(",
    "MENU_LABEL",
    ".apply(",
  ]);
});

test("the manage screen shows the results export from the export view", () => {
  uses(MANAGE, ["exportView(", "loadFargoIds(", "exportFile(", "shareExport("]);
});

test("the manage screen works out no rule itself and has no store, server or database of its own", () => {
  const src = read(MANAGE);
  assert.ok(src.length > 0);
  for (const banned of [
    "cancelTournament(",
    "cancelEvent(",
    "reopenEvent(",
    "endEarly(",
    "confirmsDelete(",
    "splitPrize(",
    "payouts(",
    "csvFile(",
    "gameRows(",
    "standingRows(",
    "delete_event",
    ".rpc(",
    "store.save",
    "store.update",
    "store.remove",
    "createDirectorSync",
    "createDirectorServer",
    "saveEventOnServer",
    "fetch(",
  ]) {
    assert.equal(src.includes(banned), false, `${MANAGE} must not use ${banned}`);
  }
});

test("the shell shows the cancelled banner above every tab and links to the manage screen", () => {
  uses(SHELL, ["CancelledBanner", "/manage"]);
  uses(BANNER, ["useOpenDirectorEvent", "cancelledBanner(", "reopenStep(", ".apply("]);
  for (const banned of ["reopenEvent(", "store.save"]) assert.equal(read(BANNER).includes(banned), false, `${BANNER} must not use ${banned}`);
});

test("the left-running banner now shows all three buttons: End early opens the manage screen", () => {
  const src = read(LEFT_RUNNING);
  assert.ok(src.length > 0);
  assert.equal(/bannerActions\([^)]*\)\s*\.filter\(/.test(src), false, "no button is held back any more");
  assert.equal(src.includes("SHOWN"), false);
});

test("the delete is wired once, in device.ts, from the app's database client; the screen gets it from there", () => {
  uses(DEVICE, ["DeleteRpc", "authClient"]);
  const del = read("lib/director/delete.ts");
  for (const banned of ["fetch(", "/rest/v1", "http:", "https:", "createClient", "@supabase/"]) assert.equal(del.includes(banned), false, `delete.ts must not use ${banned}`);
});

function files(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []));
}

test("the share sheet is one file under components/director/export that implements FileSharer", () => {
  const sharers = files(join(here, "components", "director", "export")).filter((f) => !f.endsWith("export-view.ts") && /FileSharer/.test(readFileSync(f, "utf8")));
  assert.equal(sharers.length, 1, "one FileSharer for the app");
});

test("guard: the DMS6 logic files are plain .ts with no React Native or Expo import, so Node runs them", () => {
  for (const file of PLAIN) {
    const src = read(file);
    assert.ok(src.length > 0, file);
    assert.equal(/from "(react|react-native|expo-[\w-]+|expo)"/.test(src), false, `${file} imports React Native or Expo`);
  }
});

test("guard: the export view never reads a phone, an email or a paid flag", () => {
  const src = read("components/director/export/export-view.ts");
  for (const banned of [".phone", ".email", ".paid", "paidAmount", "entryFee", "houseFee", ".seed"]) assert.equal(src.includes(banned), false, `export-view.ts reads ${banned}`);
});
