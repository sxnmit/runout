// The web sign-in for rankings (lib/account-token.ts over lib/sign-in-source.ts).
// It used to be a stand-in that always answered null, so a player could never
// turn public leaderboards on or off or appeal a match, and a hall's rankings
// desk always said "sign in". These tests fail on that stand-in: the hook, the
// desk and the player page are drawn with a stand-in Supabase Auth whose
// session the tests change (first read, refreshed token, sign-out, someone
// else), and every call to the rankings routes is recorded.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LOADING, OFF, SIGNED_OUT, signInKey, signInSource, stateOf, type AuthWatch } from "../lib/sign-in-source.ts";
import { dataUrl, fileUrl, loadModule, Mini, moduleUrl, nodes, reactStub, settle, text, type El } from "./mini-react.ts";

const root = new URL("..", import.meta.url).pathname;
const read = (rel: string) => readFileSync(join(root, rel), "utf8");

type Session = { access_token: string; user: { id: string } } | null;
const ANN = "aaaaaaaa-0000-4000-8000-000000000001";
const BOB = "bbbbbbbb-0000-4000-8000-000000000002";
const as = (userId: string, token: string): Session => ({ access_token: token, user: { id: userId } });

/** A stand-in for supabase-js's auth: getSession answers `session` (or waits while held); emit plays an auth change. */
function fakeAuth(first: Session, opts: { holdGet?: boolean; failGet?: boolean } = {}) {
  let session = first;
  const listeners = new Set<(event: string, s: Session) => void>();
  let release: () => void = () => {};
  const auth: AuthWatch & { gets: number } = {
    gets: 0,
    async getSession() {
      auth.gets++;
      // What was stored when it was asked, as supabase-js reads it then.
      const stored = session;
      if (opts.holdGet) await new Promise<void>((r) => (release = r));
      if (opts.failGet) throw new Error("storage is locked");
      return { data: { session: stored } };
    },
    onAuthStateChange(cb) {
      listeners.add(cb as (event: string, s: Session) => void);
      return { data: { subscription: { unsubscribe: () => void listeners.delete(cb as (event: string, s: Session) => void) } } };
    },
  };
  return {
    auth,
    listeners,
    release: () => release(),
    set: (s: Session) => (session = s),
    emit(event: string, s: Session) {
      session = s;
      for (const l of [...listeners]) l(event, s);
    },
  };
}

// ---------------------------------------------------------------------------
// The source
// ---------------------------------------------------------------------------

test("the source reads the stored session, then follows a refreshed token, a sign-out and another person", async () => {
  const a = fakeAuth(as(ANN, "t1"));
  const s = signInSource(a.auth);
  assert.equal(s.get(), LOADING, "loading until the session is read");
  let heard = 0;
  const stop = s.subscribe(() => heard++);
  await settle();
  assert.deepEqual(s.get(), { kind: "in", token: "t1", userId: ANN });
  assert.equal(s.token(), "t1");
  assert.equal(signInKey(s.get()), `in:${ANN}`);

  const before = s.get();
  a.emit("TOKEN_REFRESHED", as(ANN, "t2"));
  assert.equal(s.token(), "t2", "a refreshed token reaches the screens");
  assert.equal(signInKey(s.get()), signInKey(before), "the same person: screens don't read again");
  assert.notEqual(s.get(), before);

  const again = s.get();
  a.emit("INITIAL_SESSION", as(ANN, "t2"));
  assert.equal(s.get(), again, "the same session keeps the same state object, so React draws nothing new");

  a.emit("SIGNED_OUT", null);
  assert.equal(s.get(), SIGNED_OUT);
  assert.equal(s.token(), null);
  a.emit("SIGNED_IN", as(BOB, "b1"));
  assert.equal(signInKey(s.get()), `in:${BOB}`);
  assert.ok(heard >= 4, "every change told the listener");
  stop();
  assert.equal(a.listeners.size, 0, "stops listening once nothing is subscribed");
  assert.equal(s.get(), LOADING, "and reads again next time, since a change may have been missed");
});

test("an answer to the first read that comes after a change is dropped; a failed read is signed out", async () => {
  const a = fakeAuth(as(ANN, "old"), { holdGet: true });
  const s = signInSource(a.auth);
  s.subscribe(() => {});
  a.emit("SIGNED_OUT", null);
  a.release();
  await settle();
  assert.equal(s.get(), SIGNED_OUT, "the older stored session doesn't undo the sign-out");

  // An answer (or a failure) to the first read that comes after the last listener left is
  // dropped too: the source is back to loading and reads again when someone listens.
  const late = fakeAuth(as(ANN, "late"), { holdGet: true });
  const u = signInSource(late.auth);
  u.subscribe(() => {})();
  late.release();
  await settle();
  assert.equal(u.get(), LOADING, "a late stored session after everyone left doesn't sign anyone in");
  const lateFail = fakeAuth(as(ANN, "late"), { holdGet: true, failGet: true });
  const v = signInSource(lateFail.auth);
  v.subscribe(() => {})();
  lateFail.release();
  await settle();
  assert.equal(v.get(), LOADING, "a late failed read after everyone left doesn't say signed out");

  const b = fakeAuth(as(ANN, "x"), { failGet: true });
  const t = signInSource(b.auth);
  t.subscribe(() => {});
  await settle();
  assert.equal(t.get(), SIGNED_OUT);
});

test("no Supabase project is off; a session without a token or a user is signed out; the email never enters the state", () => {
  assert.equal(signInSource(null).get(), OFF);
  assert.equal(signInSource(null).token(), null);
  assert.equal(stateOf(null), SIGNED_OUT);
  assert.equal(stateOf({ access_token: "", user: { id: ANN } }), SIGNED_OUT);
  assert.equal(stateOf({ access_token: "t", user: null }), SIGNED_OUT);
  const withEmail = { access_token: "t", user: { id: ANN, email: "ann@example.test" } };
  assert.doesNotMatch(JSON.stringify(stateOf(withEmail)), /ann@example/);
});

// ---------------------------------------------------------------------------
// The hook, loaded for real
// ---------------------------------------------------------------------------

let fakes = 0;
/** Stubs that make lib/account-token.ts read `auth` as the browser's Supabase client. */
function tokenStubs(react: Record<string, string>, auth: AuthWatch) {
  const n = ++fakes;
  (globalThis as Record<string, unknown>)[`__fakeAuth${n}`] = { auth };
  return { ...react, "./auth.ts": dataUrl(`export const authClient = () => globalThis.__fakeAuth${n};`), "./sign-in-source.ts": fileUrl("lib/sign-in-source.ts") };
}
// The hook keeps nothing off the browser; these tests are the browser.
(globalThis as Record<string, unknown>).window ??= globalThis;

type TokenMod = { useAccountToken: () => string | null; tokenNow?: () => string | null };

test("useAccountToken answers the signed-in person's token, and the refreshed one after Supabase refreshes it (the old stand-in answered null)", async () => {
  const a = fakeAuth(as(ANN, "first-token"));
  const holder: { current: Mini | null } = { current: null };
  const react = reactStub(holder);
  const mod = await loadModule<TokenMod>("lib/account-token.ts", tokenStubs(react, a.auth));
  const seen: (string | null)[] = [];
  const m = new Mini(() => ({ type: function Probe() {
    seen.push(mod.useAccountToken());
    return null;
  }, props: {} }));
  holder.current = m;
  m.render();
  await settle();
  assert.equal(seen.at(-1), "first-token");
  a.emit("TOKEN_REFRESHED", as(ANN, "second-token"));
  assert.equal(seen.at(-1), "second-token");
  assert.equal(mod.tokenNow?.(), "second-token");
  a.emit("SIGNED_OUT", null);
  assert.equal(seen.at(-1), null);
});

// ---------------------------------------------------------------------------
// The rankings desk and the player page, with the real hook
// ---------------------------------------------------------------------------

type Call = { fn: string; args: unknown[]; token: string | null | undefined };
type Answer = { ok: true; data: unknown } | { ok: false; status: number; code: string; message: string; fields: string[] };

const commonStub = dataUrl(`
export const GAME_LABEL = { "8-ball": "8-ball", "9-ball": "9-ball" };
export const GAME_OPTIONS = [{ value: "9-ball", label: "9-ball" }];
export const NOT_FARGO = "not fargo";
export const PROVISIONAL_NOTE = "provisional";
export const pct = (n) => String(n);
export const when = (n) => "when " + n;
export function Page(p) { return { type: "page", props: { title: p.title, children: p.children } }; }
`);

async function drawScreen(file: string, rootProps: Record<string, unknown>, a: ReturnType<typeof fakeAuth>, answers: (fn: string, args: unknown[]) => Answer | Promise<Answer>) {
  const holder: { current: Mini | null } = { current: null };
  const react = reactStub(holder);
  const calls: Call[] = [];
  // The player's own appeals (read on their own page) are kept apart, so the exact call
  // lists below stay about the page, the switch and the desk. tests/my-rankings.test.ts
  // checks the appeals read itself.
  const appealReads: Call[] = [];
  const n = ++fakes;
  (globalThis as Record<string, unknown>)[`__rk${n}`] = (fn: string, ...args: unknown[]) => {
    const opts = args.at(-1) as { token?: string | null };
    if (fn === "myAppealsFromServer") {
      appealReads.push({ fn, args: [], token: opts?.token });
      return Promise.resolve({ ok: true, data: { appeals: [] } });
    }
    calls.push({ fn, args: args.slice(0, -1), token: opts?.token });
    return Promise.resolve(answers(fn, args));
  };
  const fns = ["appealsFromServer", "correctOnServer", "decideOnServer", "profileFromServer", "sendResultsOnServer", "appealOnServer", "setPublicOnServer", "myAppealsFromServer"];
  const stubs = {
    ...react,
    "@runout/api/rankings-client": dataUrl(fns.map((f) => `export const ${f} = (...a) => globalThis.__rk${n}(${JSON.stringify(f)}, ...a);`).join("\n")),
    "@/lib/my-rankings": fileUrl("lib/my-rankings.ts"),
    "@/lib/account-token": await moduleUrl("lib/account-token.ts", tokenStubs(react, a.auth)),
    "./common": commonStub,
    "@/components/ui": dataUrl(`export const useNow = () => ${Date.UTC(2027, 0, 10)};`),
  };
  const mod = await loadModule<{ default: (p: Record<string, unknown>) => El }>(file, stubs);
  const m = new Mini(() => ({ type: mod.default, props: rootProps }));
  holder.current = m;
  m.render();
  const page = () => nodes(m.tree).find((x) => x.type === "page");
  const shown = () => `${String(page()?.props.title ?? "")} ${text(m.tree)}`;
  const find = (type: string, words: string) => {
    const found = nodes(m.tree).filter((x) => x.type === type && text(x).includes(words));
    assert.equal(found.length, 1, `one ${type} with "${words}" (page says: ${shown()})`);
    return found[0];
  };
  return { m, calls, appealReads, shown, find };
}

const VENUE = "c0000000-0000-4000-8000-0000000000c1";
const appeal = { id: "ap-1", reason: "The score was 5 to 3, not 3 to 5", player: { id: "p1", name: "Ann" }, match: null, at: 1, status: "open" };

test("the desk: loading reads nothing; a signed-in manager's appeals are read with their token; a refresh sends the new token without reading again", async () => {
  const a = fakeAuth(as(ANN, "ann-1"), { holdGet: true });
  const s = await drawScreen("components/rankings/manage.tsx", { venueId: VENUE }, a, (fn) =>
    fn === "appealsFromServer" ? { ok: true, data: { appeals: [appeal] } } : { ok: true, data: { appeal } },
  );
  assert.match(s.shown(), /Loading/, "nothing says 'sign in' before the session is read");
  assert.equal(s.calls.length, 0, "and nothing is read");
  a.release();
  await settle();
  assert.match(s.shown(), /Rankings desk/);
  assert.match(s.shown(), /The score was 5 to 3/);
  assert.deepEqual(s.calls.map((c) => [c.fn, c.args[0], c.token]), [["appealsFromServer", VENUE, "ann-1"]]);

  a.emit("TOKEN_REFRESHED", as(ANN, "ann-2"));
  await settle();
  assert.equal(s.calls.length, 1, "a refreshed token doesn't read the appeals again");
  (s.find("button", "Reject").props.onClick as () => void)();
  await settle();
  const decide = s.calls.find((c) => c.fn === "decideOnServer");
  assert.ok(decide, "Reject sends the decision");
  assert.equal(decide.token, "ann-2", "with the newest token");
  assert.equal(decide.args[0], "ap-1");
});

test("the desk signed out offers Sign in, back to this desk, and reads nothing", async () => {
  const a = fakeAuth(null);
  const s = await drawScreen("components/rankings/manage.tsx", { venueId: VENUE }, a, () => ({ ok: true, data: { appeals: [] } }));
  await settle();
  assert.match(s.shown(), /Sign in to manage rankings/);
  const link = s.find("a", "Sign in");
  assert.equal(link.props.href, `/account/sign-in?next=${encodeURIComponent(`/rankings/manage/${VENUE}`)}`);
  assert.equal(s.find("a", "leaderboard").props.href, `/rankings?venue=${VENUE}`);
  assert.equal(s.calls.length, 0, "a signed-out visitor's page sends no rankings call at all");
});

test("the desk never shows one person's appeals to the next one signed in on this browser", async () => {
  const a = fakeAuth(as(ANN, "ann-1"));
  let releaseAnn: () => void = () => {};
  const s = await drawScreen("components/rankings/manage.tsx", { venueId: VENUE }, a, async (fn, args) => {
    const token = (args.at(-1) as { token: string }).token;
    if (fn === "appealsFromServer" && token === "ann-1") {
      await new Promise<void>((r) => (releaseAnn = r));
      return { ok: true, data: { appeals: [appeal] } };
    }
    return { ok: false, status: 403, code: "forbidden", message: "no", fields: [] };
  });
  await settle();
  a.emit("SIGNED_IN", as(BOB, "bob-1"));
  await settle();
  releaseAnn();
  await settle();
  assert.deepEqual(s.calls.map((c) => c.token), ["ann-1", "bob-1"], "Bob's sign-in reads the appeals again, with his token");
  assert.doesNotMatch(s.shown(), /The score was 5 to 3/, "Ann's late answer is dropped");
  assert.match(s.shown(), /Only this venue's owner or a manager/);
});

/** Types into the input that `pick` finds, as a person would. */
function typeInto(s: { m: Mini }, pick: (x: El) => boolean, value: string) {
  const box = nodes(s.m.tree).find((x) => x.type === "input" && pick(x));
  assert.ok(box, "the input is on the page");
  (box.props.onChange as (e: unknown) => void)({ target: { value } });
}
const inputs = (s: { m: Mini }) => nodes(s.m.tree).filter((x) => x.type === "input");
const keyBox = (x: El) => x.props.type === "password";
const lookupBox = (x: El) => x.props["aria-label"] === "Player's rankings link";
const deskHistory = [
  { matchId: "m-ann-1", won: true, opponent: { id: "e0000000-0000-4000-8000-0000000000e1", name: "Cara" }, at: 1, gameType: "9-ball", before: 500, after: 510, corrected: false },
];
const deskAnswers = (fn: string): Answer =>
  fn === "appealsFromServer"
    ? { ok: true, data: { appeals: [] } }
    : fn === "profileFromServer"
      ? { ok: true, data: { player: { id: PLAYER, name: "Dee" }, history: deskHistory } }
      : fn === "sendResultsOnServer"
        ? { ok: true, data: { recorded: 4, skipped: 0 } }
        : { ok: true, data: {} };

test("the desk: Find matches, Correct and Send results each send the newest token", async () => {
  const a = fakeAuth(as(ANN, "ann-1"));
  const s = await drawScreen("components/rankings/manage.tsx", { venueId: VENUE }, a, deskAnswers);
  await settle();
  a.emit("TOKEN_REFRESHED", as(ANN, "ann-2"));
  await settle();

  typeInto(s, lookupBox, `https://runout.example/rankings/players/${PLAYER}`);
  (s.find("button", "Find matches").props.onClick as () => void)();
  await settle();
  const lookup = s.calls.find((c) => c.fn === "profileFromServer");
  assert.ok(lookup, "Find matches reads the player");
  assert.deepEqual([lookup.args[0], lookup.token], [PLAYER, "ann-2"], "the player lookup sends the newest token");
  assert.match(s.shown(), /Dee beat Cara/);

  (s.find("button", "Correct this result").props.onClick as () => void)();
  (s.find("button", "Doesn't count").props.onClick as () => void)();
  await settle();
  const correct = s.calls.find((c) => c.fn === "correctOnServer");
  assert.ok(correct, "Doesn't count sends the correction");
  assert.deepEqual([correct.args[0], correct.token], ["m-ann-1", "ann-2"], "Correct sends the newest token");

  typeInto(s, (x) => x.props.autoCapitalize === "none", "ABCD");
  typeInto(s, keyBox, "dir-key-1");
  const form = nodes(s.m.tree).find((x) => x.type === "form");
  assert.ok(form);
  (form.props.onSubmit as (e: unknown) => void)({ preventDefault() {} });
  await settle();
  const send = s.calls.find((c) => c.fn === "sendResultsOnServer");
  assert.ok(send, "Send results sends");
  assert.equal(send.token, "ann-2", "Send results sends the newest token");
  assert.equal(send.args[0], "abcd");
  assert.match(s.shown(), /4 matches recorded/);
});

test("when Bob signs in from another tab, the desk drops Ann's looked-up matches, her typing and her director key", async () => {
  const a = fakeAuth(as(ANN, "ann-1"));
  let releaseLate: () => void = () => {};
  let lookups = 0;
  const s = await drawScreen("components/rankings/manage.tsx", { venueId: VENUE }, a, async (fn) => {
    // Ann's second lookup is still on its way when Bob signs in.
    if (fn === "profileFromServer" && ++lookups === 2) await new Promise<void>((r) => (releaseLate = r));
    return deskAnswers(fn);
  });
  await settle();
  typeInto(s, lookupBox, PLAYER);
  (s.find("button", "Find matches").props.onClick as () => void)();
  await settle();
  assert.match(s.shown(), /Dee beat Cara/, "Ann sees the player's matches");
  typeInto(s, (x) => x.props.autoCapitalize === "none", "abcd");
  typeInto(s, keyBox, "ann-director-key");
  assert.ok(inputs(s).some((x) => x.props.value === "ann-director-key"));
  (s.find("button", "Find matches").props.onClick as () => void)();
  await settle();

  a.emit("SIGNED_IN", as(BOB, "bob-1"));
  await settle();
  assert.match(s.shown(), /Rankings desk/);
  assert.doesNotMatch(s.shown(), /Dee beat Cara|Correct this result/, "Bob doesn't see the matches Ann looked up");
  assert.ok(
    inputs(s).every((x) => x.props.value === "" || x.props.value === undefined),
    `every box is empty for Bob (values: ${JSON.stringify(inputs(s).map((x) => x.props.value))})`,
  );
  releaseLate();
  await settle();
  assert.doesNotMatch(s.shown(), /Dee beat Cara/, "Ann's lookup that answers after Bob signed in is never shown to him");

  // A refreshed token for Bob is the same person: his typing stays.
  typeInto(s, keyBox, "bob-key");
  a.emit("TOKEN_REFRESHED", as(BOB, "bob-2"));
  await settle();
  assert.ok(inputs(s).some((x) => x.props.value === "bob-key"), "a token refresh doesn't wipe what Bob typed");
});

const PLAYER = "d0000000-0000-4000-8000-0000000000d1";
const profile = (isPublic: boolean) => ({
  player: { id: PLAYER, name: "Ann" },
  rating: 520,
  games: 30,
  provisional: false,
  public: isPublic,
  mine: true,
  stats: { played: 1, won: 1, lost: 0, winRate: 1, bestRating: 520, streak: null, recent: [], byGameType: {} },
  history: [{ matchId: "m1", won: true, opponent: { id: null, name: "Hidden player" }, at: 1, gameType: "9-ball", before: 500, after: 520, corrected: false, appealUntil: Date.UTC(2027, 0, 20) }],
});

test("a hidden player's own page: read with their token, Show me on public rankings and Send appeal send the newest token", async () => {
  const a = fakeAuth(as(ANN, "ann-1"), { holdGet: true });
  let isPublic = false;
  const s = await drawScreen("components/rankings/profile.tsx", { playerId: PLAYER }, a, (fn, args) => {
    if (fn === "profileFromServer") return (args.at(-1) as { token?: string }).token ? { ok: true, data: profile(isPublic) } : { ok: false, status: 404, code: "not-found", message: "", fields: [] };
    if (fn === "setPublicOnServer") {
      isPublic = args[0] as boolean;
      return { ok: true, data: { playerId: PLAYER, public: isPublic } };
    }
    return { ok: true, data: { appeal } };
  });
  await settle();
  assert.equal(s.calls.length, 0, "no read before the session is known, or a hidden player would see 404");
  assert.match(s.shown(), /Loading/);
  a.release();
  await settle();
  assert.deepEqual(s.calls.map((c) => [c.fn, c.token]), [["profileFromServer", "ann-1"]]);
  assert.match(s.shown(), /You're not on public leaderboards/);

  a.emit("TOKEN_REFRESHED", as(ANN, "ann-2"));
  await settle();
  assert.equal(s.calls.length, 1, "a refresh alone doesn't read the page again");
  const show = s.find("button", "Show me on public rankings");
  assert.notEqual(show.props.disabled, true, "the switch works on the web now");
  (show.props.onClick as () => void)();
  await settle();
  assert.deepEqual(s.calls.slice(1).map((c) => [c.fn, c.args[0], c.token]), [["setPublicOnServer", true, "ann-2"], ["profileFromServer", PLAYER, "ann-2"]]);
  assert.match(s.shown(), /You're on public leaderboards/);

  (s.find("button", "Something wrong with this result?").props.onClick as () => void)();
  const box = nodes(s.m.tree).find((x) => x.type === "textarea");
  assert.ok(box);
  (box.props.onChange as (e: unknown) => void)({ target: { value: "We played to 5" } });
  const form = nodes(s.m.tree).find((x) => x.type === "form");
  assert.ok(form);
  (form.props.onSubmit as (e: unknown) => void)({ preventDefault() {} });
  await settle();
  const sent = s.calls.find((c) => c.fn === "appealOnServer");
  assert.ok(sent);
  assert.deepEqual([sent.args, sent.token], [["m1", "We played to 5"], "ann-2"]);
  assert.match(s.shown(), /Appeal sent/);
});

test("signed out, a hidden player's page says so and offers a sign-in back to it; the read carries no token", async () => {
  const a = fakeAuth(null);
  const s = await drawScreen("components/rankings/profile.tsx", { playerId: PLAYER }, a, () => ({ ok: false, status: 404, code: "not-found", message: "", fields: [] }));
  await settle();
  assert.deepEqual(s.calls.map((c) => c.token), [null]);
  assert.match(s.shown(), /No rankings here/);
  assert.equal(s.find("a", "sign in").props.href, `/account/sign-in?next=${encodeURIComponent(`/rankings/players/${PLAYER}`)}`);
});

test("a page read sent for Ann that answers after she signs out is never shown", async () => {
  const a = fakeAuth(as(ANN, "ann-1"));
  let hold: (() => void) | null = null;
  let reads = 0;
  const s = await drawScreen("components/rankings/profile.tsx", { playerId: PLAYER }, a, async (fn, args) => {
    const token = (args.at(-1) as { token?: string }).token;
    if (fn === "setPublicOnServer") return { ok: true, data: { playerId: PLAYER, public: true } };
    if (!token) return { ok: false, status: 404, code: "not-found", message: "", fields: [] };
    // Ann's second read (after the switch) waits until she has signed out.
    if (++reads === 2) await new Promise<void>((r) => (hold = r));
    return { ok: true, data: profile(reads === 2) };
  });
  await settle();
  (s.find("button", "Show me on public rankings").props.onClick as () => void)();
  await settle();
  assert.ok(hold, "the read after the switch is waiting");
  a.emit("SIGNED_OUT", null);
  await settle();
  assert.match(s.shown(), /No rankings here/);
  (hold as unknown as () => void)();
  await settle();
  assert.match(s.shown(), /No rankings here/, "Ann's late answer doesn't come back after she signed out");
  assert.doesNotMatch(s.shown(), /Hide me from public rankings/);
});

test("signing out on a signed-in page reads it again without a token and drops the switch", async () => {
  const a = fakeAuth(as(ANN, "ann-1"));
  const s = await drawScreen("components/rankings/profile.tsx", { playerId: PLAYER }, a, (fn, args) =>
    (args.at(-1) as { token?: string }).token ? { ok: true, data: profile(false) } : { ok: false, status: 404, code: "not-found", message: "", fields: [] },
  );
  await settle();
  assert.match(s.shown(), /Show me on public rankings/);
  a.emit("SIGNED_OUT", null);
  await settle();
  assert.deepEqual(s.calls.map((c) => c.token), ["ann-1", null]);
  assert.doesNotMatch(s.shown(), /Show me on public rankings|Hide me from public rankings/, "the signed-out page doesn't keep Ann's switch");
});

test("no rankings screen reads a token any other way, and the stand-in is gone", () => {
  assert.doesNotMatch(read("lib/account-token.ts"), /const none = \(\) => null/);
  for (const f of ["components/rankings/manage.tsx", "components/rankings/profile.tsx"]) {
    const src = read(f);
    assert.match(src, /from "@\/lib\/account-token"/, f);
    assert.doesNotMatch(src, /getSession|localStorage|runout:auth/, `${f} reads the session only through lib/account-token.ts`);
  }
});
