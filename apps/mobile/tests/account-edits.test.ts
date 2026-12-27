// Account edits on the phone (lib/account.ts, lib/link-signups.ts, app/account/index.tsx):
// change your display name (PATCH /api/v1/account), marketing emails on or off
// (PUT /api/v1/account/consents/marketing) showing the current state, and unlink a player
// record with a confirm step (DELETE /api/v1/account/players/:playerId). Each journey covers
// the happy path, a problem caught before sending, the server saying no, offline and signed out.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { ConsentBody, UpdateAccountBody, type AccountReply } from "@runout/api/account-contract";
import { checkDisplayName, CURRENT_VERSIONS, MARKETING_BOX } from "@runout/domain/accounts";
import { createApi, type ApiCall } from "../lib/api.ts";
import {
  ACCOUNT_SECTIONS,
  accountFacts,
  canRename,
  MARKETING_OFF,
  MARKETING_ON,
  NAME_SAVED,
  renameAccount,
  setMarketing,
  unlinkPlayer,
  unlinkQuestion,
  wantsMarketing,
} from "../lib/account.ts";
import { createLinkSignups, type LinkDeps } from "../lib/link-signups.ts";
import { chunkedStorage, type KeyStore } from "../lib/session-store.ts";
import { createSignupCodes } from "../lib/signup-codes.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const BASE = "https://runout-dev.vercel.app";
const TOKEN = "eyJhbGciOiJIUzI1NiJ9.tok-secret-value.sig";
const ANN = "11111111-1111-4111-8111-111111111111";

const consent = (kind: "terms" | "privacy" | "marketing", granted: boolean) => ({
  kind,
  version: CURRENT_VERSIONS[kind],
  granted,
  at: "2026-12-18T15:00:00.000Z",
  current: true,
});

const account = (a: Partial<AccountReply> = {}): AccountReply => ({
  userId: ANN,
  displayName: "Ann Lee",
  createdAt: "2026-12-18T15:00:00.000Z",
  updatedAt: "2026-12-18T15:00:00.000Z",
  roles: ["player"],
  players: [
    { playerId: "p1", name: "Ann L.", linkedAt: "2026-12-19T01:00:00.000Z" },
    { playerId: "p 2/x", name: "Annie", linkedAt: "2026-12-20T01:00:00.000Z" },
  ],
  consents: [consent("terms", true), consent("privacy", true), consent("marketing", false)],
  needsConsent: false,
  versions: { terms: "v1", privacy: "v1", marketing: "v1" },
  ...a,
});

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const apiError = (status: number, code: string, message: string, path?: string) =>
  json(status, { error: { code, message, requestId: "req-1", ...(path ? { fields: [{ path, message }] } : {}) } });

type Seen = { method: string; path: string; body: unknown; authorization: string | null };
/** The newest call's abort signal, so a stand-in that never answers can still stop at the app's timeout. */
let lastSignal: AbortSignal | undefined;

/** A Runout server stand-in. Throwing in `answer` means no answer reached the phone. */
function server(answer: (s: Seen) => Response | Promise<Response>, token: string | null = TOKEN) {
  const seen: Seen[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    const s: Seen = {
      method: init.method ?? "GET",
      path: new URL(url).pathname,
      body: typeof init.body === "string" ? JSON.parse(init.body) : undefined,
      authorization: new Headers(init.headers).get("authorization"),
    };
    seen.push(s);
    lastSignal = init.signal ?? undefined;
    return answer(s);
  }) as unknown as typeof globalThis.fetch;
  const api = createApi({ baseUrl: BASE, fetch, getToken: async () => token, timeoutMs: 50 });
  return { seen, api };
}

const offline = () => {
  throw new TypeError("Network request failed");
};

// ---------------------------------------------------------------------------
// Journey 1: change your display name
// ---------------------------------------------------------------------------

test("name: Save name is pressable only for a different, valid name", () => {
  assert.equal(canRename("Ann Lee", "Ann Lee"), false, "the same name");
  assert.equal(canRename("Ann Lee", "  Ann Lee  "), false, "the same name after trimming");
  assert.equal(canRename("Ann Lee", ""), false, "blank");
  assert.equal(canRename("Ann Lee", "x".repeat(200)), false, "over the name rule");
  assert.equal(canRename("Ann Lee", "Ann Lee-Park"), true);
});

test("name: a new name is cleaned and sent as PATCH /api/v1/account with the sign-in, and the reply's account comes back", async () => {
  const s = server((x) => json(200, { data: { account: account({ displayName: (x.body as { displayName: string }).displayName }) } }));
  const r = await renameAccount(s.api, "Ann Lee", "  Ann Lee-Park ");
  assert.equal(s.seen.length, 1);
  assert.equal(s.seen[0]!.method, "PATCH");
  assert.equal(s.seen[0]!.path, "/api/v1/account");
  assert.equal(s.seen[0]!.authorization, `Bearer ${TOKEN}`);
  const cleaned = checkDisplayName("  Ann Lee-Park ");
  assert.ok(cleaned.ok);
  assert.deepEqual(s.seen[0]!.body, { displayName: cleaned.name });
  assert.ok(UpdateAccountBody.safeParse(s.seen[0]!.body).success, "the body matches the server's contract exactly");
  assert.ok(r.ok);
  assert.equal(r.account.displayName, cleaned.name);
  assert.equal(r.message, NAME_SAVED);
});

test("name: a blank, too-long or unchanged name is refused on the phone and nothing is sent", async () => {
  const s = server(() => json(200, { data: { account: account() } }));
  for (const typed of ["", "   ", "x".repeat(200), "Ann Lee"]) {
    const r = await renameAccount(s.api, "Ann Lee", typed);
    assert.equal(r.ok, false, typed);
    if (!r.ok) {
      assert.equal(r.field, "displayName");
      assert.ok(r.message.length > 0);
    }
  }
  assert.equal(s.seen.length, 0);
});

test("name: the server's refusal is shown under the field, in its own words", async () => {
  const s = server(() => apiError(400, "invalid", "Names can't hold links.", "displayName"));
  const r = await renameAccount(s.api, "Ann Lee", "Ann Lee 2");
  assert.equal(r.ok, false);
  if (!r.ok) {
    assert.equal(r.field, "displayName");
    assert.equal(r.message, "Names can't hold links.");
    assert.equal(r.code, "invalid");
  }
});

test("name: offline says nothing changed; a timeout says it may not have saved", async () => {
  const off = await renameAccount(server(offline).api, "Ann Lee", "Ann Lee 2");
  assert.equal(off.ok, false);
  if (!off.ok) {
    assert.equal(off.code, "offline");
    assert.match(off.message, /nothing changed/i);
    assert.equal(off.field, null);
  }
  // Never answers until the phone gives up (the app aborts the fetch at its timeout).
  const slow = server(() => {
    const signal = lastSignal;
    return new Promise<Response>((_, reject) => signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
  });
  const late = await renameAccount(slow.api, "Ann Lee", "Ann Lee 2");
  assert.equal(late.ok, false);
  if (!late.ok) {
    assert.equal(late.code, "timeout");
    assert.match(late.message, /may not have saved/i);
  }
});

test("name: signed out sends nothing and says to sign in again; a token the server refused says the same", async () => {
  const out = server(() => json(200, { data: { account: account() } }), null);
  const r = await renameAccount(out.api, "Ann Lee", "Ann Lee 2");
  assert.equal(out.seen.length, 0, "no token, no call");
  assert.equal(r.ok, false);
  if (!r.ok) {
    assert.equal(r.code, "not-signed-in");
    assert.match(r.message, /sign in again/i);
  }
  const refused = server(() => apiError(401, "not-signed-in", "Your sign-in ran out."));
  const r2 = await renameAccount(refused.api, "Ann Lee", "Ann Lee 2");
  assert.equal(r2.ok, false);
  if (!r2.ok) assert.equal(r2.code, "not-signed-in", "the screen reloads to signed out on this code");
});

test("name: a reply with no account is a failure, not a blank name", async () => {
  const r = await renameAccount(server(() => json(200, { data: { account: null } })).api, "Ann Lee", "Ann Lee 2");
  assert.equal(r.ok, false);
});

// ---------------------------------------------------------------------------
// Journey 2: marketing emails on or off, showing the current state
// ---------------------------------------------------------------------------

test("emails: the current state is the newest marketing record, off when there is none", () => {
  assert.equal(wantsMarketing(account()), false);
  assert.equal(wantsMarketing(account({ consents: [consent("terms", true), consent("privacy", true), consent("marketing", true)] })), true);
  assert.equal(wantsMarketing(account({ consents: [consent("terms", true), consent("privacy", true)] })), false, "no record means off");
  // The facts list says the same.
  const facts = accountFacts("ann@example.com", account({ consents: [consent("marketing", true)] }));
  assert.equal(facts.find((f) => f.label.startsWith("Email me"))?.value, "Yes");
});

test("emails: turning on sends PUT /api/v1/account/consents/marketing { granted: true, version } and shows the new state", async () => {
  const s = server((x) => json(200, { data: { account: account({ consents: [consent("terms", true), consent("privacy", true), consent("marketing", (x.body as { granted: boolean }).granted)] }) } }));
  const on = await setMarketing(s.api, true);
  assert.equal(s.seen[0]!.method, "PUT");
  assert.equal(s.seen[0]!.path, "/api/v1/account/consents/marketing");
  assert.deepEqual(s.seen[0]!.body, { granted: true, version: MARKETING_BOX.version }, "a yes names the version of the words shown (D-A12)");
  assert.ok(ConsentBody.safeParse(s.seen[0]!.body).success);
  assert.equal(s.seen[0]!.authorization, `Bearer ${TOKEN}`);
  assert.ok(on.ok);
  assert.equal(wantsMarketing(on.account), true);
  assert.equal(on.message, MARKETING_ON);

  const off = await setMarketing(s.api, false);
  assert.deepEqual(s.seen[1]!.body, { granted: false });
  assert.ok(off.ok);
  assert.equal(wantsMarketing(off.account), false);
  assert.equal(off.message, MARKETING_OFF);
  assert.equal(s.seen.length, 2, "one call per change, and nothing else (no email is sent from the phone)");
});

test("emails: the server saying no, offline and signed out all leave the state as it was", async () => {
  const no = await setMarketing(server(() => apiError(429, "rate-limited", "Too many changes. Try again in a minute.")).api, true);
  assert.equal(no.ok, false);
  if (!no.ok) assert.equal(no.message, "Too many changes. Try again in a minute.");
  const off = await setMarketing(server(offline).api, true);
  assert.equal(off.ok, false);
  if (!off.ok) assert.equal(off.code, "offline");
  const out = server(() => json(200, { data: { account: account() } }), null);
  const signedOut = await setMarketing(out.api, true);
  assert.equal(out.seen.length, 0);
  assert.equal(signedOut.ok, false);
  if (!signedOut.ok) assert.equal(signedOut.code, "not-signed-in");
});

// ---------------------------------------------------------------------------
// Journey 3: unlink a player record, with a confirm step
// ---------------------------------------------------------------------------

test("unlink: the confirm step names the player and says what stays", () => {
  const q = unlinkQuestion({ name: "Ann L." });
  assert.equal(q.title, "Unlink Ann L.?");
  assert.match(q.detail, /results stay/i);
  assert.match(q.detail, /link this player again/i);
  assert.equal(q.confirm, "Unlink");
});

test("unlink: sends DELETE /api/v1/account/players/:id with the id encoded, and the reply's account comes back", async () => {
  const s = server(() => json(200, { data: { account: account({ players: [account().players[0]!] }) } }));
  const r = await unlinkPlayer(s.api, { playerId: "p 2/x", name: "Annie" });
  assert.equal(s.seen.length, 1);
  assert.equal(s.seen[0]!.method, "DELETE");
  assert.equal(s.seen[0]!.path, "/api/v1/account/players/p%202%2Fx");
  assert.equal(s.seen[0]!.body, undefined, "no body");
  assert.equal(s.seen[0]!.authorization, `Bearer ${TOKEN}`);
  assert.ok(r.ok);
  assert.deepEqual(
    r.account.players.map((p) => p.playerId),
    ["p1"],
  );
  assert.equal(r.message, "Annie is no longer linked to your account.");
});

test("unlink: not linked any more, offline and signed out are failures with their own words", async () => {
  const gone = await unlinkPlayer(server(() => apiError(404, "not-found", "That player isn't linked to your account.", "playerId")).api, { playerId: "p1", name: "Ann L." });
  assert.equal(gone.ok, false);
  if (!gone.ok) {
    assert.equal(gone.code, "not-found", "the screen reloads the account on this code");
    assert.equal(gone.message, "That player isn't linked to your account.");
  }
  const off = await unlinkPlayer(server(offline).api, { playerId: "p1", name: "Ann L." });
  assert.equal(off.ok, false);
  if (!off.ok) assert.match(off.message, /nothing changed/i);
  const out = server(() => json(200, { data: { account: account() } }), null);
  const signedOut = await unlinkPlayer(out.api, { playerId: "p1", name: "Ann L." });
  assert.equal(out.seen.length, 0);
  assert.equal(signedOut.ok, false);
});

// The phone's link offer after an unlink: the sign-up goes back to My sign-ups' by-hand list.

function fakeStore(): KeyStore {
  const map = new Map<string, string>();
  return {
    async getItemAsync(k) {
      return map.get(k) ?? null;
    },
    async setItemAsync(k, v) {
      map.set(k, v);
    },
    async deleteItemAsync(k) {
      map.delete(k);
    },
  };
}

async function linkFlow() {
  const store = fakeStore();
  const codes = createSignupCodes(store);
  await codes.put({ eventId: "evt001", code: "0".repeat(31) + "1", name: "Ann Lee", at: "2026-12-20T20:00:00.000Z" });
  await codes.put({ eventId: "evt002", code: "0".repeat(31) + "2", name: "Ann Lee", at: "2026-12-21T20:00:00.000Z" });
  const sent: string[] = [];
  const api: LinkDeps["api"] = {
    post: (async (_path: string, body: unknown) => {
      const eventId = (body as { eventId: string }).eventId;
      sent.push(eventId);
      return { ok: true, status: 200, data: { playerId: `p-${eventId}`, name: "Ann", already: false } } as ApiCall<unknown>;
    }) as LinkDeps["api"]["post"],
  };
  const flow = createLinkSignups({ codes, store, api, session: async () => ({ userId: ANN, token: "ann-token" }) });
  return { flow, sent, store };
}

test("unlink: the phone's sign-up for that player goes back to the by-hand list, and the card doesn't ask again", async () => {
  const { flow, sent } = await linkFlow();
  await flow.link(ANN, ["evt001", "evt002"]);
  assert.equal((await flow.offer(ANN)).linked, 2);
  assert.equal(await flow.forget(ANN, "p-evt001"), true);
  const offer = await flow.offer(ANN);
  assert.equal(offer.linked, 1);
  assert.deepEqual(
    offer.unlinked.map((u) => u.eventId),
    ["evt001"],
    "linkable again by hand",
  );
  assert.deepEqual(offer.ask, [], "no new card for a player the person just unlinked");
  assert.equal(offer.unlinked[0]!.mine, true, "still this account's on this phone");
  assert.equal(sent.length, 2, "forget sends nothing");
  // Linking it again by hand works.
  await flow.link(ANN, ["evt001"]);
  assert.equal((await flow.offer(ANN)).linked, 2);
});

test("unlink: a player this phone never linked changes nothing on the phone", async () => {
  const { flow } = await linkFlow();
  await flow.link(ANN, ["evt001"]);
  assert.equal(await flow.forget(ANN, "p-elsewhere"), false);
  assert.equal((await flow.offer(ANN)).linked, 1);
});

test("unlink: a record saved before this change (no player ids) still reads", async () => {
  const { flow, store } = await linkFlow();
  await chunkedStorage(store).setItem(`runout:link-signups:${ANN}`, JSON.stringify({ linked: ["evt001"], declined: [], refused: [] }));
  const offer = await flow.offer(ANN);
  assert.equal(offer.linked, 1);
  assert.equal(await flow.forget(ANN, "p-evt001"), false, "no id to find it by, so it stays as it was");
});

// ---------------------------------------------------------------------------
// The Account screen
// ---------------------------------------------------------------------------

const screen = readFileSync(join(root, "app/account/index.tsx"), "utf8");

test("screen: name, player records and emails sit above the facts, and Delete stays on the screen", () => {
  assert.deepEqual(ACCOUNT_SECTIONS.slice(0, 3), ["name", "players", "emails"]);
  assert.ok(ACCOUNT_SECTIONS.includes("delete"));
  for (const s of ["name:", "players:", "emails:"]) assert.ok(screen.includes(s), `the screen renders ${s}`);
});

test("screen: Unlink opens a confirm step first; only its own button sends", () => {
  // The row's Unlink only opens the question.
  assert.match(screen, /onPress=\{\(\) => setAsking\(p\.playerId\)\}/);
  // The confirm step's button is the one that calls unlinkPlayer, and Keep it closes the question.
  assert.match(screen, /variant="destructive"[^>]*onPress=\{\(\) => void unlink\(p\)\}/);
  assert.match(screen, /onPress=\{\(\) => setAsking\(null\)\}[\s\S]{0,40}Keep it/);
  assert.match(screen, /unlinkAndForget\(deps\.api, account\.userId, player, forgetUnlinked\)/, "the phone's offer list follows the unlink");
});

test("screen: every edit shows busy, keeps one call at a time and handles signed out", () => {
  assert.match(screen, /once\(\(\) => run\(fn\)\)/, "one call at a time (fix-366-marketing-tap pins the guard)");
  assert.match(screen, /"Saving"/);
  assert.match(screen, /onDone=\{applyEdit\}/, "signed out reloads via useAccount's applyEdit (reloadsAfter in lib/account.ts)");
  assert.match(screen, /<CheckRow checked=\{on\} disabled=\{busy\}/, "the box shows the account's current state");
});
