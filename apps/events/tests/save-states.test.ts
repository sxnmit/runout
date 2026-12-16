// How each answer of the server's save route ends a save on this device (#206):
// a refusal that cannot succeed stops sending until the director's next
// change and reads as a plain line, while a network error, a 503 or another
// 5xx is tried again with the same save id. pushCloud (lib/store.ts) sorts the
// answers; the director screen (useSavedEvent) stops on "refused" and retries
// on "error". The 503 use-legacy, 404, 405 and 501 answers, which switch to
// the old path for 10 minutes, are checked last.

import "./fake-cloud.ts";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { addPlayer, createTournament, toPublic } from "@runout/domain/engine";
import { cloud } from "./fake-cloud.ts";
import { pushCloud, type Stored } from "../lib/store.ts";
import { refusalNote } from "../lib/sync-event.ts";

const KEY = "device-director-key-0003";
let seed = 3;
const rng = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
const event = () => addPlayer(createTournament({ name: "Friday" }, rng), { name: "Ann", rating: 500 }, rng);
const send = (t = event(), saveId = "save-id-0001") => pushCloud(toPublic(t) as unknown as Stored, KEY, t, 0, saveId);

beforeEach(() => cloud.reset());

test("refusals that sending again cannot change come back as refused, with the server's code and words", async () => {
  for (const [status, code] of [
    [400, "invalid"],
    [401, "no-key"],
    [403, "wrong-key"],
    [413, "too-large"],
    [415, "unsupported-media-type"],
    [422, "save-id-reused"],
  ] as const) {
    cloud.answer = () => ({ status, code, message: `Words for ${code}.` });
    assert.deepEqual(await send(), { status: "refused", code, message: `Words for ${code}.` }, String(status));
  }
});

test("409 is the conflict path, not a refusal", async () => {
  cloud.answer = () => ({ status: 409, code: "stale" });
  assert.deepEqual(await send(), { status: "stale" });
});

test("a network error, 503 unavailable, other 5xx and 429 are tried again later, never sent the old way", async () => {
  for (const answer of [{ status: 503, code: "unavailable" }, { status: 500, code: "internal" }, { status: 502, code: "bad-gateway" }, { status: 429, code: "rate-limited" }, "down"] as const) {
    cloud.calls.length = 0;
    cloud.answer = () => answer;
    assert.deepEqual(await send(), { status: "error" }, JSON.stringify(answer));
    assert.equal(cloud.calls.filter((c) => c.path === "/rest/v1/rpc/save_tournament").length, 0, "a save that may have gone through is never sent a second way");
  }
});

test("each refusal reads as what is wrong, that nothing here is lost, and what to do", () => {
  assert.equal(
    refusalNote("too-large", "That event is too big to save. Nothing was saved."),
    "That event is too big to save. Nothing was saved. Your changes are kept on this phone. Undo your last change and it will save again.",
  );
  assert.equal(
    refusalNote("wrong-key", "That is not the director key for this event."),
    "That is not the director key for this event. Your changes are kept on this phone. Run this event from the phone that created it.",
  );
  assert.equal(
    refusalNote("save-id-reused", "This change was already sent once with different contents. Nothing was saved. Your next change will save again."),
    "This change was already sent once with different contents. Nothing was saved. Your next change will save again. Your changes are kept on this phone.",
  );
  for (const code of ["invalid", "unsupported-media-type", "something-new"]) {
    assert.equal(
      refusalNote(code, "This app sent a save the server can't read. Nothing was saved."),
      "This app sent a save the server can't read. Nothing was saved. Your changes are kept on this phone. Reload the page to try again. If this shows again, undo your last change.",
      code,
    );
  }
});

test("last, as it switches to the old path for 10 minutes: 503 use-legacy sends the save through save_tournament", async () => {
  cloud.answer = () => ({ status: 503, code: "use-legacy" });
  const t = event();
  assert.deepEqual(await send(t), { status: "saved", rev: 1 });
  assert.equal(cloud.calls.filter((c) => c.path === "/rest/v1/rpc/save_tournament").length, 1);
  assert.deepEqual(cloud.db.get(t.id)?.priv, t);
});
