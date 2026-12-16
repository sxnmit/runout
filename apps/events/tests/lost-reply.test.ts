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
  const deps = { current: () => held, keep, push, publish: (t: Ev) => t, newSaveId: randomUUID };
  return {
    copy: () => held,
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
