// DMS7 test-first (tests/dms7-contract.md), W and A4: the team screens are wired to the tested
// modules, change the event only through the open event's apply, work out no rule or money
// themselves, offer no results export, and every way into a team event lands on them. These read
// the source, since screens can't render in Node; how they look is the QA walk in the contract.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string) => (existsSync(join(here, path)) ? readFileSync(join(here, path), "utf8") : "");
const files = (dir: string): string[] =>
  existsSync(join(here, dir))
    ? readdirSync(join(here, dir), { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [],
      )
    : [];

const TEAM = "app/director/team/[id]";
const SHELL = `${TEAM}/_layout.tsx`;
const START = `${TEAM}/index.tsx`;
const TEAMS = `${TEAM}/teams.tsx`;
const MONEY = `${TEAM}/money.tsx`;
const SETTINGS = `${TEAM}/settings.tsx`;
const NEW = "app/director/team/new.tsx";
const LIVES_SHELL = "app/director/[id]/_layout.tsx";
const LIST = "app/director/index.tsx";
const PLAIN = ["components/director/team/team-view.ts", "components/director/team/team-manage.ts", "components/director/team/create-team.ts"];

/** Every team screen and team component the screens draw (not the plain .ts views). */
const teamScreens = () => [...files("app/director/team"), ...files("components/director/team").filter((f) => f.endsWith(".tsx"))];
/** The Settings tab with any team component it draws its parts from. */
const settingsSource = () => [read(SETTINGS), ...files("components/director/team").filter((f) => f.endsWith(".tsx")).map(read)].join("\n");

const uses = (file: string, names: string[], src = read(file)) => {
  assert.ok(src.length > 0, `${file} exists`);
  for (const name of names) assert.ok(src.includes(name), `${file} uses ${name}`);
};

test("W: the team shell opens the event once, shows the save state, Undo, the header and the web's tabs", () => {
  uses(SHELL, ["useDirectorEvent", "DirectorEventProvider", "SaveStateChip", "teamTabs(", "teamHeader(", "isTeamEvent(", "CancelledBanner", "Slot", ".undo("]);
});

test("A4: the team shell sends a lives event to the lives screens, and /director/team/<id> opens the Teams tab", () => {
  uses(SHELL, ["Redirect", "directorPath("]);
  uses(START, ["Redirect", "/teams"]);
});

test("A4: the lives shell sends a team event to the team screens instead of the 'browser for now' line", () => {
  const src = read(LIVES_SHELL);
  assert.ok(src.length > 0);
  assert.equal(/browser for now/.test(src), false, "the placeholder line is gone");
  assert.ok(src.includes("Redirect"), "a team event is redirected");
  assert.match(src, /directorPath\([^)]*"team"\)/);
});

test("A4: the events list opens each event at its own kind's path, and offers a new team event", () => {
  const src = read(LIST);
  assert.match(src, /directorPath\(\s*result\.eventId\s*,\s*result\.kind\s*\)/);
  assert.match(src, /directorPath\(\s*row\.id\s*,\s*row\.kind\s*\)/);
  assert.ok(src.includes("/director/team/new"), "a way to create a team event");
});

test("W: the Teams tab is drawn from the Teams view and saves through apply", () => {
  uses(TEAMS, ["useOpenDirectorEvent", "teamsTab(", "teamForm(", "formStep(", "blankDraft(", "draftFrom(", "slText(", "FORM_LABELS", ".apply("]);
});

test("W: the Money tab is drawn from the Money view and commits fields through prizeChange and numberChange", () => {
  uses(MONEY, ["useOpenDirectorEvent", "teamMoneyView(", "prizeLabel(", "prizeChange(", "numberChange(", "TEAM_NUMBER_FIELDS", ".apply("]);
});

test("W: the Settings tab has the fields, the links and the web's This event actions", () => {
  uses(SETTINGS, ["useOpenDirectorEvent", "TEAM_TEXT_FIELDS", "textChange(", "TEAM_NUMBER_FIELDS", "numberChange(", "LINKS", "teamLinks(", "shareTeamLink("]);
  uses(SETTINGS, [
    "teamManageMenu(",
    "teamCancelQuestion(",
    "teamCancelStep(",
    "teamReopenStep(",
    "teamRemoveQuestion(",
    "removeHere(",
    "teamDeleteQuestion(",
    "deleteEverywhere(",
  ], settingsSource());
});

test("W: create is the team create view, then opens the team screens at the path it answers", () => {
  uses(NEW, ["TEAM_CREATE", "createTeam(", "secureRandom", "newKey", ".path"]);
});

test("W: the team screens work out no rule or money themselves and keep no store, server or database of their own", () => {
  const banned: [string, RegExp][] = [
    ["addTeam(", /\baddTeam\(/],
    ["updateTeam(", /\bupdateTeam\(/],
    ["recordPayment(", /\brecordPayment\(/],
    ["setWithdrawn(", /\bsetWithdrawn\(/],
    ["removeTeam(", /\bremoveTeam\(/],
    ["updateEvent(", /\bupdateEvent\(/],
    ["validateTeam(", /\bvalidateTeam\(/],
    ["money(", /\bmoney\(/],
    ["teamSl(", /\bteamSl\(/],
    ["teamStatus(", /\bteamStatus\(/],
    ["createTeamEvent(", /\bcreateTeamEvent\(/],
    ["parseWhole(", /\bparseWhole\(/],
    ["cancelEvent(", /\bcancelEvent\(/],
    ["reopenEvent(", /\breopenEvent\(/],
    ["confirmsDelete(", /\bconfirmsDelete\(/],
    ["Number(", /\bNumber\(/],
    ["Math.", /\bMath\./],
    ["store.save", /store\.save\b/],
    ["store.update", /store\.update\b/],
    ["store.remove", /store\.remove\b/],
    [".rpc(", /\.rpc\(/],
    ["delete_event", /delete_event/],
    ["createDirectorSync", /createDirectorSync/],
    ["saveEventOnServer", /saveEventOnServer/],
    ["fetch(", /\bfetch\(/],
  ];
  const screens = teamScreens();
  assert.ok(screens.length >= 6, `team screens found: ${screens.join(", ")}`);
  for (const file of screens) {
    const src = read(file);
    for (const [name, re] of banned) assert.equal(re.test(src), false, `${file} must not use ${name}`);
  }
});

test("A5: the team screens offer no results export: the web has none for team events", () => {
  for (const file of teamScreens()) {
    const src = read(file);
    for (const name of ["exportView(", "exportFile(", "shareExport(", "loadFargoIds(", "results-export"]) {
      assert.equal(src.includes(name), false, `${file} must not use ${name}`);
    }
  }
});

test("the DMS7 logic files are plain .ts with no React Native or Expo import, so Node loads them", () => {
  for (const file of PLAIN) {
    const src = read(file);
    assert.ok(src.length > 0, `${file} exists`);
    assert.equal(/from\s+["'](react-native|expo[^"']*|react)["']/.test(src), false, `${file} imports React Native, Expo or React`);
  }
});
