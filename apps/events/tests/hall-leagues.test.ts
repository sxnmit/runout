// "Leagues listed at your hall" on the hall's edit page
// (lib/leagues/hall-leagues.ts and components/hall-leagues.tsx): the list it
// reads with the sign-in, the owner-only view (the server's 404 draws nothing),
// the confirm guard before Remove sends, what it says before and after, and
// source checks: the edit page shows the card, colours are theme tokens only.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { hallPath, type HallCall } from "../lib/leagues/hall.ts";
import { focusAfterRemove, hallLeagues, hallLeaguesPath, initialHallLeagues, leagueTag, mayConfirm, removeWarning, removedNote, type HallLeague, type HallLeaguesState } from "../lib/leagues/hall-leagues.ts";

const root = new URL("..", import.meta.url).pathname;
const read = (p: string) => readFileSync(join(root, p), "utf8");

const HALL = "b0000000-0000-4000-8000-000000000001";
const TOKEN = "signed.in.token";
const aces: HallLeague = { id: "11111111-1111-4111-8111-111111111111", name: "Aces League", archived: false, through: "venue" };
const bankers: HallLeague = { id: "22222222-2222-4222-8222-222222222222", name: "Bankers Night", archived: false, through: "hall" };
const cutters: HallLeague = { id: "33333333-3333-4333-8333-333333333333", name: "Cutters", archived: true, through: "hall" };

type Sent = { method: string; path: string; opts: { key?: string | null; signIn?: string | null; body?: unknown } };
type Answer = { ok: true; data: unknown } | { ok: false; code: string; message: string };
/** A stand-in for the server: each method and path answers from a queue (the last answer repeats). */
function fake(answers: Record<string, Answer[]>) {
  const sent: Sent[] = [];
  const call: HallCall = async <T,>(method: "GET" | "POST" | "DELETE", path: string, opts: Sent["opts"]) => {
    sent.push({ method, path, opts });
    const queue = answers[`${method} ${path}`] ?? [{ ok: false, code: "internal", message: "no answer set" }];
    const a = queue.length > 1 ? (queue.shift() as Answer) : queue[0];
    if (!a.ok) return { ok: false, error: { code: a.code as "forbidden", message: a.message, fields: [] } };
    return { ok: true, data: a.data as T };
  };
  return { call, sent };
}
const list = (...leagues: HallLeague[]): Answer => ({ ok: true, data: { leagues } });
const LIST = `GET ${hallLeaguesPath(HALL)}`;

function run(answers: Record<string, Answer[]>) {
  const f = fake(answers);
  const seen: HallLeaguesState[] = [];
  const card = hallLeagues(f.call, HALL, TOKEN, (s) => seen.push(s));
  return { ...f, card, seen };
}

test("the list is read with the sign-in only (no operator key), from the hall's own path", async () => {
  const t = run({ [LIST]: [list(aces, bankers, cutters)] });
  assert.equal(t.card.state.loading, true, "nothing is drawn before the read");
  await t.card.load();
  assert.deepEqual(t.sent, [{ method: "GET", path: `/halls/${HALL}`, opts: { signIn: TOKEN } }]);
  assert.equal(t.card.state.loading, false);
  assert.equal(t.card.state.hidden, false);
  assert.deepEqual(
    t.card.state.leagues.map((l) => l.name),
    ["Aces League", "Bankers Night", "Cutters"],
  );
  assert.equal(hallLeaguesPath("a/b"), "/halls/a%2Fb", "the id is escaped");
});

test("owner only: the server's 404 (or a 403) hides the card; other failures show the server's words and no list", async () => {
  for (const code of ["not-found", "forbidden"]) {
    const t = run({ [LIST]: [{ ok: false, code, message: "There's no such hall, or it isn't yours." }] });
    await t.card.load();
    assert.equal(t.card.state.hidden, true, code);
    assert.deepEqual(t.card.state.leagues, []);
    assert.equal(t.card.state.problem, null, "a non-owner is told nothing");
  }
  const down = run({ [LIST]: [{ ok: false, code: "offline", message: "Couldn't reach Runout." }] });
  await down.card.load();
  assert.equal(down.card.state.hidden, false);
  assert.equal(down.card.state.problem, "Couldn't reach Runout.");
  assert.deepEqual(down.card.state.leagues, []);
});

test("the confirm guard: Remove sends nothing until it was asked for that same league, and Keep it backs out", async () => {
  const t = run({ [LIST]: [list(aces, bankers)], [`DELETE ${hallPath(bankers.id)}`]: [{ ok: true, data: { hall: null } }] });
  await t.card.load();
  // Not asked: confirm refuses and sends nothing.
  assert.equal(await t.card.confirm(bankers.id), false);
  assert.equal(mayConfirm(t.card.state, bankers.id), false);
  // Asked about Aces: confirming Bankers still sends nothing.
  t.card.ask(aces.id);
  assert.equal(t.card.state.asking, aces.id);
  assert.equal(await t.card.confirm(bankers.id), false);
  // Keep it: the question closes, and the old yes is gone.
  t.card.cancel();
  assert.equal(t.card.state.asking, null);
  assert.equal(await t.card.confirm(aces.id), false);
  // A league that isn't on the list can't be asked about.
  t.card.ask("99999999-9999-4999-8999-999999999999");
  assert.equal(t.card.state.asking, null);
  assert.deepEqual(
    t.sent.map((s) => s.method),
    ["GET"],
    "only the list was read",
  );
});

test("a confirmed Remove sends the hall owner's DELETE with the sign-in only, once, then says what happened and reads the list again", async () => {
  const t = run({
    [LIST]: [list(aces, bankers), list(aces)],
    [`DELETE ${hallPath(bankers.id)}`]: [{ ok: true, data: { hall: null } }],
  });
  await t.card.load();
  t.card.ask(bankers.id);
  assert.equal(mayConfirm(t.card.state, bankers.id), true);
  const sending = t.card.confirm(bankers.id);
  assert.equal(t.card.state.sending, bankers.id);
  assert.equal(mayConfirm(t.card.state, bankers.id), false, "a second press while sending is refused");
  const second = t.card.confirm(bankers.id);
  t.card.cancel();
  assert.equal(t.card.state.asking, bankers.id, "Keep it can't cancel what is already being sent");
  assert.equal(await second, false);
  assert.equal(await sending, true);
  assert.deepEqual(
    t.sent.map((s) => [s.method, s.path, s.opts]),
    [
      ["GET", `/halls/${HALL}`, { signIn: TOKEN }],
      ["DELETE", `/${bankers.id}/hall`, { signIn: TOKEN }],
      ["GET", `/halls/${HALL}`, { signIn: TOKEN }],
    ],
  );
  assert.deepEqual(t.card.state.leagues, [aces]);
  assert.equal(t.card.state.asking, null);
  assert.equal(t.card.state.sending, null);
  assert.equal(t.card.state.said, removedNote("Bankers Night"));
  assert.match(t.card.state.said, /no longer shows at your hall in Leagues near you/);
});

test("a refused Remove keeps the league on the list and shows the server's words", async () => {
  const t = run({
    [LIST]: [list(aces, bankers)],
    [`DELETE ${hallPath(bankers.id)}`]: [{ ok: false, code: "forbidden", message: "Only the hall's owner or a Runout admin can take a league off this hall. Nothing was changed." }],
  });
  await t.card.load();
  t.card.ask(bankers.id);
  assert.equal(await t.card.confirm(bankers.id), false);
  assert.deepEqual(t.card.state.leagues, [aces, bankers]);
  assert.equal(t.card.state.problem, "Only the hall's owner or a Runout admin can take a league off this hall. Nothing was changed.");
  assert.equal(t.card.state.said, "");
  assert.equal(t.card.state.asking, null, "a new try starts with a new question");
  assert.equal(t.card.state.hidden, false, "a refused remove doesn't hide the card");
});

test("no second question while a remove is on its way: ask() for any league is refused until it lands", async () => {
  let land: () => void = () => {};
  const f = fake({ [LIST]: [list(aces, bankers), list(aces)], [`DELETE ${hallPath(bankers.id)}`]: [{ ok: true, data: { hall: null } }] });
  const held: HallCall = async (method, path, opts) => {
    if (method === "DELETE") await new Promise<void>((r) => (land = r));
    return f.call(method, path, opts);
  };
  const card = hallLeagues(held, HALL, TOKEN, () => {});
  await card.load();
  card.ask(bankers.id);
  const sending = card.confirm(bankers.id);
  card.ask(aces.id);
  assert.equal(card.state.asking, bankers.id, "asking about another league is refused while one is sending");
  card.ask(bankers.id);
  assert.equal(card.state.sending, bankers.id);
  land();
  assert.equal(await sending, true);
  assert.equal(card.state.asking, null);
  card.ask(aces.id);
  assert.equal(card.state.asking, aces.id, "once it lands, a new question opens");
});

test("focus after a question closes: Keep it and a refused remove go back to that Remove; a remove lands on the next row, the one before, or the heading", async () => {
  assert.deepEqual(focusAfterRemove([aces, bankers, cutters], bankers.id, [aces, cutters]), { to: "row", id: cutters.id });
  assert.deepEqual(focusAfterRemove([aces, bankers, cutters], cutters.id, [aces, bankers]), { to: "row", id: bankers.id });
  assert.deepEqual(focusAfterRemove([aces, bankers, cutters], aces.id, [bankers, cutters]), { to: "row", id: bankers.id });
  assert.deepEqual(focusAfterRemove([aces, bankers, cutters], aces.id, [cutters]), { to: "row", id: cutters.id }, "a row the reread dropped is skipped");
  assert.deepEqual(focusAfterRemove([bankers], bankers.id, []), { to: "heading" });
  assert.deepEqual(focusAfterRemove([aces], bankers.id, [cutters]), { to: "row", id: cutters.id }, "an unknown id lands on the first row left");

  const t = run({
    [LIST]: [list(aces, bankers, cutters), list(aces, cutters)],
    [`DELETE ${hallPath(bankers.id)}`]: [{ ok: false, code: "offline", message: "Couldn't reach Runout." }, { ok: true, data: { hall: null } }],
  });
  await t.card.load();
  assert.equal(t.card.state.focus, null);
  t.card.ask(aces.id);
  t.card.cancel();
  assert.deepEqual(t.card.state.focus, { to: "row", id: aces.id }, "Keep it: back to that Remove");
  t.card.ask(bankers.id);
  assert.equal(t.card.state.focus, null, "a new question clears it (the yes button takes focus)");
  assert.equal(await t.card.confirm(bankers.id), false);
  assert.deepEqual(t.card.state.focus, { to: "row", id: bankers.id }, "refused: back to that Remove");
  t.card.ask(bankers.id);
  assert.equal(await t.card.confirm(bankers.id), true);
  assert.deepEqual(t.card.state.focus, { to: "row", id: cutters.id }, "removed: the next row");
  const cancelled = t.card.state;
  t.card.cancel();
  assert.equal(t.card.state, cancelled, "Keep it with no question open changes nothing");
});

test("the words: the question says what happens before anything is sent, and each league's tag", () => {
  const w = removeWarning("Bankers Night");
  assert.match(w, /^Remove Bankers Night from your hall\?/);
  assert.match(w, /stops showing at your hall in Leagues near you/);
  assert.match(w, /operator can pick a hall again/);
  assert.equal(leagueTag(bankers), "Listed at this hall");
  assert.equal(leagueTag(aces), "Listed through the venue account linked to this hall");
  assert.doesNotMatch(leagueTag(aces), /\byour\b/, "the hall page's owner may not be on that account's staff");
  assert.equal(leagueTag(cutters), "Archived");
  assert.deepEqual(initialHallLeagues(), { loading: true, hidden: false, leagues: [], asking: null, sending: null, said: "", problem: null, focus: null });
});

test("source: the edit page shows the card for its hall with the sign-in; the card draws nothing while loading or hidden and only confirms through the guard", () => {
  const venues = read("components/venues.tsx");
  assert.match(venues, /<HallLeagues hallId=\{v\.id\} token=\{token\} \/>/);
  const editVenue = venues.slice(venues.indexOf("export function EditVenue"), venues.indexOf("function AccountLink"));
  assert.match(editVenue, /<HallLeagues /, "it sits on the edit page, not the public page");
  const card = read("components/hall-leagues.tsx");
  assert.match(card, /if \(state\.loading \|\| state\.hidden\) return null;/);
  assert.match(card, /Leagues listed at your hall/);
  assert.match(card, /disabled=\{!mayConfirm\(state, l\.id\)\}/);
  assert.match(card, /onClick=\{\(\) => void card\.confirm\(l\.id\)\}/);
  // Remove only asks: its onClick is exactly card.ask, and the yes button is the one place that confirms.
  const remove = card.slice(card.lastIndexOf("<button", card.indexOf(">\n                    Remove\n")), card.indexOf(">\n                    Remove\n"));
  assert.match(remove, /onClick=\{\(\) => card\.ask\(l\.id\)\}\s*$/, "Remove's onClick is card.ask(l.id) and nothing else");
  assert.equal(card.split("card.confirm(").length - 1, 1, "card.confirm( shows up once, on the yes button");
  assert.equal(card.split("card.ask(").length - 1, 1, "card.ask( shows up once, on Remove");
  assert.match(card, /removeWarning\(l\.name\)/);
  assert.doesNotMatch(card, /\.(phone|email)\b/, "no contact field is drawn");
});

test("source: the card's styles use theme tokens only, with no light variant", () => {
  const card = read("components/hall-leagues.tsx");
  const css = read("app/venues.css");
  const block = css.slice(css.indexOf("/* Leagues listed at your hall"));
  assert.ok(block.length > 0 && block.includes(".venue-league-confirm"));
  for (const [name, text] of [["hall-leagues.tsx", card], ["venues.css (card block)", block]]) {
    assert.doesNotMatch(text, /#[0-9a-f]{3,8}\b(?![-\w])|rgba?\(|hsla?\(/i, `${name} has a raw colour`);
    assert.doesNotMatch(text, /prefers-color-scheme|data-theme/, `${name} has a light variant`);
  }
  assert.match(block, /var\(--warn\)/);
  assert.match(block, /var\(--line\)/);
});
