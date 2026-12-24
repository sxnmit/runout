// PH2 sign-up and waiting list: the logic behind /signup/<event id> (lib/signup.ts).
// Written before the code (test-first). Each block names the acceptance line it covers,
// from "PH2 Sign-up and waiting list" in the phone slices plan.
import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkSignup, type SignupInput } from "@runout/domain/signup";
import type { SignupSummary } from "@runout/api/contract";
import { createApi } from "../lib/api.ts";
import type { KeyStore } from "../lib/session-store.ts";
import { createSignupCodes } from "../lib/signup-codes.ts";
import { webUrl } from "../lib/links.ts";
import {
  buttonState,
  confirmation,
  createSignupSender,
  emptyForm,
  failureMessage,
  fieldErrors,
  LEGAL_LINKS,
  legalUrl,
  memberPriceLine,
  legalPageOpener,
  openLegalPage,
  toSignupBody,
  waitingLine,
  type SignupForm,
  type SendState,
} from "../lib/signup.ts";

const BASE = "https://runout-dev.vercel.app";
const EVENT = "ph2event01";
const CODE = "0123456789abcdef0123456789abcdef";

const form = (f: Partial<SignupForm> = {}): SignupForm => ({ ...emptyForm(), name: "Ann Lee", phone: "905-555-0101", ...f });

const summary = (s: Partial<SignupSummary> = {}): SignupSummary => ({
  open: true,
  cap: 16,
  name: "Thursday 9-Ball",
  date: "2026-12-24",
  entryFee: 30,
  started: false,
  confirmed: [],
  waitlisted: 0,
  ...s,
});

function memoryStore(): KeyStore & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    async getItemAsync(k) {
      return values.get(k) ?? null;
    },
    async setItemAsync(k, v) {
      values.set(k, v);
    },
    async deleteItemAsync(k) {
      values.delete(k);
    },
  };
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

type Seen = { url: string; method: string; body: string | undefined };

/** A server stand-in: `answer` gets each request in turn; throwing means no answer reached the phone. */
function fakeServer(answer: (seen: Seen, n: number) => Response | Promise<Response>) {
  const seen: Seen[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    const s = { url: String(url), method: String(init.method), body: init.body as string | undefined };
    seen.push(s);
    return answer(s, seen.length);
  }) as unknown as typeof globalThis.fetch;
  return { api: createApi({ baseUrl: BASE, fetch }), seen };
}

const noWait = async () => {};

// ---------------------------------------------------------------------------
// The body sent is exactly SignupBody: every field present, numbers or null.

test("the body is every SignupBody field, as typed, numbers parsed and blanks null", () => {
  assert.deepEqual(toSignupBody(form({ email: "ann@example.com", fargoRating: "512", skill: "5", fargoId: "12345" })), {
    name: "Ann Lee",
    phone: "905-555-0101",
    email: "ann@example.com",
    fargoRating: 512,
    skill: 5,
    fargoId: "12345",
  });
  assert.deepEqual(toSignupBody(form()), { name: "Ann Lee", phone: "905-555-0101", email: "", fargoRating: null, skill: null, fargoId: "" });
});

// ---------------------------------------------------------------------------
// Acceptance 4: field errors use checkSignup's words, shown on the field.

/** The web form's own reading of the same fields (apps/events/components/join.tsx toInput). */
const webInput = (f: SignupForm): SignupInput => ({
  name: f.name,
  phone: f.phone,
  email: f.email,
  fargoRating: f.fargoRating === "" ? null : Number(f.fargoRating),
  skill: f.skill === "" ? null : Number(f.skill),
  fargoId: f.fargoId,
});

const BAD: { form: SignupForm; on: Partial<Record<keyof SignupForm, true>> }[] = [
  { form: form({ name: "" }), on: { name: true } },
  { form: form({ name: "x".repeat(61) }), on: { name: true } },
  { form: form({ name: "Ann\u200bLee" }), on: { name: true } },
  { form: form({ phone: "" }), on: { phone: true } },
  { form: form({ phone: "call me" }), on: { phone: true } },
  { form: form({ email: "ann@" }), on: { email: true } },
  { form: form({ fargoRating: "50" }), on: { fargoRating: true } },
  { form: form({ fargoRating: "abc" }), on: { fargoRating: true } },
  { form: form({ fargoRating: "512.5" }), on: { fargoRating: true } },
  { form: form({ skill: "10" }), on: { skill: true } },
  { form: form({ skill: "0" }), on: { skill: true } },
  { form: form({ fargoId: "12a" }), on: { fargoId: true } },
  {
    form: { name: "", phone: "", email: "nope", fargoRating: "1000", skill: "12", fargoId: "x" },
    on: { name: true, phone: true, email: true, fargoRating: true, skill: true, fargoId: true },
  },
];

test("each bad input gets checkSignup's exact words, on its own field, as the web form reads it", () => {
  for (const { form: f, on } of BAD) {
    const errors = fieldErrors(f);
    const web = checkSignup(webInput(f));
    assert.ok(web.length > 0, `the web form refuses ${JSON.stringify(f)}`);
    // Same messages, no more and no fewer.
    assert.deepEqual(Object.values(errors).sort(), [...web].sort(), JSON.stringify(f));
    // Each on the field it is about, and only there.
    assert.deepEqual(Object.keys(errors).sort(), Object.keys(on).sort(), JSON.stringify(f));
  }
});

test("a valid form has no field errors", () => {
  assert.deepEqual(fieldErrors(form()), {});
  assert.deepEqual(fieldErrors(form({ email: "ann@example.com", fargoRating: "100", skill: "9", fargoId: "1" })), {});
});

test("a bad form is never sent", async () => {
  const { api, seen } = fakeServer(() => json(200, { data: { status: "confirmed", code: CODE } }));
  const codes = createSignupCodes(memoryStore());
  const result = await createSignupSender({ api, codes, wait: noWait }).send(EVENT, form({ phone: "" }));
  assert.equal(result.kind, "invalid");
  assert.equal(seen.length, 0);
  assert.deepEqual(result.kind === "invalid" && result.errors, { phone: "Enter your phone number so the host can reach you" });
});

test("the server's own field problems go on the fields too", async () => {
  const message = "That does not look like an email address";
  const { api } = fakeServer(() => json(400, { error: { code: "invalid", message: `${message}.`, fields: [{ path: "", message }] } }));
  const result = await createSignupSender({ api, codes: createSignupCodes(memoryStore()), wait: noWait }).send(EVENT, form());
  assert.equal(result.kind, "invalid");
  assert.deepEqual(result.kind === "invalid" && result.errors, { email: message });
});

// ---------------------------------------------------------------------------
// Acceptance 1: "You're in", the code saved in the codes store, never logged, shown or in a URL.

/** Runs `work` with every console method recorded. */
async function capturingConsole<T>(work: () => Promise<T>): Promise<{ value: T; printed: string }> {
  const methods = ["log", "info", "warn", "error", "debug", "trace"] as const;
  const saved = methods.map((m) => console[m]);
  const out: string[] = [];
  for (const m of methods) console[m] = (...args: unknown[]) => void out.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
  try {
    return { value: await work(), printed: out.join("\n") };
  } finally {
    methods.forEach((m, i) => (console[m] = saved[i]));
  }
}

test("a valid form on an open event with spots answers You're in and saves the code", async () => {
  const { api, seen } = fakeServer((s) =>
    s.method === "POST" ? json(200, { data: { status: "confirmed", code: CODE } }) : json(200, { data: summary({ confirmed: ["Ann Lee"] }) }),
  );
  const store = memoryStore();
  const codes = createSignupCodes(store);
  const { value: result, printed } = await capturingConsole(() => createSignupSender({ api, codes, wait: noWait }).send(EVENT, form()));

  assert.equal(result.kind, "done");
  if (result.kind !== "done") return;
  assert.equal(result.reply.status, "confirmed");
  const saved = await codes.get(EVENT);
  assert.equal(saved?.code, CODE);
  assert.equal(saved?.name, "Ann Lee");

  const view = confirmation(result, { entryFee: 30, memberLine: null });
  assert.equal(view.title, "You're in");

  // Never logged, never shown, never in an address.
  assert.ok(!printed.includes(CODE), "the code is never logged");
  assert.ok(!JSON.stringify(view).includes(CODE), "the code is never on screen");
  for (const s of seen) assert.ok(!s.url.includes(CODE), `the code is never in an address: ${s.url}`);
  // The POST went to the sign-up route with the form's body.
  const post = seen.find((s) => s.method === "POST");
  assert.equal(post?.url, `${BASE}/api/v1/events/${EVENT}/signups`);
  assert.deepEqual(JSON.parse(post!.body!), toSignupBody(form()));
});

test("the result the screen keeps holds no code", async () => {
  const { api } = fakeServer((s) => (s.method === "POST" ? json(200, { data: { status: "confirmed", code: CODE } }) : json(200, { data: summary() })));
  const result = await createSignupSender({ api, codes: createSignupCodes(memoryStore()), wait: noWait }).send(EVENT, form());
  assert.ok(!JSON.stringify(result).includes(CODE), "the screen's state never holds the code");
});

test("a reply with no code (a database without codes) still answers You're in and saves nothing", async () => {
  const { api } = fakeServer((s) => (s.method === "POST" ? json(200, { data: { status: "confirmed" } }) : json(200, { data: summary() })));
  const codes = createSignupCodes(memoryStore());
  const result = await createSignupSender({ api, codes, wait: noWait }).send(EVENT, form());
  assert.equal(result.kind, "done");
  assert.equal(confirmation(result as never, { entryFee: 30, memberLine: null }).title, "You're in");
  assert.equal(await codes.get(EVENT), null);
});

test("You're in says the entry and the member price line when there is one", () => {
  const done = { kind: "done", reply: { status: "confirmed" }, summary: summary() } as const;
  const plain = confirmation(done, { entryFee: 30, memberLine: null });
  assert.ok(plain.lines.some((l) => l.includes("$30")));
  const member = confirmation(done, { entryFee: 30, memberLine: "Member price at Shy Lounge: $24 (you save $6). Show your membership to the host when you pay." });
  assert.ok(member.lines.includes("Member price at Shy Lounge: $24 (you save $6). Show your membership to the host when you pay."));
});

test("the member price line matches the web's words", () => {
  assert.equal(
    memberPriceLine({ cents: 2400, member: true, venueName: "Shy Lounge" }, 3000),
    "Member price at Shy Lounge: $24 (you save $6). Show your membership to the host when you pay.",
  );
  assert.equal(memberPriceLine({ cents: 2250, member: true, venueName: null }, 3000), "Member price: $22.50 (you save $7.50). Show your membership to the host when you pay.");
  assert.equal(memberPriceLine({ cents: 3000, member: false, venueName: "Shy Lounge" }, 3000), null);
  assert.equal(memberPriceLine({ cents: 3000, member: true, venueName: "Shy Lounge" }, 3000), null);
});

// ---------------------------------------------------------------------------
// Acceptance 2: a full event's button reads "Join the waiting list"; the confirmation shows the count.

test("the button reads Register with spots, Join the waiting list when full", () => {
  assert.deepEqual(buttonState(summary({ cap: 2, confirmed: ["A"] })), { kind: "open", label: "Register", full: false });
  assert.deepEqual(buttonState(summary({ cap: null, confirmed: ["A", "B", "C"] })), { kind: "open", label: "Register", full: false });
  assert.deepEqual(buttonState(summary({ cap: 2, confirmed: ["A", "B"] })), { kind: "open", label: "Join the waiting list", full: true });
  assert.deepEqual(buttonState(summary({ cap: 2, confirmed: ["A", "B", "C"] })), { kind: "open", label: "Join the waiting list", full: true });
});

test("a closed, started or missing sign-up has no button and says why", () => {
  for (const s of [null, summary({ open: false }), summary({ started: true })]) {
    const state = buttonState(s);
    assert.equal(state.kind, "closed");
    assert.ok(state.kind === "closed" && state.message.length > 0);
  }
  assert.deepEqual(buttonState(summary({ started: true })), { kind: "closed", message: "This tournament has already started." });
  assert.deepEqual(buttonState(summary({ open: false })), { kind: "closed", message: "Sign-ups are closed for now." });
});

test("the waiting list confirmation shows how many are waiting", async () => {
  const { api } = fakeServer((s) =>
    s.method === "POST" ? json(200, { data: { status: "waitlisted", code: CODE } }) : json(200, { data: summary({ cap: 2, confirmed: ["A", "B"], waitlisted: 3 }) }),
  );
  const result = await createSignupSender({ api, codes: createSignupCodes(memoryStore()), wait: noWait }).send(EVENT, form());
  assert.equal(result.kind, "done");
  const view = confirmation(result as never, { entryFee: 30, memberLine: null });
  assert.equal(view.title, "You're on the waiting list");
  assert.ok(view.lines.includes(waitingLine(3)), JSON.stringify(view));
});

test("the waiting line counts people in plain words", () => {
  assert.equal(waitingLine(1), "You're the only one on the waiting list.");
  assert.equal(waitingLine(2), "2 people are on the waiting list, counting you.");
  assert.equal(waitingLine(7), "7 people are on the waiting list, counting you.");
});

// ---------------------------------------------------------------------------
// Acceptance 3: "listed" has no code and no hint about a spot.

test("a phone already on the list is told so, with no code saved and no hint about a spot", async () => {
  const { api } = fakeServer((s) => (s.method === "POST" ? json(200, { data: { status: "listed", privateLinks: true } }) : json(200, { data: summary({ cap: 2, confirmed: ["A", "B"], waitlisted: 4 }) })));
  const codes = createSignupCodes(memoryStore());
  const result = await createSignupSender({ api, codes, wait: noWait }).send(EVENT, form());
  assert.equal(result.kind, "done");
  assert.equal(await codes.get(EVENT), null, "no code is saved for a listed answer");
  const view = confirmation(result as never, { entryFee: 30, memberLine: "Member price: $24 (you save $6). Show your membership to the host when you pay." });
  assert.equal(view.title, "You're already on the list");
  const words = [view.title, ...view.lines].join(" ");
  assert.doesNotMatch(words, /you're in|waiting list|waiting|\$30|member price|counting you/i, "nothing says whether that person has a spot");
  // The same words whether the event is full or not.
  const other = confirmation({ kind: "done", reply: { status: "listed" }, summary: summary() }, { entryFee: 30, memberLine: null });
  assert.deepEqual(other, view);
});

// ---------------------------------------------------------------------------
// Acceptance 5 (phone side): offline waits and says so; a retry sends the very same body.

test("Register while offline waits, says so, and sends when the connection is back", async () => {
  let up = false;
  const { api, seen } = fakeServer((s) => {
    if (!up) throw new TypeError("Network request failed");
    return s.method === "POST" ? json(200, { data: { status: "confirmed", code: CODE } }) : json(200, { data: summary() });
  });
  const states: SendState[] = [];
  let waits = 0;
  const wait = async () => {
    waits += 1;
    if (waits === 2) up = true;
  };
  const codes = createSignupCodes(memoryStore());
  const result = await createSignupSender({ api, codes, wait }).send(EVENT, form(), (s) => states.push(s));
  assert.equal(result.kind, "done");
  const waiting = states.filter((s) => s.kind === "waiting");
  assert.ok(waiting.length >= 1, "the screen is told it is waiting");
  assert.match(waiting[0].kind === "waiting" ? waiting[0].message : "", /offline|connection/i);
  const posts = seen.filter((s) => s.method === "POST");
  assert.equal(posts.length, 3);
  assert.ok(posts.every((p) => p.body === posts[0].body), "every try sends the same body");
  assert.equal((await codes.get(EVENT))?.code, CODE);
});

test("a timeout is tried again with the same body, and a listed answer then is shown as listed", async () => {
  const { api, seen } = fakeServer((s, n) => {
    if (s.method === "POST" && n === 1) throw new TypeError("Network request failed");
    return s.method === "POST" ? json(200, { data: { status: "listed", privateLinks: true } }) : json(200, { data: summary() });
  });
  const states: SendState[] = [];
  const result = await createSignupSender({ api, codes: createSignupCodes(memoryStore()), wait: noWait }).send(EVENT, form(), (s) => states.push(s));
  assert.equal(result.kind, "done");
  assert.equal(result.kind === "done" && result.reply.status, "listed");
  const posts = seen.filter((s) => s.method === "POST");
  assert.equal(posts.length, 2);
  assert.equal(posts[0].body, posts[1].body);
});

test("sending can be stopped while it waits", async () => {
  const { api } = fakeServer(() => {
    throw new TypeError("Network request failed");
  });
  const stop = new AbortController();
  let waits = 0;
  const wait = async () => {
    waits += 1;
    if (waits === 3) stop.abort();
  };
  const result = await createSignupSender({ api, codes: createSignupCodes(memoryStore()), wait }).send(EVENT, form(), undefined, stop.signal);
  assert.equal(result.kind, "cancelled");
});

test("two taps on Register at once send one sign-up", async () => {
  let posts = 0;
  const { api } = fakeServer(async (s) => {
    if (s.method === "POST") posts += 1;
    await new Promise((r) => setTimeout(r, 5));
    return s.method === "POST" ? json(200, { data: { status: "confirmed", code: CODE } }) : json(200, { data: summary() });
  });
  const sender = createSignupSender({ api, codes: createSignupCodes(memoryStore()), wait: noWait });
  const [a, b] = await Promise.all([sender.send(EVENT, form()), sender.send(EVENT, form())]);
  assert.equal(posts, 1);
  assert.equal(a.kind, "done");
  assert.equal(b.kind, "busy");
});

// ---------------------------------------------------------------------------
// Acceptance 6: rate-limited uses Retry-After in plain words; refused shows the server's words.

test("rate-limited shows a plain wait message from Retry-After, and is not retried", async () => {
  const { api, seen } = fakeServer(() =>
    json(429, { error: { code: "rate-limited", message: "Too many sign-ups came from this connection. Try again in 2 minutes." } }, { "retry-after": "45" }),
  );
  const result = await createSignupSender({ api, codes: createSignupCodes(memoryStore()), wait: noWait }).send(EVENT, form());
  assert.equal(result.kind, "failed");
  assert.equal(result.kind === "failed" && result.message, "Too many sign-ups from here. Wait 45 seconds and try again.");
  assert.equal(seen.filter((s) => s.method === "POST").length, 1);
});

test("the wait message reads seconds, minutes, or a minute when Retry-After is missing", () => {
  const limited = (retryAfter?: number) => ({ ok: false as const, code: "rate-limited" as const, message: "x", field: null, status: 429, retryAfter });
  assert.equal(failureMessage(limited(1)), "Too many sign-ups from here. Wait 1 second and try again.");
  assert.equal(failureMessage(limited(59)), "Too many sign-ups from here. Wait 59 seconds and try again.");
  assert.equal(failureMessage(limited(60)), "Too many sign-ups from here. Wait 1 minute and try again.");
  assert.equal(failureMessage(limited(61)), "Too many sign-ups from here. Wait 2 minutes and try again.");
  assert.equal(failureMessage(limited(600)), "Too many sign-ups from here. Wait 10 minutes and try again.");
  assert.equal(failureMessage(limited(undefined)), "Too many sign-ups from here. Wait a minute and try again.");
});

test("refused shows the server's message as is", async () => {
  const message = "This event has reached its sign-up limit.";
  const { api, seen } = fakeServer(() => json(422, { error: { code: "refused", message } }));
  const result = await createSignupSender({ api, codes: createSignupCodes(memoryStore()), wait: noWait }).send(EVENT, form());
  assert.deepEqual(result, { kind: "failed", code: "refused", message });
  assert.equal(seen.filter((s) => s.method === "POST").length, 1);
});

test("other failures use the server wrapper's words and are not retried", async () => {
  const { api, seen } = fakeServer(() => json(503, { error: { code: "unavailable", message: "Runout can't reach its database right now. Nothing was saved." } }));
  const result = await createSignupSender({ api, codes: createSignupCodes(memoryStore()), wait: noWait }).send(EVENT, form());
  assert.deepEqual(result, { kind: "failed", code: "unavailable", message: "Runout can't reach its database right now. Nothing was saved." });
  assert.equal(seen.filter((s) => s.method === "POST").length, 1);
});

// ---------------------------------------------------------------------------
// The old path, only when the route answers use-legacy.

test("use-legacy falls back to the old sign-up path, and only then", async () => {
  const { api } = fakeServer((s) => (s.method === "POST" ? new Response("", { status: 404 }) : json(200, { data: summary() })));
  const calls: unknown[] = [];
  const legacy = async (eventId: string, body: unknown) => {
    calls.push({ eventId, body });
    return { ok: true as const, value: { status: "confirmed" as const, code: CODE } };
  };
  const codes = createSignupCodes(memoryStore());
  const result = await createSignupSender({ api, codes, wait: noWait, legacy }).send(EVENT, form());
  assert.equal(result.kind, "done");
  assert.deepEqual(calls, [{ eventId: EVENT, body: toSignupBody(form()) }]);
  assert.equal((await codes.get(EVENT))?.code, CODE);

  const ok = fakeServer((s) => (s.method === "POST" ? json(200, { data: { status: "confirmed", code: CODE } }) : json(200, { data: summary() })));
  calls.length = 0;
  await createSignupSender({ api: ok.api, codes: createSignupCodes(memoryStore()), wait: noWait, legacy }).send(EVENT, form());
  assert.equal(calls.length, 0, "the old path is not used when the route answers");
});

test("the old path's refusal is shown in its own words", async () => {
  const { api } = fakeServer(() => new Response("", { status: 404 }));
  const legacy = async () => ({ ok: false as const, reason: "refused" as const, error: "Sign-ups are closed." });
  const result = await createSignupSender({ api, codes: createSignupCodes(memoryStore()), wait: noWait, legacy }).send(EVENT, form());
  assert.deepEqual(result, { kind: "failed", code: "refused", message: "Sign-ups are closed." });
});

// ---------------------------------------------------------------------------
// Acceptance 7: Privacy and Terms open the web pages in an in-app browser.

test("Privacy and Terms point at the web pages", () => {
  assert.deepEqual(
    LEGAL_LINKS.map((l) => l.label),
    ["Privacy", "Terms"],
  );
  assert.equal(legalUrl("privacy"), "https://runout-dev.vercel.app/privacy");
  assert.equal(legalUrl("terms"), "https://runout-dev.vercel.app/terms");
  // Built on the web site (UI QA PH2-1), so a web build or EXPO_PUBLIC_RUNOUT_WEB_URL moves them with it.
  assert.equal(legalUrl("privacy"), webUrl("/privacy"));
  assert.equal(legalUrl("terms"), webUrl("/terms"));
  assert.equal(legalUrl("privacy", "https://runout.example"), "https://runout.example/privacy");
  assert.equal(legalUrl("terms", "http://192.168.1.20:8081"), "http://192.168.1.20:8081/terms");
});

test("Privacy and Terms follow EXPO_PUBLIC_RUNOUT_WEB_URL when it is set (UI QA PH2-1)", () => {
  // Node has no page and no setting, so the default origin above equals the old fixed address.
  // A fresh process with the setting proves the default really comes from lib/links.ts.
  const signup = new URL("../lib/signup.ts", import.meta.url).href;
  const out = execFileSync(
    process.execPath,
    ["--conditions=react-server", "--input-type=module", "-e", `const m = await import(${JSON.stringify(signup)}); console.log(JSON.stringify([m.legalUrl("privacy"), m.legalUrl("terms")]));`],
    { env: { ...process.env, EXPO_PUBLIC_RUNOUT_WEB_URL: "https://runout.example" }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
  assert.deepEqual(JSON.parse(out.trim().split("\n").pop() ?? ""), ["https://runout.example/privacy", "https://runout.example/terms"]);
});

test("a legal page opens through the in-app browser opener", async () => {
  const opened: string[] = [];
  await openLegalPage("terms", async (url) => void opened.push(url));
  assert.deepEqual(opened, ["https://runout-dev.vercel.app/terms"]);
});

function fakeOpeners(browserFails = false) {
  const calls: string[] = [];
  const deps = {
    browser: {
      async openBrowserAsync(url: string, options?: { dismissButtonStyle?: string; showTitle?: boolean }) {
        calls.push(`sheet ${url} ${options?.dismissButtonStyle}`);
        if (browserFails) throw new Error("No matching browser activity found");
        return { type: "dismiss" };
      },
    },
    newTab: (url: string) => void calls.push(`tab ${url}`),
    outside: async (url: string) => void calls.push(`outside ${url}`),
  };
  return { deps, calls };
}

test("on a phone, Privacy and Terms open in the in-app browser sheet, never the phone's browser", async () => {
  for (const platform of ["ios", "android"]) {
    const { deps, calls } = fakeOpeners();
    const open = legalPageOpener(platform, deps);
    await openLegalPage("privacy", open);
    await openLegalPage("terms", open);
    assert.deepEqual(calls, [
      "sheet https://runout-dev.vercel.app/privacy close",
      "sheet https://runout-dev.vercel.app/terms close",
    ], platform);
  }
});

test("a phone with no in-app browser falls back to its own browser; the web build opens a new tab", async () => {
  const phone = fakeOpeners(true);
  await openLegalPage("terms", legalPageOpener("android", phone.deps));
  assert.deepEqual(phone.calls, ["sheet https://runout-dev.vercel.app/terms close", "outside https://runout-dev.vercel.app/terms"]);
  const web = fakeOpeners();
  await openLegalPage("privacy", legalPageOpener("web", web.deps));
  assert.deepEqual(web.calls, ["tab https://runout-dev.vercel.app/privacy"]);
});

test("the sign-up screen opens legal pages through expo-web-browser", () => {
  const screen = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../app/signup/[id]/index.tsx"), "utf8");
  assert.match(screen, /import \* as WebBrowser from "expo-web-browser";/);
  assert.match(screen, /legalPageOpener\(Platform\.OS, \{\s*browser: WebBrowser,/);
  // The phone's own browser is only the fallback inside legalPageOpener.
  assert.equal((screen.match(/Linking\.openURL\(/g) ?? []).length, 1);
  assert.match(screen, /outside: \(url\) => Linking\.openURL\(url\)/);
});
