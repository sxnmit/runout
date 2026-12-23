// DMS2 (D1, D2): the links a director shares and the QR codes for the public ones. The links are
// the web's paths on the site the app claims; the director link is the only one with the key,
// reads back through lib/links.ts, warns first and never becomes a QR code; a QR code holds
// exactly the public link, drawn module for module.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { newKey } from "@runout/domain/random";
import {
  DIRECTOR_WARNING,
  eventLinks,
  isOnline,
  NOT_ONLINE_YET,
  QR_ITEMS,
  SHARE_ITEMS,
  shareContent,
  sharePayload,
} from "../components/director/share/links.ts";
import { drawQr, encode, QUIET_ZONE } from "../components/director/share/qr.ts";
import { QrCode, QrSegment } from "../components/director/share/qrcodegen.ts";
import { appPath, directorLink, LINK_HOST } from "../lib/links.ts";

const ID = "k3x9q2m7";

test("each link is the web's page for the event, on the site the app claims", () => {
  const key = newKey();
  const links = eventLinks(ID, key);
  assert.equal(links.signup, `https://${LINK_HOST}/join/${ID}`);
  assert.equal(links.live, `https://${LINK_HOST}/live/${ID}`);
  assert.equal(links.board, `https://${LINK_HOST}/live/${ID}/board`);
  assert.equal(links.director, `https://${LINK_HOST}/t/${ID}#k=${key}`);
  // The app opens the sign-up and live links itself, through the check screen (PH4's
  // /open/<id>?from=...); a director link is never an app route.
  assert.equal(appPath(links.signup), `/open/${ID}?from=join`);
  assert.equal(appPath(links.live), `/open/${ID}?from=live`);
  assert.equal(appPath(links.director), null);
});

test("the director link reads back as this event and key; no other link carries the key", () => {
  for (let i = 0; i < 20; i++) {
    const key = newKey();
    const links = eventLinks(ID, key);
    assert.deepEqual(directorLink(links.director), { eventId: ID, key, kind: "lives" });
    for (const name of ["signup", "live", "board"] as const) {
      assert.equal(links[name].includes(key), false, name);
      assert.equal(directorLink(links[name]), null, name);
    }
  }
});

test("an id that isn't an event id is a bug, not a link", () => {
  for (const id of ["", "ABC123", "abc", "abc/../x", "abc123#k=x"]) assert.throws(() => eventLinks(id, newKey()), TypeError, id);
});

test("the share sheet gets the event's name and the link, shaped for each platform", () => {
  const links = eventLinks(ID, newKey());
  const live = shareContent("live", links, "Thursday Lives");
  assert.deepEqual(live, { title: "Thursday Lives", message: `Thursday Lives, live view: ${links.live}`, url: links.live });
  assert.equal(shareContent("signup", links, "  ").title, "Runout event");
  // Android shares only the message, so the link is in it; iOS and the web take the url.
  assert.deepEqual(sharePayload("android", live), { title: "Thursday Lives", message: live.message });
  assert.deepEqual(sharePayload("ios", live), { title: "Thursday Lives", message: "Thursday Lives", url: links.live });
  assert.equal(sharePayload("web", live).url, links.live);
});

test("four links in order; the director one warns that anyone with it can run the event", () => {
  assert.deepEqual(
    SHARE_ITEMS.map((i) => i.name),
    ["signup", "live", "board", "director"],
  );
  assert.match(DIRECTOR_WARNING, /^Anyone with this link can run the event/);
  assert.equal(SHARE_ITEMS.find((i) => i.name === "director")?.hint, DIRECTOR_WARNING);
  assert.match(SHARE_ITEMS.find((i) => i.name === "signup")?.hint ?? "", /Sign-ups tab/);
});

test("QR codes are for the sign-up page and the live view only, never the director link", () => {
  assert.deepEqual(
    QR_ITEMS.map((i) => i.name),
    ["signup", "live"],
  );
});

test("the links say they work once the event saves, until the server holds it", () => {
  assert.equal(isOnline({ rev: 0 }), false);
  assert.equal(isOnline({}), false);
  assert.equal(isOnline({ rev: 1 }), true);
  assert.match(NOT_ONLINE_YET, /work once the event has saved online/);
});

/** The dark modules a drawing's path paints, as "x,y" of the code without the quiet zone. */
function painted(path: string): Set<string> {
  const dark = new Set<string>();
  for (const m of path.matchAll(/M(\d+) (\d+)h(\d+)v1h-(\d+)z/g)) {
    const [x, y, w, back] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
    assert.equal(w, back);
    for (let i = 0; i < w; i++) dark.add(`${x + i - QUIET_ZONE},${y - QUIET_ZONE}`);
  }
  return dark;
}

test("a QR code holds exactly the public link, and the drawing paints every dark module and no other", () => {
  const links = eventLinks(ID, newKey());
  for (const link of [links.signup, links.live]) {
    const qr = encode(link);
    // Asking for the link's bytes at the same version, level and mask gives the same code: the data is the link and nothing else.
    const bytes = QrCode.encodeSegments([QrSegment.makeBytes(Array.from(new TextEncoder().encode(link)))], qr.errorCorrectionLevel, qr.version, qr.version, qr.mask, false);
    const drawing = drawQr(link);
    assert.equal(drawing.size, qr.size);
    assert.equal(drawing.side, qr.size + 2 * QUIET_ZONE);
    const dark = painted(drawing.path);
    for (let y = 0; y < qr.size; y++) {
      for (let x = 0; x < qr.size; x++) {
        assert.equal(bytes.getModule(x, y), qr.getModule(x, y));
        assert.equal(dark.has(`${x},${y}`), qr.getModule(x, y), `${x},${y}`);
      }
    }
    // Small enough to scan from across a table on a phone screen.
    assert.ok(qr.version <= 4, `version ${qr.version}`);
  }
});

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []));
}

test("only the share links module puts a key in an address, and the QR code is only given public links", () => {
  const director = [...files(join(here, "components", "director")), ...files(join(here, "app", "director")), ...files(join(here, "lib", "director"))];
  const writers = director.filter((f) => /\["k",/.test(readFileSync(f, "utf8"))).map((f) => f.slice(here.length + 1));
  assert.deepEqual(writers, ["components/director/share/links.ts"]);
  const panel = readFileSync(join(here, "components", "director", "share", "share-panel.tsx"), "utf8");
  const qrUses = [...panel.matchAll(/<QrCode link=\{([^}]+)\}/g)].map((m) => m[1]);
  assert.deepEqual(qrUses, ["links[item.name]"]);
  // item there is one of QR_ITEMS (typed QrLinkName), not SHARE_ITEMS.
  assert.match(panel, /const item = QR_ITEMS\.find/);
  assert.equal(/links\.director/.test(panel), false);
});
