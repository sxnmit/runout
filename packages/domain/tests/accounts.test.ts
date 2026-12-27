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
  MARKETING_VERSION_MISSING,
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
  SIGNUP_VERSION_MISSING,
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

const SHOWN = { terms: CURRENT_VERSIONS.terms, privacy: CURRENT_VERSIONS.privacy };

test("consent at sign-up: terms and privacy must be an explicit true; marketing off unless true", () => {
  const ok = consentAtSignup({ terms: true, privacy: true }, SHOWN);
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
  const yes = consentAtSignup({ terms: true, privacy: true, marketing: true }, { ...SHOWN, marketing: CURRENT_VERSIONS.marketing });
  assert.ok(yes.ok && yes.records[2].granted && yes.records[2].version === CURRENT_VERSIONS.marketing);
  const stringy = consentAtSignup({ terms: true, privacy: true, marketing: "true" }, SHOWN);
  assert.ok(stringy.ok && !stringy.records[2].granted);
  assert.deepEqual(consentAtSignup({ terms: "yes", privacy: true }, SHOWN), {
    ok: false,
    code: "invalid",
    field: "terms",
    path: "consents.terms",
    message: "Agree to the terms to make an account",
  });
  const noPrivacy = consentAtSignup({ terms: true, privacy: false }, SHOWN);
  assert.ok(!noPrivacy.ok && noPrivacy.field === "privacy" && noPrivacy.path === "consents.privacy");
});

test("consent at sign-up: each yes records the version the form showed, only while it is current", () => {
  // No version sent (an old copy of the form): refused, never stamped with the current one.
  assert.deepEqual(consentAtSignup({ terms: true, privacy: true }, {}), {
    ok: false,
    code: "invalid",
    field: "terms",
    path: "versions.terms",
    message: SIGNUP_VERSION_MISSING,
  });
  const noPrivacy = consentAtSignup({ terms: true, privacy: true }, { terms: CURRENT_VERSIONS.terms });
  assert.ok(!noPrivacy.ok && noPrivacy.code === "invalid" && noPrivacy.path === "versions.privacy");
  // Not a string: the same as none.
  const odd = consentAtSignup({ terms: true, privacy: true }, { terms: 7, privacy: CURRENT_VERSIONS.privacy });
  assert.ok(!odd.ok && odd.code === "invalid" && odd.path === "versions.terms");
  // The form showed an older version (a new one deployed while it was open): a conflict.
  for (const kind of ["terms", "privacy"] as const) {
    const old = consentAtSignup({ terms: true, privacy: true }, { ...SHOWN, [kind]: "2026-01-01-old" });
    assert.deepEqual(old, { ok: false, code: "conflict", field: kind, path: `versions.${kind}`, message: CONSENT_CHANGED[kind] });
  }
  // Marketing (D-A12): a yes with no version is refused with nothing recorded, never stamped with the current one.
  assert.deepEqual(consentAtSignup({ terms: true, privacy: true, marketing: true }, SHOWN), {
    ok: false,
    code: "invalid",
    field: "marketing",
    path: "versions.marketing",
    message: MARKETING_VERSION_MISSING,
  });
  const oddMarketing = consentAtSignup({ terms: true, privacy: true, marketing: true }, { ...SHOWN, marketing: 3 });
  assert.ok(!oddMarketing.ok && oddMarketing.code === "invalid" && oddMarketing.path === "versions.marketing");
  // Marketing: a no needs no version; a yes naming an old version is a conflict too.
  const oldMarketing = consentAtSignup({ terms: true, privacy: true, marketing: true }, { ...SHOWN, marketing: "2026-01-01-old" });
  assert.ok(!oldMarketing.ok && oldMarketing.code === "conflict" && oldMarketing.path === "versions.marketing");
  assert.ok(consentAtSignup({ terms: true, privacy: true, marketing: false }, { ...SHOWN, marketing: "2026-01-01-old" }).ok);
  // A missing tick is answered before the versions.
  const both = consentAtSignup({ terms: false, privacy: true }, {});
  assert.ok(!both.ok && both.path === "consents.terms");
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

test("consent version: a yes records the version shown, only while it is current; a yes with no version is refused, marketing's too", () => {
  for (const kind of ["terms", "privacy"] as const) {
    assert.deepEqual(checkConsentVersion(kind, true, CURRENT_VERSIONS[kind]), { ok: true, version: CURRENT_VERSIONS[kind] });
    assert.deepEqual(checkConsentVersion(kind, true, "2026-01-01-old"), { ok: false, code: "conflict", message: CONSENT_CHANGED[kind] });
    assert.equal(checkConsentVersion(kind, true, undefined).ok, false);
    assert.equal(checkConsentVersion(kind, true, null).ok, false);
    const none = checkConsentVersion(kind, true, undefined);
    assert.equal(!none.ok && none.code, "invalid");
  }
  // Marketing (D-A12): a yes must name the version of the words shown, like terms; an older one is a conflict; a no needs none and always works.
  assert.deepEqual(checkConsentVersion("marketing", true, CURRENT_VERSIONS.marketing), { ok: true, version: CURRENT_VERSIONS.marketing });
  assert.deepEqual(checkConsentVersion("marketing", true, undefined), { ok: false, code: "invalid", message: MARKETING_VERSION_MISSING });
  assert.deepEqual(checkConsentVersion("marketing", true, null), { ok: false, code: "invalid", message: MARKETING_VERSION_MISSING });
  assert.deepEqual(checkConsentVersion("marketing", true, "2026-01-01-old"), { ok: false, code: "conflict", message: CONSENT_CHANGED.marketing });
  assert.deepEqual(checkConsentVersion("marketing", false, undefined), { ok: true, version: CURRENT_VERSIONS.marketing });
  assert.deepEqual(checkConsentVersion("marketing", false, "2026-01-01-old"), { ok: true, version: CURRENT_VERSIONS.marketing });
});
