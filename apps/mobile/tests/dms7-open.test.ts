// DMS7 test-first (tests/dms7-contract.md), A4: a team director link opens the team screens, not
// the lives screens. DMS1's openDirectorLink already keeps the event and answers its kind (the
// stored copy's, not the link's path); DMS7 makes directorPath send a team event to
// /director/team/<id>, and every way in (the paste field, the list, the lives shell) goes there.
import test from "node:test";
import assert from "node:assert/strict";
import { LINK_HOST } from "../lib/links.ts";
import { directorPath, openDirectorLink } from "../lib/director/events-here.ts";
import { createDirectorStore } from "../lib/director/store.ts";
import { isTeamEvent } from "../components/director/team/team-view.ts";
import { directorKey, fakeServer, lives, memCopyStore, memKeyStore } from "./dms1-fakes.ts";
import { teamEvent } from "./dms7-fixtures.ts";

test("A4: directorPath sends a team event to the team screens and a lives event where it went before", () => {
  assert.equal(directorPath("abc12345", "team"), "/director/team/abc12345");
  assert.equal(directorPath("abc12345", "lives"), "/director/abc12345");
  assert.equal(directorPath("abc12345"), "/director/abc12345", "DMS1's one-argument call is unchanged");
  assert.equal(directorPath("a/b", "team"), "/director/team/a%2Fb", "the id is encoded, as DMS1's");
});

test("A4: opening a /team/ director link keeps a team event, answers kind team, and its path is the team screens", async () => {
  const fake = fakeServer();
  const store = createDirectorStore({ copies: memCopyStore(), keys: memKeyStore() });
  const e = teamEvent();
  const key = directorKey();
  fake.seed(e, key, 3);
  const opened = await openDirectorLink({ store, server: fake.server }, `https://${LINK_HOST}/team/${e.id}#k=${key}`);
  assert.deepEqual(opened, { ok: true, eventId: e.id, kind: "team", already: false });
  if (!opened.ok) return;
  assert.equal(directorPath(opened.eventId, opened.kind), `/director/team/${e.id}`);
  assert.equal((await store.list())[0]?.kind, "team");
});

test("A4: the stored copy decides: a team event opened from a /t/ link still goes to the team screens, a lives event from /team/ to the lives ones", async () => {
  const fake = fakeServer();
  const store = createDirectorStore({ copies: memCopyStore(), keys: memKeyStore() });
  const e = teamEvent();
  const t = lives("Thursday Lives", ["Ann", "Bo"]);
  const ek = directorKey();
  const tk = directorKey();
  fake.seed(e, ek, 1);
  fake.seed(t, tk, 1);
  const a = await openDirectorLink({ store, server: fake.server }, `https://${LINK_HOST}/t/${e.id}#k=${ek}`);
  const b = await openDirectorLink({ store, server: fake.server }, `https://${LINK_HOST}/team/${t.id}#k=${tk}`);
  assert.ok(a.ok && b.ok);
  if (!a.ok || !b.ok) return;
  assert.equal(directorPath(a.eventId, a.kind), `/director/team/${e.id}`);
  assert.equal(directorPath(b.eventId, b.kind), `/director/${t.id}`);
});

test("A4: isTeamEvent tells a team copy from a lives one", () => {
  assert.equal(isTeamEvent(teamEvent()), true);
  assert.equal(isTeamEvent(lives("Thursday Lives")), false);
});
