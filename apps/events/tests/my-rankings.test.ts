// My rankings on the web (/rankings/me, components/rankings/mine.tsx) and the
// player's own rankings page (components/rankings/profile.tsx), audit gaps
// "web has no My rankings or My appeals" and "a hidden player's own page reads
// like a stranger's". The screens are drawn with a stand-in Supabase Auth and
// every call to the account and rankings routes is recorded, so these check
// what is read, with whose token, and what each person sees.
//
// Privacy: a stranger never sees the owner-only words, a page that isn't yours
// reads no appeals, and one person's answers never show for the next one
// signed in on this browser.

import test from "node:test";
import assert from "node:assert/strict";
import type { MyAppealReply, PlayerMatchReply } from "@runout/api/rankings";
import type { AuthWatch } from "../lib/sign-in-source.ts";
import { appealOutcome, MY_APPEALS_WORDS, MY_RANKINGS_WORDS, myAppealsView, myPlayerId, myRankingsView, NOT_LISTED, NOTHING_RATED_YET, ONLY_YOU } from "../lib/my-rankings.ts";
import { dataUrl, fileUrl, loadModule, Mini, moduleUrl, nodes, reactStub, settle, text, type El } from "./mini-react.ts";

type Session = { access_token: string; user: { id: string } } | null;
const ANN = "aaaaaaaa-0000-4000-8000-000000000001";
const BOB = "bbbbbbbb-0000-4000-8000-000000000002";
const ANN_PLAYER = "d0000000-0000-4000-8000-0000000000d1";
const ANN_OLDER = "d0000000-0000-4000-8000-0000000000d0";
const BOB_PLAYER = "d0000000-0000-4000-8000-0000000000d2";
const as = (userId: string, token: string): Session => ({ access_token: token, user: { id: userId } });

/** A stand-in for supabase-js's auth (as in account-token.test.ts). */
function fakeAuth(first: Session, opts: { holdGet?: boolean } = {}) {
  let session = first;
  const listeners = new Set<(event: string, s: Session) => void>();
  let release: () => void = () => {};
  const auth: AuthWatch = {
    async getSession() {
      const stored = session;
      if (opts.holdGet) await new Promise<void>((r) => (release = r));
      return { data: { session: stored } };
    },
    onAuthStateChange(cb) {
      listeners.add(cb as (event: string, s: Session) => void);
      return { data: { subscription: { unsubscribe: () => void listeners.delete(cb as (event: string, s: Session) => void) } } };
    },
  };
  return {
    auth,
    release: () => release(),
    emit(event: string, s: Session) {
      session = s;
      for (const l of [...listeners]) l(event, s);
    },
  };
}
(globalThis as Record<string, unknown>).window ??= globalThis;

// ---------------------------------------------------------------------------
// The words and the choice of record (pure)
// ---------------------------------------------------------------------------

test("My rankings opens the oldest linked record, as the rankings routes take it", () => {
  assert.equal(myPlayerId([]), null);
  assert.equal(myPlayerId(null), null);
  assert.equal(
    myPlayerId([
      { playerId: ANN_PLAYER, linkedAt: "2026-12-20T00:00:00Z" },
      { playerId: ANN_OLDER, linkedAt: "2026-11-01T00:00:00Z" },
    ]),
    ANN_OLDER,
  );
  const ok = (account: unknown) => ({ ok: true as const, data: { account } as never });
  assert.deepEqual(myRankingsView(ok(null)), { kind: "no-account" });
  assert.deepEqual(myRankingsView(ok({ players: [] })), { kind: "none" });
  assert.deepEqual(myRankingsView(ok({ players: [{ playerId: ANN_PLAYER, linkedAt: "x" }] })), { kind: "player", playerId: ANN_PLAYER });
  assert.deepEqual(myRankingsView({ ok: false, code: "not-signed-in", message: "x", field: null, status: 401 }), { kind: "signed-out" });
  assert.deepEqual(myRankingsView({ ok: false, code: "offline", message: "No connection", field: null, status: 0 }), { kind: "error", message: "No connection" });
});

const match = (over: Partial<PlayerMatchReply> = {}): PlayerMatchReply => ({
  id: "m1",
  playedAt: Date.UTC(2026, 11, 12),
  venueId: "v1",
  gameType: "9-ball",
  a: { id: ANN_PLAYER, name: "Ann" },
  b: { id: null, name: "Hidden player" },
  winnerSide: "b",
  voided: false,
  corrected: false,
  ...over,
});
const myAppeal = (over: Partial<MyAppealReply> = {}): MyAppealReply => ({
  id: "ap1",
  matchId: "m1",
  status: "open",
  reason: "I won the hill game",
  openedAt: Date.UTC(2026, 11, 13),
  player: { id: ANN_PLAYER, name: "Ann" },
  match: match(),
  ...over,
});

test("each appeal says what happened, and the hall's note shows only once it's decided", () => {
  assert.deepEqual(appealOutcome(myAppeal()), { label: "Open", body: MY_APPEALS_WORDS.open, note: null });
  assert.equal(appealOutcome(myAppeal({ note: "should not show" })).note, null, "an open appeal shows no note");
  assert.deepEqual(appealOutcome(myAppeal({ status: "rejected", note: "Score sheet says 5-3" })), { label: "Rejected", body: MY_APPEALS_WORDS.rejected, note: "Score sheet says 5-3" });
  assert.equal(appealOutcome(myAppeal({ status: "upheld", note: "n", match: match({ voided: true }) })).body, MY_APPEALS_WORDS.upheldVoid);
  assert.equal(appealOutcome(myAppeal({ status: "upheld", note: "n", match: match({ corrected: true, winnerSide: "a" }) })).body, "Upheld. The hall changed the result: Ann won.");
  // A hidden opponent made the winner is still Hidden player, never a name.
  assert.equal(appealOutcome(myAppeal({ status: "upheld", note: "n", match: match({ corrected: true, b: { id: null, name: "" }, winnerSide: "b" }) })).body, "Upheld. The hall changed the result: Hidden player won.");
  assert.equal(appealOutcome(myAppeal({ status: "upheld", note: "n" })).body, MY_APPEALS_WORDS.upheldSame);
});

test("the appeals list stays out of the way for an older server or a signed-out read", () => {
  assert.deepEqual(myAppealsView(undefined), { kind: "loading" });
  for (const code of ["not-found", "use-legacy", "not-signed-in"]) assert.deepEqual(myAppealsView({ ok: false, status: 404, code, message: "", fields: [] }), { kind: "off" });
  assert.deepEqual(myAppealsView({ ok: false, status: 0, code: "offline", message: "No connection", fields: [] }), { kind: "error", message: "No connection" });
  assert.deepEqual(myAppealsView({ ok: true, data: { appeals: [] } }), { kind: "empty" });
});

// ---------------------------------------------------------------------------
// The screens
// ---------------------------------------------------------------------------

type Call = { fn: string; args: unknown[]; token: string | null | undefined };
type Answer = { ok: true; data: unknown } | { ok: false; status: number; code: string; message: string; fields?: string[]; field?: null };
let fakes = 0;

const commonStub = dataUrl(`
export const GAME_LABEL = { "8-ball": "8-ball", "9-ball": "9-ball" };
export const NOT_FARGO = "not fargo";
export const PROVISIONAL_NOTE = "provisional";
export const pct = (n) => String(n);
export const when = (n) => "when " + n;
export function Page(p) { return { type: "page", props: { eyebrow: p.eyebrow, title: p.title, children: p.children } }; }
`);

async function draw(file: string, rootProps: Record<string, unknown>, a: ReturnType<typeof fakeAuth>, answers: (fn: string, args: unknown[]) => Answer | Promise<Answer>) {
  const holder: { current: Mini | null } = { current: null };
  const react = reactStub(holder);
  const calls: Call[] = [];
  const n = ++fakes;
  const g = globalThis as Record<string, unknown>;
  g[`__mr${n}`] = (fn: string, ...args: unknown[]) => {
    const opts = args.at(-1) as { token?: string | null };
    calls.push({ fn, args: args.slice(0, -1), token: opts?.token });
    return Promise.resolve(answers(fn, args));
  };
  // The account client: accountClient(token).get() is recorded as "account.get" with that token.
  g[`__acct${n}`] = (token: string) => ({ get: () => (g[`__mr${n}`] as (...x: unknown[]) => Promise<unknown>)("account.get", { token }) });
  const fns = ["profileFromServer", "setPublicOnServer", "appealOnServer", "myAppealsFromServer"];
  const tn = ++fakes;
  g[`__fakeAuth${tn}`] = { auth: a.auth };
  const stubs: Record<string, string> = {
    ...react,
    "@runout/api/rankings-client": dataUrl(fns.map((f) => `export const ${f} = (...a) => globalThis.__mr${n}(${JSON.stringify(f)}, ...a);`).join("\n")),
    "@runout/api/account-client": dataUrl(`export const accountClient = (t) => globalThis.__acct${n}(t);`),
    "@/lib/account-token": await moduleUrl("lib/account-token.ts", { ...react, "./auth.ts": dataUrl(`export const authClient = () => globalThis.__fakeAuth${tn};`), "./sign-in-source.ts": fileUrl("lib/sign-in-source.ts") }),
    "@/lib/my-rankings": fileUrl("lib/my-rankings.ts"),
    "./common": commonStub,
    "@/components/ui": dataUrl(`export const useNow = () => ${Date.UTC(2026, 11, 20)};`),
  };
  stubs["./profile"] = await moduleUrl("components/rankings/profile.tsx", stubs);
  const mod = await loadModule<{ default: (p: Record<string, unknown>) => El }>(file, stubs);
  const m = new Mini(() => ({ type: mod.default, props: rootProps }));
  holder.current = m;
  m.render();
  const page = () => nodes(m.tree).find((x) => x.type === "page");
  const shown = () => `${String(page()?.props.eyebrow ?? "")} | ${String(page()?.props.title ?? "")} | ${text(m.tree)}`;
  const find = (type: string, words: string) => {
    const found = nodes(m.tree).filter((x) => x.type === type && text(x).includes(words));
    assert.equal(found.length, 1, `one ${type} with "${words}" (page says: ${shown()})`);
    return found[0];
  };
  return { m, calls, shown, find, page };
}

const profile = (over: { id?: string; name?: string; isPublic?: boolean; mine?: boolean; history?: unknown[] } = {}) => ({
  player: { id: over.id ?? ANN_PLAYER, name: over.name ?? "Ann" },
  rating: 520,
  games: 3,
  provisional: true,
  public: over.isPublic ?? false,
  mine: over.mine ?? true,
  stats: { played: 1, won: 0, lost: 1, winRate: 0, bestRating: 520, streak: null, recent: [], byGameType: {} },
  history: over.history ?? [{ matchId: "m1", won: false, opponent: { id: null, name: "Hidden player" }, at: 1, gameType: "9-ball", before: 530, after: 520, corrected: false, appealUntil: Date.UTC(2026, 11, 26) }],
});
const NOT_FOUND: Answer = { ok: false, status: 404, code: "not-found", message: "There is no such player.", fields: [] };
const account = (players: { playerId: string; linkedAt: string }[]) => ({ ok: true as const, data: { account: { userId: ANN, displayName: "Ann", players } } });

test("/rankings/me signed out: says why and offers Sign in back to it, and reads nothing", async () => {
  const a = fakeAuth(null);
  const s = await draw("components/rankings/mine.tsx", {}, a, () => NOT_FOUND);
  await settle();
  assert.match(s.shown(), new RegExp(MY_RANKINGS_WORDS.signedOut));
  assert.equal(s.find("a", "Sign in").props.href, `/account/sign-in?next=${encodeURIComponent("/rankings/me")}`);
  assert.deepEqual(s.calls, [], "a signed-out visitor sends no account or rankings call");
});

test("/rankings/me opens the signed-in player's own page, hidden or not, with their appeals, all with their token", async () => {
  const a = fakeAuth(as(ANN, "ann-1"));
  const appeals = [
    myAppeal({ id: "ap2", matchId: "m1", status: "rejected", note: "Score sheet says 5-3", decidedAt: Date.UTC(2026, 11, 14), openedAt: Date.UTC(2026, 11, 13) }),
  ];
  const s = await draw("components/rankings/mine.tsx", {}, a, (fn) =>
    fn === "account.get"
      ? account([{ playerId: ANN_PLAYER, linkedAt: "2026-12-01T00:00:00Z" }])
      : fn === "profileFromServer"
        ? { ok: true, data: profile() }
        : fn === "myAppealsFromServer"
          ? { ok: true, data: { appeals } }
          : NOT_FOUND,
  );
  await settle();
  assert.deepEqual(
    s.calls.map((c) => [c.fn, c.args[0] ?? null, c.token]),
    [
      ["account.get", null, "ann-1"],
      ["profileFromServer", ANN_PLAYER, "ann-1"],
      ["myAppealsFromServer", null, "ann-1"],
    ],
  );
  assert.equal(s.page()?.props.eyebrow, "My rankings");
  assert.equal(s.page()?.props.title, "Ann");
  // Hidden from public leaderboards: the owner's page says so first, and the switch is the main button.
  assert.match(s.shown(), new RegExp(ONLY_YOU));
  const show = s.find("button", "Show me on public rankings");
  assert.match(String(show.props.className), /primary/);
  // The appeals list: the outcome and the hall's reason.
  assert.match(s.shown(), /Your appeals/);
  assert.match(s.shown(), /Rejected\. The result stays as recorded\./);
  assert.match(s.shown(), /Score sheet says 5-3/);
  assert.match(s.shown(), /You said: .I won the hill game/);
  // The appealed match says so and offers no second appeal (the server refuses one anyway).
  assert.match(s.shown(), /Appeal rejected/);
  assert.equal(nodes(s.m.tree).filter((x) => x.type === "button" && text(x).includes("Something wrong")).length, 0);
});

test("an owner with nothing rated sees their own empty-page words, not a stranger's", async () => {
  const a = fakeAuth(as(ANN, "ann-1"));
  const s = await draw("components/rankings/profile.tsx", { playerId: ANN_PLAYER }, a, (fn) =>
    fn === "profileFromServer" ? { ok: true, data: profile({ history: [] }) } : { ok: true, data: { appeals: [] } },
  );
  await settle();
  assert.match(s.shown(), new RegExp(NOTHING_RATED_YET.replace(/[.']/g, ".")));
  assert.doesNotMatch(s.shown(), new RegExp(NOT_LISTED.slice(0, 30)));
  assert.match(s.shown(), /You haven.t appealed a result/);
});

test("sending an appeal reads the appeals again, so the match shows it as open", async () => {
  const a = fakeAuth(as(ANN, "ann-1"));
  let sent = false;
  const s = await draw("components/rankings/profile.tsx", { playerId: ANN_PLAYER }, a, (fn) => {
    if (fn === "profileFromServer") return { ok: true, data: profile({ isPublic: true }) };
    if (fn === "appealOnServer") {
      sent = true;
      return { ok: true, data: { appeal: {} } };
    }
    return { ok: true, data: { appeals: sent ? [myAppeal()] : [] } };
  });
  await settle();
  assert.doesNotMatch(s.shown(), new RegExp(ONLY_YOU), "a public owner's page doesn't say only they can see it");
  (s.find("button", "Something wrong with this result?").props.onClick as () => void)();
  const box = nodes(s.m.tree).find((x) => x.type === "textarea");
  assert.ok(box);
  (box.props.onChange as (e: unknown) => void)({ target: { value: "I won the hill game" } });
  (nodes(s.m.tree).find((x) => x.type === "form")!.props.onSubmit as (e: unknown) => void)({ preventDefault() {} });
  await settle();
  assert.deepEqual(
    s.calls.filter((c) => c.fn === "myAppealsFromServer").map((c) => c.token),
    ["ann-1", "ann-1"],
    "read once for the page and once after the appeal",
  );
  assert.match(s.shown(), /Appeal open/);
  assert.match(s.shown(), new RegExp(MY_APPEALS_WORDS.open.replace(/'/g, ".")));
});

test("/rankings/me with no player linked, or no account yet, says what to do", async () => {
  for (const [reply, title] of [
    [account([]), MY_RANKINGS_WORDS.none],
    [{ ok: true as const, data: { account: null } }, MY_RANKINGS_WORDS.noAccount],
  ] as const) {
    const a = fakeAuth(as(ANN, "ann-1"));
    const s = await draw("components/rankings/mine.tsx", {}, a, (fn) => (fn === "account.get" ? reply : NOT_FOUND));
    await settle();
    assert.equal(s.page()?.props.title, title);
    assert.equal(s.find("a", title === MY_RANKINGS_WORDS.none ? "Link a player record" : "Go to your account").props.href, "/account");
    assert.deepEqual(s.calls.map((c) => c.fn), ["account.get"], "no rankings read without a player");
  }
});

test("privacy: a stranger's page never shows the owner's words, reads no appeals, and a signed-in stranger is pointed to their own page", async () => {
  // Bob, signed in, opens Ann's hidden page: the server says 404, as for a player with no matches.
  const a = fakeAuth(as(BOB, "bob-1"));
  const s = await draw("components/rankings/profile.tsx", { playerId: ANN_PLAYER }, a, (fn) => (fn === "profileFromServer" ? NOT_FOUND : { ok: true, data: { appeals: [myAppeal()] } }));
  await settle();
  assert.match(s.shown(), new RegExp(NOT_LISTED.slice(0, 30)));
  assert.doesNotMatch(s.shown(), new RegExp(ONLY_YOU), "only the owner is told the page is theirs alone");
  assert.doesNotMatch(s.shown(), /Your appeals|hill game|Show me on public rankings/);
  assert.equal(s.find("a", "Open My rankings").props.href, "/rankings/me");
  assert.deepEqual(s.calls.map((c) => c.fn), ["profileFromServer"], "nothing about appeals is read on someone else's page");

  // Bob opens Ann's public page: her page, but not his, so still no appeals read and no switch.
  const b = fakeAuth(as(BOB, "bob-1"));
  const t = await draw("components/rankings/profile.tsx", { playerId: ANN_PLAYER }, b, (fn) =>
    fn === "profileFromServer" ? { ok: true, data: profile({ isPublic: true, mine: false }) } : { ok: true, data: { appeals: [myAppeal()] } },
  );
  await settle();
  assert.deepEqual(t.calls.map((c) => c.fn), ["profileFromServer"]);
  assert.doesNotMatch(t.shown(), /Your appeals|Only you|Hide me|Show me|Something wrong/);
});

test("privacy: Ann's account answer, late after Bob signs in, never opens Ann's page for Bob", async () => {
  const a = fakeAuth(as(ANN, "ann-1"));
  let releaseAnn: () => void = () => {};
  const s = await draw("components/rankings/mine.tsx", {}, a, async (fn, args) => {
    const token = (args.at(-1) as { token?: string }).token;
    if (fn === "account.get" && token === "ann-1") {
      await new Promise<void>((r) => (releaseAnn = r));
      return account([{ playerId: ANN_PLAYER, linkedAt: "2026-12-01T00:00:00Z" }]);
    }
    if (fn === "account.get") return { ok: true, data: { account: { userId: BOB, displayName: "Bob", players: [{ playerId: BOB_PLAYER, linkedAt: "2026-12-02T00:00:00Z" }] } } };
    if (fn === "profileFromServer") return { ok: true, data: profile({ id: args[0] as string, name: args[0] === BOB_PLAYER ? "Bob" : "Ann" }) };
    return { ok: true, data: { appeals: [] } };
  });
  await settle();
  a.emit("SIGNED_IN", as(BOB, "bob-1"));
  await settle();
  releaseAnn();
  await settle();
  assert.equal(s.page()?.props.title, "Bob");
  const reads = s.calls.filter((c) => c.fn === "profileFromServer");
  assert.deepEqual(reads.map((c) => [c.args[0], c.token]), [[BOB_PLAYER, "bob-1"]], "Ann's record is never read, with anyone's token");

  // And signing out drops Bob's page at once.
  a.emit("SIGNED_OUT", null);
  await settle();
  assert.doesNotMatch(s.shown(), /Bob/);
  assert.match(s.shown(), new RegExp(MY_RANKINGS_WORDS.signedOut));
});
