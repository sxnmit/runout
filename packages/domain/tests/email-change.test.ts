// The sign-in email change's shared rules (decision 0042): the new address's check, the
// device's note, and what the screen shows from the server's answer and that note, so a
// taken address and a free one look the same on screen, before and after a reload.

import test from "node:test";
import assert from "node:assert/strict";
import {
  cancelEmail,
  checkNewEmail,
  EMAIL_AUDIT_ACTIONS,
  EMAIL_CHANGE_CANCELLED,
  EMAIL_CHANGE_SENT,
  EMAIL_SAME,
  emailChanged,
  emailView,
  loadEmail,
  PENDING_SHOWN_MS,
  readEmailNote,
  sendEmailChange,
  type EmailCall,
  type EmailDeps,
  type EmailNote,
} from "../src/email-change.ts";

const ANN = "00000000-0000-4000-8000-0000000000a1";
const NOW = Date.parse("2026-12-25T12:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();

test("checkNewEmail: the sign-in form's rule, cleaned, and not the current address in any letter case", () => {
  assert.deepEqual(checkNewEmail(" New@Example.COM ", "ann@example.com"), { ok: true, email: "new@example.com" });
  assert.deepEqual(checkNewEmail("ANN@example.com", "ann@example.com"), { ok: false, message: EMAIL_SAME });
  assert.deepEqual(checkNewEmail("ann@example.com", " Ann@Example.com "), { ok: false, message: EMAIL_SAME });
  assert.equal(checkNewEmail("nope", "ann@example.com").ok, false);
  assert.equal(checkNewEmail("", null).ok, false);
  assert.equal(checkNewEmail(42, null).ok, false);
  assert.deepEqual(checkNewEmail("a@b.co", null), { ok: true, email: "a@b.co" });
});

test("readEmailNote keeps only a whole note for this account", () => {
  const note: EmailNote = { userId: ANN, email: "new@example.com", at: iso(NOW) };
  assert.deepEqual(readEmailNote(JSON.stringify(note), ANN), note);
  assert.deepEqual(readEmailNote(JSON.stringify({ ...note, email: " NEW@example.com" }), ANN), note);
  assert.equal(readEmailNote(JSON.stringify(note), "someone-else"), null);
  for (const raw of [null, "", "{", "null", "[]", JSON.stringify({ ...note, at: "soon" }), JSON.stringify({ ...note, email: "x" }), JSON.stringify({ userId: ANN })]) {
    assert.equal(readEmailNote(raw, ANN), null, String(raw));
  }
});

test("emailView: a newer waiting change on the server wins; without one, this device's own fresh request shows the same way", () => {
  const server = { email: "ann@example.com", pending: null };
  const note: EmailNote = { userId: ANN, email: "new@example.com", at: iso(NOW - 60_000) };
  const waiting = { email: "ann@example.com", pending: { email: "new@example.com", sentAt: iso(NOW - 60_000) } };
  // Free address: Supabase marks it waiting. Taken address: it doesn't. With the device's note, both read the same.
  const free = emailView(waiting, note, NOW);
  const taken = emailView(server, note, NOW);
  assert.deepEqual(free.pending, taken.pending);
  assert.deepEqual([free.changed, taken.changed], [null, null]);
  assert.deepEqual([free.keepNote, taken.keepNote], [true, true]);
  // No note, nothing waiting.
  assert.deepEqual(emailView(server, null, NOW), { email: "ann@example.com", pending: null, changed: null, keepNote: false });
  // A change asked for on another device since: the server's address shows, the old note goes.
  const other = emailView({ email: "ann@example.com", pending: { email: "other@example.com", sentAt: iso(NOW) } }, note, NOW);
  assert.deepEqual([other.pending?.email, other.keepNote], ["other@example.com", false]);
});

test("emailView: older than PENDING_SHOWN_MS neither is shown, and the note goes", () => {
  const old = NOW - PENDING_SHOWN_MS - 1;
  const note: EmailNote = { userId: ANN, email: "new@example.com", at: iso(old) };
  const v = emailView({ email: "ann@example.com", pending: { email: "new@example.com", sentAt: iso(old) } }, note, NOW);
  assert.deepEqual(v, { email: "ann@example.com", pending: null, changed: null, keepNote: false });
  const justIn = emailView({ email: "ann@example.com", pending: null }, { ...note, at: iso(NOW - PENDING_SHOWN_MS + 1000) }, NOW);
  assert.equal(justIn.pending?.email, "new@example.com");
  // A note dated in the future (a wrong device clock) is not trusted.
  assert.equal(emailView({ email: "ann@example.com", pending: null }, { ...note, at: iso(NOW + 3_600_000) }, NOW).pending, null);
});

test("emailView: once the sign-in email is the note's address, say so once and drop the note", () => {
  const note: EmailNote = { userId: ANN, email: "new@example.com", at: iso(NOW - 60_000) };
  assert.deepEqual(emailView({ email: "New@example.com", pending: null }, note, NOW), { email: "New@example.com", pending: null, changed: "new@example.com", keepNote: false });
});

test("the audit actions are the two 0233 allows, with no address in their names", () => {
  assert.deepEqual([...EMAIL_AUDIT_ACTIONS], ["account.email_change_requested", "account.email_change_cancelled"]);
});

// ---------------------------------------------------------------------------
// The screens' steps, with a fake server that answers a taken address like a sent one
// ---------------------------------------------------------------------------

function world(opts: { taken?: string[]; failGet?: boolean; brokenStore?: boolean } = {}) {
  const auth = { email: "ann@example.com", pending: null as { email: string; sentAt: string } | null };
  const store = new Map<string, string>();
  let now = NOW;
  const sent: string[] = [];
  const ok = (): EmailCall => ({ ok: true, data: { email: auth.email, pending: auth.pending } });
  const deps: EmailDeps = {
    userId: ANN,
    read: async () => (opts.failGet ? { ok: false, code: "offline", message: "Couldn't reach Runout." } : ok()),
    change: async (email) => {
      sent.push(email);
      const reply: EmailCall = { ok: true, data: { email: auth.email, pending: { email, sentAt: iso(now) } } };
      // Supabase marks a free address as waiting; a taken one it doesn't (and sends nothing).
      if (!opts.taken?.includes(email)) auth.pending = { email, sentAt: iso(now) };
      return reply;
    },
    cancel: async () => {
      auth.pending = null;
      return ok();
    },
    note: {
      get: async () => {
        if (opts.brokenStore) throw new Error("keychain locked");
        return store.get("note") ?? null;
      },
      set: async (v) => {
        if (opts.brokenStore) throw new Error("keychain locked");
        store.set("note", v);
      },
      remove: async () => {
        store.delete("note");
      },
    },
    now: () => now,
  };
  return { deps, auth, store, sent, tick: (ms: number) => (now += ms), confirm: () => ((auth.email = auth.pending!.email), (auth.pending = null)) };
}

test("send then reload: a taken address and a free one show the same waiting line, on the same device", async () => {
  const free = world();
  const taken = world({ taken: ["shared@example.com"] });
  for (const w of [free, taken]) {
    const s = await sendEmailChange(w.deps, "Shared@Example.com", "ann@example.com");
    assert.ok(s.ok);
    assert.deepEqual(s.said, { ok: true, message: EMAIL_CHANGE_SENT, field: null });
  }
  free.tick(5 * 60_000);
  taken.tick(5 * 60_000);
  const a = await loadEmail(free.deps);
  const b = await loadEmail(taken.deps);
  assert.ok(a.ok && b.ok);
  assert.deepEqual(a.view.pending?.email, "shared@example.com");
  assert.deepEqual(a.view.pending?.email, b.view.pending?.email);
  assert.deepEqual([a.said, b.said], [null, null]);
});

test("waiting B, then taken C: a reload shows C, exactly as after waiting B, then free C (the server's older B never wins)", async () => {
  // This stand-in keeps B on a taken C, as Supabase does where the server can't clear it.
  const free = world();
  const taken = world({ taken: ["c@example.com"] });
  const views = [];
  for (const w of [free, taken]) {
    assert.ok((await sendEmailChange(w.deps, "b@example.com", "ann@example.com")).ok);
    w.tick(5 * 60_000);
    const second = await sendEmailChange(w.deps, "c@example.com", "ann@example.com");
    assert.ok(second.ok && second.view.pending?.email === "c@example.com");
    w.tick(5 * 60_000);
    const reload = await loadEmail(w.deps);
    assert.ok(reload.ok);
    views.push({ pending: reload.view.pending?.email, said: reload.said, keepNote: reload.view.keepNote });
  }
  assert.equal(taken.auth.pending?.email, "b@example.com", "the stand-in still holds B");
  assert.deepEqual(views[0], { pending: "c@example.com", said: null, keepNote: true });
  assert.deepEqual(views[1], views[0]);
});

test("emailView: the newer of the server's waiting change and the note shows, whichever it is", () => {
  const note: EmailNote = { userId: ANN, email: "c@example.com", at: iso(NOW - 60_000) };
  const older = emailView({ email: "ann@example.com", pending: { email: "b@example.com", sentAt: iso(NOW - 10 * 60_000) } }, note, NOW);
  assert.deepEqual([older.pending, older.keepNote], [{ email: "c@example.com", sentAt: note.at }, true]);
  const newer = emailView({ email: "ann@example.com", pending: { email: "d@example.com", sentAt: iso(NOW - 1_000) } }, note, NOW);
  assert.deepEqual([newer.pending?.email, newer.keepNote], ["d@example.com", false]);
});

test("send checks the address first and sends nothing on a problem; the server's refusal keeps its field", async () => {
  const w = world();
  const same = await sendEmailChange(w.deps, "ANN@example.com", "ann@example.com");
  assert.deepEqual(same, { ok: false, said: { ok: false, message: EMAIL_SAME, field: "email" } });
  assert.deepEqual(w.sent, []);
  w.deps.change = async () => ({ ok: false, code: "rate-limited", message: "You just asked for a link. Try again in 2 minutes.", field: null });
  assert.deepEqual(await sendEmailChange(w.deps, "new@example.com", "ann@example.com"), { ok: false, said: { ok: false, message: "You just asked for a link. Try again in 2 minutes.", field: null } });
  assert.equal(w.store.size, 0, "no note for a refused request");
  w.deps.change = async () => ({ ok: false, code: "invalid", message: "That doesn't look like an email address", field: "email" });
  const bad = await sendEmailChange(w.deps, "new@example.com", "ann@example.com");
  assert.equal(!bad.ok && bad.said.field, "email");
});

test("after the link is opened, the next load says the new address once, then the note is gone", async () => {
  const w = world();
  await sendEmailChange(w.deps, "new@example.com", "ann@example.com");
  w.confirm();
  const first = await loadEmail(w.deps);
  assert.ok(first.ok);
  assert.deepEqual([first.view.email, first.view.pending, first.said?.message], ["new@example.com", null, emailChanged("new@example.com")]);
  assert.equal(w.store.size, 0);
  const second = await loadEmail(w.deps);
  assert.ok(second.ok && second.said === null);
});

test("cancel clears the waiting line and the note, for a taken address too", async () => {
  const w = world({ taken: ["shared@example.com"] });
  await sendEmailChange(w.deps, "shared@example.com", "ann@example.com");
  const c = await cancelEmail(w.deps);
  assert.ok(c.ok);
  assert.deepEqual([c.view.pending, c.said?.message], [null, EMAIL_CHANGE_CANCELLED]);
  assert.equal(w.store.size, 0);
  const again = await loadEmail(w.deps);
  assert.ok(again.ok && again.view.pending === null);
});

test("a day later the waiting line goes for both; a failed read says why; a locked store only loses the note", async () => {
  const w = world({ taken: ["shared@example.com"] });
  await sendEmailChange(w.deps, "shared@example.com", "ann@example.com");
  w.tick(PENDING_SHOWN_MS);
  const later = await loadEmail(w.deps);
  assert.ok(later.ok && later.view.pending === null);
  assert.equal(w.store.size, 0);

  const down = world({ failGet: true });
  assert.deepEqual(await loadEmail(down.deps), { ok: false, said: { ok: false, message: "Couldn't reach Runout.", field: null } });

  const locked = world({ brokenStore: true });
  const s = await sendEmailChange(locked.deps, "new@example.com", "ann@example.com");
  assert.ok(s.ok && s.view.pending?.email === "new@example.com");
  const l = await loadEmail(locked.deps);
  assert.ok(l.ok && l.view.pending?.email === "new@example.com", "the server's waiting change still shows");
});
