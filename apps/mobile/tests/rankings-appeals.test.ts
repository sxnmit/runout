// Journeys R5 (the hall's appeals desk) and R6 (the player's own appeals): the words and checks
// in components/rankings/appeals.ts, and the server calls in components/rankings/calls.ts through
// the real lib/api.ts wrapper with a fetch stand-in.
import assert from "node:assert/strict";
import test from "node:test";
import type { AppealReply, MyAppealReply, PlayerMatchReply, RatedMatchReply } from "@runout/api/rankings";
import { HIDDEN_NAME } from "@runout/domain/rating";
import { createApi, type ApiCall } from "../lib/api.ts";
import {
  appealOutcome,
  appealsByMatch,
  cantUphold,
  confirmWords,
  decisionBody,
  deskAppealsView,
  deskVenues,
  deskView,
  DESK_WORDS,
  fixChoices,
  matchDetail,
  MY_APPEALS_WORDS,
  myAppealLine,
  myAppealsView,
  NOTE_PROBLEM,
  pickVenue,
} from "../components/rankings/appeals.ts";
import { decideAppeal, loadMyAppeals, loadMyVenues, loadVenueAppeals } from "../components/rankings/calls.ts";
import { OFF } from "../components/rankings/model.ts";

const BASE = "https://runout-dev.vercel.app";
const ANN = "6f1c2b9e-1d2a-4c3b-9e8f-0a1b2c3d4e51";
const BOB = "6f1c2b9e-1d2a-4c3b-9e8f-0a1b2c3d4e52";
const HALL = "7a1c2b9e-1d2a-4c3b-9e8f-0a1b2c3d4e51";
const HALL2 = "7a1c2b9e-1d2a-4c3b-9e8f-0a1b2c3d4e52";
const AP = "8a1c2b9e-1d2a-4c3b-9e8f-0a1b2c3d4e51";
const PLAYED = Date.parse("2026-12-12T23:00:00Z");

const match = (over: Partial<RatedMatchReply> = {}): RatedMatchReply => ({
  id: "9a1c2b9e-1d2a-4c3b-9e8f-0a1b2c3d4e51",
  playedAt: PLAYED,
  venueId: HALL,
  gameType: "9-ball",
  a: { id: ANN, name: "Ann Lee" },
  b: { id: BOB, name: "Bob Ray" },
  winner: ANN,
  voided: false,
  corrected: false,
  ...over,
});
const appeal = (over: Partial<AppealReply> = {}): AppealReply => ({
  id: AP,
  matchId: match().id,
  status: "open",
  reason: "I won the last rack",
  openedAt: PLAYED + 3_600_000,
  player: { id: BOB, name: "Bob Ray" },
  match: match(),
  ...over,
});

/** The player's own view of a match (GET /rankings/me/appeals): sides may be hidden, the winner is a side. */
const mine = (over: Partial<PlayerMatchReply> = {}): PlayerMatchReply => ({
  id: match().id,
  playedAt: PLAYED,
  venueId: HALL,
  gameType: "9-ball",
  a: { id: ANN, name: "Ann Lee" },
  b: { id: BOB, name: "Bob Ray" },
  winnerSide: "a",
  voided: false,
  corrected: false,
  ...over,
});
const myAppeal = (over: Partial<MyAppealReply> = {}): MyAppealReply => ({ ...appeal(), match: mine(), ...over });

type Seen = { url: string; method: string; headers: Record<string, string>; body: unknown };
function server(answer: (s: Seen) => Response, token: string | null = "tok-123") {
  const seen: Seen[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    const s = { url: String(url), method: String(init.method), headers: init.headers as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : undefined };
    seen.push(s);
    return answer(s);
  }) as unknown as typeof globalThis.fetch;
  return { api: createApi({ baseUrl: BASE, fetch, getToken: async () => token }), seen };
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const fail = <T>(code: string, message = "x", status = 400): ApiCall<T> => ({ ok: false, code: code as never, message, field: null, status });
const ok = <T>(data: T): ApiCall<T> => ({ ok: true, data, status: 200 });

// ---- calls ----

test("R6: the player's appeals are one signed-in read of /rankings/me/appeals; signed out, nothing is sent", async () => {
  const { api, seen } = server(() => json(200, { data: { appeals: [appeal()] } }));
  const r = await loadMyAppeals(api);
  assert.equal(r.ok && r.data.appeals[0].id, AP);
  assert.equal(seen[0].method, "GET");
  assert.equal(seen[0].url, `${BASE}/api/v1/rankings/me/appeals`);
  assert.equal(seen[0].headers.authorization, "Bearer tok-123");
  const out = server(() => json(200, {}), null);
  const r2 = await loadMyAppeals(out.api);
  assert.equal(r2.ok === false && r2.code, "not-signed-in");
  assert.equal(out.seen.length, 0);
});

test("R5: the desk reads the account's halls from /venues and a hall's appeals with its id encoded, signed in", async () => {
  const { api, seen } = server((s) => json(200, { data: s.url.endsWith("/venues") ? { venues: [] } : { appeals: [] } }));
  await loadMyVenues(api);
  await loadVenueAppeals(api, "a&b=c");
  assert.deepEqual(
    seen.map((s) => [s.method, s.url, s.headers.authorization]),
    [
      ["GET", `${BASE}/api/v1/venues`, "Bearer tok-123"],
      ["GET", `${BASE}/api/v1/rankings/appeals?venueId=a%26b%3Dc`, "Bearer tok-123"],
    ],
  );
  const out = server(() => json(200, {}), null);
  assert.equal((await loadMyVenues(out.api)).ok, false);
  assert.equal((await loadVenueAppeals(out.api, HALL)).ok, false);
  assert.equal(out.seen.length, 0);
});

test("R5: upholding with the other player as winner sends that winner and the trimmed note", async () => {
  const { api, seen } = server(() => json(200, { data: { appeal: appeal({ status: "upheld" }) } }));
  const r = await decideAppeal(api, appeal(), "upheld", "b", "  Checked the sheet  ");
  assert.equal(r.ok, true);
  assert.equal(seen[0].method, "POST");
  assert.equal(seen[0].url, `${BASE}/api/v1/rankings/appeals/${AP}/decision`);
  assert.equal(seen[0].headers.authorization, "Bearer tok-123");
  assert.deepEqual(seen[0].body, { decision: "upheld", winner: BOB, note: "Checked the sheet" });
});

test("R5: upholding as It shouldn't count sends no winner (the server takes the match out); rejecting sends only the note", async () => {
  const { api, seen } = server(() => json(200, { data: { appeal: appeal() } }));
  await decideAppeal(api, appeal(), "upheld", "void", "Wrong players entered");
  await decideAppeal(api, appeal(), "rejected", "b", "Sheet says Ann won");
  assert.deepEqual(seen[0].body, { decision: "upheld", note: "Wrong players entered" });
  assert.deepEqual(seen[1].body, { decision: "rejected", note: "Sheet says Ann won" });
});

test("R5: nothing is sent without a correction picked, with a short note, or as the recorded winner", async () => {
  const { api, seen } = server(() => json(200, { data: {} }));
  const noFix = await decideAppeal(api, appeal(), "upheld", null, "Checked the sheet");
  assert.deepEqual(noFix.ok === false && [noFix.field, noFix.message], ["fix", DESK_WORDS.pickFix]);
  const same = await decideAppeal(api, appeal(), "upheld", "a", "Checked the sheet");
  assert.equal(same.ok === false && same.field, "fix");
  const short = await decideAppeal(api, appeal(), "rejected", null, "  no ");
  assert.deepEqual(short.ok === false && [short.field, short.message], ["note", NOTE_PROBLEM]);
  const long = await decideAppeal(api, appeal(), "rejected", null, "x".repeat(501));
  assert.equal(long.ok === false && long.field, "note");
  const gone = await decideAppeal(api, appeal({ match: undefined }), "upheld", "void", "Checked the sheet");
  assert.deepEqual(gone.ok === false && [gone.field, gone.message], ["fix", DESK_WORDS.noMatch]);
  assert.equal(seen.length, 0);
});

test("R5: the server's refusal comes back in its own words (already decided, not a manager, offline)", async () => {
  const refused = server(() => json(422, { error: { code: "refused", message: "That appeal has already been decided." } }));
  const r = await decideAppeal(refused.api, appeal(), "rejected", null, "Sheet says Ann");
  assert.deepEqual(r.ok === false && [r.code, r.message], ["refused", "That appeal has already been decided."]);
  const forbidden = server(() => json(403, { error: { code: "forbidden", message: "Only the venue's owner or a manager can do that." } }));
  assert.equal((await decideAppeal(forbidden.api, appeal(), "rejected", null, "Sheet says Ann")).ok === false, true);
  const offline = server(() => {
    throw new TypeError("Network request failed");
  });
  const o = await decideAppeal(offline.api, appeal(), "rejected", null, "Sheet says Ann");
  assert.equal(o.ok === false && o.code, "offline");
});

// ---- R6 words ----

test("R6: each status says what happened; a decided one carries the hall's note, an open one none", () => {
  const open = appealOutcome(myAppeal({ note: "should not show" }));
  assert.deepEqual([open.label, open.tone, open.body, open.note], ["Open", "caution", MY_APPEALS_WORDS.open, null]);
  const rejected = appealOutcome(myAppeal({ status: "rejected", note: "Sheet says Ann", decidedAt: PLAYED + 7_200_000 }));
  assert.deepEqual([rejected.label, rejected.tone, rejected.body, rejected.note], ["Rejected", "outline", MY_APPEALS_WORDS.rejected, "Sheet says Ann"]);
  const changed = appealOutcome(myAppeal({ status: "upheld", note: "Ann agreed", match: mine({ winnerSide: "b", corrected: true }) }));
  assert.deepEqual([changed.label, changed.tone, changed.body, changed.note], ["Upheld", "ok", "Upheld. The hall changed the result: Bob Ray won.", "Ann agreed"]);
  const voided = appealOutcome(myAppeal({ status: "upheld", note: "Wrong match", match: mine({ voided: true, corrected: true }) }));
  assert.equal(voided.body, MY_APPEALS_WORDS.upheldVoid);
  const same = appealOutcome(myAppeal({ status: "upheld", note: "Fine", match: mine() }));
  assert.equal(same.body, MY_APPEALS_WORDS.upheldSame);
  assert.equal(appealOutcome(myAppeal({ status: "rejected" })).note, null);
});

test("R6: a hidden opponent who won is named by side, never by id: the words still say who won", () => {
  const hidden = mine({ b: { id: null, name: HIDDEN_NAME }, winnerSide: "b" });
  assert.match(matchDetail(hidden), new RegExp(`recorded winner ${HIDDEN_NAME}$`));
  assert.match(matchDetail(mine({ a: { id: null, name: HIDDEN_NAME }, winnerSide: "b" })), /recorded winner Bob Ray$/);
  const changed = appealOutcome(myAppeal({ status: "upheld", note: "Checked", match: mine({ a: { id: null, name: HIDDEN_NAME }, winnerSide: "a", corrected: true }) }));
  assert.equal(changed.body, MY_APPEALS_WORDS.upheldWinner(HIDDEN_NAME));
  assert.equal(myAppealLine(myAppeal({ match: hidden })).detail.endsWith(`recorded winner ${HIDDEN_NAME}`), true);
});

test("R6: a row names the match, when it was sent or decided, and reads aloud with the note", () => {
  const sent = myAppealLine(myAppeal());
  assert.equal(sent.title, "Ann Lee vs Bob Ray");
  assert.match(sent.when, /^Sent /);
  const decided = myAppealLine(myAppeal({ status: "rejected", note: "Sheet says Ann", decidedAt: PLAYED + 86_400_000 }));
  assert.match(decided.when, /^Decided /);
  assert.match(decided.spoken, /Rejected\. .*Reason: Sheet says Ann$/);
  assert.equal(myAppealLine(myAppeal({ match: mine({ b: { id: null, name: HIDDEN_NAME } }) })).title, `Ann Lee vs ${HIDDEN_NAME}`);
  assert.equal(myAppealLine(myAppeal({ match: undefined })).title, "A match");
  assert.match(matchDetail(match()), /9-ball · recorded winner Ann Lee$/);
  assert.match(matchDetail(match({ voided: true })), /doesn't count$/);
});

test("R6: the card stays away on an older server or when signed out, shows offline as an error, and lists in the server's order", () => {
  assert.deepEqual(myAppealsView(null), { kind: "loading" });
  for (const code of ["not-found", "use-legacy", "no-server", "not-signed-in"]) assert.deepEqual(myAppealsView(fail(code)), { kind: "off" }, code);
  assert.deepEqual(myAppealsView(fail("offline", "Couldn't reach Runout.")), { kind: "error", message: "Couldn't reach Runout." });
  assert.deepEqual(myAppealsView(ok({ appeals: [] })), { kind: "empty" });
  const two = [myAppeal({ id: "b" }), myAppeal({ id: "a" })];
  assert.deepEqual(myAppealsView(ok({ appeals: two })), { kind: "list", appeals: two });
});

test("R6: a match row knows the newest appeal on it", () => {
  const older = myAppeal({ id: "old", openedAt: 1, status: "rejected" });
  const newer = myAppeal({ id: "new", openedAt: 2 });
  const other = myAppeal({ id: "x", matchId: "m2" });
  const by = appealsByMatch([older, newer, other]);
  assert.equal(by.get(match().id)?.id, "new");
  assert.equal(by.get("m2")?.id, "x");
  assert.equal(appealsByMatch(null).size, 0);
});

// ---- R5 words ----

test("R5: the desk keeps only halls where the account is owner or manager, by name", () => {
  const venues = deskVenues({
    venues: [
      { venueId: HALL2, name: "Shy Lounge", role: "manager" },
      { venueId: "c", name: "Corner Pocket", role: "staff" },
      { venueId: HALL, name: "Ace Billiards", role: "owner" },
    ],
  });
  assert.deepEqual(venues, [
    { venueId: HALL, name: "Ace Billiards" },
    { venueId: HALL2, name: "Shy Lounge" },
  ]);
  assert.equal(pickVenue(venues, HALL2.toUpperCase())?.venueId, HALL2);
  assert.equal(pickVenue(venues, "not-mine")?.venueId, HALL);
  assert.equal(pickVenue(venues, null)?.venueId, HALL);
  assert.equal(pickVenue([], HALL), null);
});

test("R5: not a director, signed out, off, offline and loading each get their own state", () => {
  assert.deepEqual(deskView(null), { kind: "loading" });
  assert.deepEqual(deskView(fail("not-signed-in", "x", 0)), { kind: "signed-out" });
  assert.deepEqual(deskView(ok({ venues: [{ venueId: "c", name: "Corner", role: "staff" as const }] })), { kind: "not-director" });
  assert.deepEqual(deskView(ok({ venues: [] })), { kind: "not-director" });
  assert.deepEqual(deskView(fail("use-legacy")), { kind: "error", title: "Not here yet", message: OFF, retry: false });
  assert.deepEqual(deskView(fail("offline", "Couldn't reach Runout.")), { kind: "error", title: "Couldn't find your halls", message: "Couldn't reach Runout.", retry: true });
  assert.equal(deskView(ok({ venues: [{ venueId: HALL, name: "Ace", role: "owner" as const }] })).kind, "venues");
});

test("R5: a hall's list: 403 says who may see it with no retry; offline can retry; empty and list", () => {
  assert.deepEqual(deskAppealsView(null), { kind: "loading" });
  assert.deepEqual(deskAppealsView(fail("forbidden", "x", 403)), { kind: "error", message: DESK_WORDS.forbidden, retry: false });
  assert.deepEqual(deskAppealsView(fail("offline", "Couldn't reach Runout.")), { kind: "error", message: "Couldn't reach Runout.", retry: true });
  assert.deepEqual(deskAppealsView(fail("timeout", "slow")), { kind: "error", message: "slow", retry: true });
  assert.deepEqual(deskAppealsView(fail("use-legacy")), { kind: "error", message: OFF, retry: false });
  assert.deepEqual(deskAppealsView(ok({ appeals: [] })), { kind: "empty" });
  assert.equal(deskAppealsView(ok({ appeals: [appeal()] })).kind, "list");
});

test("R5: the corrections offered never include the recorded winner; none for a match already out of the ratings", () => {
  assert.deepEqual(fixChoices(match()), [
    { value: "b", label: "Bob Ray won" },
    { value: "void", label: "It shouldn't count" },
  ]);
  assert.deepEqual(
    fixChoices(match({ winner: BOB })).map((c) => c.value),
    ["a", "void"],
  );
  assert.deepEqual(fixChoices(match({ voided: true })), []);
  assert.deepEqual(fixChoices(undefined), []);
  assert.equal(cantUphold(match()), null);
  assert.equal(cantUphold(match({ voided: true })), DESK_WORDS.voided);
  assert.equal(cantUphold(undefined), DESK_WORDS.noMatch);
  const voided = decisionBody("upheld", "void", "Checked it", match({ voided: true }));
  assert.deepEqual(voided.ok === false && voided.problem, DESK_WORDS.voided);
  // A voided match can still be rejected.
  assert.equal(decisionBody("rejected", null, "Checked it", match({ voided: true })).ok, true);
});

test("R5: the confirm step says what will happen before anything is sent", () => {
  const flip = confirmWords("upheld", "b", appeal());
  assert.equal(flip.title, "Uphold and make Bob Ray the winner?");
  assert.match(flip.body, /recorded as won by Bob Ray and both players' ratings are worked out again\. Bob Ray sees your note\.$/);
  assert.equal(flip.action, "Yes, uphold it");
  const out = confirmWords("upheld", "void", appeal());
  assert.equal(out.title, "Uphold and take this match out of the ratings?");
  assert.match(out.body, /^Ann Lee vs Bob Ray stops counting/);
  const no = confirmWords("rejected", null, appeal());
  assert.deepEqual(no, { title: "Reject this appeal?", body: "The result stays as recorded. Bob Ray sees your note.", action: "Yes, reject it" });
});
