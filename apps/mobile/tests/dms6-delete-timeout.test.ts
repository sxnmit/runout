// DMS6 fix (Reviewer on PR 355): Delete the event has a time limit, as the web's cloud() gives
// every call REQUEST_TIMEOUT_MS and the phone's lib/api.ts gives DEFAULT_TIMEOUT_MS. On stalled
// venue wifi delete_event may never answer; the screen must not sit on "Deleting". After the
// limit the request is stopped, the director is told the server couldn't be reached
// (DELETE_UNREACHABLE), and the phone keeps its copy, even if a late answer comes after.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_TIMEOUT_MS } from "../lib/api.ts";
import { DELETE_TIMEOUT_MS, DELETE_UNREACHABLE, deleteEverywhere, type DeleteRpc } from "../lib/director/delete.ts";
import { event, phone, started } from "./dms5-fixtures.ts";
import { noWait } from "./dms6-fixtures.ts";

const here = dirname(dirname(fileURLToPath(import.meta.url)));

test("the delete's time limit is the phone's usual one", () => {
  assert.equal(DELETE_TIMEOUT_MS, DEFAULT_TIMEOUT_MS);
  assert.equal(DELETE_TIMEOUT_MS, 10_000);
});

test("a delete_event that never answers ends as unreachable after the limit, stops the request and keeps the copy", { timeout: 5_000 }, async () => {
  const p = await phone(started(event(4)));
  const signals: AbortSignal[] = [];
  const stalled: DeleteRpc = (_fn, _args, signal) => {
    signals.push(signal);
    return new Promise(() => {});
  };
  const started_at = Date.now();
  const result = await deleteEverywhere({ store: p.store, sync: p.sync, rpc: stalled, wait: noWait().wait, timeoutMs: 40 }, p.id);
  assert.deepEqual(result, { ok: false, message: DELETE_UNREACHABLE });
  assert.ok(Date.now() - started_at < 2_000, "ends near the limit, not later");
  assert.equal(signals.length, 1, "one call: a stall is not retried");
  assert.equal(signals[0].aborted, true, "the stalled request is stopped");
  assert.notEqual(await p.store.load(p.id), null, "nothing deleted on the phone");
});

test("a late answer after the limit changes nothing: still unreachable, the copy stays", { timeout: 5_000 }, async () => {
  const p = await phone(started(event(4)));
  let answered = false;
  const late: DeleteRpc = () =>
    new Promise((resolve) =>
      setTimeout(() => {
        answered = true;
        resolve({ error: null });
      }, 120),
    );
  const result = await deleteEverywhere({ store: p.store, sync: p.sync, rpc: late, wait: noWait().wait, timeoutMs: 30 }, p.id);
  assert.deepEqual(result, { ok: false, message: DELETE_UNREACHABLE });
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(answered, true);
  assert.notEqual(await p.store.load(p.id), null, "the late answer doesn't remove the copy");
});

test("an answer inside the limit is read as before", { timeout: 5_000 }, async () => {
  const p = await phone(started(event(4)));
  const quick: DeleteRpc = () => new Promise((resolve) => setTimeout(() => resolve({ error: null }), 5));
  const result = await deleteEverywhere({ store: p.store, sync: p.sync, rpc: quick, wait: noWait().wait, timeoutMs: 1_000 }, p.id);
  assert.equal(result.ok, true);
  assert.equal(await p.store.load(p.id), null);
});

test("device.ts hands supabase-js the delete's signal, so a stalled request is stopped", () => {
  const src = readFileSync(join(here, "lib/director/device.ts"), "utf8");
  assert.ok(/\.rpc\(fn, args\)\.abortSignal\(signal\)/.test(src), "deleteRpc passes the signal to abortSignal");
});
