import test from "node:test";
import assert from "node:assert/strict";
import { DARK, LIGHT, QUIET_ZONE, drawQr, encode } from "../components/qr/svg.ts";
import { shareLink, shortLink, signupLink } from "../lib/share-links.ts";

const ORIGIN = "https://runout.app";
const KEY = "dk_9f3a7c21e4b84d0f";

test("the QR link is the public sign-up page: the register page for lives, the sign-up board for teams", () => {
  assert.equal(signupLink(ORIGIN, "lives", "abc123"), "https://runout.app/join/abc123");
  assert.equal(signupLink(ORIGIN, "team", "abc123"), "https://runout.app/live/abc123");
  // The same page the Share buttons send players to.
  assert.equal(signupLink(ORIGIN, "lives", "abc123"), shareLink("register", { origin: ORIGIN, route: "t", id: "abc123", key: KEY }));
  assert.equal(signupLink(ORIGIN, "team", "abc123"), shareLink("public", { origin: ORIGIN, route: "team", id: "abc123", key: KEY }));
});

test("only the director link carries the key, and the QR link never does", () => {
  const at = { origin: ORIGIN, route: "t", id: "abc123", key: KEY };
  assert.equal(shareLink("director", at), `https://runout.app/t/abc123#k=${KEY}`);
  for (const which of ["public", "board", "register"] as const) {
    assert.ok(!shareLink(which, at).includes(KEY), `${which} link holds the key`);
    assert.ok(!shareLink(which, at).includes("#"), `${which} link has a fragment`);
  }
  for (const kind of ["lives", "team"] as const) {
    const link = signupLink(ORIGIN, kind, "abc123");
    assert.ok(!link.includes(KEY));
    assert.ok(!/[#?]|k=/.test(link), `${kind} QR link has a fragment or query: ${link}`);
    // What is drawn is that link and nothing else: the same modules as encoding it by hand.
    assert.equal(drawQr(link).path, drawQr(`${ORIGIN}/${kind === "team" ? "live" : "join"}/abc123`).path);
    assert.notEqual(drawQr(link).path, drawQr(shareLink("director", { ...at, route: kind === "team" ? "team" : "t" })).path);
  }
  // signupLink has no way to take a key: origin, kind and id only.
  assert.equal(signupLink.length, 3);
});

test("the short link drops the scheme and keeps the rest", () => {
  assert.equal(shortLink("https://runout.app/join/abc123"), "runout.app/join/abc123");
  assert.equal(shortLink("http://localhost:3210/join/abc123"), "localhost:3210/join/abc123");
});

test("the drawing keeps a 4-module quiet zone and draws every dark module once, black on white", () => {
  assert.equal(QUIET_ZONE, 4);
  assert.equal(DARK, "#000000");
  assert.equal(LIGHT, "#ffffff");
  const link = signupLink(ORIGIN, "lives", "k3x9q2m7w4");
  const qr = encode(link);
  const { side, path, size } = drawQr(link);
  assert.equal(size, qr.size);
  assert.equal(side, qr.size + 8);

  // Paint the path back onto a grid and compare with the encoder's modules.
  const grid = Array.from({ length: side }, () => Array<boolean>(side).fill(false));
  const runs = [...path.matchAll(/M(\d+) (\d+)h(\d+)v1h-(\d+)z/g)];
  assert.equal(runs.map((m) => m[0]).join(""), path, "path holds only module runs");
  for (const [, x, y, w, back] of runs) {
    assert.equal(w, back);
    for (let i = 0; i < Number(w); i++) {
      const [cx, cy] = [Number(x) + i, Number(y)];
      assert.equal(grid[cy][cx], false, `module ${cx},${cy} drawn twice`);
      grid[cy][cx] = true;
    }
  }
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const inQuiet = x < QUIET_ZONE || y < QUIET_ZONE || x >= side - QUIET_ZONE || y >= side - QUIET_ZONE;
      const want = inQuiet ? false : qr.getModule(x - QUIET_ZONE, y - QUIET_ZONE);
      assert.equal(grid[y][x], want, `module ${x},${y}`);
    }
  }
});
