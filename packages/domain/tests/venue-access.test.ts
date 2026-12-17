// Who may do what at a venue (logic migration slice 5): every cell of the
// role-by-action table, the last-owner rule, invites and a venue's settings.
// The route tests (packages/api/tests/venue-access.test.ts) run the same
// rules through the database, and packages/db/tests/venue.test.ts checks the
// 0005 policies this table copies.

import test from "node:test";
import assert from "node:assert/strict";
import * as staff from "../src/venue-access.ts";
import {
  ALLOWED,
  checkVenueSettings,
  currencyRefusal,
  INVITE_REFUSALS,
  INVITE_TTL_MS,
  inviteExpiry,
  inviteRefusal,
  isTimeZone,
  isVenueRole,
  LAST_OWNER,
  lastOwnerRefusal,
  may,
  normalizeSettings,
  NOT_STAFF,
  parseInviteToken,
  refusal,
  VENUE_ACTIONS,
  VENUE_DEFAULTS,
  VENUE_ROLES,
  type VenueAction,
  type VenueRole,
  type VenueSettings,
} from "../src/venue-access.ts";

// Written out by hand from 0005_venue.sql's policies and functions, not from
// ALLOWED, so a change to the table has to change this too. O owner, M
// manager, S staff, - nobody on the staff.
const EXPECTED: Record<VenueAction, string> = {
  "read-venue": "OMS-", // venues_read: owner, manager, staff
  "change-settings": "OM--", // venues_change: owner, manager
  "delete-venue": "O---", // venues_delete: owner
  "read-staff": "OMS-", // staff_read
  "change-role": "O---", // staff_change
  "remove-staff": "O---", // staff_delete
  "read-invites": "O---", // invites_read
  invite: "O---", // create_invite checks has_role(owner)
  "cancel-invite": "O---", // invites_delete
  "read-tables": "OMS-", // tables_read
  "change-tables": "OM--", // tables_add, tables_change, tables_delete
  "read-rates": "OMS-", // rates_read
  "change-rates": "OM--", // rates_add, rates_change, rates_delete
};

const COLUMNS: (VenueRole | null)[] = ["owner", "manager", "staff", null];
const LETTER = { owner: "O", manager: "M", staff: "S" } as const;

test("every cell of the role-by-action table matches the 0005 policies", () => {
  assert.deepEqual([...VENUE_ACTIONS].sort(), Object.keys(EXPECTED).sort(), "one row per action");
  let cells = 0;
  for (const action of VENUE_ACTIONS) {
    COLUMNS.forEach((role, i) => {
      const expected = EXPECTED[action][i] !== "-";
      if (expected) assert.equal(EXPECTED[action][i], LETTER[role as VenueRole]);
      assert.equal(may(role, action), expected, `${role ?? "not staff"} ${expected ? "may" : "may not"} ${action}`);
      assert.equal(refusal(role, action) === null, expected, `refusal agrees with may for ${role ?? "not staff"} / ${action}`);
      cells++;
    });
  }
  assert.equal(cells, VENUE_ACTIONS.length * 4);
});

test("nobody gets more than an owner, and staff never get more than a manager", () => {
  for (const action of VENUE_ACTIONS) {
    if (may("manager", action)) assert.ok(may("owner", action), action);
    if (may("staff", action)) assert.ok(may("manager", action), action);
    assert.ok(ALLOWED[action].length > 0, `${action} is someone's`);
  }
});

test("a refusal says who may, and someone off the staff learns only that they are not on it", () => {
  assert.equal(refusal("manager", "invite"), "Only an owner of this venue can invite people.");
  assert.equal(refusal("staff", "change-settings"), "Only an owner or a manager of this venue can change its settings.");
  assert.equal(refusal("manager", "change-role"), "Only an owner of this venue can change someone's role.");
  assert.equal(refusal("staff", "remove-staff"), "Only an owner of this venue can remove someone from the staff.");
  assert.equal(refusal("manager", "cancel-invite"), "Only an owner of this venue can cancel an invite.");
  for (const action of VENUE_ACTIONS) assert.equal(refusal(null, action), NOT_STAFF, action);
  assert.equal(refusal("owner", "invite"), null);
});

test("roles are owner, manager and staff, nothing else", () => {
  assert.deepEqual([...VENUE_ROLES], ["owner", "manager", "staff"]);
  for (const role of VENUE_ROLES) assert.ok(isVenueRole(role));
  for (const x of ["Owner", "admin", "", null, undefined, 1, ["owner"]]) assert.equal(isVenueRole(x), false, String(x));
});

test("the last owner can't be demoted or removed; with a second owner either is fine", () => {
  assert.equal(lastOwnerRefusal("owner", "manager", 1), LAST_OWNER);
  assert.equal(lastOwnerRefusal("owner", "staff", 1), LAST_OWNER);
  assert.equal(lastOwnerRefusal("owner", null, 1), LAST_OWNER, "removing the last owner");
  assert.equal(lastOwnerRefusal("owner", "manager", 0), LAST_OWNER, "never fewer than one, whatever was counted");
  assert.equal(lastOwnerRefusal("owner", "manager", 2), null);
  assert.equal(lastOwnerRefusal("owner", null, 2), null);
  assert.equal(lastOwnerRefusal("owner", "owner", 1), null, "staying an owner is not a demotion");
  for (const member of ["manager", "staff"] as const) {
    for (const to of [null, "owner", "manager", "staff"] as const) assert.equal(lastOwnerRefusal(member, to, 1), null, `${member} to ${to}`);
  }
  assert.equal(LAST_OWNER, "A venue needs at least one owner. Make someone else an owner first.", "the keep_an_owner trigger's words");
});

test("an invite works once, until 7 days after it was made, in accept_invite's order of refusals", () => {
  const made = Date.parse("2026-12-14T20:00:00Z");
  const expiresAt = inviteExpiry(made);
  assert.equal(INVITE_TTL_MS, 604_800_000);
  assert.equal(expiresAt - made, 7 * 24 * 3600 * 1000);
  const fresh = { acceptedAt: null, expiresAt };
  assert.equal(inviteRefusal(fresh, false, made), null);
  assert.equal(inviteRefusal(fresh, false, expiresAt - 1), null, "the last millisecond still works");
  assert.equal(inviteRefusal(fresh, false, expiresAt), "expired", "expires_at <= now()");
  assert.equal(inviteRefusal({ acceptedAt: made + 5, expiresAt }, false, made + 10), "used", "works once");
  assert.equal(inviteRefusal({ acceptedAt: made + 5, expiresAt }, false, expiresAt + 1), "used", "used comes before expired");
  assert.equal(inviteRefusal(fresh, true, made), "already-staff");
  assert.equal(inviteRefusal({ acceptedAt: null, expiresAt: made }, true, made + 1), "expired", "expired comes before already on the staff");
  assert.equal(inviteRefusal(null, false, made), "not-valid");
  assert.deepEqual(INVITE_REFUSALS, {
    "not-valid": "This invite link is not valid. Ask the venue for a new one.",
    used: "This invite has already been used. Ask the venue for a new one.",
    expired: "This invite has expired. Ask the venue for a new one.",
    "already-staff": "You are already on this venue's staff.",
    "wrong-email": "This invite was sent to a different email address. Sign in with the address it was sent to.",
  });
});

test("an invite token is 32 to 128 URL-safe characters: the server's and the old function's both fit", () => {
  assert.ok(parseInviteToken("A".repeat(43)), "the server's base64url tokens");
  assert.ok(parseInviteToken("0123456789abcdef".repeat(4)), "create_invite's 64 hex digits");
  assert.ok(parseInviteToken("a-b_".repeat(8)));
  for (const bad of ["", "a".repeat(31), "a".repeat(129), "a".repeat(40) + "=", "a".repeat(40) + " ", "a".repeat(40) + "\u0000", "a/".repeat(20), null, 42, ["a".repeat(43)]]) {
    assert.equal(parseInviteToken(bad), null, JSON.stringify(bad));
  }
});

const base: VenueSettings = { name: "Shy Lounge", timezone: "America/Toronto", ...VENUE_DEFAULTS };

test("a venue's settings: the same limits as 0005's column checks, with plain words", () => {
  assert.deepEqual(checkVenueSettings(base), []);
  assert.deepEqual(checkVenueSettings({ ...base, taxRateBp: 1300, dayCutoffHour: 0, peakDays: [5, 6], peakStartHour: 20, peakEndHour: 2 }), []);
  const fields = (s: Partial<VenueSettings>) => checkVenueSettings({ ...base, ...s }).map((p) => p.field);
  assert.deepEqual(fields({ name: "" }), ["name"]);
  assert.deepEqual(fields({ name: "   " }), ["name"]);
  assert.deepEqual(fields({ name: "x".repeat(80) }), []);
  assert.deepEqual(fields({ name: "x".repeat(81) }), ["name"]);
  assert.deepEqual(fields({ name: "🎱".repeat(80) }), [], "length counts characters, not UTF-16 units");
  assert.deepEqual(fields({ name: "Shy\u0000Lounge" }), ["name"], "a NUL never reaches the database");
  assert.deepEqual(fields({ name: "Shy‮Lounge" }), ["name"], "no direction-changing marks");
  assert.deepEqual(fields({ timezone: "Mars/Olympus" }), ["timezone"]);
  assert.deepEqual(fields({ timezone: "" }), ["timezone"]);
  assert.deepEqual(fields({ timezone: "America/Toronto; drop table" }), ["timezone"]);
  assert.deepEqual(fields({ timezone: "UTC" }), []);
  assert.deepEqual(fields({ currency: "cad" }), ["currency"]);
  assert.deepEqual(fields({ currency: "CADX" }), ["currency"]);
  assert.deepEqual(fields({ taxRateBp: -1 }), ["taxRateBp"]);
  assert.deepEqual(fields({ taxRateBp: 10_001 }), ["taxRateBp"]);
  assert.deepEqual(fields({ taxRateBp: 10_000 }), []);
  assert.deepEqual(fields({ taxRateBp: 13.5 }), ["taxRateBp"]);
  assert.deepEqual(fields({ dayCutoffHour: 24 }), ["dayCutoffHour"]);
  assert.deepEqual(fields({ peakDays: [0] }), ["peakDays"]);
  assert.deepEqual(fields({ peakDays: [8] }), ["peakDays"]);
  assert.deepEqual(fields({ peakDays: [1, 1, 7] }), [], "repeats are tidied, not refused");
  assert.deepEqual(fields({ peakStartHour: 20, peakEndHour: null }), ["peakStartHour"], "both or neither");
  assert.deepEqual(fields({ peakStartHour: null, peakEndHour: 2 }), ["peakStartHour"]);
  assert.deepEqual(fields({ peakStartHour: 20, peakEndHour: 20 }), ["peakEndHour"]);
  assert.deepEqual(fields({ peakStartHour: 24, peakEndHour: 2 }), ["peakStartHour"]);
  assert.deepEqual(fields({ peakStartHour: 0, peakEndHour: 23 }), []);
});

test("settings are stored tidied: the name cleaned, peak days sorted and each once", () => {
  assert.deepEqual(normalizeSettings({ ...base, name: "  Shy   Lounge ", peakDays: [7, 5, 5, 6] }), { ...base, name: "Shy Lounge", peakDays: [5, 6, 7] });
});

test("a time zone is a name the runtime knows", () => {
  for (const tz of ["America/Toronto", "Europe/London", "Asia/Kolkata", "UTC", "America/Argentina/Buenos_Aires", "Etc/GMT+5"]) assert.ok(isTimeZone(tz), tz);
  for (const tz of ["", "Toronto", "America/Nowhere", "../etc/passwd", "a".repeat(65), " America/Toronto"]) assert.equal(isTimeZone(tz), false, tz);
});

test("a currency changes only with no rates and nothing open, in the triggers' words", () => {
  assert.equal(currencyRefusal("CAD", "CAD", true, true), null, "keeping it is no change");
  assert.equal(currencyRefusal("CAD", "USD", false, false), null);
  assert.equal(currencyRefusal("CAD", "USD", true, false), "This venue has rates in CAD. Remove them before changing its currency, then add them again in USD.");
  assert.equal(currencyRefusal("CAD", "USD", false, true), "This venue has sessions or tabs open in CAD. End them before changing its currency.");
  assert.match(currencyRefusal("CAD", "USD", true, true) ?? "", /rates in CAD/, "rates first, as check_venue runs first");
});

// ---------------------------------------------------------------------------
// Invites by email (0102)
// ---------------------------------------------------------------------------


test("checkInviteEmail stores an address trimmed and lower case, and refuses anything else with one message", () => {
  assert.deepEqual(staff.checkInviteEmail("  Sam@Example.COM "), { ok: true, email: "sam@example.com" });
  for (const bad of ["", "   ", "sam", "sam@", "@example.com", "sam@example", "s am@example.com", 42, null, `${"a".repeat(250)}@x.co`, "sa\u200bm@example.com"]) {
    assert.deepEqual(staff.checkInviteEmail(bad), { ok: false, message: staff.INVITE_EMAIL_MESSAGE }, String(bad));
  }
});

test("inviteRefusal: a wrong address comes after used and expired, before already on the staff", () => {
  const open = { acceptedAt: null, expiresAt: 2_000 };
  assert.equal(staff.inviteRefusal(open, false, 1_000, false), "wrong-email");
  assert.equal(staff.inviteRefusal(open, true, 1_000, false), "wrong-email");
  assert.equal(staff.inviteRefusal(open, true, 1_000, true), "already-staff");
  assert.equal(staff.inviteRefusal({ acceptedAt: 500, expiresAt: 2_000 }, false, 1_000, false), "used");
  assert.equal(staff.inviteRefusal(open, false, 2_000, false), "expired");
  assert.equal(staff.inviteRefusal(open, false, 1_000), null, "a link-only invite matches anyone");
  assert.match(staff.INVITE_REFUSALS["wrong-email"], /different email/);
});

test("an invite link carries its token in the fragment, and the fragment gives it back", () => {
  const token = "A".repeat(43);
  assert.equal(staff.inviteLink("https://runout.app/", token), `https://runout.app/venue-invite#${token}`);
  assert.equal(staff.tokenFromFragment(`#${token}`), token);
  assert.equal(staff.tokenFromFragment(token), token);
  assert.equal(staff.tokenFromFragment(""), null);
  assert.equal(staff.tokenFromFragment("#short"), null);
  assert.equal(staff.tokenFromFragment("#" + "A".repeat(42) + "<"), null);
});

test("every role has a label and plain help", () => {
  for (const r of staff.VENUE_ROLES) {
    assert.ok(staff.ROLE_LABELS[r].length > 0);
    assert.ok(staff.ROLE_HELP[r].length > 0);
  }
});
