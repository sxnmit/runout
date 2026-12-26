// The agree card's shared words and asks (src/account-consent.ts), used by the web account page and
// the phone's account screen: which documents (the server's word only), the version shown (the
// reply's own `versions`), and a button that names only what it agrees to.
import test from "node:test";
import assert from "node:assert/strict";
import type { AccountReply } from "../src/account-contract.ts";
import { consentAsks, consentButton, consentHeading, consentThanks, consentVersionLines, isConsentChanged } from "../src/account-consent.ts";

const VERSIONS = { terms: "2027-01-05-terms", privacy: "2027-01-05-privacy", marketing: "2026-12-17-draft" };
const rec = (kind: "terms" | "privacy" | "marketing", granted: boolean, current: boolean) => ({ kind, version: current ? VERSIONS[kind] : "old", granted, at: "2026-12-18T15:00:00.000Z", current });
const account = (a: Partial<AccountReply>): AccountReply => ({
  userId: "u1",
  displayName: "Ann",
  createdAt: "",
  updatedAt: "",
  roles: ["player"],
  players: [],
  consents: [rec("terms", true, true), rec("privacy", true, true)],
  needsConsent: false,
  versions: VERSIONS,
  ...a,
});

test("asks: nothing unless the server asks, even with an old-looking record", () => {
  assert.deepEqual(consentAsks(account({ consents: [rec("terms", true, false)] })), []);
});

test("asks: each changed document with the reply's own version, terms first", () => {
  assert.deepEqual(consentAsks(account({ needsConsent: true, consents: [rec("terms", true, true), rec("privacy", true, false)] })), [{ kind: "privacy", version: "2027-01-05-privacy" }]);
  assert.deepEqual(consentAsks(account({ needsConsent: true, consents: [rec("terms", true, false), rec("privacy", true, false)] })), [
    { kind: "terms", version: "2027-01-05-terms" },
    { kind: "privacy", version: "2027-01-05-privacy" },
  ]);
  assert.deepEqual(consentAsks(account({ needsConsent: true, consents: [rec("terms", false, true), rec("privacy", true, true)] })).map((a) => a.kind), ["terms"]);
  assert.deepEqual(consentAsks(account({ needsConsent: true, consents: [] })).map((a) => a.kind), ["terms", "privacy"]);
});

test("words: the heading, the button and the thanks name only what changed; the card shows each version", () => {
  const privacy = [{ kind: "privacy" as const, version: "v9" }];
  const terms = [{ kind: "terms" as const, version: "v8" }];
  const both = [...terms, ...privacy];
  assert.equal(consentHeading(privacy), "The privacy notice changed");
  assert.equal(consentButton(privacy), "I agree to the new privacy notice");
  assert.equal(consentThanks(privacy), "Thanks. You agreed to the new privacy notice.");
  assert.equal(consentButton(terms), "I agree to the new terms of use");
  assert.equal(consentButton(both), "I agree to the new terms and privacy notice");
  assert.deepEqual(consentVersionLines(both), ["Terms of use: version v8", "Privacy notice: version v9"]);
});

test("a refusal for a newer version is told apart from any other failure", () => {
  assert.equal(isConsentChanged({ ok: false, code: "conflict", field: "version" }), true);
  assert.equal(isConsentChanged({ ok: false, code: "conflict", field: null }), false);
  assert.equal(isConsentChanged({ ok: false, code: "unavailable", field: "version" }), false);
  assert.equal(isConsentChanged({ ok: true }), false);
});
