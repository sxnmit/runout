// DMS8 test-first (tests/dms8-contract.md), W: the screens are wired to the tested modules and
// change the event only through DMS1's apply. These read the source, since screens can't render
// in Node; how they look and behave on a phone is the QA walk listed in the contract.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string) => (existsSync(join(here, path)) ? readFileSync(join(here, path), "utf8") : "");
const uses = (text: string, names: string[], where: string) => {
  for (const name of names) assert.ok(text.includes(name), `${where}: ${name}`);
};
const SIGNUPS = "app/director/[id]/signups.tsx";
const CHECK_IN = "components/director/signups/check-in.tsx";

test("A1: the Sign-ups tab has the Check in button and opens check-in in place, from the button or ?view=check-in", () => {
  const tab = read(SIGNUPS);
  uses(tab, ["checkInEntry(", "CheckIn", "useLocalSearchParams", "check-in"], SIGNUPS);
});

test("A1: the check-in view uses the tested rules, a tap guard, and apply; Paid is not undoable", () => {
  const v = read(CHECK_IN);
  uses(v, ["checkInView(", "createTapGuard(", "checkInStep(", "paidStep(", "apply(", "undoable: false", "CHECK_IN.search", "accessibilityState"], CHECK_IN);
  assert.doesNotMatch(v, /\.store\.save\(|saveEventOnServer/);
  assert.match(v, /accessibilityRole=["']button["']/);
});

test("A1: Add a walk-in opens the Players tab", () => {
  const v = read(CHECK_IN) + read(SIGNUPS);
  assert.match(v, /\/players/);
  assert.match(v, /walkInLabel/);
});

test("A3: the Round tab's Start reads the list once (with its time limit) and asks with startPrompt", () => {
  const round = read("app/director/[id]/round.tsx");
  uses(round, ["startPrompt(", "listForStart(", "readRegistrations(", "createSignupServer(", "checkInPath(", "CHECKING"], "round.tsx");
});

test("B1: the team shell polls team sign-ups once for all tabs and counts the requests in the tab bar", () => {
  const shell = read("app/director/team/[id]/_layout.tsx");
  uses(shell, ["useTeamSignups(", "askingCount(", "teamTabs(", "TeamSignupsProvider"], "team _layout.tsx");
  const hook = read("lib/director/use-team-signups.ts");
  uses(hook, ["createTeamSignupsController(", "createTeamSignupServer(", "configFromEnv(", "createPoller(", "TEAM_SIGNUPS_POLL_MS", "AppState"], "use-team-signups.ts");
  assert.match(hook, /useSyncExternalStore|useState/);
});

test("B1: the team Sign-ups tab shows the tested view and asks before a decline", () => {
  const tab = read("app/director/team/[id]/signups.tsx") + read("components/director/team/request-card.tsx");
  uses(tab, ["teamSignupsView(", "useOpenTeamSignups(", "declineQuestion(", ".add(", ".decline(", ".restore(", ".toggle(", "TEAM_SIGNUP_WORDS.yesDecline", "TEAM_SIGNUP_WORDS.keep", "shareTeamLink("], "team signups");
  assert.match(tab, /\bapply\(|event\.apply/);
  assert.doesNotMatch(tab, /\.store\.save\(|saveEventOnServer/);
});

test("B1: sharing the sign-up page from Settings says when sign-ups are closed", () => {
  const settings = read("app/director/team/[id]/settings.tsx");
  uses(settings, ["afterShareNote(", "useOpenTeamSignups("], "team settings.tsx");
});

test("C1: a team event's link opens the team page with its form, not 'open it in a browser'", () => {
  const view = read("components/live/event-view.tsx");
  assert.doesNotMatch(view, /This is a team event\. Open it in a browser for now\./);
  uses(view, ["TeamPage"], "event-view.tsx");
  const page = read("components/live/team-page.tsx");
  uses(page, ["joinBanner(", "waitingForHost(", "useTeamSignupInfo(", "sentBanner(", "TeamJoinForm"], "team-page.tsx");
  const form = read("components/live/team-join-form.tsx");
  uses(form, ["createTeamJoin(", "joinForm(", "blankJoin(", "slDigit(", "JOIN.contactNote", "createTeamSignupServer(", "configFromEnv("], "team-join-form.tsx");
  assert.match(form, /keyboardType=["']phone-pad["']/);
  const hook = read("lib/use-team-signup-info.ts");
  uses(hook, ["TEAM_INFO_POLL_MS", "createTeamSignupServer(", "configFromEnv(", "AppState"], "use-team-signup-info.ts");
});

test("C1: the event screen's model reads the team page with readTeamPage", () => {
  uses(read("components/live/model.ts"), ["readTeamPage("], "model.ts");
});
