// The agree card when the terms or the privacy notice changed, shared by the web account page and
// the phone's account screen so both ask about the same documents, show the same versions and send
// the same agreement. Pure: no fetch, no storage. Which documents comes only from the server's reply
// (needsConsent, each record's `current`), and the version shown is the reply's own `versions`: the
// one the apps send back, so the server records exactly what the person saw (or refuses, when a new
// version deployed while the card was up).

import type { AccountReply } from "./account-contract.ts";

export type AskedDocument = "terms" | "privacy";
/** One document the person still has to agree to, with the version the card shows and the yes sends. */
export type ConsentAsk = { kind: AskedDocument; version: string };

const ORDER: readonly AskedDocument[] = ["terms", "privacy"];
const NAMES: Record<AskedDocument, string> = { terms: "terms of use", privacy: "privacy notice" };

/** What to ask for, in the web's order (terms, then privacy). Empty when the server doesn't ask. */
export function consentAsks(account: AccountReply): ConsentAsk[] {
  if (!account.needsConsent) return [];
  const changed = ORDER.filter((kind) => {
    const c = account.consents.find((x) => x.kind === kind);
    return !c || !c.granted || !c.current;
  });
  // needsConsent with every record current can't happen today; ask for both.
  return (changed.length > 0 ? changed : ORDER).map((kind) => ({ kind, version: account.versions[kind] }));
}

const named = (asks: readonly ConsentAsk[]) => (asks.length === 1 ? NAMES[asks[0].kind] : "terms and privacy notice");

/** The card's heading: what changed, in plain words. */
export function consentHeading(asks: readonly ConsentAsk[]): string {
  return `The ${named(asks)} changed`;
}

/** The agree button names only what the person is agreeing to. */
export function consentButton(asks: readonly ConsentAsk[]): string {
  return `I agree to the new ${named(asks)}`;
}

/** The version of each document the card asks about, as the card shows it ("Privacy notice: version 2026-12-17-draft"). */
export function consentVersionLines(asks: readonly ConsentAsk[]): string[] {
  return asks.map((a) => `${NAMES[a.kind][0].toUpperCase()}${NAMES[a.kind].slice(1)}: version ${a.version}`);
}

/** The words after a yes saved and the server stopped asking. */
export function consentThanks(asks: readonly ConsentAsk[]): string {
  return `Thanks. You agreed to the new ${named(asks)}.`;
}

/** The server refused a yes because a newer version is current now: read the account again and show it. */
export const isConsentChanged = (r: { ok: boolean; code?: string; field?: string | null }) => !r.ok && r.code === "conflict" && r.field === "version";
