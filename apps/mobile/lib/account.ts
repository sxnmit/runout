// STUB (PH7 test-first): the logic behind the Me tab and the account screens.
// tests/ph7-contract.md describes it; the Builder replaces the bodies.
import type { AccountReply } from "@runout/api/account-contract";
import type { AccountAuthApi } from "./account-auth.ts";
import type { Api } from "./api.ts";
import type { KeyStore } from "./session-store.ts";

export const ME_ROUTES = {
  signIn: "/account/sign-in",
  signUp: "/account/sign-up",
  forgot: "/account/forgot",
  account: "/account",
  settings: "/account/settings",
  signups: "/me/signups",
} as const;

export type SignUpForm = { displayName: string; email: string; password: string; terms: boolean; privacy: boolean; marketing: boolean };
export type FormProblem = { field: "displayName" | "email" | "password" | "terms" | "privacy" | "confirm" | null; message: string };
export type PendingProfile = { email: string; displayName: string; consents: { terms: true; privacy: true; marketing: boolean }; at: string };
export type PendingProfiles = { get(email: string): Promise<PendingProfile | null>; put(p: PendingProfile): Promise<void>; remove(): Promise<void> };
export type AccountDeps = { auth: AccountAuthApi | null; api: Api; pending: PendingProfiles; now?: () => number };

export type CreateResult =
  | { ok: true; kind: "signed-in"; account: AccountReply }
  | { ok: true; kind: "check-email"; message: string }
  | { ok: false; message: string; field: FormProblem["field"] };

export type AccountState =
  | { kind: "off" }
  | { kind: "loading" }
  | { kind: "signed-out" }
  | { kind: "new"; email: string }
  | { kind: "ready"; email: string; account: AccountReply }
  | { kind: "error"; message: string };

export type MeView = { heading: string; detail: string | null; signedIn: boolean; links: { label: string; href: string }[] };
export type AccountFact = { label: string; value: string };
export type AccountSection = "facts" | "download" | "sign-out" | "sign-out-everywhere" | "delete";
export const ACCOUNT_SECTIONS: readonly AccountSection[] = [];

export const EXPORT_FILE_NAME = "runout-my-data.json";
export type SaveOutcome = "saved" | "shared" | "cancelled";
export type Saver = (fileName: string, json: string) => Promise<SaveOutcome>;

export type SettingsRow = { key: "support" | "privacy" | "terms" | "version"; label: string; url: string | null; value: string | null };

const notBuilt = (): never => {
  throw new Error("PH7 not built yet: lib/account.ts");
};

export function emptySignUp(): SignUpForm {
  return notBuilt();
}

export function signUpProblems(form: SignUpForm): FormProblem[] {
  void form;
  return notBuilt();
}

export function canSubmitSignUp(form: SignUpForm): boolean {
  void form;
  return notBuilt();
}

export function createPendingProfiles(store: KeyStore): PendingProfiles {
  void store;
  return notBuilt();
}

export async function createAccount(deps: AccountDeps, form: SignUpForm): Promise<CreateResult> {
  void deps;
  void form;
  return notBuilt();
}

export async function loadAccount(deps: AccountDeps): Promise<AccountState> {
  void deps;
  return notBuilt();
}

export async function finishProfile(
  deps: AccountDeps,
  input: { displayName: string; terms: boolean; privacy: boolean; marketing: boolean },
): Promise<{ ok: true; account: AccountReply } | { ok: false; message: string; field: FormProblem["field"] }> {
  void deps;
  void input;
  return notBuilt();
}

export function meView(state: AccountState): MeView {
  void state;
  return notBuilt();
}

export function accountFacts(email: string, account: AccountReply): AccountFact[] {
  void email;
  void account;
  return notBuilt();
}

export async function downloadMyData(api: Api, save: Saver): Promise<{ ok: boolean; message: string }> {
  void api;
  void save;
  return notBuilt();
}

export function canDelete(typed: string): boolean {
  void typed;
  return notBuilt();
}

export async function deleteMyAccount(
  deps: AccountDeps,
  typed: string,
): Promise<{ ok: true; message: string } | { ok: false; message: string; field: "confirm" | null }> {
  void deps;
  void typed;
  return notBuilt();
}

export function appVersion(config: { version?: string } | null | undefined): string {
  void config;
  return notBuilt();
}

export function settingsRows(version: string): SettingsRow[] {
  void version;
  return notBuilt();
}
