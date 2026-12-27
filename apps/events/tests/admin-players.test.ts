// The duplicate players screen's steps (lib/admin/players.ts, decision 0052)
// with fake calls: picking two records reads one preview; an answer for an
// older pair or an older search is dropped; one tap on Merge only asks; a
// clash can't be merged; the yes sends once, with the preview's token; a
// "changed" answer reads the preview again before any new yes. The drawn
// screen is in admin-screens.test.ts; the routes in packages/api/tests/player-merge-routes.test.ts.

import test from "node:test";
import assert from "node:assert/strict";
import type { DuplicatesReply, MergePreviewReply, MergeReply, PlayerCard, PlayerDetail, PlayerSearchReply } from "@runout/api/account-contract";
import { MERGE_WORDS } from "@runout/domain/player-merge";
import { NOTHING_FOUND, describeMerge, mergedNote, playersController, type PlayerCalls, type PlayersView } from "../lib/admin/players.ts";

type Answer<T> = { ok: true; data: T } | { ok: false; code: string; message: string; field: string | null; status: number };

const card = (id: string, name: string, kind: PlayerCard["kind"] = "signed-up"): PlayerCard => ({
  id,
  name,
  kind,
  createdAt: "2026-12-01T10:00:00Z",
  signups: 1,
  linked: false,
  lastEvent: { eventId: "ev1", name: "Friday 9-ball", date: "2026-12-04" },
});
const detail = (c: PlayerCard): PlayerDetail => ({ ...c, events: [], matches: 0, ratedMatches: 0, leagueTeams: 0, appeals: 0, claimCodes: 0, account: null, publicRankings: false });
const WILL = card("11111111-1111-4111-8111-111111111111", "Will Park");
const WILL_T = card("22222222-2222-4222-8222-222222222222", "Will Park", "typed-in");
const OLU = card("66666666-6666-4666-8666-666666666666", "Olu Ade");
const plan = (keep: PlayerCard, drop: PlayerCard, token = "a".repeat(32), clashes: MergePreviewReply["clashes"] = []): MergePreviewReply => ({
  keep: detail(keep),
  drop: detail(drop),
  moves: { signups: 1, matches: 0, ratedMatches: 1, leagueTeams: 0, appeals: 0, accountLink: "none", claimCodesCancelled: 0, publicAfter: false, keptLeavesEvent: false },
  clashes,
  token,
});
const merged: MergeReply = { keepId: WILL.id, dropId: WILL_T.id, already: false, moved: { signups: 1, matches: 0, ratedMatches: 1, leagueTeams: 0, appeals: 0, accountLink: "none", claimCodesCancelled: 0 } };

/** Fake calls: each is recorded; answers wait until the test lets them go (newest first when it says so). */
function fake() {
  const sent: string[] = [];
  const held: { what: string; go: () => void }[] = [];
  let auto = true;
  const answer = <T>(what: string, a: () => Answer<T>) =>
    new Promise<Answer<T>>((resolve) => {
      sent.push(what);
      const go = () => resolve(a());
      if (auto) go();
      else held.push({ what, go });
    });
  const answers = {
    groups: (): Answer<DuplicatesReply> => ({ ok: true, data: { groups: [{ reason: "same-name", records: [WILL, WILL_T] }] } }),
    found: (q: string): Answer<PlayerSearchReply> => ({ ok: true, data: { players: q === "nobody" ? [] : [WILL, OLU] } }),
    preview: (a: string, b: string): Answer<MergePreviewReply> => {
      const ids = [a, b].sort().join();
      if (ids === [WILL.id, OLU.id].sort().join()) return { ok: true, data: plan(WILL, OLU, "b".repeat(32), [{ kind: "played-each-other", count: 1 }]) };
      return { ok: true, data: plan(WILL, WILL_T) };
    },
    merge: (): Answer<MergeReply> => ({ ok: true, data: merged }),
  };
  const calls: PlayerCalls = {
    playerDuplicates: () => answer("duplicates", answers.groups),
    findPlayers: (q) => answer(`find ${q}`, () => answers.found(q)),
    previewMerge: (a, b) => answer(`preview ${a.slice(0, 2)} ${b.slice(0, 2)}`, () => answers.preview(a, b)),
    mergePlayers: (a, b, token) => answer(`merge ${a.slice(0, 2)} into ${b.slice(0, 2)} with ${token.slice(0, 3)}`, answers.merge),
  };
  return {
    calls,
    sent,
    answers,
    hold: () => (auto = false),
    release: (newestFirst = false) => {
      auto = true;
      const list = newestFirst ? [...held].reverse() : [...held];
      held.length = 0;
      list.forEach((h) => h.go());
    },
  };
}

const settle = async () => {
  for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
};

function start() {
  const f = fake();
  let view: PlayersView | null = null;
  const ctl = playersController(f.calls, (v) => (view = v));
  return { f, ctl, view: () => view ?? ctl.view };
}

test("likely duplicates load; picking two reads one preview; a third pick starts over; unpicking drops the preview", async () => {
  const { f, ctl, view } = start();
  await ctl.load();
  assert.equal(view().loaded, true);
  assert.deepEqual(view().groups[0].records.map((r) => r.id), [WILL.id, WILL_T.id]);
  await ctl.pick(WILL);
  assert.deepEqual(f.sent, ["duplicates"], "one pick reads nothing");
  await ctl.pick(WILL);
  assert.equal(view().picked.length, 1, "the same record twice is one pick");
  await ctl.pick(WILL_T);
  assert.deepEqual(f.sent.slice(1), ["preview 11 22"]);
  assert.equal(view().preview?.keep.id, WILL.id);
  await ctl.pick(OLU);
  assert.deepEqual(view().picked.map((c) => c.id), [OLU.id], "a third record starts a new pair");
  assert.equal(view().preview, null);
  await ctl.compare(WILL, WILL_T);
  assert.ok(view().preview);
  ctl.unpick(WILL_T);
  assert.equal(view().preview, null);
  assert.deepEqual(view().picked.map((c) => c.id), [WILL.id]);
});

test("an answer for an older pair or an older search is dropped", async () => {
  const { f, ctl, view } = start();
  f.hold();
  const first = ctl.compare(WILL, OLU);
  const second = ctl.compare(WILL, WILL_T);
  f.release(true);
  await Promise.all([first, second]);
  assert.equal(view().preview?.drop.id, WILL_T.id, "the newer pair's preview stays");
  f.hold();
  const s1 = ctl.search("nobody");
  const s2 = ctl.search("will");
  f.release(true);
  await Promise.all([s1, s2]);
  assert.deepEqual(view().found?.map((c) => c.id), [WILL.id, OLU.id]);
  assert.equal(view().note, null, "the older search's 'nothing found' never shows");
  await ctl.search("nobody");
  assert.deepEqual(view().note, { kind: "done", text: NOTHING_FOUND });
  // Unpicking while a preview is on its way drops it too.
  f.hold();
  const late = ctl.compare(WILL, WILL_T);
  ctl.unpick(WILL_T);
  f.release();
  await late;
  assert.equal(view().preview, null);
});

test("one tap on Merge only asks; Cancel sends nothing; the yes sends once with the token, then reads the list again", async () => {
  const { f, ctl, view } = start();
  await ctl.compare(WILL_T, WILL);
  const before = f.sent.length;
  ctl.ask();
  assert.equal(view().asking, true);
  assert.equal(f.sent.length, before, "asking sends nothing");
  ctl.cancel();
  assert.equal(view().asking, false);
  assert.equal(f.sent.length, before);
  ctl.ask();
  const one = ctl.confirm();
  const two = ctl.confirm();
  await Promise.all([one, two]);
  assert.deepEqual(f.sent.slice(before), [`merge 22 into 11 with aaa`, "duplicates"], "once, the merged-away record into the kept one, then the list");
  assert.deepEqual(view().note, { kind: "done", text: mergedNote("Will Park", merged) });
  assert.deepEqual(view().picked, []);
  assert.equal(view().preview, null);
  await ctl.confirm();
  assert.equal(f.sent.length, before + 2, "nothing to confirm after it's done");
  assert.match(describeMerge(plan(WILL, WILL_T)), /can't be undone from this page/);
  assert.equal(mergedNote("Will Park", { ...merged, already: true, moved: null }), MERGE_WORDS.already);
});

test("a clash can't be asked or merged; a changed picture reads the preview again and needs a new yes; a refusal shows its words", async () => {
  const { f, ctl, view } = start();
  await ctl.compare(WILL, OLU);
  ctl.ask();
  assert.equal(view().asking, false, "no question while a clash is left");
  await ctl.confirm();
  assert.ok(!f.sent.some((s) => s.startsWith("merge")));
  // Changed since the preview.
  await ctl.compare(WILL, WILL_T);
  f.answers.merge = () => ({ ok: false, code: "conflict", message: MERGE_WORDS.changed, field: "token", status: 409 });
  ctl.ask();
  await ctl.confirm();
  assert.deepEqual(f.sent.slice(-2), ["merge 22 into 11 with aaa", "preview 11 22"], "the preview is read again");
  assert.deepEqual(view().note, { kind: "error", text: MERGE_WORDS.changed });
  assert.equal(view().asking, false, "a new yes is needed");
  assert.ok(view().preview);
  // Any other refusal: its words, nothing read again.
  f.answers.merge = () => ({ ok: false, code: "refused", message: "These records can't be merged as they stand.", field: null, status: 422 });
  ctl.ask();
  const n = f.sent.length;
  await ctl.confirm();
  assert.equal(f.sent.length, n + 1);
  assert.deepEqual(view().note, { kind: "error", text: "These records can't be merged as they stand." });
  await settle();
});
