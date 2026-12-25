// The league's hall on the operator screens (lib/leagues/hall.ts and
// app/leagues/(operator)/hall-picker.tsx): what each read and change sends
// (the key, the sign-in, the body), what the picker starts on, the words
// beside each place, and source checks on the screens: both operator pages
// show the picker, only the server's list is offered, and there is a sign-in
// state and an empty state.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LEAGUE_SIGN_IN_HEADER } from "@runout/api/contract";
import { HALLS_PATH, SIGNED_OUT, canSave, clearHall, hallNote, hallPath, pickHall, placeLine, placeTag, readHall, signInHref, signInStep, startChoice, type HallCall, type HallChoice, type LeagueHall } from "../lib/leagues/hall.ts";

const root = new URL("..", import.meta.url).pathname;
const read = (p: string) => readFileSync(join(root, p), "utf8");

const LEAGUE = "6b0c7a8e-1d2f-4a3b-9c4d-5e6f7a8b9c0d";
const KEY = "0f1e2d3c-4b5a-4968-8776-655443322110";
const TOKEN = "signed.in.token";

const shy: HallChoice = { id: "b0000000-0000-4000-8000-000000000001", kind: "hall", name: "Shy Lounge", city: "Toronto", listed: true };
const back: HallChoice = { id: "a0000000-0000-4000-8000-000000000002", kind: "venue", name: "Back Room", city: null, listed: false };
const now = (over: Partial<LeagueHall> = {}): LeagueHall => ({ id: shy.id, kind: "hall", name: "Shy Lounge", city: "Toronto", listed: true, missing: false, ...over });

type Sent = { method: string; path: string; opts: { key?: string | null; signIn?: string | null; body?: unknown } };
function fake(answers: Record<string, unknown>) {
  const sent: Sent[] = [];
  const call: HallCall = async <T,>(method: "GET" | "POST" | "DELETE", path: string, opts: Sent["opts"]) => {
    sent.push({ method, path, opts });
    const a = answers[`${method} ${path}`];
    if (a instanceof Error) return { ok: false, error: { code: a.name as "forbidden", message: a.message, fields: [] } } as never;
    return { ok: true, data: a as T };
  };
  return { call, sent };
}
const err = (code: string, message: string) => Object.assign(new Error(message), { name: code });

test("the hall now is read with the key only; the picker's list with the sign-in only", async () => {
  const { call, sent } = fake({ [`GET ${hallPath(LEAGUE)}`]: { hall: now() }, [`GET ${HALLS_PATH}`]: { halls: [back, shy] } });
  const s = await readHall(call, LEAGUE, KEY, TOKEN);
  assert.deepEqual(s, { current: now(), choices: [back, shy], problem: null });
  assert.equal(hallPath(LEAGUE), `/${LEAGUE}/hall`);
  assert.equal(HALLS_PATH, "/me/halls");
  assert.deepEqual(sent.find((x) => x.path === HALLS_PATH)?.opts, { signIn: TOKEN }, "the list never carries the operator key");
  assert.deepEqual(sent.find((x) => x.path === hallPath(LEAGUE))?.opts, { key: KEY }, "the hall now needs no sign-in");
});

test("signed out, only the hall now is read; a failed list or a run-out sign-in says so and keeps the hall now", async () => {
  const signedOut = fake({ [`GET ${hallPath(LEAGUE)}`]: { hall: null } });
  assert.deepEqual(await readHall(signedOut.call, LEAGUE, KEY, null), { current: null, choices: null, problem: null });
  assert.equal(signedOut.sent.length, 1);

  const expired = fake({ [`GET ${hallPath(LEAGUE)}`]: { hall: now() }, [`GET ${HALLS_PATH}`]: err("not-signed-in", "Sign in to see your leagues.") });
  assert.deepEqual(await readHall(expired.call, LEAGUE, KEY, TOKEN), { current: now(), choices: null, problem: SIGNED_OUT });

  const down = fake({ [`GET ${hallPath(LEAGUE)}`]: err("wrong-key", "That isn't this league's operator key."), [`GET ${HALLS_PATH}`]: { halls: [shy] } });
  assert.deepEqual(await readHall(down.call, LEAGUE, KEY, TOKEN), { current: null, choices: [shy], problem: "That isn't this league's operator key." });
});

test("picking sends the key, the sign-in and the place's id; clearing sends the key alone and a null id", async () => {
  const { call, sent } = fake({ [`POST ${hallPath(LEAGUE)}`]: { hall: null } });
  await pickHall(call, LEAGUE, KEY, TOKEN, shy.id);
  await clearHall(call, LEAGUE, KEY);
  assert.deepEqual(sent, [
    { method: "POST", path: hallPath(LEAGUE), opts: { key: KEY, signIn: TOKEN, body: { venueId: shy.id } } },
    { method: "POST", path: hallPath(LEAGUE), opts: { key: KEY, body: { venueId: null } } },
  ]);
});

test("the picker starts on the hall now only when it is one of the choices", () => {
  assert.equal(startChoice(now(), [back, shy]), shy.id);
  assert.equal(startChoice(now({ id: "c0000000-0000-4000-8000-000000000003" }), [back, shy]), null, "an admin may have set a hall the operator can't pick");
  assert.equal(startChoice(null, [shy]), null);
  assert.equal(startChoice(now(), null), null);
});

test("Use this hall can be pressed only with a place picked that isn't the hall now, and not while sending", () => {
  assert.equal(canSave(false, shy.id, null), true);
  assert.equal(canSave(false, back.id, now()), true, "another place than the hall now");
  assert.equal(canSave(false, shy.id, now()), false, "the hall now again");
  assert.equal(canSave(false, null, now()), false, "nothing picked");
  assert.equal(canSave(false, null, null), false);
  assert.equal(canSave(true, back.id, now()), false, "while sending");
  const picker = read("app/leagues/(operator)/hall-picker.tsx");
  assert.match(picker, /onClick=\{save\} disabled=\{!canSave\(busy, picked, current\)\}>/, "the button uses it");
});

test("sign-in comes back to the league's manage page; on a screen holding the only copy of the key, the key is copied first", () => {
  assert.equal(signInHref(LEAGUE), `/account/sign-in?next=/leagues/${LEAGUE}/manage`);
  assert.equal(signInStep(true, false), "copy-key-first", "the key is shown once and this device couldn't keep it");
  assert.equal(signInStep(true, true), "sign-in");
  assert.equal(signInStep(false, false), "sign-in", "the device keeps the key");
  const picker = read("app/leagues/(operator)/hall-picker.tsx");
  assert.match(picker, /needsSignIn && signInStep\(keyShownOnce, keyCopied\) === "copy-key-first" \? \(/);
  assert.match(picker, /onClick=\{\(\) => setKeyCopied\(true\)\}/);
  assert.match(picker, /<Link className="btn small" href=\{signInHref\(leagueId\)\}>/);
  assert.doesNotMatch(picker, /href="\/account\/sign-in"/, "no sign-in link that ends at /account");
  assert.match(read("app/leagues/(operator)/new-league.tsx"), /<HallPicker leagueId=\{made\.id\} operatorKey=\{made\.key\} keyShownOnce=\{!made\.kept\} \/>/);
});

test("each place reads as name and city, with whether players find the league there", () => {
  assert.equal(placeLine(shy), "Shy Lounge, Toronto");
  assert.equal(placeLine(back), "Back Room");
  assert.equal(placeLine({ name: null, city: null }), "A hall that's no longer on Runout");
  assert.deepEqual(placeTag(shy), { text: "In Leagues near you", tone: "ok" });
  assert.deepEqual(placeTag(back), { text: "No public hall page", tone: "warn" });
  assert.deepEqual(placeTag({ kind: "hall", listed: false }), { text: "Hall page hidden", tone: "warn" });
  assert.deepEqual(placeTag(now({ missing: true, listed: false })), { text: "Gone from Runout", tone: "warn" });
  assert.match(hallNote(null), /doesn't show in Leagues near you/);
  assert.match(hallNote(now()), /find the league in Leagues near you/);
  assert.match(hallNote(now({ kind: "venue", listed: false })), /no public hall page/);
  assert.match(hallNote(now({ listed: false })), /hidden/);
  assert.match(hallNote(now({ missing: true })), /no longer on Runout/);
});

test("the sign-in goes in its own header when the key is in Authorization, and in Authorization when there is no key", () => {
  const api = read("lib/leagues/api.ts");
  assert.equal(LEAGUE_SIGN_IN_HEADER, "x-runout-sign-in");
  assert.match(api, /headers\[opts\.key \? LEAGUE_SIGN_IN_HEADER : "authorization"\] = `Bearer \$\{opts\.signIn\}`/);
});

test("both operator screens show the picker; it lists only the server's choices, with a sign-in state, an empty state and a clear", () => {
  const picker = read("app/leagues/(operator)/hall-picker.tsx");
  assert.match(read("app/leagues/(operator)/manage.tsx"), /<HallPicker leagueId=\{league\.id\} operatorKey=\{key\} archived=\{league\.archived\} \/>/);
  assert.match(picker, /choices\.map\(\(c\) =>/, "the radio list is the server's list");
  assert.match(picker, /href=\{signInHref\(leagueId\)\}/);
  assert.match(picker, /No halls on your account yet/);
  assert.match(picker, /Clear the hall/);
  assert.match(picker, /type="radio"/);
  // Current theme tokens only: no raw colours in the picker's CSS.
  const css = read("app/leagues/leagues.css");
  const block = css.slice(css.indexOf(".lg-hall-now"));
  assert.ok(block.length > 0);
  assert.doesNotMatch(block, /#[0-9a-f]{3,8}\b|rgb\(/i);
});
