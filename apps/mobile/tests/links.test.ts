// The links the phone app claims (app.json), the list in lib/links.ts and the routes of both
// apps must agree, or a shared link opens the wrong screen or none.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { appPath, LINK_HOST, LINK_PATHS } from "../lib/links.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const app = JSON.parse(readFileSync(join(root, "app.json"), "utf8")).expo;

test("every linked path is a page of the web app and a screen of the phone app", () => {
  for (const l of LINK_PATHS) {
    assert.ok(existsSync(join(root, "..", "events", l.web)), `apps/events/${l.web} is missing`);
    assert.ok(existsSync(join(root, l.app)), `apps/mobile/${l.app} is missing`);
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

test("a pasted or scanned Runout link opens its screen", () => {
  assert.equal(appPath(`https://${LINK_HOST}/live/abc123`), "/live/abc123");
  assert.equal(appPath(` https://${LINK_HOST}/join/abc123?src=qr `), "/join/abc123");
  assert.equal(appPath(`https://${LINK_HOST}/leagues/team/join#CODE1`), "/leagues/team/join");
  assert.equal(appPath("runout://live/abc123"), "/live/abc123");
});

test("look-alike sites, other paths and plain text open nothing", () => {
  assert.equal(appPath(`https://${LINK_HOST}.evil.example/live/abc123`), null);
  assert.equal(appPath(`http://${LINK_HOST}/live/abc123`), null);
  assert.equal(appPath(`https://${LINK_HOST}/t/abc123#k=secret`), null);
  assert.equal(appPath(`https://${LINK_HOST}/live/`), null);
  assert.equal(appPath("abc123"), null);
  assert.equal(appPath("javascript:alert(1)"), null);
});
