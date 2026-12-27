// Player accounts (Accounts area, Dec 17): who may do what, what an account
// holds, the consent it records, how long anything is kept, and the plain
// words for sign-in problems. Pure: no I/O and no Node APIs, so the server
// decides with it and a screen can ask the same questions before it offers a
// button. The database repeats the role checks as a bug guard
// (migration 0100_accounts.sql); the answers people see come from here.
//
// Sign-in itself (passwords, sessions, magic links, reset links) is Supabase
// Auth's. An account here is the profile on top of a Supabase user: a display
// name, extra roles, linked player records and a consent history. It holds no
// phone, no address and no birth date (data minimisation): the email stays in
// Supabase Auth, and a phone stays on the sign-ups it was typed for.

import { cleanName, hasHiddenCharacters, HIDDEN_CHARACTER_MESSAGE, MAX_NAME_LENGTH } from "./signup.ts";

/** Every signed-in account is a player. The other roles are granted on top. */
export const ROLES = ["player", "director", "venue_staff", "admin"] as const;
export type Role = (typeof ROLES)[number];
/** The roles a grant can add (player is everyone's, never granted or taken away). */
export const GRANTABLE_ROLES = ["director", "venue_staff", "admin"] as const;
export type GrantableRole = (typeof GRANTABLE_ROLES)[number];

export const isRole = (x: unknown): x is Role => ROLES.includes(x as Role);
export const isGrantableRole = (x: unknown): x is GrantableRole => GRANTABLE_ROLES.includes(x as GrantableRole);

/** Everything an account may be allowed to do. */
export const ACCOUNT_ACTIONS = [
  // Your own account: every signed-in person.
  "read-own-account",
  "edit-own-profile",
  "link-own-player",
  "export-own-data",
  "delete-own-account",
  "change-own-consent",
  // Running events (the director key still works without an account).
  "run-events",
  // Working at a venue (each venue's own owner, manager and staff roles still decide what, per venue).
  "venue-work",
  // Running Runout itself.
  "grant-roles",
  "read-audit-log",
] as const;
export type AccountAction = (typeof ACCOUNT_ACTIONS)[number];

const OWN: readonly AccountAction[] = [
  "read-own-account",
  "edit-own-profile",
  "link-own-player",
  "export-own-data",
  "delete-own-account",
  "change-own-consent",
];

/** The one role-by-action table. An admin is not a director or venue staff unless granted those too. */
export const PERMISSIONS: Record<Role, readonly AccountAction[]> = {
  player: OWN,
  director: [...OWN, "run-events"],
  venue_staff: [...OWN, "venue-work"],
  admin: [...OWN, "grant-roles", "read-audit-log"],
};

/** An account's roles from its granted ones: always player first, then the grants in table order, no repeats. */
export function rolesOf(granted: readonly unknown[]): Role[] {
  return ROLES.filter((role) => role === "player" || granted.includes(role));
}

/** Whether any of `roles` allows `action`. No roles (not signed in) allows nothing. */
export function can(roles: readonly Role[], action: AccountAction): boolean {
  return roles.some((role) => PERMISSIONS[role]?.includes(action));
}

// ---------------------------------------------------------------------------
// Profile
// ---------------------------------------------------------------------------

/** The display name as stored, or a plain-words problem. Same length and hidden-character rules as a sign-up's name. */
export function checkDisplayName(raw: unknown): { ok: true; name: string } | { ok: false; message: string } {
  if (typeof raw !== "string") return { ok: false, message: "Type the name people know you by" };
  const name = cleanName(raw);
  if (!name) return { ok: false, message: "Type the name people know you by" };
  if ([...name].length > MAX_NAME_LENGTH) return { ok: false, message: "That name is too long" };
  if (hasHiddenCharacters(name)) return { ok: false, message: HIDDEN_CHARACTER_MESSAGE };
  return { ok: true, name };
}

// ---------------------------------------------------------------------------
// Consent
// ---------------------------------------------------------------------------

export const CONSENT_KINDS = ["terms", "privacy", "marketing"] as const;
export type ConsentKind = (typeof CONSENT_KINDS)[number];
export const isConsentKind = (x: unknown): x is ConsentKind => CONSENT_KINDS.includes(x as ConsentKind);

/**
 * The versions of the documents a person agrees to. A new version (a lawyer's
 * edit) means asking again: hasCurrentConsent turns false until they agree to it.
 * Both are drafts today (docs/legal/privacy-notice-draft.md), awaiting a lawyer.
 */
export const CURRENT_VERSIONS: Record<ConsentKind, string> = {
  terms: "2026-12-17-draft",
  privacy: "2026-12-17-draft",
  marketing: "2026-12-17-draft",
};

/**
 * The marketing box's words, by marketing version. Each app draws this build's words (MARKETING_BOX)
 * and a yes sends this build's version, so the record names exactly the words the person ticked
 * (decision 0033 D-A12). New words need a new CURRENT_VERSIONS.marketing and a new entry here; old
 * entries stay, so an old record still reads as the words it agreed to.
 */
export const MARKETING_WORDING: Readonly<Record<string, string>> = {
  "2026-12-17-draft": "Email me about new events and features",
};
/** The marketing box this build draws: its words and the version a yes sends. */
export const MARKETING_BOX: { readonly version: string; readonly label: string } = {
  version: CURRENT_VERSIONS.marketing,
  label: MARKETING_WORDING[CURRENT_VERSIONS.marketing],
};

/** Terms and privacy must be agreed to make an account. Marketing is never required and starts off (Law 25: privacy by default). */
export const REQUIRED_CONSENTS: readonly ConsentKind[] = ["terms", "privacy"];

export type ConsentRecord = { kind: ConsentKind; version: string; granted: boolean; at: string };

/** The newest record of each kind, from a history in any order. */
export function latestConsents(history: readonly ConsentRecord[]): Partial<Record<ConsentKind, ConsentRecord>> {
  const latest: Partial<Record<ConsentKind, ConsentRecord>> = {};
  for (const record of history) {
    const seen = latest[record.kind];
    if (!seen || Date.parse(record.at) >= Date.parse(seen.at)) latest[record.kind] = record;
  }
  return latest;
}

/** Whether the person has agreed to the current version of every required document. */
export function hasCurrentConsent(history: readonly ConsentRecord[]): boolean {
  const latest = latestConsents(history);
  return REQUIRED_CONSENTS.every((kind) => latest[kind]?.granted === true && latest[kind]?.version === CURRENT_VERSIONS[kind]);
}

export type SignupConsent = { terms: unknown; privacy: unknown; marketing?: unknown };
/** The version of each document the sign-up form showed, as the form sends it back. */
export type SignupVersions = Partial<Record<ConsentKind, unknown>>;

/**
 * The consent records to store when an account is made, or a problem. Only an explicit true counts
 * (no pre-ticked boxes). Each yes records the version the form showed (`shown`), and only while it
 * is still the current one, the same rule as agreeing again later (checkConsentVersion): a yes to
 * the terms or the privacy notice with no version is refused, and one naming an older version (a
 * new one deployed while the form was open) is a conflict, so nothing is written and the form shows
 * the new version. `path` is where the problem is in the request body.
 */
export function consentAtSignup(
  input: SignupConsent,
  shown: SignupVersions,
):
  | { ok: true; records: { kind: ConsentKind; version: string; granted: boolean }[] }
  | { ok: false; code: "invalid" | "conflict"; message: string; field: ConsentKind; path: string } {
  for (const kind of REQUIRED_CONSENTS) {
    if (input[kind] !== true) {
      const message = kind === "terms" ? "Agree to the terms to make an account" : "Agree to the privacy notice to make an account";
      return { ok: false, code: "invalid", field: kind, path: `consents.${kind}`, message };
    }
  }
  const records: { kind: ConsentKind; version: string; granted: boolean }[] = [];
  for (const kind of CONSENT_KINDS) {
    const granted = input[kind] === true;
    const sent = shown[kind];
    const check = checkConsentVersion(kind, granted, typeof sent === "string" ? sent : undefined);
    if (!check.ok) {
      const message = check.code === "invalid" ? (kind === "marketing" ? MARKETING_VERSION_MISSING : SIGNUP_VERSION_MISSING) : check.message;
      return { ok: false, code: check.code, field: kind, path: `versions.${kind}`, message };
    }
    records.push({ kind, version: check.version, granted });
  }
  return { ok: true, records };
}

/** What the server answers when a yes names a version that is no longer the current one (a new one deployed while the person read). */
export const CONSENT_CHANGED: Record<ConsentKind, string> = {
  terms: "The terms of use changed while you were reading. Read the new version, then agree.",
  privacy: "The privacy notice changed while you were reading. Read the new version, then agree.",
  marketing: "What marketing emails cover changed. Read it again, then choose.",
};
export const CONSENT_VERSION_MISSING = "Agree from your account page, so Runout records the version you read.";
/** A marketing yes that sent no version (an old copy of the page or app): the server can't tell which words were ticked. */
export const MARKETING_VERSION_MISSING = "Reload the page or update the app, then choose again, so Runout records the words you saw.";
/** A waiting phone sign-up kept by an older build with a marketing yes but no version: the box is shown unticked again. */
export const MARKETING_TICK_AGAIN = "Tick the marketing box again if you want Runout's emails, so Runout records the words you saw.";
/** A sign-up whose form sent no version (an old copy of the page or app): read and agree again. */
export const SIGNUP_VERSION_MISSING = "Read the terms and the privacy notice again, then agree, so Runout records the version you read.";

/**
 * A yes records the version the person was shown, and only while it is still the current one. Every
 * yes must name its version, marketing's too (no version, no record: the server never stamps one the
 * person didn't see; D-A12). A yes that names an older version is refused with nothing written, so the
 * app shows the new one. A no (marketing off) is never refused and records the current version: it
 * agrees to nothing, and turning marketing off must always work.
 */
export function checkConsentVersion(
  kind: ConsentKind,
  granted: boolean,
  version: string | null | undefined,
): { ok: true; version: string } | { ok: false; code: "invalid" | "conflict"; message: string } {
  const current = CURRENT_VERSIONS[kind];
  if (!granted) return { ok: true, version: current };
  if (version === null || version === undefined) {
    return { ok: false, code: "invalid", message: kind === "marketing" ? MARKETING_VERSION_MISSING : CONSENT_VERSION_MISSING };
  }
  if (version !== current) return { ok: false, code: "conflict", message: CONSENT_CHANGED[kind] };
  return { ok: true, version };
}

/**
 * Whether a consent change is allowed. Withdrawing terms or privacy is not a
 * setting: it means deleting the account, so the screen offers that instead.
 */
export function checkConsentChange(kind: ConsentKind, granted: boolean): { ok: true } | { ok: false; message: string } {
  if (!granted && REQUIRED_CONSENTS.includes(kind)) {
    return { ok: false, message: "An account needs the terms and the privacy notice. To withdraw, delete your account." };
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Roles
// ---------------------------------------------------------------------------

export type RoleChange = { actorRoles: readonly Role[]; targetIsActor: boolean; role: GrantableRole; grant: boolean; admins: number; targetHasRole: boolean };

/**
 * Whether an admin may grant or take away a role. The last admin can't be
 * taken away (somebody has to be able to grant roles), by themselves or anyone.
 */
export function checkRoleChange(change: RoleChange): { ok: true; changes: boolean } | { ok: false; code: "forbidden" | "conflict"; message: string } {
  if (!can(change.actorRoles, "grant-roles")) return { ok: false, code: "forbidden", message: "Only an admin can change roles." };
  if (change.grant) return { ok: true, changes: !change.targetHasRole };
  if (!change.targetHasRole) return { ok: true, changes: false };
  if (change.role === "admin" && change.admins <= 1) {
    return { ok: false, code: "conflict", message: "Runout needs at least one admin. Make someone else an admin first." };
  }
  return { ok: true, changes: true };
}

// ---------------------------------------------------------------------------
// Deleting an account
// ---------------------------------------------------------------------------

/** What the person types to confirm deletion. */
export const DELETE_CONFIRMATION = "delete my account";

export const isDeleteConfirmation = (x: unknown): boolean => typeof x === "string" && cleanName(x).toLowerCase() === DELETE_CONFIRMATION;

/**
 * Whether the account may be deleted now. The last admin can't delete their
 * account (nobody could grant roles afterwards).
 */
export function checkDeletion(input: { roles: readonly Role[]; admins: number }): { ok: true } | { ok: false; message: string } {
  if (input.roles.includes("admin") && input.admins <= 1) {
    return { ok: false, message: "You are Runout's only admin. Make someone else an admin before you delete your account." };
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Retention (docs/legal/retention.md; the database's purge uses the same numbers)
// ---------------------------------------------------------------------------

export const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * How long each kind of record is kept, in days. ASSUMED (medium, D-A04):
 * awaiting a lawyer's review with the privacy notice.
 *   account          until the person deletes it (then erased at once)
 *   consent history  as long as the account (proof of consent), erased with it
 *   audit log        2 years, then purged; entries keep only ids, never names or contact details
 *   deletion queue   30 days (D-A09, ASSUMED medium): an auth user the database couldn't remove
 *                    is retried by each retention run, then dropped with an audit entry for an admin
 *   export           built on request, never stored
 */
export const RETENTION_DAYS = { auditLog: 730, deletionQueue: 30 } as const;

/** The oldest audit entry time kept at `now`: anything older is purged. */
export const auditCutoff = (now: number): Date => new Date(now - RETENTION_DAYS.auditLog * DAY_MS);

// ---------------------------------------------------------------------------
// Audit log
// ---------------------------------------------------------------------------

/** The sensitive actions written to the audit log. The database refuses any other. */
export const AUDIT_ACTIONS = [
  "account.created",
  "account.updated",
  "account.exported",
  "account.deleted",
  "consent.changed",
  "player.linked",
  "player.unlinked",
  "role.granted",
  "role.revoked",
  "audit.purged",
  "account.deletion_unfinished",
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

// ---------------------------------------------------------------------------
// Sign-in (Supabase Auth): the form's checks and plain words for its errors
// ---------------------------------------------------------------------------

export const MIN_PASSWORD_LENGTH = 10;
export const MAX_PASSWORD_LENGTH = 72; // bcrypt's limit, which Supabase Auth uses

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const MAX_EMAIL_LENGTH = 254;

export function checkEmail(raw: unknown): { ok: true; email: string } | { ok: false; message: string } {
  if (typeof raw !== "string" || !raw.trim()) return { ok: false, message: "Type your email" };
  const email = raw.trim().toLowerCase();
  if (email.length > MAX_EMAIL_LENGTH || !EMAIL.test(email)) return { ok: false, message: "That doesn't look like an email address" };
  return { ok: true, email };
}

export function checkPassword(raw: unknown): { ok: true } | { ok: false; message: string } {
  if (typeof raw !== "string" || raw.length === 0) return { ok: false, message: "Type a password" };
  if (raw.length < MIN_PASSWORD_LENGTH) return { ok: false, message: `Use at least ${MIN_PASSWORD_LENGTH} characters` };
  if (new TextEncoder().encode(raw).length > MAX_PASSWORD_LENGTH) return { ok: false, message: "That password is too long" };
  if (raw.trim() !== raw) return { ok: false, message: "A password can't start or end with a space" };
  return { ok: true };
}

/**
 * Plain words for a Supabase Auth error, by its code (auth-js's AuthError.code)
 * or, for older servers, its HTTP status. Never the server's own message, which
 * can say whether an email has an account. Sign-in failures all read the same,
 * so the form can't be used to find out who has an account.
 */
export function authErrorMessage(error: { code?: unknown; status?: unknown } | null | undefined): string {
  const code = typeof error?.code === "string" ? error.code : "";
  switch (code) {
    case "invalid_credentials":
    case "user_not_found":
    case "email_not_confirmed":
      return "That email and password don't match an account, or the email isn't confirmed yet.";
    case "weak_password":
      return `Choose a stronger password: at least ${MIN_PASSWORD_LENGTH} characters, not a common one.`;
    case "same_password":
      return "That's your current password. Choose a new one.";
    case "over_email_send_rate_limit":
    case "over_request_rate_limit":
    case "over_sms_send_rate_limit":
      return "Too many tries. Wait a minute and try again.";
    case "otp_expired":
    case "flow_state_expired":
    case "flow_state_not_found":
      return "That link has expired or was already used. Ask for a new one.";
    case "session_not_found":
    case "session_expired":
    case "refresh_token_not_found":
    case "refresh_token_already_used":
      return "You were signed out. Sign in again.";
    case "signup_disabled":
    case "email_provider_disabled":
      return "New accounts can't be made right now.";
    case "user_already_exists":
    case "email_exists":
      // Same answer as a new sign-up, so the form doesn't reveal who has an account.
      return SIGNUP_SENT;
  }
  if (error?.status === 429) return "Too many tries. Wait a minute and try again.";
  return "Something went wrong. Try again in a moment.";
}

/** What the sign-up form says once it's sent, whether or not the email already had an account. */
export const SIGNUP_SENT = "Check your email for a link to confirm your account. If you already have an account, sign in instead.";
/** What the reset and magic-link forms say once sent, whether or not the email has an account. */
export const LINK_SENT = "If that email has a Runout account, a link is on its way. It works once and expires within an hour.";

// ---------------------------------------------------------------------------
// Send the confirm email again (decision 0033 D-A11)
// ---------------------------------------------------------------------------

/**
 * What "send the confirm email again" says after any answer from Supabase Auth, whether the email
 * has no account, an account that is already confirmed, or one waiting for its confirm link. It
 * never says which, so the form can't be used to find out who has an account.
 */
export const RESEND_SENT = "If that email has an account that isn't confirmed yet, a new confirm link is on its way. Check your spam folder too.";
/** At most one resend a minute from this browser or phone, whatever email is typed. */
export const RESEND_GAP_SECONDS = 60;
/** At most this many resends an hour from this browser or phone, whatever email is typed. */
export const RESEND_PER_HOUR = 5;
const HOUR_MS = 60 * 60 * 1000;

/**
 * When this browser or phone asked for a resend (milliseconds since 1970), newest last. It keeps
 * times only, never the email typed. Saved by each app (web: this browser's storage; phone: memory).
 */
export interface ResendLog {
  read(): readonly number[];
  write(times: readonly number[]): void;
}

/** The times still counted at `now`: the last hour's, oldest first. A time after `now` (a clock moved back) or not a number is dropped. */
export function keptResends(times: readonly unknown[], now: number): number[] {
  return times
    .filter((t): t is number => typeof t === "number" && Number.isFinite(t) && t <= now && now - t < HOUR_MS)
    .sort((a, b) => a - b)
    .slice(-RESEND_PER_HOUR);
}

/**
 * Whether this browser or phone may ask for another resend at `now`: one a minute and
 * RESEND_PER_HOUR an hour, counted for every email alike (so the limit says nothing about any
 * email). The wait is in whole seconds, rounded up.
 */
export function resendWait(times: readonly unknown[], now: number): { ok: true } | { ok: false; seconds: number; message: string } {
  const kept = keptResends(times, now);
  if (kept.length >= RESEND_PER_HOUR) {
    const seconds = Math.max(1, Math.ceil((kept[0] + HOUR_MS - now) / 1000));
    const minutes = Math.ceil(seconds / 60);
    return { ok: false, seconds, message: `You've asked ${RESEND_PER_HOUR} times this hour. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}, and check your spam folder.` };
  }
  const last = kept[kept.length - 1];
  if (last !== undefined && now - last < RESEND_GAP_SECONDS * 1000) {
    const seconds = Math.max(1, Math.ceil((last + RESEND_GAP_SECONDS * 1000 - now) / 1000));
    return { ok: false, seconds, message: `You just asked. Wait ${seconds} ${seconds === 1 ? "second" : "seconds"} before asking again.` };
  }
  return { ok: true };
}

/**
 * Plain words for Supabase Auth's answer to a resend. Every answer reads as RESEND_SENT, errors
 * included, except a limit on this whole address (over_request_rate_limit, which counts every
 * email alike). Supabase's other answers can depend on the account: user_not_found, an already
 * confirmed email, a per-email limit (over_email_send_rate_limit only bites an email that was just
 * sent a link) or a failed send (only tried for a real waiting account). Saying any of them would
 * tell a stranger that the email has an account.
 */
export function resendAnswer(error: { code?: unknown; status?: unknown } | null | undefined): { ok: true; message: string } | { ok: false; message: string } {
  if (noAnswer(error)) return { ok: false, message: RESEND_OFFLINE };
  if (error && error.code === "over_request_rate_limit") return { ok: false, message: authErrorMessage(error) };
  return { ok: true, message: RESEND_SENT };
}

/**
 * What the resend says when no answer came back from Supabase Auth (offline, a lost connection, a
 * blocked request). Nothing was sent, so it says so and the try isn't counted. No HTTP answer
 * means nothing about any account, so these words tell a stranger nothing.
 */
export const RESEND_OFFLINE = "Couldn't reach Runout. Check your connection, then try again.";

/**
 * Whether `error` is supabase-js's answer to a request that got no HTTP reply. auth-js doesn't throw
 * then: it returns an AuthRetryableFetchError with status 0 and no code (lib/fetch.js _request).
 * A 5xx is also an AuthRetryableFetchError, but with its real status: that one was answered.
 */
export function noAnswer(error: { code?: unknown; status?: unknown } | null | undefined): boolean {
  if (!error || error.status !== 0) return false;
  return error.code === undefined || error.code === null || error.code === "";
}

/**
 * Send the confirm email again for an account that isn't confirmed yet: checks the email, then the
 * limit, counts the try (before the call, so two taps at once send one), then asks Supabase Auth
 * through `send` and words the answer with resendAnswer. When no answer came back (noAnswer: the
 * real client's offline answer, or a thrown call) nothing was sent: it says RESEND_OFFLINE and takes
 * the try back off the count. Never throws. Both apps run this with their own `send` (supabase-js
 * auth.resend with type "signup" and their confirm link).
 */
export async function resendConfirmEmail(
  deps: { send: (email: string) => Promise<{ error: { code?: unknown; status?: unknown } | null }>; log: ResendLog; now: number },
  rawEmail: unknown,
): Promise<{ ok: true; message: string } | { ok: false; message: string; field: "email" | null }> {
  const email = checkEmail(rawEmail);
  if (!email.ok) return { ok: false, message: email.message, field: "email" };
  let times: readonly unknown[];
  try {
    times = deps.log.read();
  } catch {
    times = [];
  }
  const wait = resendWait(times, deps.now);
  if (!wait.ok) return { ok: false, message: wait.message, field: null };
  let counted = false;
  try {
    deps.log.write(keptResends([...times, deps.now], deps.now));
    counted = true;
  } catch {
    // A log that can't be saved (private browsing, full storage) still lets the send go; Supabase Auth's own limits stand.
  }
  const offline = () => {
    if (counted) uncount(deps.log, deps.now);
    return { ok: false as const, message: RESEND_OFFLINE, field: null };
  };
  let error: { code?: unknown; status?: unknown } | null;
  try {
    ({ error } = await deps.send(email.email));
  } catch {
    return offline();
  }
  if (noAnswer(error)) return offline();
  const said = resendAnswer(error);
  return said.ok ? said : { ...said, field: null };
}

/** Takes this try (the time `at`) back off the log, once: nothing was sent. Another try made meanwhile stays. */
function uncount(log: ResendLog, at: number): void {
  try {
    const times = [...log.read()];
    const i = times.lastIndexOf(at);
    if (i < 0) return;
    times.splice(i, 1);
    log.write(times);
  } catch {
    // A log that can't be read or saved keeps what it has; Supabase Auth's own limits stand.
  }
}

/** A ResendLog kept in memory (the phone's, and the web's when this browser can't save one). */
export function memoryResendLog(): ResendLog {
  let times: readonly number[] = [];
  return { read: () => times, write: (t) => void (times = [...t]) };
}
