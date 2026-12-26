// Accounts rules: every cell of the role-by-action table, profile and consent
// checks, role changes, deletion, retention and the sign-in form's words.
// The route tests (packages/api/tests/accounts-routes.test.ts) run the same
// rules through the database, and packages/db/tests/accounts.test.ts checks
// migration 0100's row security and guards.

import test from "node:test";
import assert from "node:assert/strict";
import {
  ACCOUNT_ACTIONS,
  AUDIT_ACTIONS,
  CURRENT_VERSIONS,
  DAY_MS,
  LINK_SENT,
  MIN_PASSWORD_LENGTH,
  PERMISSIONS,
  ROLES,
  SIGNUP_SENT,
  auditCutoff,
  authErrorMessage,
  can,
  checkConsentChange,
  checkConsentVersion,
  CONSENT_CHANGED,
  checkDeletion,
  checkDisplayName,
  checkEmail,
  checkPassword,
  checkRoleChange,
  consentAtSignup,
  hasCurrentConsent,
  isDeleteConfirmation,
  isGrantableRole,
  latestConsents,
  rolesOf,
  type AccountAction,
  type ConsentRecord,
  type Role,
} from "../src/accounts.ts";

const OWN: AccountAction[] = ["read-own-account", "edit-own-profile", "link-own-player", "export-own-data", "delete-own-account", "change-own-consent"];
const EXPECTED: Record<Role, AccountAction[]> = {
  player: OWN,
  director: [...OWN, "run-events"],
  venue_staff: [...OWN, "venue-work"],
  admin: [...OWN, "grant-roles", "read-audit-log"],
};

test("every cell of the role-by-action table", () => {
  for (const role of ROLES) {
    for (const action of ACCOUNT_ACTIONS) {
      assert.equal(can([role], action), EXPECTED[role].includes(action), `${role} ${action}`);
    }
  }
  assert.deepEqual(Object.keys(PERMISSIONS).sort(), [...ROLES].sort());
});

test("no roles can do nothing; roles add up", () => {
  for (const action of ACCOUNT_ACTIONS) assert.equal(can([], action), false);
  assert.equal(can(["director", "venue_staff"], "venue-work"), true);
  assert.equal(can(["director", "venue_staff"], "grant-roles"), false);
});

test("rolesOf: player always, grants in table order, unknown ones dropped", () => {
  assert.deepEqual(rolesOf([]), ["player"]);
  assert.deepEqual(rolesOf(["admin", "director", "admin", "owner", 3, null]), ["player", "director", "admin"]);
  assert.equal(isGrantableRole("player"), false);
  assert.equal(isGrantableRole("venue_staff"), true);
});

test("display name: cleaned, required, length and hidden characters", () => {
  assert.deepEqual(checkDisplayName("  Ann   Lee "), { ok: true, name: "Ann Lee" });
  assert.equal(checkDisplayName("").ok, false);
  assert.equal(checkDisplayName("   ").ok, false);
  assert.equal(checkDisplayName(42).ok, false);
  assert.equal(checkDisplayName("x".repeat(61)).ok, false);
  assert.equal(checkDisplayName("x".repeat(60)).ok, true);
  assert.equal(checkDisplayName("Ann\u202eLee").ok, false);
});

test("consent at sign-up: terms and privacy must be an explicit true; marketing off unless true", () => {
  const ok = consentAtSignup({ terms: true, privacy: true });
  assert.ok(ok.ok);
  if (ok.ok) {
    assert.deepEqual(
      ok.records.map((r) => [r.kind, r.granted, r.version]),
      [
        ["terms", true, CURRENT_VERSIONS.terms],
        ["privacy", true, CURRENT_VERSIONS.privacy],
        ["marketing", false, CURRENT_VERSIONS.marketing],
      ],
    );
  }
  const yes = consentAtSignup({ terms: true, privacy: true, marketing: true });
  assert.ok(yes.ok && yes.records[2].granted);
  const stringy = consentAtSignup({ terms: true, privacy: true, marketing: "true" });
  assert.ok(stringy.ok && !stringy.records[2].granted);
  assert.deepEqual(consentAtSignup({ terms: "yes", privacy: true }), { ok: false, field: "terms", message: "Agree to the terms to make an account" });
  const noPrivacy = consentAtSignup({ terms: true, privacy: false });
  assert.ok(!noPrivacy.ok && noPrivacy.field === "privacy");
});

test("consent history: latest wins; current version needed", () => {
  const at = (d: number) => new Date(Date.UTC(2026, 11, d)).toISOString();
  const history: ConsentRecord[] = [
    { kind: "terms", version: CURRENT_VERSIONS.terms, granted: true, at: at(2) },
    { kind: "privacy", version: "old", granted: true, at: at(1) },
    { kind: "marketing", version: CURRENT_VERSIONS.marketing, granted: true, at: at(1) },
    { kind: "marketing", version: CURRENT_VERSIONS.marketing, granted: false, at: at(3) },
  ];
  assert.equal(latestConsents(history).marketing?.granted, false);
  assert.equal(hasCurrentConsent(history), false, "privacy is an old version");
  history.push({ kind: "privacy", version: CURRENT_VERSIONS.privacy, granted: true, at: at(4) });
  assert.equal(hasCurrentConsent(history), true);
  history.push({ kind: "terms", version: CURRENT_VERSIONS.terms, granted: false, at: at(5) });
  assert.equal(hasCurrentConsent(history), false);
  assert.equal(hasCurrentConsent([]), false);
});

test("consent change: marketing either way; terms and privacy only on", () => {
  assert.deepEqual(checkConsentChange("marketing", false), { ok: true });
  assert.deepEqual(checkConsentChange("marketing", true), { ok: true });
  assert.deepEqual(checkConsentChange("terms", true), { ok: true });
  assert.equal(checkConsentChange("terms", false).ok, false);
  assert.equal(checkConsentChange("privacy", false).ok, false);
});

test("role changes: admins only, last admin kept, no-ops are fine", () => {
  const base = { actorRoles: ["player", "admin"] as Role[], targetIsActor: false, role: "director" as const, grant: true, admins: 1, targetHasRole: false };
  assert.deepEqual(checkRoleChange(base), { ok: true, changes: true });
  assert.deepEqual(checkRoleChange({ ...base, targetHasRole: true }), { ok: true, changes: false });
  assert.deepEqual(checkRoleChange({ ...base, actorRoles: ["player", "director"] }).ok, false);
  const notAdmin = checkRoleChange({ ...base, actorRoles: ["player"] });
  assert.ok(!notAdmin.ok && notAdmin.code === "forbidden");
  const last = checkRoleChange({ ...base, role: "admin", grant: false, targetHasRole: true, targetIsActor: true });
  assert.ok(!last.ok && last.code === "conflict");
  assert.deepEqual(checkRoleChange({ ...base, role: "admin", grant: false, targetHasRole: true, admins: 2 }), { ok: true, changes: true });
  assert.deepEqual(checkRoleChange({ ...base, grant: false, targetHasRole: false }), { ok: true, changes: false });
});

test("deletion: typed confirmation; the last admin can't leave", () => {
  assert.equal(isDeleteConfirmation("delete my account"), true);
  assert.equal(isDeleteConfirmation("  Delete My  Account "), true);
  assert.equal(isDeleteConfirmation("delete"), false);
  assert.equal(isDeleteConfirmation(null), false);
  assert.deepEqual(checkDeletion({ roles: ["player"], admins: 0 }), { ok: true });
  assert.equal(checkDeletion({ roles: ["player", "admin"], admins: 1 }).ok, false);
  assert.deepEqual(checkDeletion({ roles: ["player", "admin"], admins: 2 }), { ok: true });
});

test("retention: audit entries older than two years are purged", () => {
  const now = Date.UTC(2026, 11, 17);
  assert.equal(now - auditCutoff(now).getTime(), 730 * DAY_MS);
  assert.ok(AUDIT_ACTIONS.includes("audit.purged"));
});

test("email and password checks", () => {
  assert.deepEqual(checkEmail("  Ann@Example.COM "), { ok: true, email: "ann@example.com" });
  assert.equal(checkEmail("").ok, false);
  assert.equal(checkEmail("ann@").ok, false);
  assert.equal(checkEmail("a b@c.d").ok, false);
  assert.equal(checkEmail(`${"a".repeat(250)}@b.co`).ok, false);
  assert.equal(checkPassword("").ok, false);
  assert.equal(checkPassword("x".repeat(MIN_PASSWORD_LENGTH - 1)).ok, false);
  assert.equal(checkPassword("x".repeat(MIN_PASSWORD_LENGTH)).ok, true);
  assert.equal(checkPassword(" " + "x".repeat(12)).ok, false);
  assert.equal(checkPassword("é".repeat(37)).ok, false, "74 bytes is over bcrypt's 72");
  assert.equal(checkPassword(undefined).ok, false);
});

test("auth errors: the same words whether or not an email has an account", () => {
  assert.equal(authErrorMessage({ code: "invalid_credentials" }), authErrorMessage({ code: "user_not_found" }));
  assert.equal(authErrorMessage({ code: "email_not_confirmed" }), authErrorMessage({ code: "invalid_credentials" }));
  assert.equal(authErrorMessage({ code: "user_already_exists" }), SIGNUP_SENT);
  assert.equal(authErrorMessage({ code: "email_exists" }), SIGNUP_SENT);
  assert.match(authErrorMessage({ code: "otp_expired" }), /expired/);
  assert.match(authErrorMessage({ code: "over_email_send_rate_limit" }), /Too many/);
  assert.match(authErrorMessage({ status: 429 }), /Too many/);
  assert.match(authErrorMessage({ code: "weak_password" }), /stronger/);
  assert.match(authErrorMessage({ code: "refresh_token_not_found" }), /signed out/);
  assert.match(authErrorMessage(null), /went wrong/);
  assert.match(authErrorMessage({ code: "something_new" }), /went wrong/);
  assert.match(LINK_SENT, /If that email has/);
});

test("consent version: a yes records the version shown, only while it is current; no version on a terms or privacy yes is refused", () => {
  for (const kind of ["terms", "privacy"] as const) {
    assert.deepEqual(checkConsentVersion(kind, true, CURRENT_VERSIONS[kind]), { ok: true, version: CURRENT_VERSIONS[kind] });
    assert.deepEqual(checkConsentVersion(kind, true, "2026-01-01-old"), { ok: false, code: "conflict", message: CONSENT_CHANGED[kind] });
    assert.equal(checkConsentVersion(kind, true, undefined).ok, false);
    assert.equal(checkConsentVersion(kind, true, null).ok, false);
    const none = checkConsentVersion(kind, true, undefined);
    assert.equal(!none.ok && none.code, "invalid");
  }
  // Marketing: a yes may leave the version out (current recorded); an older one is refused; a no needs none.
  assert.deepEqual(checkConsentVersion("marketing", true, undefined), { ok: true, version: CURRENT_VERSIONS.marketing });
  assert.equal(checkConsentVersion("marketing", true, "2026-01-01-old").ok, false);
  assert.deepEqual(checkConsentVersion("marketing", false, "2026-01-01-old"), { ok: true, version: CURRENT_VERSIONS.marketing });
});
