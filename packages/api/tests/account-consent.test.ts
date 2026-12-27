// The agree card's shared words and asks (src/account-consent.ts), used by the web account page and
// the phone's account screen: which documents (the server's word only), the version shown (the
// reply's own `versions`), and a button that names only what it agrees to.
import test from "node:test";
import assert from "node:assert/strict";
import type { AccountReply } from "../src/account-contract.ts";
import { MARKETING_BOX } from "@runout/domain/accounts";
import { afterSignupChange, consentAsks, consentButton, consentHeading, consentThanks, consentVersionLines, isConsentChanged, marketingChange, marketingLabel, signupVersions } from "../src/account-consent.ts";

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

// ---------------------------------------------------------------------------
// Marketing words (decision 0033 D-A12)
// ---------------------------------------------------------------------------

test("marketing: a yes names the version of the box's words; a no names none", () => {
  assert.deepEqual(marketingChange(true), { granted: true, version: MARKETING_BOX.version });
  assert.deepEqual(marketingChange(false), { granted: false });
  assert.equal(marketingLabel(), MARKETING_BOX.label);
  assert.equal(marketingLabel(true), `${MARKETING_BOX.label} (optional)`);
});

test("marketing: a sign-up sends the marketing version only with a yes, the kept one when given", () => {
  const shown = { terms: "t1", privacy: "p1" };
  assert.deepEqual(signupVersions(shown, false), { terms: "t1", privacy: "p1" });
  assert.deepEqual(signupVersions(shown, true), { terms: "t1", privacy: "p1", marketing: MARKETING_BOX.version });
  assert.deepEqual(signupVersions(shown, true, "kept-v"), { terms: "t1", privacy: "p1", marketing: "kept-v" });
  assert.deepEqual(signupVersions(shown, false, "kept-v"), { terms: "t1", privacy: "p1" });
});

test("marketing: after a refusal the marketing box keeps its tick only while the server's words are the ones it drew", () => {
  const was = { terms: "t1", privacy: "p1" };
  const form = { terms: true, privacy: true, marketing: true };
  assert.equal(afterSignupChange(form, was, was, MARKETING_BOX.version).marketing, true);
  assert.equal(afterSignupChange(form, was, was, "2027-02-01-new-words").marketing, false);
  assert.equal(afterSignupChange(form, was, was).marketing, true, "no word from the server: unchanged");
  assert.equal(afterSignupChange({ ...form, marketing: false }, was, was, MARKETING_BOX.version).marketing, false, "never ticks a box the person didn't");
  assert.deepEqual(afterSignupChange({ terms: true, privacy: true }, was, { terms: "t1", privacy: "p2" }), { shown: { terms: "t1", privacy: "p2" }, terms: true, privacy: false, marketing: false });
});
