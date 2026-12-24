// Venue finder rules: the profile check, hours (past midnight, time zones),
// the finder's query (location first, city fallback), distance, venue events
// and who may do what. The store's SQL distance is checked against
// distanceKm in packages/db/tests/venue-finder.test.ts.

import test from "node:test";
import assert from "node:assert/strict";
import {
  checkFinderQuery,
  checkVenueEvent,
  checkVenueProfile,
  cityKey,
  deleteConfirmed,
  distanceKm,
  formatDistance,
  httpsUrl,
  isOpenAt,
  isUpcoming,
  mayDo,
  linkRefusal,
  LINK_ACCOUNT_ROLES,
  mayView,
  tableCount,
  DEFAULT_RADIUS_KM,
  type DayHours,
} from "../src/venue-finder.ts";

const base = { name: "  Shy   Lounge ", addressLine: "123 Main St", city: "Toronto" };

test("a minimal profile is filled with defaults and cleaned", () => {
  const r = checkVenueProfile(base);
  assert.ok(r.ok);
  assert.equal(r.value.name, "Shy Lounge");
  assert.equal(r.value.cityKey, "toronto");
  assert.equal(r.value.country, "CA");
  assert.equal(r.value.timezone, "America/Toronto");
  assert.equal(r.value.hours.length, 7);
  assert.deepEqual(r.value.tables, { "9ft": 0, "8ft": 0, "7ft": 0, bar_box: 0 });
  assert.equal(r.value.latitude, null);
});

test("a full profile keeps every field", () => {
  const hours: DayHours[] = [null, { open: "12:00", close: "23:00" }, null, null, { open: "18:00", close: "02:00" }, null, null];
  const r = checkVenueProfile({
    ...base,
    region: "ON",
    postalCode: "m5v 2t6",
    latitude: "43.6532249",
    longitude: -79.3831843,
    hours,
    tables: { "9ft": 6, bar_box: 2 },
    photos: ["https://example.com/a.jpg", "https://example.com/a.jpg", "https://cdn.example.org/b.png"],
    phone: "+1 (416) 555-0100",
    email: "Desk@Example.com",
    website: "https://example.com",
    about: "Line one\r\nLine two",
  });
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(r.value.postalCode, "M5V 2T6");
  assert.equal(r.value.latitude, 43.653225);
  assert.equal(r.value.longitude, -79.383184);
  assert.deepEqual(r.value.photos, ["https://example.com/a.jpg", "https://cdn.example.org/b.png"]);
  assert.equal(r.value.email, "desk@example.com");
  assert.equal(r.value.about, "Line one\nLine two");
  assert.equal(tableCount(r.value.tables), 8);
});

test("each wrong field is named", () => {
  const field = (extra: Record<string, unknown>) => {
    const r = checkVenueProfile({ ...base, ...extra });
    return r.ok ? null : r.field;
  };
  assert.equal(field({ name: "   " }), "name");
  assert.equal(field({ name: "x".repeat(81) }), "name");
  assert.equal(field({ city: "!!!" }), "city");
  assert.equal(field({ addressLine: 5 }), "addressLine");
  assert.equal(field({ latitude: 43 }), "longitude");
  assert.equal(field({ longitude: 10 }), "latitude");
  assert.equal(field({ latitude: 91, longitude: 0 }), "latitude");
  assert.equal(field({ latitude: 0, longitude: "east" }), "longitude");
  assert.equal(field({ timezone: "Mars/Olympus" }), "timezone");
  assert.equal(field({ hours: [] }), "hours");
  assert.equal(field({ hours: [{ open: "9:00", close: "17:00" }, null, null, null, null, null, null] }), "hours.0");
  assert.equal(field({ hours: [null, null, { open: "10:00", close: "10:00" }, null, null, null, null] }), "hours.2");
  assert.equal(field({ tables: { "10ft": 1 } }), "tables");
  assert.equal(field({ tables: { "9ft": 1.5 } }), "tables.9ft");
  assert.equal(field({ tables: [1] }), "tables");
  assert.equal(field({ photos: ["http://example.com/a.jpg"] }), "photos.0");
  assert.equal(field({ photos: Array.from({ length: 9 }, (_, i) => `https://e.com/${i}.jpg`) }), "photos");
  assert.equal(field({ phone: "call us" }), "phone");
  assert.equal(field({ phone: "12-34" }), "phone");
  assert.equal(field({ email: "nope" }), "email");
  assert.equal(field({ website: "javascript:alert(1)" }), "website");
  assert.equal(field({ about: "x".repeat(1001) }), "about");
  assert.equal(field({ country: "Canada" }), "country");
  assert.equal(checkVenueProfile([]).ok, false);
});

test("only plain https picture and website addresses pass", () => {
  assert.equal(httpsUrl("https://example.com/x.jpg"), "https://example.com/x.jpg");
  assert.equal(httpsUrl("https://user:pw@example.com/x.jpg"), null);
  assert.equal(httpsUrl("data:image/png;base64,AAAA"), null);
  assert.equal(httpsUrl("https://localhost/x.jpg"), null);
  assert.equal(httpsUrl("https://example.com/a b.jpg"), null);
  assert.equal(httpsUrl(`https://example.com/${"a".repeat(500)}`), null);
});

test("city keys ignore case, accents, punctuation and spacing", () => {
  assert.equal(cityKey("  Montréal "), "montreal");
  assert.equal(cityKey("St. Catharines"), cityKey("st catharines"));
  assert.equal(cityKey("Trois-Rivières"), "trois rivieres");
  assert.equal(cityKey(42), "");
});

test("open hours follow the venue's time zone and run past midnight", () => {
  const hours: DayHours[] = [null, null, null, null, { open: "18:00", close: "02:00" }, { open: "12:00", close: "23:30" }, null];
  // Friday 2026-12-18 19:00 in Toronto is 00:00 UTC Saturday.
  assert.equal(isOpenAt(hours, "America/Toronto", new Date("2026-12-19T00:00:00Z")), true);
  // Saturday 01:30 Toronto (06:30 UTC): still Friday night's hours.
  assert.equal(isOpenAt(hours, "America/Toronto", new Date("2026-12-19T06:30:00Z")), true);
  // Saturday 02:30 Toronto: closed until noon.
  assert.equal(isOpenAt(hours, "America/Toronto", new Date("2026-12-19T07:30:00Z")), false);
  // Saturday 23:29 open, 23:30 closed (close is exclusive).
  assert.equal(isOpenAt(hours, "America/Toronto", new Date("2026-12-20T04:29:00Z")), true);
  assert.equal(isOpenAt(hours, "America/Toronto", new Date("2026-12-20T04:30:00Z")), false);
  // Sunday 01:00 is not Saturday's (Saturday closes before midnight).
  assert.equal(isOpenAt(hours, "America/Toronto", new Date("2026-12-20T06:00:00Z")), false);
  // Same instant, a venue in Vancouver: Friday afternoon there, before 18:00.
  assert.equal(isOpenAt(hours, "America/Vancouver", new Date("2026-12-19T00:00:00Z")), false);
});

test("the finder searches by location when one is given, else by city", () => {
  const near = checkFinderQuery({ latitude: "43.65", longitude: "-79.38", city: "Hamilton" });
  assert.deepEqual(near, { ok: true, value: { mode: "near", latitude: 43.65, longitude: -79.38, radiusKm: DEFAULT_RADIUS_KM } });
  const city = checkFinderQuery({ city: " Hamilton " });
  assert.deepEqual(city, { ok: true, value: { mode: "city", cityKey: "hamilton", city: "Hamilton" } });
  // Half a location falls back to the city.
  assert.equal(checkFinderQuery({ latitude: "43", city: "Hamilton" }).ok && (checkFinderQuery({ latitude: "43", city: "Hamilton" }) as { value: { mode: string } }).value.mode, "city");
  assert.equal(checkFinderQuery({}).ok, false);
  const far = checkFinderQuery({ latitude: 1, longitude: 1, radiusKm: "999" });
  assert.equal(far.ok ? null : far.field, "radiusKm");
  const bad = checkFinderQuery({ latitude: 100, longitude: 1 });
  assert.equal(bad.ok ? null : bad.field, "latitude");
});

test("distance is the great-circle distance", () => {
  const toronto = { latitude: 43.6532, longitude: -79.3832 };
  const hamilton = { latitude: 43.2557, longitude: -79.8711 };
  const d = distanceKm(toronto, hamilton);
  assert.ok(d > 58 && d < 60, String(d));
  assert.equal(distanceKm(toronto, toronto), 0);
  // Across the date line, the short way round.
  assert.ok(distanceKm({ latitude: 0, longitude: 179.5 }, { latitude: 0, longitude: -179.5 }) < 112);
  assert.equal(formatDistance(0.004), "10 m");
  assert.equal(formatDistance(0.347), "350 m");
  assert.equal(formatDistance(4.24), "4.2 km");
  assert.equal(formatDistance(18.4), "18 km");
});

test("venue events: upcoming only, ends after starts, Runout event codes checked", () => {
  const now = Date.parse("2026-12-17T12:00:00Z");
  const ok = checkVenueEvent({ title: " Friday 9-ball ", startsAt: "2026-12-18T23:00:00Z", eventId: " ABC123def " }, now);
  assert.ok(ok.ok, JSON.stringify(ok));
  assert.deepEqual(ok.value, { title: "Friday 9-ball", startsAt: "2026-12-18T23:00:00.000Z", endsAt: null, eventId: "abc123def", note: "" });
  const f = (raw: Record<string, unknown>) => {
    const r = checkVenueEvent(raw, now);
    return r.ok ? null : r.field;
  };
  assert.equal(f({ startsAt: "2026-12-18T23:00:00Z" }), "title");
  assert.equal(f({ title: "x", startsAt: "soon" }), "startsAt");
  assert.equal(f({ title: "x", startsAt: "2026-12-10T23:00:00Z" }), "startsAt");
  assert.equal(f({ title: "x", startsAt: "2029-12-10T23:00:00Z" }), "startsAt");
  assert.equal(f({ title: "x", startsAt: "2026-12-18T23:00:00Z", endsAt: "2026-12-18T22:00:00Z" }), "endsAt");
  assert.equal(f({ title: "x", startsAt: "2026-12-18T23:00:00Z", endsAt: "2026-12-30T22:00:00Z" }), "endsAt");
  assert.equal(f({ title: "x", startsAt: "2026-12-18T23:00:00Z", eventId: "../t/x" }), "eventId");
  // Started 2 hours ago with no end: still on.
  assert.equal(f({ title: "x", startsAt: "2026-12-17T10:00:00Z" }), null);
  assert.equal(isUpcoming({ startsAt: "2026-12-17T10:00:00Z", endsAt: null }, now), true);
  assert.equal(isUpcoming({ startsAt: "2026-12-17T01:00:00Z", endsAt: null }, now), false);
  assert.equal(isUpcoming({ startsAt: "2026-12-16T01:00:00Z", endsAt: "2026-12-17T13:00:00Z" }, now), true);
});

test("who may do what: staff list, owners run their venue, admins moderate, everyone reads listed venues", () => {
  assert.equal(mayDo(["player"], "create", false), false);
  assert.equal(mayDo(["player", "venue_staff"], "create", false), true);
  assert.equal(mayDo(["player", "admin"], "create", false), false);
  for (const action of ["edit", "hide", "delete", "post-event"] as const) {
    assert.equal(mayDo(["player", "venue_staff"], action, true), true, action);
    assert.equal(mayDo(["player", "venue_staff"], action, false), false, action);
    // An owner who lost the venue staff role can no longer change the venue.
    assert.equal(mayDo(["player"], action, true), false, action);
    assert.equal(mayDo(["player", "admin"], action, false), true, action);
  }
  assert.equal(mayView([], false, false), true);
  assert.equal(mayView([], true, false), false);
  assert.equal(mayView(["player", "venue_staff"], true, true), true);
  assert.equal(mayView(["player", "admin"], true, false), true);
});

test("deleting a venue needs its name typed", () => {
  assert.equal(deleteConfirmed("Shy Lounge", " shy  LOUNGE"), true);
  assert.equal(deleteConfirmed("Shy Lounge", "Shy"), false);
  assert.equal(deleteConfirmed("Shy Lounge", ""), false);
  assert.equal(deleteConfirmed("Shy Lounge", null), false);
});

test("linking a hall page to a venue account (#344): only an owner of the account sets or moves it; it or the hall page clears it", () => {
  assert.deepEqual([...LINK_ACCOUNT_ROLES], ["owner"]);
  const r = (
    mayChangeHall: boolean,
    current: string | null,
    currentRole: string | null,
    next: string | null,
    nextRole: string | null,
    ownsHall = mayChangeHall,
  ) => linkRefusal({ mayChangeHall, ownsHall, current, currentRole, next, nextRole });
  // Linking an unlinked hall page: the hall page and owner on the account.
  assert.equal(r(true, null, null, "x", "owner"), null);
  assert.equal(r(true, null, null, "x", "manager"), "account");
  assert.equal(r(true, null, null, "x", "staff"), "account");
  assert.equal(r(true, null, null, "x", null), "account");
  assert.equal(r(false, null, null, "x", "owner"), "hall");
  // Again with the same account: fine for its owner.
  assert.equal(r(true, "x", "owner", "x", "owner"), null);
  assert.equal(r(true, "x", "manager", "x", "manager"), "account");
  // Changing to another account: owner on both.
  assert.equal(r(true, "x", "owner", "y", "owner"), null);
  assert.equal(r(true, "x", null, "y", "owner"), "held");
  assert.equal(r(true, "x", "manager", "y", "owner"), "held");
  // Changing needs owner on the linked one even for the hall's owner (they clear it first).
  assert.equal(r(false, "x", null, "y", "owner", true), "hall");
  // Clearing: owner on the linked account, whoever owns the hall page.
  assert.equal(r(false, "x", "owner", null, null), null);
  assert.equal(r(true, "x", "owner", null, null), null);
  // Or the hall page: its owner (removed from the account, venue staff role or not) or an admin.
  assert.equal(r(true, "x", "manager", null, null), null);
  assert.equal(r(true, "x", null, null, null), null);
  assert.equal(r(false, "x", null, null, null, true), null);
  assert.equal(r(true, "x", null, null, null, false), null);
  // Nobody else: a manager or a stranger on someone else's page.
  assert.equal(r(false, "x", "manager", null, null), "held");
  assert.equal(r(false, "x", null, null, null), "held");
  // Clearing nothing: only for whoever may change the hall page.
  assert.equal(r(true, null, null, null, null), null);
  assert.equal(r(false, null, null, null, null), "hall");
  assert.equal(r(false, null, null, null, null, true), null);
  assert.equal(mayDo(["player", "venue_staff"], "link-account", true), true);
  assert.equal(mayDo(["player", "admin"], "link-account", false), true);
  assert.equal(mayDo(["player"], "link-account", true), false);
});
