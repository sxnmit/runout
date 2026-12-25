// Changing the email a person signs in with (decision 0042). Supabase Auth runs the change:
// it emails a confirm link to the new address (and, with secure email change on, one to the
// current address too) and swaps the address only once the links are opened. Runout's server
// sends the request for the person (so it can count and audit it), and these rules decide
// what the account screens say, on the web and on the phone, in the same words.
//
// The screen never shows whether an address belongs to another account: the server answers a
// taken address exactly as a sent one, and the screen's "waiting for you to confirm" line
// comes from what this device asked for, not only from what Supabase holds, so a reload
// looks the same in both cases (emailView).

import { checkEmail } from "./accounts.ts";

/** The audit log's two entries for an email change: ids only, never an address. */
export const EMAIL_AUDIT_ACTIONS = ["account.email_change_requested", "account.email_change_cancelled"] as const;
export type EmailAuditAction = (typeof EMAIL_AUDIT_ACTIONS)[number];

/** How long a waiting change is shown, from when it was asked for. Supabase's confirm links expire well before this. */
export const PENDING_SHOWN_MS = 24 * 60 * 60 * 1000;

/** What a sent request says, the same whether or not the address is free. */
export const EMAIL_CHANGE_SENT =
  "Check the new address for a confirm link. If an email also comes to your current address, open that link too. Nothing changes until then.";
/** The line under a waiting change. */
export const NOTHING_CHANGES_YET = "Nothing changes until you open the confirm link. Until then you still sign in with your current email.";
export const EMAIL_CHANGE_CANCELLED = "Cancelled. You still sign in with your current email.";
export const EMAIL_SAME = "That's already the email you sign in with.";
export const EMAIL_CHANGE_OFF = "Changing your sign-in email isn't switched on here yet.";
export const EMAIL_CHANGE_TOO_SOON = (wait: string) => `You just asked for a link. Try again ${wait}.`;
export const EMAIL_CHANGE_BUSY = "Too many emails are going out right now. Nothing was changed. Try again later.";
export const EMAIL_CHANGE_CANT_CANCEL =
  "This change can't be cancelled here. You can ignore the email: nothing changes unless its link is opened.";
export const emailChanged = (email: string) => `You now sign in with ${email}.`;

/** The new address, checked like the sign-in form's, and not the current one. */
export function checkNewEmail(raw: unknown, current: string | null): { ok: true; email: string } | { ok: false; message: string } {
  const email = checkEmail(raw);
  if (!email.ok) return email;
  if (current && email.email === current.trim().toLowerCase()) return { ok: false, message: EMAIL_SAME };
  return email;
}

/** When a link was asked for, in the device's own time and language: "Dec 25, 3:04 PM". */
export function sentLabel(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  return new Date(t).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/** The waiting line: the address in full, so the person can check it before opening anything. */
export const waitingFor = (email: string, sentAt: string) => {
  const when = sentLabel(sentAt);
  return `Waiting for you to confirm ${email}${when ? ` (link sent ${when})` : ""}.`;
};

/** A waiting change as the server reports it. */
export type PendingEmail = { email: string; sentAt: string };

/** What this device remembers asking for: the account, the address and when. Kept only on the device. */
export type EmailNote = { userId: string; email: string; at: string };

/** Where a device keeps its EmailNote (web storage on the web, the secure store on a phone). */
export const EMAIL_NOTE_KEY = "runout.email-change";

/** An EmailNote from storage, or null when it is missing, broken or for another account. */
export function readEmailNote(raw: string | null | undefined, userId: string): EmailNote | null {
  if (!raw) return null;
  try {
    const n = JSON.parse(raw) as Partial<EmailNote> | null;
    if (!n || typeof n.userId !== "string" || typeof n.email !== "string" || typeof n.at !== "string") return null;
    if (n.userId !== userId || !Number.isFinite(Date.parse(n.at))) return null;
    const email = checkEmail(n.email);
    return email.ok ? { userId, email: email.email, at: n.at } : null;
  } catch {
    return null;
  }
}

const fresh = (at: string, now: number) => {
  const t = Date.parse(at);
  return Number.isFinite(t) && now - t < PENDING_SHOWN_MS && t - now < 60_000;
};

export type EmailView = {
  /** The address the person signs in with now. */
  email: string;
  /** A change waiting for its confirm link, or null. */
  pending: PendingEmail | null;
  /** Set once, when this device's own request has gone through: the new address. */
  changed: string | null;
  /** Whether the device should keep its note (false: delete it). */
  keepNote: boolean;
};

/**
 * What the screen shows, from the server's answer and this device's note. The newer of the
 * two wins: the server's waiting change when it was sent after the note (a change asked for
 * on another device since), else the device's own fresh request. So a taken address (which
 * Supabase never marks as waiting, and which leaves an older waiting change in place where
 * the server can't clear it) shows exactly as a free one, before and after a reload. Older
 * than PENDING_SHOWN_MS, neither is shown. When the sign-in email now equals the note's
 * address, the change went through: say so once and drop the note.
 */
export function emailView(server: { email: string; pending: PendingEmail | null }, note: EmailNote | null, now: number): EmailView {
  const email = server.email.trim().toLowerCase();
  if (note && note.email === email) return { email: server.email, pending: null, changed: note.email, keepNote: false };
  const serverPending = server.pending && fresh(server.pending.sentAt, now) ? server.pending : null;
  const notePending = note && fresh(note.at, now) ? { email: note.email, sentAt: note.at } : null;
  const pending =
    serverPending && notePending ? (Date.parse(serverPending.sentAt) > Date.parse(notePending.sentAt) ? serverPending : notePending) : (serverPending ?? notePending);
  // Kept while it names the change on screen, so the "you now sign in with" line can follow.
  return { email: server.email, pending, changed: null, keepNote: notePending !== null && pending?.email === notePending.email };
}

// ---------------------------------------------------------------------------
// The account screens' steps, shared by the web page and the phone screen
// ---------------------------------------------------------------------------

/** A call to the server's /account/email routes, as both apps' clients answer it. */
export type EmailCall = { ok: true; data: { email: string; pending: PendingEmail | null } } | { ok: false; code: string; message: string; field?: string | null };

export type EmailDeps = {
  /** The signed-in account's id: a note for another account is never shown. */
  userId: string;
  read(): Promise<EmailCall>;
  change(email: string): Promise<EmailCall>;
  cancel(): Promise<EmailCall>;
  /** This device's note (web storage, or the phone's secure store). A failing store only loses the note. */
  note: { get(): Promise<string | null>; set(value: string): Promise<void>; remove(): Promise<void> };
  now?: () => number;
};

/** A line for the person: ok or not, and the field it is about. */
export type EmailSaid = { ok: boolean; message: string; field: "email" | null };

export type EmailStep = { ok: true; view: EmailView; said: EmailSaid | null } | { ok: false; said: EmailSaid };

const quietly = async <T>(fn: () => Promise<T>, fallback: T): Promise<T> => {
  try {
    return await fn();
  } catch {
    return fallback;
  }
};

const failed = (r: { message: string; field?: string | null }): EmailStep => ({ ok: false, said: { ok: false, message: r.message, field: r.field === "email" ? "email" : null } });

/** Reads the sign-in email; says once when this device's change went through. */
export async function loadEmail(deps: EmailDeps): Promise<EmailStep> {
  const r = await deps.read();
  if (!r.ok) return failed({ message: r.message });
  const now = (deps.now ?? Date.now)();
  const note = readEmailNote(await quietly(() => deps.note.get(), null), deps.userId);
  const view = emailView(r.data, note, now);
  if (note && !view.keepNote) await quietly(() => deps.note.remove(), undefined);
  return { ok: true, view, said: view.changed ? { ok: true, message: emailChanged(view.changed), field: null } : null };
}

/** Asks for the change. Checks the address here first and sends nothing on a problem. */
export async function sendEmailChange(deps: EmailDeps, typed: string, current: string): Promise<EmailStep> {
  const checked = checkNewEmail(typed, current);
  if (!checked.ok) return { ok: false, said: { ok: false, message: checked.message, field: "email" } };
  const r = await deps.change(checked.email);
  if (!r.ok) return failed(r);
  const now = (deps.now ?? Date.now)();
  // The device's own clock, so the note ages by the clock that reads it.
  const note: EmailNote = { userId: deps.userId, email: r.data.pending?.email ?? checked.email, at: new Date(now).toISOString() };
  await quietly(() => deps.note.set(JSON.stringify(note)), undefined);
  return { ok: true, view: emailView(r.data, note, now), said: { ok: true, message: EMAIL_CHANGE_SENT, field: null } };
}

/** Cancels a waiting change and forgets this device's note. */
export async function cancelEmail(deps: EmailDeps): Promise<EmailStep> {
  const r = await deps.cancel();
  if (!r.ok) return failed({ message: r.message });
  await quietly(() => deps.note.remove(), undefined);
  return { ok: true, view: emailView(r.data, null, (deps.now ?? Date.now)()), said: { ok: true, message: EMAIL_CHANGE_CANCELLED, field: null } };
}
