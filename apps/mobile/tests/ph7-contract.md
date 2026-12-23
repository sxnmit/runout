# PH7 Accounts in the app: contract for the Builder

Written by the Tester (test-first pair, Team C) before any code. The tests in
`tests/ph7-account.test.ts` and `tests/ph7-session.test.ts` fail until this is built.
The three lib files exist as stubs that throw "not built"; replace their bodies, keep
the names and types. Everything here mirrors the web app's account pages
(apps/events/components/account.tsx, apps/events/lib/auth.ts, lib/use-account.ts) and
uses the rules in `@runout/domain/accounts`, so the phone says the same words.

## Files

| File | Who | What |
| --- | --- | --- |
| `lib/auth-options.ts` | new | The Supabase Auth client options, pure, so Node tests load them |
| `lib/account-auth.ts` | new | Reset, new password, and opening a link from an email |
| `lib/account.ts` | new | Account state, sign-up with consent, Me tab view, facts, export, delete, settings |
| `lib/auth.ts` | foundation, small edit | `createClient(url, key, { auth: authOptions(Platform.OS, SecureStore) })` |
| `lib/links.ts` + `app.json` | foundation/PH4, one entry | Claim `/account/reset` (see Links) |
| `app/(tabs)/me.tsx` | PH7 | Renders `meView(state)` |
| `app/account/index.tsx` | PH7 | Account: facts, Download, Sign out, Sign out on every device, Delete |
| `app/account/sign-up.tsx`, `sign-in.tsx`, `forgot.tsx`, `reset.tsx`, `settings.tsx` | PH7 | One screen each |

No server change. The screens get `authClient()?.auth` (lib/auth.ts), `api` (lib/api.ts)
and `createPendingProfiles(deviceStore())` (lib/device-store.ts) and pass them in as
`AccountDeps`. Secure store keys use only letters, digits, `.`, `-`, `_`. No file here may call `console.*` (a test checks).

## lib/auth-options.ts

```ts
export const AUTH_STORAGE_KEY = "runout:auth";
export type AuthStorage = { getItem(k: string): Promise<string | null>; setItem(k: string, v: string): Promise<void>; removeItem(k: string): Promise<void> };
export type AuthOptions = { storage: AuthStorage | undefined; storageKey: string; persistSession: true; autoRefreshToken: true; detectSessionInUrl: boolean; flowType: "implicit" };
/** platform is Platform.OS. Phone: chunkedStorage(store), no session from the address. Web: the browser's own storage, session read from the address. */
export function authOptions(platform: string, store: KeyStore): AuthOptions;
```

`flowType: "implicit"` is pinned (it is supabase-js's default and the web app's): a
reset link then carries the session itself, so it works on the phone and in a browser.
PKCE would need the code verifier kept on the device that asked.

## lib/account-auth.ts

```ts
export interface AccountAuthApi extends AuthApi {   // AuthApi from lib/auth-steps.ts
  signUp(input: { email: string; password: string; options?: { emailRedirectTo?: string } }): Promise<{ data: { session: Session }; error: AuthError }>;
  resetPasswordForEmail(email: string, options?: { redirectTo?: string }): Promise<{ error: AuthError }>;
  updateUser(input: { password: string }): Promise<{ error: AuthError }>;
  setSession(input: { access_token: string; refresh_token: string }): Promise<{ data: { session: Session }; error: AuthError }>;
  exchangeCodeForSession(code: string): Promise<{ data: { session: Session }; error: AuthError }>;
}
export const LINK_ORIGIN = WEB_ORIGIN;                      // Runout's web site (lib/links.ts)
export function accountPageUrl(page: "account" | "terms" | "privacy", origin?: string): string;
export const CONFIRM_LINK = accountPageUrl("account");      // sign-up confirm email comes back here (web page)
export const RESET_LINK = `https://${LINK_HOST}/account/reset`; // reset email: always the claimed host, so it opens the app
export type AuthLink =
  | { kind: "none" }
  | { kind: "tokens"; accessToken: string; refreshToken: string; type: string | null }
  | { kind: "code"; code: string }
  | { kind: "error"; message: string };
export function readAuthLink(url: string): AuthLink;
export type LinkStep = { ok: true; message: string; recovery: boolean } | { ok: false; message: string; field: null };
export function openAuthLink(auth: AccountAuthApi, url: string): Promise<LinkStep>;
export function sendReset(auth: AccountAuthApi, input: { email: string }): Promise<Step>;
export function setNewPassword(auth: AccountAuthApi, input: { password: string; again: string }): Promise<Step>;
```

- `readAuthLink`: only `https://<LINK_HOST>/...` and `runout://...` links; anything else is
  `none`. Reads both the `#fragment` and the `?query`. `error_code` (or `error`) wins and
  becomes `authErrorMessage({ code })`. `access_token` + `refresh_token` is `tokens`,
  `code` is `code`, else `none`.
- `openAuthLink`: tokens call `setSession`, code calls `exchangeCodeForSession`.
  `recovery` is true for `type=recovery`. A `none` link says it can't sign in and to ask for a
  new link. Messages never hold a token. Never throws.
- `sendReset`, `setNewPassword`: same rules and words as apps/events/lib/auth.ts
  (`LINK_SENT` whether or not the email has an account; `redirectTo: RESET_LINK`).

## lib/account.ts

```ts
export const ME_ROUTES = { signIn: "/account/sign-in", signUp: "/account/sign-up", forgot: "/account/forgot", account: "/account", settings: "/account/settings", signups: "/me/signups" } as const;

export type SignUpForm = { displayName: string; email: string; password: string; terms: boolean; privacy: boolean; marketing: boolean };
export function emptySignUp(): SignUpForm;                         // every box unticked
export type FormProblem = { field: "displayName" | "email" | "password" | "terms" | "privacy" | "confirm" | null; message: string };
export function signUpProblems(form: SignUpForm): FormProblem[];   // checkDisplayName, checkEmail, checkPassword, consentAtSignup's words
export function canSubmitSignUp(form: SignUpForm): boolean;        // the Create account button's enabled state

export type PendingProfile = { email: string; displayName: string; consents: { terms: true; privacy: true; marketing: boolean }; at: string };
export type PendingProfiles = { get(email: string): Promise<PendingProfile | null>; put(p: PendingProfile): Promise<void>; remove(): Promise<void> };
export function createPendingProfiles(store: KeyStore): PendingProfiles;   // one profile at a time, in the secure store

export type AccountDeps = { auth: AccountAuthApi | null; api: Api; pending: PendingProfiles; now?: () => number };

export type CreateResult =
  | { ok: true; kind: "signed-in"; account: AccountReply }
  | { ok: true; kind: "check-email"; message: string }
  | { ok: false; message: string; field: FormProblem["field"] };
export function createAccount(deps: AccountDeps, form: SignUpForm): Promise<CreateResult>;

export type AccountState =
  | { kind: "off" } | { kind: "loading" } | { kind: "signed-out" }
  | { kind: "new"; email: string }
  | { kind: "ready"; email: string; account: AccountReply }
  | { kind: "error"; message: string };
export function loadAccount(deps: AccountDeps): Promise<AccountState>;
export function finishProfile(deps: AccountDeps, input: { displayName: string; terms: boolean; privacy: boolean; marketing: boolean }): Promise<{ ok: true; account: AccountReply } | { ok: false; message: string; field: FormProblem["field"] }>;

export type MeView = { heading: string; detail: string | null; signedIn: boolean; links: { label: string; href: string }[] };
export function meView(state: AccountState): MeView;
export type AccountFact = { label: string; value: string };
export function accountFacts(email: string, account: AccountReply): AccountFact[];
export type AccountSection = "facts" | "download" | "sign-out" | "sign-out-everywhere" | "delete";
export const ACCOUNT_SECTIONS: readonly AccountSection[];   // the Account screen's order; the stub is []

export const EXPORT_FILE_NAME = "runout-my-data.json";
export type SaveOutcome = "saved" | "shared" | "cancelled";
export type Saver = (fileName: string, json: string) => Promise<SaveOutcome>;
export function downloadMyData(api: Api, save: Saver): Promise<{ ok: boolean; message: string }>;

export function canDelete(typed: string): boolean;                 // isDeleteConfirmation
export function deleteMyAccount(deps: AccountDeps, typed: string): Promise<{ ok: true; message: string } | { ok: false; message: string; field: "confirm" | null }>;

export type SettingsRow = { key: "support" | "privacy" | "terms" | "version"; label: string; url: string | null; value: string | null };
export function appVersion(config: { version?: string } | null | undefined): string;   // Constants.expoConfig
export function settingsRows(version: string, origin?: string): SettingsRow[];
```

Behaviour the tests pin:

- **Sign-up** (`createAccount`): checks the form first and sends nothing on a problem. Then
  `auth.signUp({ email, password, options: { emailRedirectTo: CONFIRM_LINK } })`. With a
  session back: `POST /account` (auth required) with `{ displayName, consents: { terms, privacy, marketing } }`
  exactly as ticked, answer `signed-in`. Without one (email to confirm): saves a
  `PendingProfile` and answers `check-email` with `SIGNUP_SENT`. `user_already_exists` /
  `email_exists` answer the same `check-email` (never reveal who has an account). If the
  POST fails after a session, the pending profile is kept so the next `loadAccount` finishes it.
- **loadAccount**: `off` without auth; `signed-out` without a session; `GET /account`
  (auth required). `not-signed-in` signs out locally and answers `signed-out`.
  `use-legacy` answers error "Accounts aren't switched on here yet.". No account plus a
  pending profile for this email (case-insensitive): `POST /account` with it, remove it,
  `ready`. A pending profile for another email is not used. An account already there
  removes any pending profile.
- **meView**: signed out has "Sign in" and "Create account" (sign-in and sign-up routes)
  and Settings; ready shows the display name, the email, and links to My sign-ups,
  Account and Settings. Delete is in Account, so it is two taps from Me (Apple 5.1.1(v)).
- **deleteMyAccount**: no call until `canDelete`; `DELETE /account` with `{ confirm: typed }`;
  on ok signs out on this phone, clears the pending profile, answers ok even if the
  sign-out answers an error. `unavailable` (Stripe test down, 503), `offline` and `timeout`
  keep the session and say the account wasn't deleted and to try again. Other refusals
  (last admin) show the server's words.
- **settingsRows**: support, privacy, terms, version in that order. Privacy and terms open
  the web pages (`${LINK_ORIGIN}/privacy`, `/terms`). **Support has no target yet**: Runout
  has no support page or address (a support/privacy email is Sunny's step). `url` may stay
  null (row shows text) until he gives one; if set it must be `mailto:` or a real web page.

## Links

Add one entry to `LINK_PATHS`:
`{ prefix: "/account/reset", web: "app/account/reset/page.tsx", app: "app/account/reset.tsx" }`
and the matching Android `pathPrefix` in `app.json` (the existing links test then checks
both). PH4 owns lib/links.ts and `.well-known`: their apple-app-site-association must list
`/account/reset` too. `/account` itself is not claimed (Android's pathPrefix would take
`/account/venues` too), so the sign-up confirm link opens the web page; signing in on the
phone afterwards finishes the account from the pending profile.

## Assumed (medium)

- Consent ticked on the phone's sign-up form is recorded when the account is made, after the
  email is confirmed (pending profile in the secure store until then).
- Reset link redirect `https://runout-dev.vercel.app/account/reset` must be on runout_local's
  Supabase redirect allow-list (config, staging only). Not checked.
