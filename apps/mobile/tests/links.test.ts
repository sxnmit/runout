// The links the phone app claims (app.json), the list in lib/links.ts, the web app's
// .well-known files and the routes of both apps must agree, or a shared link opens the wrong
// screen or none. And a link that isn't Runout's must never open anything.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { ANDROID_PACKAGE, APP_LINK_PATHS, appleAppSiteAssociation, IOS_BUNDLE_ID } from "../../events/lib/app-links.ts";
import { appPath, destination, eventLink, LINK_HOST, LINK_PATHS, NOT_FOUND_PATH, scanned, systemPath, typedPath } from "../lib/links.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const app = JSON.parse(readFileSync(join(root, "app.json"), "utf8")).expo;
const web = `https://${LINK_HOST}`;

test("every linked path is a page of the web app and a screen of the phone app", () => {
  for (const l of LINK_PATHS) {
    assert.ok(existsSync(join(root, "..", "events", l.web)), `apps/events/${l.web} is missing`);
    assert.ok(existsSync(join(root, l.app)), `apps/mobile/${l.app} is missing`);
  }
  for (const screen of ["app/open/[id].tsx", "app/scan/index.tsx", "app/+not-found.tsx", "app/+native-intent.tsx"]) {
    assert.ok(existsSync(join(root, screen)), `apps/mobile/${screen} is missing`);
  }
});

test("app.json claims exactly these paths on the link host, for iOS and Android", () => {
  assert.deepEqual(app.ios.associatedDomains, [`applinks:${LINK_HOST}`]);
  const filter = app.android.intentFilters[0];
  assert.equal(filter.autoVerify, true);
  assert.deepEqual(
    filter.data.map((d: { scheme: string; host: string; pathPrefix: string }) => `${d.scheme}://${d.host}${d.pathPrefix}`),
    LINK_PATHS.map((l) => `https://${LINK_HOST}${l.prefix}`),
  );
  assert.equal(app.scheme, "runout");
});

test("the web app's .well-known files name the same app and paths as app.json", () => {
  assert.equal(app.ios.bundleIdentifier, IOS_BUNDLE_ID);
  assert.equal(app.android.package, ANDROID_PACKAGE);
  assert.deepEqual(
    APP_LINK_PATHS,
    LINK_PATHS.map((l) => (l.prefix.endsWith("/") ? `${l.prefix}*` : l.prefix)),
  );
  const ios = appleAppSiteAssociation("TEAM123456");
  assert.deepEqual(ios.applinks.details[0].appIDs, [`TEAM123456.${app.ios.bundleIdentifier}`]);
});

test("the camera's reason is in app.json, so the system prompt explains it", () => {
  assert.match(app.ios.infoPlist.NSCameraUsageDescription, /scan an event's QR code/);
  assert.ok(app.android.permissions.includes("android.permission.CAMERA"));
  // Nothing in the app asks for notifications on first open (PH8 adds them later, on its own).
  assert.ok(!JSON.stringify(app).includes("NSUserNotification"));
});

test("every event link shape opens the event through /open/<id>", () => {
  assert.equal(appPath("runout://event/abc123"), "/open/abc123");
  assert.equal(appPath("runout://live/abc123"), "/open/abc123?from=live");
  assert.equal(appPath("runout://join/abc123"), "/open/abc123?from=join");
  assert.equal(appPath(`${web}/join/abc123`), "/open/abc123?from=join");
  assert.equal(appPath(` ${web}/join/abc123?src=qr `), "/open/abc123?from=join");
  assert.equal(appPath(`${web}/live/abc123`), "/open/abc123?from=live");
  assert.equal(appPath(`${web}/live/abc123/`), "/open/abc123?from=live");
  assert.deepEqual(eventLink(`${web}/live/Ab-9_z`), { eventId: "Ab-9_z", from: "live" });
});

test("the league invite still opens its own screen", () => {
  assert.equal(appPath(`${web}/leagues/team/join#CODE1`), "/leagues/team/join");
  assert.equal(appPath("runout://leagues/team/join"), "/leagues/team/join");
});

test("look-alike sites, other paths, broken ids and plain text open nothing", () => {
  assert.equal(appPath(`https://${LINK_HOST}.evil.example/live/abc123`), null);
  assert.equal(appPath(`https://evil.example/live/abc123`), null);
  assert.equal(appPath(`http://${LINK_HOST}/live/abc123`), null);
  assert.equal(appPath(`https://user@${LINK_HOST}.evil.example/live/abc123`), null);
  assert.equal(appPath(`${web}/t/abc123#k=secret`), null);
  assert.equal(appPath(`${web}/event/abc123`), null, "the site has no /event/ page");
  assert.equal(appPath(`${web}/live/`), null);
  assert.equal(appPath(`${web}/live/abc/board`), null);
  assert.equal(appPath(`${web}/live/%2e%2e`), null);
  assert.equal(appPath("runout://event/"), null);
  assert.equal(appPath("runout://event/a b"), null);
  assert.equal(appPath(`runout://event/${"x".repeat(65)}`), null);
  assert.equal(appPath("abc123"), null);
  assert.equal(appPath(""), null);
  assert.equal(appPath("javascript:alert(1)"), null);
});

test("a Runout QR opens the event; any other QR opens nothing", () => {
  assert.deepEqual(scanned(`${web}/join/abc123`), { kind: "open", path: "/open/abc123?from=join" });
  assert.deepEqual(scanned("runout://event/abc123"), { kind: "open", path: "/open/abc123" });
  for (const other of ["https://example.com/menu", "WIFI:S:hall;T:WPA;P:secret;;", "abc123", `https://${LINK_HOST}.evil.example/join/abc123`, "tel:+15555550100"]) {
    assert.deepEqual(scanned(other), { kind: "not-runout" }, other);
  }
});

test("a typed link or bare event id opens; another site's address doesn't", () => {
  assert.equal(typedPath(`${web}/live/abc123`), "/open/abc123?from=live");
  assert.equal(typedPath("  abc123 "), "/open/abc123");
  assert.equal(typedPath("https://evil.example/live/abc123"), null);
  assert.equal(typedPath("not an id"), null);
  assert.equal(typedPath("a/b"), null);
  assert.equal(typedPath(""), null);
});

test("links from outside the app are rewritten to /open/<id>; others pass through", () => {
  assert.equal(systemPath(`${web}/join/abc123?src=qr`), "/open/abc123?from=join");
  assert.equal(systemPath("runout://event/abc123"), "/open/abc123");
  assert.equal(systemPath("/live/abc123"), "/open/abc123?from=live");
  assert.equal(systemPath("/event/abc123?tab=live"), "/open/abc123");
  assert.equal(systemPath("runout://event/"), NOT_FOUND_PATH);
  assert.equal(systemPath(`${web}/live/abc/board`), NOT_FOUND_PATH);
  assert.equal(systemPath("/join/a%20b"), NOT_FOUND_PATH);
  // Left alone: the league invite keeps its #code, Home stays Home, Expo's dev links work.
  assert.equal(systemPath(`${web}/leagues/team/join#CODE1`), `${web}/leagues/team/join#CODE1`);
  assert.equal(systemPath("/"), "/");
  assert.equal(systemPath("/me/signups"), "/me/signups");
  assert.equal(systemPath("exp+runout://expo-development-client/?url=x"), "exp+runout://expo-development-client/?url=x");
  assert.equal(systemPath("https://evil.example/live/abc"), "https://evil.example/live/abc");
});

test("a deleted or unknown event is Not found; a finished one opens on its results", () => {
  assert.deepEqual(destination("abc", "live", { status: "deleted" }), { kind: "not-found" });
  assert.deepEqual(destination("abc", "join", { status: "missing" }), { kind: "not-found" });
  assert.deepEqual(destination("abc", "event", { status: "error" }), { kind: "error" });
  assert.deepEqual(destination("abc", "live", { status: "found", state: { status: "done" } }), {
    kind: "event",
    href: "/event/abc?tab=results",
  });
  assert.deepEqual(destination("abc", "live", { status: "found", state: { status: "playing" } }), { kind: "event", href: "/event/abc?tab=live" });
  assert.deepEqual(destination("abc", "join", { status: "found", state: { status: "setup" } }), { kind: "event", href: "/event/abc" });
  assert.deepEqual(destination("abc", "event", { status: "found", state: null }), { kind: "event", href: "/event/abc" });
});
