// The logic behind the Me tab and the account screens: sign-up with consent, the account's
// state, what the Account screen shows, Download my data, Delete my account and Settings.
// Same rules and words as the web app's account pages through @runout/domain/accounts, and
// the same /api/v1/account routes through lib/api.ts. Pure: Supabase Auth, the server and
// the secure store are passed in (AccountDeps), so Node tests run every step.
import type { AccountReply, GetAccountReply } from "@runout/api/account-contract";
import {
  afterSignupChange,
  consentAsks,
  consentHeading,
  consentThanks,
  isSignupVersionChanged,
  marketingChange,
  signupShown,
  signupVersions,
  type AskedDocument,
  type SignupShown,
} from "@runout/api/account-consent";
import {
  authErrorMessage,
  checkDisplayName,
  checkEmail,
  checkPassword,
  consentAtSignup,
  CONSENT_CHANGED,
  CURRENT_VERSIONS,
  DELETE_CONFIRMATION,
  isDeleteConfirmation,
  MARKETING_BOX,
  MARKETING_VERSION_MISSING,
  REQUIRED_CONSENTS,
  SIGNUP_SENT,
  SIGNUP_VERSION_MISSING,
} from "@runout/domain/accounts";
import { accountPageUrl, CONFIRM_LINK, LINK_ORIGIN, type AccountAuthApi } from "./account-auth.ts";
import type { Api, ApiCall } from "./api.ts";
import { signOut, type Step } from "./auth-steps.ts";
import type { KeyStore } from "./session-store.ts";

export const ME_ROUTES = {
  signIn: "/account/sign-in",
  signUp: "/account/sign-up",
  forgot: "/account/forgot",
  confirm: "/account/confirm",
  account: "/account",
  settings: "/account/settings",
  signups: "/me/signups",
  memberships: "/me/memberships",
} as const;

/** shown: the versions of the terms and the privacy notice the form shows next to their boxes, and sends with the ticks. */
export type SignUpForm = { displayName: string; email: string; password: string; terms: boolean; privacy: boolean; marketing: boolean; shown: SignupShown };
export type FormProblem = { field: "displayName" | "email" | "password" | "terms" | "privacy" | "confirm" | null; message: string };
/** versions: what the sign-up form showed when the boxes were ticked (null: kept by an older app, so agree again). */
/**
 * A sign-up waiting for its confirm email. `marketingVersion` is the version of the marketing words
 * the form drew, kept on a marketing yes (null on a no, or from an older app that didn't keep it).
 */
export type PendingProfile = {
  email: string;
  displayName: string;
  consents: { terms: true; privacy: true; marketing: boolean };
  versions: SignupShown | null;
  marketingVersion?: string | null;
  at: string;
};
export type PendingProfiles = { get(email: string): Promise<PendingProfile | null>; put(p: PendingProfile): Promise<void>; remove(): Promise<void> };
export type AccountDeps = {
  auth: AccountAuthApi | null;
  api: Api;
  pending: PendingProfiles;
  /** The sign-in email note in the secure store (lib/sign-in-email.ts), forgotten on sign-out and delete. */
  emailNote?: { remove(): Promise<void> };
  /** The league operator keys kept on this phone for an account (0043), forgotten when the account is deleted. */
  leagueKeys?: { account(): Promise<string | null>; forgetAccount(accountId: string): Promise<unknown> };
  now?: () => number;
};

/** Forgets the sign-in email note; a failing store only keeps it until its day is up. */
async function forgetEmailNote(deps: AccountDeps): Promise<void> {
  try {
    await deps.emailNote?.remove();
  } catch {
    // Read back only for this account, and dropped a day after the request.
  }
}

/** Signs out on this phone, or on every device, and forgets this phone's sign-in email note. Null without Supabase Auth. */
export async function signOutHere(deps: AccountDeps, everywhere = false): Promise<Step | null> {
  if (!deps.auth) return null;
  const r = await signOut(deps.auth, everywhere);
  if (r.ok) await forgetEmailNote(deps);
  return r;
}

export type CreateResult =
  | { ok: true; kind: "signed-in"; account: AccountReply }
  | { ok: true; kind: "check-email"; message: string }
  /** Signed in, but a version changed since the form showed it: finish on the account screen, which shows the new one. */
  | { ok: true; kind: "finish"; message: string }
  | { ok: false; message: string; field: FormProblem["field"] };

export type AccountState =
  | { kind: "off" }
  | { kind: "loading" }
  | { kind: "signed-out" }
  /**
   * Signed in with no account yet. versions: the server's current ones, which the finish form shows and sends.
   * displayName and note: from a sign-up whose ticks were for a version that changed since (the form asks again).
   */
  | { kind: "new"; email: string; versions: SignupShown; displayName?: string; note?: string }
  | { kind: "ready"; email: string; account: AccountReply }
  | { kind: "error"; message: string };

export type MeView = { heading: string; detail: string | null; signedIn: boolean; links: { label: string; href: string }[] };
export type AccountFact = { label: string; value: string };
export type AccountSection = "name" | "players" | "emails" | "facts" | "email" | "devices" | "download" | "sign-out" | "sign-out-everywhere" | "delete";
/** The Account screen's sections, top to bottom. Delete is on it, so it is two taps from Me (Apple 5.1.1(v)). */
export const ACCOUNT_SECTIONS: readonly AccountSection[] = ["name", "players", "emails", "facts", "email", "devices", "download", "sign-out", "sign-out-everywhere", "delete"];

export const EXPORT_FILE_NAME = "runout-my-data.json";
export type SaveOutcome = "saved" | "shared" | "cancelled";
export type Saver = (fileName: string, json: string) => Promise<SaveOutcome>;

export type SettingsRow = { key: "support" | "privacy" | "terms" | "version"; label: string; url: string | null; value: string | null };

export const OFF_MESSAGE = "Sign-in isn't set up in this version of the app.";
export const LEGACY_MESSAGE = "Accounts aren't switched on here yet.";
export const DELETED_MESSAGE = "Your account is deleted. Thanks for playing.";

const FIELDS = new Set<FormProblem["field"]>(["displayName", "email", "password", "terms", "privacy", "confirm"]);
const fieldOf = (field: string | null): FormProblem["field"] => (FIELDS.has(field as FormProblem["field"]) ? (field as FormProblem["field"]) : null);

// ---------------------------------------------------------------------------
// Sign-up form
// ---------------------------------------------------------------------------

/**
 * A blank form. Every box starts unticked: consent is the person's own tick (Law 25: privacy by default).
 * It shows this app's versions (no account to read yet); the server refuses them if a newer one is
 * current, and the account screen then shows that one to agree to.
 */
export function emptySignUp(): SignUpForm {
  return { displayName: "", email: "", password: "", terms: false, privacy: false, marketing: false, shown: signupShown(CURRENT_VERSIONS) };
}

type Consents = { terms: boolean; privacy: boolean; marketing: boolean };

/** Each required box that isn't ticked, with consentAtSignup's words for it. */
function consentProblems(c: Consents): FormProblem[] {
  const problems: FormProblem[] = [];
  for (const kind of REQUIRED_CONSENTS) {
    if (c[kind as "terms" | "privacy"] === true) continue;
    const check = consentAtSignup({ terms: true, privacy: true, [kind]: false }, {});
    if (!check.ok) problems.push({ field: check.field as FormProblem["field"], message: check.message });
  }
  return problems;
}

/** Every problem with the form, in screen order. Empty means Create account can be pressed. */
export function signUpProblems(form: SignUpForm): FormProblem[] {
  const problems: FormProblem[] = [];
  const name = checkDisplayName(form.displayName);
  if (!name.ok) problems.push({ field: "displayName", message: name.message });
  const email = checkEmail(form.email);
  if (!email.ok) problems.push({ field: "email", message: email.message });
  const password = checkPassword(form.password);
  if (!password.ok) problems.push({ field: "password", message: password.message });
  return [...problems, ...consentProblems(form)];
}

export function canSubmitSignUp(form: SignUpForm): boolean {
  return signUpProblems(form).length === 0;
}

// ---------------------------------------------------------------------------
// The profile waiting for an email to be confirmed
// ---------------------------------------------------------------------------

/** Secure store keys allow only letters, digits, ".", "-" and "_". */
const PENDING_KEY = "runout.pending-profile";

function readPending(raw: string | null): PendingProfile | null {
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as Partial<PendingProfile>;
    const c = p.consents as Partial<PendingProfile["consents"]> | undefined;
    if (typeof p.email !== "string" || typeof p.displayName !== "string" || typeof p.at !== "string" || !c) return null;
    if (c.terms !== true || c.privacy !== true) return null;
    const v = p.versions as Partial<SignupShown> | null | undefined;
    const versions = v && typeof v.terms === "string" && typeof v.privacy === "string" ? { terms: v.terms, privacy: v.privacy } : null;
    const marketing = c.marketing === true;
    const marketingVersion = marketing && typeof p.marketingVersion === "string" ? p.marketingVersion : null;
    return { email: p.email, displayName: p.displayName, consents: { terms: true, privacy: true, marketing }, versions, marketingVersion, at: p.at };
  } catch {
    return null;
  }
}

/**
 * The name and ticks from a sign-up whose email is still to be confirmed, kept in the secure
 * store until the first sign-in makes the account with them. One at a time: a new sign-up
 * replaces it. get() only answers for the same email (any letter case).
 */
export function createPendingProfiles(store: KeyStore): PendingProfiles {
  return {
    async get(email) {
      const p = readPending(await store.getItemAsync(PENDING_KEY));
      return p && p.email.trim().toLowerCase() === email.trim().toLowerCase() ? p : null;
    },
    async put(p) {
      await store.setItemAsync(PENDING_KEY, JSON.stringify(p));
    },
    async remove() {
      await store.deleteItemAsync(PENDING_KEY);
    },
  };
}

// ---------------------------------------------------------------------------
// Making the account
// ---------------------------------------------------------------------------

const ALREADY = new Set(["user_already_exists", "email_exists"]);

/**
 * Makes the account with the ticks and the versions the form showed (a marketing yes also names the
 * version of the marketing words it drew, D-A12); the server records them only while current.
 */
async function postAccount(api: Api, displayName: string, consents: Consents, shown: SignupShown, marketingVersion: string = MARKETING_BOX.version) {
  return api.post<GetAccountReply>("/account", { displayName, consents, versions: signupVersions(shown, consents.marketing, marketingVersion) }, { auth: "required" });
}

const sameShown = (a: SignupShown | null, b: SignupShown) => !!a && a.terms === b.terms && a.privacy === b.privacy;

/** A waiting sign-up's marketing yes still names the current marketing words (a no always does: it agrees to nothing). */
const marketingStillCurrent = (p: PendingProfile, current: string) => !p.consents.marketing || p.marketingVersion === current;

/** Why the finish form asks again: the first document whose version moved since the sign-up form showed it, else the marketing words. */
function changedNote(p: PendingProfile, now: SignupShown): string {
  const was = p.versions;
  if (!was) return SIGNUP_VERSION_MISSING;
  if (was.terms !== now.terms) return CONSENT_CHANGED.terms;
  if (was.privacy !== now.privacy) return CONSENT_CHANGED.privacy;
  return p.marketingVersion ? CONSENT_CHANGED.marketing : MARKETING_VERSION_MISSING;
}

/**
 * Create account. Checks the form first and sends nothing on a problem. Supabase makes the
 * sign-in; with a session back the Runout account is made at once with the ticks exactly as
 * given, otherwise they wait on the phone until the email is confirmed and the person signs in.
 */
export async function createAccount(deps: AccountDeps, form: SignUpForm): Promise<CreateResult> {
  const problems = signUpProblems(form);
  if (problems.length > 0) return { ok: false, message: problems[0].message, field: problems[0].field };
  if (!deps.auth) return { ok: false, message: OFF_MESSAGE, field: null };
  const name = checkDisplayName(form.displayName);
  const email = checkEmail(form.email);
  if (!name.ok || !email.ok) return { ok: false, message: authErrorMessage(null), field: null };
  const consents = { terms: form.terms, privacy: form.privacy, marketing: form.marketing };
  const pending: PendingProfile = {
    email: email.email,
    displayName: name.name,
    consents: { terms: true, privacy: true, marketing: form.marketing },
    versions: { terms: form.shown.terms, privacy: form.shown.privacy },
    marketingVersion: form.marketing ? MARKETING_BOX.version : null,
    at: new Date((deps.now ?? Date.now)()).toISOString(),
  };

  let session: { access_token: string } | null;
  try {
    const { data, error } = await deps.auth.signUp({ email: email.email, password: form.password, options: { emailRedirectTo: CONFIRM_LINK } });
    if (error && !ALREADY.has(error.code ?? "")) {
      return { ok: false, message: authErrorMessage(error), field: error.code === "weak_password" ? "password" : null };
    }
    session = error ? null : data.session;
  } catch {
    return { ok: false, message: authErrorMessage(null), field: null };
  }

  // Kept until the account exists, so a lost reply or a confirm email still finishes it later.
  await deps.pending.put(pending);
  if (!session) return { ok: true, kind: "check-email", message: SIGNUP_SENT };

  const made = await postAccount(deps.api, name.name, consents, form.shown);
  // A newer version is current than the one the form showed: nothing was made; the account screen shows it.
  if (isSignupVersionChanged(made)) return { ok: true, kind: "finish", message: made.ok ? "" : made.message };
  if (!made.ok || !made.data.account) {
    return { ok: false, message: made.ok ? authErrorMessage(null) : made.message, field: made.ok ? null : fieldOf(made.field) };
  }
  await deps.pending.remove();
  return { ok: true, kind: "signed-in", account: made.data.account };
}

/** The account as the Me tab sees it. Finishes a waiting sign-up for the signed-in email. */
export async function loadAccount(deps: AccountDeps): Promise<AccountState> {
  const { auth } = deps;
  if (!auth) return { kind: "off" };
  let email: string;
  try {
    const { data } = await auth.getSession();
    if (!data.session) return { kind: "signed-out" };
    email = data.session.user.email ?? "";
  } catch {
    return { kind: "signed-out" };
  }

  const got = await deps.api.get<GetAccountReply>("/account", { auth: "required" });
  if (!got.ok) {
    if (got.code === "not-signed-in") {
      // The server refused the saved token: clear it on this phone only.
      try {
        await auth.signOut({ scope: "local" });
      } catch {
        // Signed out here either way.
      }
      await forgetEmailNote(deps);
      return { kind: "signed-out" };
    }
    if (got.code === "use-legacy") return { kind: "error", message: LEGACY_MESSAGE };
    return { kind: "error", message: got.message };
  }

  if (got.data.account) {
    await deps.pending.remove();
    return { kind: "ready", email, account: got.data.account };
  }

  const current = signupShown(got.data.versions);
  const pending = email ? await deps.pending.get(email) : null;
  if (!pending) return { kind: "new", email, versions: current };
  // The ticks were for versions the server no longer has as current (or weren't kept): ask again, sending nothing.
  const again = (versions: SignupShown): AccountState => ({ kind: "new", email, versions, displayName: pending.displayName, note: changedNote(pending, versions) });
  // A marketing yes to words that aren't current any more (or weren't kept) is never sent either.
  if (!pending.versions || !sameShown(pending.versions, current) || !marketingStillCurrent(pending, got.data.versions.marketing)) return again(current);
  const made = await postAccount(deps.api, pending.displayName, pending.consents, pending.versions, pending.marketingVersion ?? undefined);
  if (isSignupVersionChanged(made)) {
    // A deploy between the read and the make: read the versions again to show the new ones.
    const fresh = await deps.api.get<GetAccountReply>("/account", { auth: "required" });
    if (fresh.ok && fresh.data.account) {
      await deps.pending.remove();
      return { kind: "ready", email, account: fresh.data.account };
    }
    return fresh.ok ? again(signupShown(fresh.data.versions)) : { kind: "error", message: fresh.message };
  }
  if (!made.ok || !made.data.account) return { kind: "error", message: made.ok ? authErrorMessage(null) : made.message };
  await deps.pending.remove();
  return { kind: "ready", email, account: made.data.account };
}

/** The finish form after its answer: the new versions to show and which boxes stay ticked (a version changed), or nothing to change. */
export type FinishChanged = { shown: SignupShown; terms: boolean; privacy: boolean; marketing: boolean };

/**
 * For a signed-in person with no account yet: their name and their own ticks, with the versions the
 * form showed (`shown`). A version that changed meanwhile is refused with nothing made; this reads the
 * versions again and answers `changed` (the new versions, the changed box unticked) for the form.
 */
export async function finishProfile(
  deps: AccountDeps,
  input: { displayName: string; terms: boolean; privacy: boolean; marketing: boolean; shown: SignupShown },
): Promise<{ ok: true; account: AccountReply } | { ok: false; message: string; field: FormProblem["field"]; changed?: FinishChanged }> {
  const name = checkDisplayName(input.displayName);
  if (!name.ok) return { ok: false, message: name.message, field: "displayName" };
  const consent = consentProblems(input);
  if (consent.length > 0) return { ok: false, message: consent[0].message, field: consent[0].field };
  const made = await postAccount(deps.api, name.name, { terms: input.terms, privacy: input.privacy, marketing: input.marketing }, input.shown);
  if (isSignupVersionChanged(made)) {
    const message = made.ok ? "" : made.message;
    const fresh = await deps.api.get<GetAccountReply>("/account", { auth: "required" });
    if (!fresh.ok) return { ok: false, message: fresh.message, field: null };
    if (fresh.data.account) {
      await deps.pending.remove();
      return { ok: true, account: fresh.data.account };
    }
    return { ok: false, message, field: null, changed: afterSignupChange(input, input.shown, signupShown(fresh.data.versions), fresh.data.versions.marketing) };
  }
  if (!made.ok || !made.data.account) {
    return { ok: false, message: made.ok ? authErrorMessage(null) : made.message, field: made.ok ? null : fieldOf(made.field) };
  }
  await deps.pending.remove();
  return { ok: true, account: made.data.account };
}

// ---------------------------------------------------------------------------
// What the screens show
// ---------------------------------------------------------------------------

const SETTINGS_LINK = { label: "Settings", href: ME_ROUTES.settings };
const SIGNUPS_LINK = { label: "My sign-ups", href: ME_ROUTES.signups };
const MEMBERSHIPS_LINK = { label: "My memberships", href: ME_ROUTES.memberships };

export function meView(state: AccountState): MeView {
  switch (state.kind) {
    case "off":
      return { heading: "Me", detail: OFF_MESSAGE, signedIn: false, links: [SIGNUPS_LINK, SETTINGS_LINK] };
    case "loading":
      return { heading: "Me", detail: "Checking your sign-in", signedIn: false, links: [SETTINGS_LINK] };
    case "error":
      return { heading: "Me", detail: state.message, signedIn: false, links: [SIGNUPS_LINK, SETTINGS_LINK] };
    case "signed-out":
      return {
        heading: "Me",
        detail: "Sign in to keep your sign-ups and results in one place, on any phone.",
        signedIn: false,
        links: [{ label: "Sign in", href: ME_ROUTES.signIn }, { label: "Create account", href: ME_ROUTES.signUp }, SIGNUPS_LINK, SETTINGS_LINK],
      };
    case "new":
      return {
        heading: "Finish your account",
        detail: `Signed in as ${state.email}. Add your name and agree to the terms to finish.`,
        signedIn: true,
        links: [{ label: "Finish your account", href: ME_ROUTES.account }, SIGNUPS_LINK, MEMBERSHIPS_LINK, SETTINGS_LINK],
      };
    case "ready":
      return {
        heading: state.account.displayName,
        detail: `Signed in as ${state.email}`,
        signedIn: true,
        links: [SIGNUPS_LINK, MEMBERSHIPS_LINK, { label: "Account", href: ME_ROUTES.account }, SETTINGS_LINK],
      };
  }
}

const ROLE_LABEL: Record<string, string> = { player: "Player", director: "Director", venue_staff: "Venue staff", admin: "Admin" };

const day = (iso: string) => (/^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10) : iso);

/** What Runout holds about the person, as the web account page shows it. Never the internal user id. */
export function accountFacts(email: string, account: AccountReply): AccountFact[] {
  const consent = (kind: "terms" | "privacy" | "marketing") => account.consents.find((c) => c.kind === kind);
  const agreed = (kind: "terms" | "privacy") => {
    const c = consent(kind);
    if (!c || !c.granted) return "Not agreed";
    return c.current ? `Agreed on ${day(c.at)}` : `Agreed to an older version on ${day(c.at)}`;
  };
  const marketing = consent("marketing");
  return [
    { label: "Name", value: account.displayName },
    { label: "Email", value: email },
    { label: "Roles", value: account.roles.map((r) => ROLE_LABEL[r] ?? r).join(", ") },
    { label: "Player records", value: account.players.length > 0 ? account.players.map((p) => p.name).join(", ") : "None linked yet" },
    { label: "Terms", value: agreed("terms") },
    { label: "Privacy notice", value: agreed("privacy") },
    { label: MARKETING_BOX.label, value: marketing?.granted ? "Yes" : "No" },
    { label: "Account made", value: day(account.createdAt) },
  ];
}

/** Download my data: the server's export, handed as JSON to the save or share sheet. */
export async function downloadMyData(api: Api, save: Saver): Promise<{ ok: boolean; message: string }> {
  const got = await api.get<unknown>("/account/export", { auth: "required" });
  if (!got.ok) return { ok: false, message: got.message };
  let outcome: SaveOutcome;
  try {
    outcome = await save(EXPORT_FILE_NAME, JSON.stringify(got.data, null, 2));
  } catch {
    return { ok: false, message: "Your data couldn't be saved. Try again." };
  }
  if (outcome === "saved") return { ok: true, message: `Your data is saved as ${EXPORT_FILE_NAME}.` };
  if (outcome === "shared") return { ok: true, message: "Your data is ready to save or send." };
  return { ok: false, message: "Nothing was saved." };
}

/** The Delete button's enabled state: the confirm words typed, any letter case and spacing. */
export function canDelete(typed: string): boolean {
  return isDeleteConfirmation(typed);
}

const NOT_DELETED: Record<string, string> = {
  unavailable: "Your account wasn't deleted. Runout couldn't finish it just now. Try again in a moment.",
  offline: "Your account wasn't deleted, or Runout's answer didn't reach the phone. Check your connection and try again.",
  timeout: "Your account wasn't deleted, or Runout's answer didn't reach the phone in time. Try again in a moment.",
};

/** Delete my account. Signs out on this phone and forgets the waiting profile, the sign-in email note and the account's league keys once the server says it's gone. */
export async function deleteMyAccount(
  deps: AccountDeps,
  typed: string,
): Promise<{ ok: true; message: string } | { ok: false; message: string; field: "confirm" | null }> {
  if (!canDelete(typed)) return { ok: false, message: `Type "${DELETE_CONFIRMATION}" to confirm.`, field: "confirm" };
  // Read before the call, so the league keys forgotten after it are this account's and no one else's.
  const who = deps.leagueKeys ? await deps.leagueKeys.account().catch(() => null) : null;
  const r = await deps.api.delete<{ deleted: true }>("/account", { confirm: typed }, { auth: "required" });
  if (!r.ok) return { ok: false, message: NOT_DELETED[r.code] ?? r.message, field: null };
  if (who) {
    try {
      await deps.leagueKeys?.forgetAccount(who);
    } catch {
      // The keys stopped working on the server with the account; only their names stay here.
    }
  }
  try {
    await deps.auth?.signOut({ scope: "local" });
  } catch {
    // The account is gone either way; the saved session no longer works.
  }
  try {
    await deps.pending.remove();
  } catch {
    // Nothing of the account is left on the server.
  }
  await forgetEmailNote(deps);
  return { ok: true, message: DELETED_MESSAGE };
}

/** The app's version from Constants.expoConfig (app.json's expo.version). */
export function appVersion(config: { version?: string } | null | undefined): string {
  const v = config?.version;
  return typeof v === "string" && v.trim() ? v.trim() : "unknown";
}

/**
 * Settings: Support, Privacy, Terms and the app version. Runout has no support page or
 * address yet (Sunny's step), so Support shows words, not a link, until there is one.
 */
export function settingsRows(version: string, origin: string = LINK_ORIGIN): SettingsRow[] {
  return [
    { key: "support", label: "Help and support", url: null, value: "Ask the director running your event. A Runout support contact is on the way." },
    { key: "privacy", label: "Privacy policy", url: accountPageUrl("privacy", origin), value: null },
    { key: "terms", label: "Terms of use", url: accountPageUrl("terms", origin), value: null },
    { key: "version", label: "App version", url: null, value: version },
  ];
}

// ---------------------------------------------------------------------------
// Editing the account: the name, marketing emails and linked player records
// ---------------------------------------------------------------------------

/** What an edit sends back: the account as the server now has it, or why it didn't change. */
export type EditResult =
  | { ok: true; account: AccountReply; message: string }
  | { ok: false; message: string; field: "displayName" | null; code: string };

type EditApi = Pick<Api, "patch" | "put" | "delete">;

/** The app's own failures, in words that say the change didn't happen. */
const NOT_SAVED: Record<string, string> = {
  offline: "Couldn't reach Runout, so nothing changed. Check your connection and try again.",
  timeout: "Runout took too long to answer, so the change may not have saved. Try again in a moment.",
  "not-signed-in": "You're signed out. Sign in again to change your account.",
};

function edited(reply: ApiCall<GetAccountReply>, done: string): EditResult {
  if (!reply.ok) {
    const field = reply.field === "displayName" ? "displayName" : null;
    return { ok: false, message: NOT_SAVED[reply.code] ?? reply.message, field, code: reply.code };
  }
  const account = reply.data?.account;
  if (!account) return { ok: false, message: authErrorMessage(null), field: null, code: "bad-reply" };
  return { ok: true, account, message: done };
}

/** Save name is pressable only for a different name that passes the web app's name rule. */
export function canRename(current: string, typed: string): boolean {
  const name = checkDisplayName(typed);
  return name.ok && name.name !== current;
}

export const NAME_SAVED = "Name saved.";

/** Change the display name (PATCH /api/v1/account). Checks the name first and sends nothing on a problem. */
export async function renameAccount(api: EditApi, current: string, typed: string): Promise<EditResult> {
  const name = checkDisplayName(typed);
  if (!name.ok) return { ok: false, message: name.message, field: "displayName", code: "invalid" };
  if (name.name === current) return { ok: false, message: "That's already your name.", field: "displayName", code: "invalid" };
  return edited(await api.patch<GetAccountReply>("/account", { displayName: name.name }, { auth: "required" }), NAME_SAVED);
}

/** Whether the person said yes to marketing emails: the newest record, off when there is none. */
export function wantsMarketing(account: AccountReply): boolean {
  return account.consents.find((c) => c.kind === "marketing")?.granted === true;
}

export const MARKETING_ON = "You'll get emails about new events and features. You can turn them off here at any time.";
export const MARKETING_OFF = "You won't get emails about new events and features.";

/**
 * Marketing emails on or off (PUT /api/v1/account/consents/marketing). Records the choice only; sends
 * no email. A yes names the version of the words the box showed (marketingChange, shared with the
 * web), so the server records exactly those words or refuses when newer ones are current (D-A12).
 */
export async function setMarketing(api: EditApi, granted: boolean): Promise<EditResult> {
  return edited(await api.put<GetAccountReply>("/account/consents/marketing", marketingChange(granted), { auth: "required" }), granted ? MARKETING_ON : MARKETING_OFF);
}

/**
 * The terms or the privacy notice changed (a new CURRENT_VERSIONS entry): which of the two the
 * person still has to agree to, by the server's own `needsConsent` and `current` flags, in the web's
 * order (@runout/api/account-consent, shared with the web). Empty when the server doesn't ask.
 */
export function changedDocuments(account: AccountReply): AskedDocument[] {
  return consentAsks(account).map((a) => a.kind);
}

/** The card's heading: what changed, in plain words. */
export function changedHeading(account: AccountReply): string {
  return consentHeading(consentAsks(account));
}

export const CONSENT_INTRO = "Read them and agree to keep using your account. Nothing else changes until you do.";
/** The thanks after agreeing to both documents. */
export const AGREED = consentThanks([
  { kind: "terms", version: "" },
  { kind: "privacy", version: "" },
]);
const STILL_ASKED = "Runout still needs your agreement to the newest version. Read the terms and privacy notice again, then agree.";
const PART_SAVED = "Your agreement to the terms saved, but not to the privacy notice. Check your connection and tap agree again.";

/**
 * Agree to the changed documents the card shows, on the same route and records as the web account
 * page: one PUT /api/v1/account/consents/<kind> { granted: true, version } for each, terms first,
 * the next only when the one before worked. `version` is the one the card showed (the reply's
 * `versions`), so the server records exactly that, or refuses with nothing written when a newer one
 * deployed meanwhile (code "conflict", field "version"); the screen then reads the account again and
 * the card shows the new version. The server's reply says whether it still asks.
 */
export async function agreeToChanges(api: EditApi, account: AccountReply): Promise<EditResult> {
  const asks = consentAsks(account);
  const thanks = consentThanks(asks);
  let last: EditResult = { ok: true, account, message: thanks };
  for (const [i, ask] of asks.entries()) {
    const r = edited(await api.put<GetAccountReply>(`/account/consents/${ask.kind}`, { granted: true, version: ask.version }, { auth: "required" }), thanks);
    if (!r.ok) {
      // Terms saved, privacy didn't: say so plainly; the card stays. A newer version or a lost
      // sign-in keeps its own words, and the screen reads the account again.
      if (i > 0 && r.code !== "not-signed-in" && r.code !== "conflict") return { ...r, message: PART_SAVED };
      return r;
    }
    last = r;
  }
  return last.ok && last.account.needsConsent ? { ...last, message: STILL_ASKED } : last;
}

/** What an agree answer puts in the screen's status line: the thanks, only once the server stopped asking. */
export function consentNote(r: EditResult): { ok: true; message: string } | null {
  return r.ok && !r.account.needsConsent ? { ok: true, message: r.message } : null;
}

/** The confirm step's words before a player record is unlinked. */
export function unlinkQuestion(player: { name: string }): { title: string; detail: string; confirm: string } {
  return {
    title: `Unlink ${player.name}?`,
    detail:
      "Their results stay with their events, but your account stops showing them. You can link this player again later from the private link of that sign-up.",
    confirm: "Unlink",
  };
}

/** Unlink one player record from the account (DELETE /api/v1/account/players/:playerId). */
export async function unlinkPlayer(api: EditApi, player: { playerId: string; name: string }): Promise<EditResult> {
  const reply = await api.delete<GetAccountReply>(`/account/players/${encodeURIComponent(player.playerId)}`, undefined, { auth: "required" });
  return edited(reply, `${player.name} is no longer linked to your account.`);
}

/** Unlink, then (only when the server said yes) put this phone's sign-up for that player back in the by-hand list. */
export async function unlinkAndForget(
  api: EditApi,
  userId: string,
  player: { playerId: string; name: string },
  forget: (userId: string, playerId: string) => Promise<unknown>,
): Promise<EditResult> {
  const r = await unlinkPlayer(api, player);
  if (r.ok) {
    try {
      await forget(userId, player.playerId);
    } catch {
      // Only the phone's offer list; the account itself is already unlinked.
    }
  }
  return r;
}

/** What a tap on the marketing box asks the server for: the opposite of the account's current choice. */
export function marketingTap(account: AccountReply): boolean {
  return !wantsMarketing(account);
}

/** A tap on the marketing box: sends PUT /account/consents/marketing with the new choice. */
export async function tapMarketing(api: EditApi, account: AccountReply): Promise<EditResult> {
  return setMarketing(api, marketingTap(account));
}

/**
 * The screen's account after an edit. On success it is exactly what the server answered (so the box,
 * name and player list show the server's state, not what was asked for); on any failure it stays as it was.
 */
export function afterEdit(state: AccountState, r: EditResult): AccountState {
  if (!r.ok || state.kind !== "ready") return state;
  return { ...state, account: r.account };
}

/** A failed edit reads the account again when the server says the sign-in or the record is gone, or that it holds a newer version. */
export function reloadsAfter(r: EditResult): boolean {
  // "conflict": the server holds something newer than this screen (a new terms version): show it.
  return !r.ok && (r.code === "not-signed-in" || r.code === "not-found" || r.code === "conflict");
}

/** Runs one edit at a time: a second tap while one is on its way sends nothing and gives null. */
export function oneAtATime(): <T>(fn: () => Promise<T>) => Promise<T | null> {
  let running = false;
  return async (fn) => {
    if (running) return null;
    running = true;
    try {
      return await fn();
    } finally {
      running = false;
    }
  };
}

/** The facts card's rows beside the edit cards: name, player records and marketing are in their own cards, so not twice. */
export const EDITED_FACTS: readonly string[] = ["Name", "Player records", MARKETING_BOX.label];
export function screenFacts(email: string, account: AccountReply): AccountFact[] {
  return accountFacts(email, account).filter((f) => !EDITED_FACTS.includes(f.label));
}
