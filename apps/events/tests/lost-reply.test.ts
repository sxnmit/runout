// A director's save whose reply was lost, then another change (#267). The
// device sends through the real client (saveEventOnServer) to a stand-in for
// the save route that decides with the real rule (decideSave), keeping the
// event's row the way the database does.

import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { saveEventOnServer } from "@runout/api/client";
import { decideSave, type StoredSave } from "@runout/domain/save";
import { sendNext, type SendResult } from "../lib/lost-reply.ts";
import type { PushOutcome, Saved, Stored } from "../lib/store.ts";

type Ev = Stored & { players: string[] };
const KEY = "k".repeat(24);
const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
const STALE = "Another device changed this event first. Nothing was changed.";

/**
 * The save route and the event's row. `loseReply(n)` lets the n-th request
 * from now (1 is the next) do its work, then drops its answer.
 */
function server() {
  let row: (StoredSave & { priv: Ev }) | null = null;
  let down = false;
  let requests = 0;
  const lose = new Set<number>();
  const decisions: string[] = [];
  const fetch = (async (_url: string, init: RequestInit) => {
    if (down) throw new TypeError("Failed to fetch");
    const number = ++requests;
    const text = init.body as string;
    const headers = new Headers(init.headers);
    const body = JSON.parse(text) as { event: Ev; baseRev: number };
    const saveId = headers.get("idempotency-key");
    const decision = decideSave(row, { keyHash: sha(headers.get("authorization")?.slice(7) ?? ""), baseRev: body.baseRev, saveId, bodyHash: sha(text) });
    decisions.push(decision.kind);
    let reply: Response;
    if (decision.kind === "create" || decision.kind === "update") {
      row = { keyHash: row?.keyHash ?? sha(KEY), rev: decision.rev, lastSaveId: saveId, lastSaveHash: sha(text), priv: body.event };
      reply = Response.json({ data: { rev: decision.rev } });
    } else if (decision.kind === "replay") reply = Response.json({ data: { rev: decision.rev } });
    else if (decision.kind === "stale") reply = Response.json({ error: { code: "stale", message: STALE, rev: decision.rev } }, { status: 409 });
    else if (decision.kind === "save-id-reused") reply = Response.json({ error: { code: decision.kind, message: "Sent once with different contents." } }, { status: 422 });
    else reply = Response.json({ error: { code: "wrong-key", message: "Not the key." } }, { status: 403 });
    if (lose.delete(number)) {
      throw new TypeError("The connection dropped before the answer came");
    }
    return reply;
  }) as typeof globalThis.fetch;

  /** What the device's pushCloud does with the route's answer. */
  const push = async (_state: Stored, key: string, priv: Stored, baseRev: number, saveId: string): Promise<PushOutcome> => {
    const result = await saveEventOnServer({ id: priv.id, key, event: priv, baseRev, saveId }, { origin: "http://localhost", fetch });
    if (result.status === "saved") return { status: "saved", rev: result.rev };
    if (result.status === "stale") return { status: "stale" };
    if (result.status === "refused") return { status: "refused", message: result.message };
    return { status: "error" };
  };
  return {
    push,
    decisions,
    row: () => row,
    goOffline: () => void (down = true),
    goOnline: () => void (down = false),
    loseReply: (n = 1) => void lose.add(requests + n),
  };
}

type Server = ReturnType<typeof server>;

/** A director's phone: the copy in memory, stored as JSON the way localStorage keeps it. */
function phone(cloud: Server) {
  let clock = 0;
  const first: Ev = { id: "e267", name: "Thursday 9-Ball", date: "2026-12-17", updatedAt: ++clock, players: [] };
  let held: Saved<Ev> = { t: first, key: KEY, undo: [], rev: 0, unsent: true, saveId: randomUUID() };
  let stored = JSON.stringify(held);
  const keep = (copy: Saved<Ev>) => {
    held = copy;
    stored = JSON.stringify(copy);
  };
  let during: (() => void) | null = null;
  const push: typeof cloud.push = (...args) => {
    const answer = cloud.push(...args);
    // The request is on its way; its answer has not come back yet.
    during?.();
    during = null;
    return answer;
  };
  const load = async () => {
    const row = cloud.row();
    return row && { rev: row.rev, priv: row.priv, pub: null, exactPrivate: true };
  };
  const deps = { current: () => held, keep, push, load, publish: (t: Ev) => t, newSaveId: randomUUID };
  return {
    copy: () => held,
    /** Stores a copy exactly as given, the way another app version would. */
    keepAsIs: keep,
    /** The app closed and opened again: only what was stored is left. */
    reopen: () => void (held = JSON.parse(stored) as Saved<Ev>),
    /** A director's change, as useSavedEvent's apply and commit make it. */
    add: (name: string) => {
      const base = held;
      const synced = base.unsent ? base.synced : { t: base.t, undo: base.undo.length };
      const t = { ...base.t, players: [...base.t.players, name], updatedAt: ++clock };
      keep({ ...base, t, undo: [...base.undo, base.t], unsent: true, synced, saveId: randomUUID() });
    },
    /** Runs `fn` while the next save is in flight, as a director's tap would. */
    duringNextSave: (fn: () => void) => void (during = fn),
    /** What the director screen's reconcile loop does: send until nothing is unsent or something stops it. */
    send: async () => {
      const seen: SendResult<Ev>["status"][] = [];
      while (held.unsent) {
        const result = await sendNext(deps);
        seen.push(result.status);
        if (result.status === "stale" || result.status === "refused" || result.status === "offline") break;
      }
      return seen;
    },
  };
}

async function savedOnce() {
  const cloud = server();
  const device = phone(cloud);
  assert.deepEqual(await device.send(), ["saved"]);
  assert.equal(cloud.row()?.rev, 1);
  return { cloud, device };
}

test("a save whose reply was lost, then a change made offline after reopening the app: both land, with no conflict", async () => {
  const { cloud, device } = await savedOnce();
  device.add("Ann");
  cloud.loseReply();
  assert.deepEqual(await device.send(), ["offline"]);
  assert.equal(cloud.row()?.rev, 2, "the save landed although its reply was lost");
  assert.equal(device.copy().rev, 1, "the phone does not know it landed");

  device.reopen();
  cloud.goOffline();
  device.add("Ben");
  assert.deepEqual(await device.send(), ["offline"]);
  device.reopen();

  cloud.goOnline();
  assert.deepEqual(await device.send(), ["saved", "saved"], "never stale, so no conflict message");
  assert.deepEqual(cloud.decisions.slice(-2), ["replay", "update"], "the lost save is answered again, not written twice; the new change goes on top");
  assert.deepEqual(cloud.row()?.priv.players, ["Ann", "Ben"]);
  assert.equal(cloud.row()?.rev, 3);
  const copy = device.copy();
  assert.deepEqual([copy.rev, copy.unsent, copy.saveId, copy.unanswered, copy.synced], [3, false, undefined, undefined, undefined]);
  assert.deepEqual(copy.t.players, ["Ann", "Ben"]);
  assert.equal(copy.undo.length, 2, "undo steps survive");
});

test("another device saving after the lost reply is still a conflict, and its save is kept", async () => {
  const { cloud, device } = await savedOnce();
  device.add("Ann");
  cloud.loseReply();
  assert.deepEqual(await device.send(), ["offline"]);

  // A second phone with the director link loads revision 2 and saves on top of it.
  const other = cloud.row();
  assert.ok(other);
  const theirs: Ev = { ...other.priv, players: [...other.priv.players, "Cy"], updatedAt: 999 };
  assert.deepEqual(await cloud.push(theirs, KEY, theirs, 2, randomUUID()), { status: "saved", rev: 3 });

  device.add("Ben");
  assert.deepEqual(await device.send(), ["stale"], "the director is told another device changed the event");
  assert.deepEqual(cloud.row()?.priv.players, ["Ann", "Cy"], "the other device's save is not overwritten");
  assert.equal(cloud.row()?.rev, 3);
  assert.equal(device.copy().unanswered, undefined, "a definite answer clears the record");
});

test("another device saving before the lost save is retried: the retry is stale, nothing of this phone's is written", async () => {
  const { cloud, device } = await savedOnce();
  device.add("Ann");
  cloud.loseReply();
  assert.deepEqual(await device.send(), ["offline"]);
  const other = cloud.row();
  assert.ok(other);
  const theirs: Ev = { ...other.priv, name: "Renamed elsewhere", updatedAt: 999 };
  await cloud.push(theirs, KEY, theirs, 2, randomUUID());

  // No newer change: the same save is retried on its own.
  assert.deepEqual(await device.send(), ["stale"]);
  assert.equal(cloud.row()?.priv.name, "Renamed elsewhere");
});

// This pins the new two-step order (the earlier save, then the newer change).
// The old code sent one combined save here, which was also correct.
test("a save that never reached the server is sent first, then the change made after it", async () => {
  const { cloud, device } = await savedOnce();
  cloud.goOffline();
  device.add("Ann");
  assert.deepEqual(await device.send(), ["offline"]);
  device.add("Ben");
  cloud.goOnline();
  assert.deepEqual(await device.send(), ["saved", "saved"]);
  assert.deepEqual(cloud.decisions.slice(-2), ["update", "update"]);
  assert.deepEqual([cloud.row()?.rev, cloud.row()?.priv.players], [3, ["Ann", "Ben"]]);
  assert.deepEqual([device.copy().rev, device.copy().unsent], [3, false]);
});

test("two lost replies in a row: each is answered again before the change after it", async () => {
  const { cloud, device } = await savedOnce();
  device.add("Ann");
  cloud.loseReply();
  assert.deepEqual(await device.send(), ["offline"]);
  device.add("Ben");
  // Ann's save is answered again (request 1); Ben's lands but its reply is lost too (request 2).
  cloud.loseReply(2);
  assert.deepEqual(await device.send(), ["saved", "offline"]);
  device.add("Cy");
  device.reopen();
  assert.deepEqual(await device.send(), ["saved", "saved"]);
  assert.deepEqual(cloud.decisions.slice(1), ["update", "replay", "update", "replay", "update"]);
  assert.deepEqual(cloud.row()?.priv.players, ["Ann", "Ben", "Cy"]);
  assert.equal(cloud.row()?.rev, 4);
  assert.deepEqual([device.copy().rev, device.copy().unsent, device.copy().unanswered], [4, false, undefined]);
});

test("a retry with no change after it is answered again, as before", async () => {
  const { cloud, device } = await savedOnce();
  device.add("Ann");
  cloud.loseReply();
  assert.deepEqual(await device.send(), ["offline"]);
  device.reopen();
  assert.deepEqual(await device.send(), ["saved"]);
  assert.deepEqual(cloud.decisions.slice(-1), ["replay"]);
  assert.deepEqual([device.copy().rev, device.copy().unsent, device.copy().unanswered], [2, false, undefined]);
});

test("a change made while a save is in flight goes next, under its own save id", async () => {
  const { cloud, device } = await savedOnce();
  device.add("Ann");
  device.duringNextSave(() => device.add("Ben"));
  assert.deepEqual(await device.send(), ["saved", "saved"]);
  assert.deepEqual(cloud.decisions.slice(-2), ["update", "update"]);
  assert.deepEqual([cloud.row()?.rev, cloud.row()?.priv.players], [3, ["Ann", "Ben"]]);
  assert.deepEqual([device.copy().rev, device.copy().unsent], [3, false]);
});

test("a change made while a save is in flight whose reply is then lost: the save is answered again, then the change", async () => {
  const { cloud, device } = await savedOnce();
  device.add("Ann");
  device.duringNextSave(() => device.add("Ben"));
  cloud.loseReply();
  assert.deepEqual(await device.send(), ["offline"]);
  assert.deepEqual(await device.send(), ["saved", "saved"]);
  assert.deepEqual(cloud.decisions.slice(-2), ["replay", "update"]);
  assert.deepEqual([cloud.row()?.rev, cloud.row()?.priv.players], [3, ["Ann", "Ben"]]);
});

/**
 * What the app's send step did before #267, and still does in an older
 * version (a rollback, or a bundle cached from before the deploy): it knows
 * nothing of `unanswered`, so every copy it keeps spreads the record along.
 */
async function oldAppSends(device: ReturnType<typeof phone>, cloud: Server, keep: (copy: Saved<Ev>) => void) {
  while (device.copy().unsent) {
    const sending = device.copy();
    const saveId = sending.saveId ?? randomUUID();
    const result = await cloud.push(sending.t, sending.key, sending.t, sending.rev ?? 0, saveId);
    if (result.status !== "saved") return result.status;
    const now = device.copy();
    const more = now.t !== sending.t;
    keep({ ...now, rev: result.rev, unsent: more, synced: more ? { t: sending.t, undo: sending.undo.length } : undefined, saveId: more ? now.saveId : undefined });
  }
  return "saved";
}

test("a record an older app version left behind is dropped quietly, and the newer change is sent the usual way", async () => {
  const { cloud, device } = await savedOnce();
  device.add("Ann");
  cloud.loseReply();
  assert.deepEqual(await device.send(), ["offline"]);
  const left = device.copy().unanswered;
  assert.equal(left?.rev, 1, "Ann's save is recorded as based on revision 1");

  // The older app opens the stored copy: it resends Ann by save id, then saves Ben.
  device.reopen();
  assert.equal(await oldAppSends(device, cloud, device.keepAsIs), "saved");
  device.add("Ben");
  assert.equal(await oldAppSends(device, cloud, device.keepAsIs), "saved");
  assert.deepEqual(cloud.decisions.slice(-2), ["replay", "update"]);
  assert.equal(cloud.row()?.rev, 3);
  assert.deepEqual(device.copy().unanswered, left, "the older app kept the record it does not know");
  assert.equal(device.copy().rev, 3);

  // The new app again: the director makes another change.
  device.reopen();
  device.add("Cy");
  assert.deepEqual(await device.send(), ["saved"], "never stale, so no conflict message and nothing thrown away");
  assert.deepEqual(cloud.decisions.slice(-1), ["update"], "the old record is not resent");
  assert.deepEqual([cloud.row()?.rev, cloud.row()?.priv.players], [4, ["Ann", "Ben", "Cy"]]);
  assert.deepEqual([device.copy().rev, device.copy().unsent, device.copy().unanswered], [4, false, undefined]);
});

test("a stored record that does not fit the copy is never resent", async () => {
  const misfits: Record<string, (copy: Saved<Ev>) => unknown> = {
    "another event": (copy) => ({ t: { ...copy.t, id: "other" }, rev: copy.rev, saveId: "lost-save-other", undo: 0 }),
    "an older revision": (copy) => ({ t: copy.t, rev: (copy.rev ?? 0) - 1, saveId: "lost-save-older", undo: 0 }),
    "a newer revision": (copy) => ({ t: copy.t, rev: (copy.rev ?? 0) + 1, saveId: "lost-save-newer", undo: 0 }),
    "no save id": (copy) => ({ t: copy.t, rev: copy.rev, undo: 0 }),
    "no copy of the event": (copy) => ({ rev: copy.rev, saveId: "lost-save-empty", undo: 0 }),
  };
  for (const [name, plant] of Object.entries(misfits)) {
    const { cloud, device } = await savedOnce();
    device.add("Ann");
    device.keepAsIs({ ...device.copy(), unanswered: plant(device.copy()) as Saved<Ev>["unanswered"] });
    device.reopen();
    assert.deepEqual(await device.send(), ["saved"], name);
    assert.deepEqual(cloud.decisions.slice(1), ["update"], `${name}: only the newer change is sent`);
    assert.deepEqual([cloud.row()?.rev, cloud.row()?.priv.players], [2, ["Ann"]], name);
    assert.equal(device.copy().unanswered, undefined, name);
  }
});

test("a save outcome the send step does not know is an error, not a reason to retry forever", async () => {
  const { device } = await savedOnce();
  device.add("Ann");
  const deps = {
    current: device.copy,
    load: async () => assert.fail("unexpected read"),
    keep: device.keepAsIs,
    push: async () => ({ status: "vanished" }) as unknown as PushOutcome,
    publish: (t: Ev) => t,
    newSaveId: randomUUID,
  };
  await assert.rejects(sendNext(deps), /unmapped save outcome/);
});

test("an event deleted elsewhere answers deleted, on a plain send and on a lost save's resend, and nothing is stored after it", async () => {
  for (const lost of [false, true]) {
    const { cloud, device } = await savedOnce();
    device.add("Ann");
    if (lost) {
      cloud.loseReply();
      assert.deepEqual(await device.send(), ["offline"]);
      device.add("Ben");
      assert.ok(device.copy().unanswered, "the lost save is still recorded");
    }
    const kept: Saved<Ev>[] = [];
    let pushes = 0;
    const deps = {
      current: device.copy,
      load: async () => assert.fail("unexpected read"),
      keep: (copy: Saved<Ev>) => {
        // The hook removes the device copy on deleted; a keep after the answer would store it again.
        if (pushes > 0) kept.push(copy);
        device.keepAsIs(copy);
      },
      push: async (): Promise<PushOutcome> => {
        pushes += 1;
        return { status: "deleted" };
      },
      publish: (t: Ev) => t,
      newSaveId: randomUUID,
    };
    const name = lost ? "lost save resent" : "plain send";
    assert.deepEqual(await sendNext(deps), { status: "deleted" }, name);
    assert.equal(pushes, 1, name);
    assert.deepEqual(kept, [], `${name}: nothing stored after the deleted answer`);
  }
});

test("an older snapshot with the same save ID cannot acknowledge the current edit", async () => {
  const { cloud, device } = await savedOnce();
  device.add("Ann");
  cloud.loseReply();
  await device.send();
  const id = device.copy().saveId;
  device.add("Ben");
  device.keepAsIs({ ...device.copy(), saveId: id });
  device.reopen();
  assert.deepEqual(await device.send(), ["saved", "saved"]);
  assert.deepEqual(cloud.decisions.slice(-2), ["replay", "update"]);
  assert.deepEqual(cloud.row()?.priv.players, ["Ann", "Ben"]);
  assert.equal(device.copy().unsent, false);
});

test("a stale retry only counts with the exact private save at the next revision", async () => {
  const { cloud, device } = await savedOnce();
  device.add("Ann");
  cloud.loseReply();
  await device.send();
  const attempted = device.copy();
  const t = attempted.t;
  const loaded = { rev: 2, priv: t, pub: null, exactPrivate: true };
  const deps = {
    current: device.copy,
    keep: device.keepAsIs,
    publish: (copy: Ev) => copy,
    newSaveId: randomUUID,
    push: async (): Promise<PushOutcome> => ({ status: "stale" }),
    load: async () => loaded,
  };

  for (const conflict of [
    { ...loaded, rev: 3 },
    { ...loaded, rev: 0 },
    { ...loaded, priv: { ...t, updatedAt: t.updatedAt + 1 } },
    { ...loaded, priv: { ...t, seed: "different private value" } },
    { ...loaded, exactPrivate: false },
    { ...loaded, exactPrivate: undefined },
    { ...loaded, priv: null, pub: t },
  ]) {
    device.keepAsIs(attempted);
    device.add("Ben");
    assert.deepEqual(await sendNext({ ...deps, load: async () => conflict }), { status: "stale" });
    assert.equal(device.copy().unanswered, undefined);
    assert.equal(device.copy().rev, 1);
  }

  device.keepAsIs({ ...attempted, unanswered: undefined });
  assert.deepEqual(await sendNext({ ...deps, load: async () => assert.fail("first send") }), { status: "stale" });

  device.keepAsIs(attempted);
  assert.deepEqual(await sendNext(deps), { status: "saved" });
  assert.equal(device.copy().unsent, false);
  assert.equal(device.copy().rev, 2);
});

test("a failed read leaves the retry on disk and a tap during the next read stays queued", async () => {
  const { cloud, device } = await savedOnce();
  device.add("Ann");
  cloud.loseReply();
  await device.send();
  const attempted = device.copy();
  device.add("Ben");
  const deps = {
    current: device.copy,
    keep: device.keepAsIs,
    publish: (copy: Ev) => copy,
    newSaveId: randomUUID,
    push: async (): Promise<PushOutcome> => ({ status: "stale" }),
  };
  assert.deepEqual(await sendNext({ ...deps, load: async () => null }), { status: "offline" });
  device.reopen();
  assert.deepEqual(device.copy().unanswered, attempted.unanswered);
  const load = async (id: string, key: string) => {
    assert.equal(id, attempted.t.id);
    assert.equal(key, KEY);
    device.add("Cy");
    return { rev: 2, priv: Object.fromEntries(Object.entries(attempted.t).reverse()) as Ev, pub: null, exactPrivate: true };
  };
  assert.deepEqual(await sendNext({ ...deps, load }), { status: "saved" });
  assert.deepEqual(device.copy().synced, { t: attempted.t, undo: 1 });
  assert.deepEqual(await device.send(), ["saved"]);
  assert.deepEqual(cloud.row()?.priv.players, ["Ann", "Ben", "Cy"]);
  assert.equal(cloud.row()?.rev, 3);
});
