// UI QA on PR 363 (DMS8), M1: a new team event's Sign-ups tab said "That is not the director key
// for this event." because the team requests were read before the event's first save reached the
// server, and a wrong key stops the reads for good. The shell now reads team requests only once the
// copy has a server revision (teamSignupsKey), and the tab says "Saving the event..." meanwhile.
// Also minors 6, 7 and 8 of the same QA pass. Screens can't render in Node, so the wiring is
// checked from the source, as in dms8-screens.test.ts.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { TeamEvent } from "@runout/domain/teams";
import { createTeam } from "../components/director/team/create-team.ts";
import { SHARE_FAILED } from "../components/director/export/export-view.ts";
import { LINK_COPIED, shareTone } from "../components/director/team/team-view.ts";
import { createDirectorStore } from "../lib/director/store.ts";
import { createDirectorSync } from "../lib/director/sync.ts";
import { createEventController } from "../lib/director/event-core.ts";
import { TEAM_SIGNUP_WORDS, createTeamSignupsController, teamSignupsKey, teamSignupsView, teamSignupsWaitLine } from "../lib/director/team-signups.ts";
import { createTeamSignupServer } from "../lib/team-signup-server.ts";
import { WRONG_KEY, directorKey, fakeServer, memCopyStore, memKeyStore, saveIds, seeded } from "./dms1-fakes.ts";
import { publishedCopy } from "./dms7-fixtures.ts";
import { CONFIG, captain, fakeTeamDb } from "./dms8-fakes.ts";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string) => readFileSync(join(here, path), "utf8");

/** A team event just made on this phone (rev 0, unsent), the director's save path, and the team database. */
async function made() {
  const fake = fakeServer();
  const store = createDirectorStore({ copies: memCopyStore(), keys: memKeyStore() });
  const key = directorKey();
  const created = await createTeam({ store, rng: seeded(41), newKey: () => key }, { name: "Boxing Day Teams", date: "2026-12-26" });
  assert.equal(created.ok, true);
  if (!created.ok) throw new Error("not made");
  const sync = createDirectorSync({ store, server: fake.server, newSaveId: saveIds() });
  const event = createEventController<TeamEvent>({ id: created.id, store, sync, newSaveId: saveIds() });
  const db = fakeTeamDb();
  const server = createTeamSignupServer({ config: CONFIG, request: db.request });
  return { id: created.id, key, fake, store, sync, event, db, server };
}

test("M1: before the first save there is no key to read team requests with, so nothing says 'wrong key'", async () => {
  const m = await made();
  const copy = await m.store.load<TeamEvent>(m.id);
  assert.ok(copy);
  assert.equal(copy.rev, 0);
  assert.equal(teamSignupsKey(copy), null, "a copy the server has never stored reads no team requests");
  assert.equal(teamSignupsKey({ key: m.key }), null, "no rev at all is never saved too");
  assert.equal(m.db.calls.length, 0);
});

test("M1: once the first save lands the key reads the list, and the tab shows it with no reload", async () => {
  const m = await made();
  await m.event.open();
  assert.equal(m.sync.state(m.id).status, "saved");
  const copy = await m.store.load<TeamEvent>(m.id);
  assert.ok(copy && (copy.rev ?? 0) > 0);
  // The save route publishes the board and makes the key row; the database now knows the event.
  m.db.seed(m.id, m.key, () => publishedCopy(m.fake, m.id), { open: true });
  m.db.ask(m.id, captain("Cue Crew", [["Gus", 4], ["Hal", 4], ["Ivy", 4]]));
  const key = teamSignupsKey(copy);
  assert.equal(key, m.key);
  const tab = createTeamSignupsController({ id: m.id, key: key!, server: m.server });
  assert.equal(await tab.refresh(), "shown");
  assert.equal(tab.state().notDirector, false);
  assert.equal(tab.state().problem, null);
  assert.equal(tab.state().admin?.requests.length, 1);
});

test("M1: an event made offline keeps waiting calmly, then reads once it saves", async () => {
  const m = await made();
  m.fake.state.mode = "down";
  await m.event.open();
  assert.equal(m.sync.state(m.id).status, "offline");
  assert.equal(teamSignupsKey((await m.store.load<TeamEvent>(m.id))!), null);
  assert.equal(teamSignupsWaitLine(m.sync.state(m.id)).includes(WRONG_KEY), false);
  m.fake.state.mode = "up";
  await m.sync.flushAll();
  assert.equal(teamSignupsKey((await m.store.load<TeamEvent>(m.id))!), m.key);
});

test("M1: the waiting words are calm, never the wrong-key words", () => {
  assert.equal(TEAM_SIGNUP_WORDS.saving, "Saving the event...");
  for (const status of ["saving", "saved", "offline"] as const) {
    const line = teamSignupsWaitLine({ status, message: null });
    assert.ok(line.startsWith(TEAM_SIGNUP_WORDS.saving), `${status}: ${line}`);
  }
  for (const status of ["refused", "deleted", "stale"] as const) {
    const line = teamSignupsWaitLine({ status, message: "x" });
    assert.ok(line.length > 0);
    assert.equal(line.includes(WRONG_KEY), false);
  }
});

test("M1: the team shell reads requests with teamSignupsKey, and the tab waits on 'ready' with the waiting line", () => {
  const layout = read("app/director/team/[id]/_layout.tsx");
  assert.ok(layout.includes("teamSignupsKey(event.saved)"), "_layout.tsx keys the requests on the server revision");
  assert.equal(/event\.saved\.key\s*:\s*null/.test(layout), false, "_layout.tsx no longer reads with a key the server may not know yet");
  const hook = read("lib/director/use-team-signups.ts");
  assert.ok(hook.includes("ready:"), "useTeamSignups says whether it is reading yet");
  const tab = read("app/director/team/[id]/signups.tsx");
  assert.ok(tab.includes("signups.ready"), "signups.tsx waits on ready");
  assert.ok(tab.includes("teamSignupsWaitLine(event.save)"), "signups.tsx shows the waiting line");
});

// Minor 6: "No team has asked yet." after two teams asked and were decided.
test("minor 6: with every request decided the empty line says none is waiting, not none asked", () => {
  const e = { slCap: 16, cancelled: null } as unknown as TeamEvent;
  const r = (id: string, status: "added" | "declined") => ({
    id,
    status,
    teamName: id,
    captainName: "C",
    phone: "",
    email: "",
    waitlist: false,
    players: [{ name: "A", sl: 4 }],
  });
  const decided = teamSignupsView(e, { open: true, requests: [r("a", "added"), r("b", "declined")] } as never);
  assert.equal(decided.empty, TEAM_SIGNUP_WORDS.noneWaiting);
  assert.equal(TEAM_SIGNUP_WORDS.noneWaiting, "No team is waiting.");
  const none = teamSignupsView(e, { open: true, requests: [] } as never);
  assert.equal(none.empty, TEAM_SIGNUP_WORDS.none);
});

// Minor 7: the lives Sign-ups tab says "Tap to close"; the team one now does too.
test("minor 7: the open team sign-ups button says how to close them, like the lives tab", () => {
  assert.equal(TEAM_SIGNUP_WORDS.open, "Sign-ups are open. Tap to close");
  assert.ok(read("components/director/signups/settings.tsx").includes(TEAM_SIGNUP_WORDS.open));
});

// Minor 8: "Link copied." was in the caution colour.
test("minor 8: a copied link reads as done, a failed share as a warning", () => {
  assert.equal(shareTone(LINK_COPIED), "ok");
  assert.equal(shareTone(SHARE_FAILED), "warn");
  for (const path of ["app/director/team/[id]/signups.tsx", "app/director/team/[id]/settings.tsx"]) {
    assert.ok(read(path).includes("shareTone("), `${path} colours the share note by shareTone`);
  }
});
