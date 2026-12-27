// DMS2 (D1): creating a lives event on the phone. The form refuses what the web refuses, in the
// web's words; a new event gets a fresh id and key from the secure source, keeps the key only in
// the secure store, opens on its Players tab and saves itself once, online or after an offline start.
import test from "node:test";
import assert from "node:assert/strict";
import type { Tournament } from "@runout/domain/engine";
import { MAX_ENTRY, parseWhole } from "@runout/domain/money";
import { newKey, secureRandom } from "@runout/domain/random";
import {
  createDefaults,
  createEvent,
  DATE_SHAPE,
  NAME_MISSING,
  NAME_TOO_LONG,
  NO_SUCH_DATE,
  playersPath,
  readCreateForm,
  todayDate,
  type CreateFields,
} from "../components/director/create/create-event.ts";
import { isOnline } from "../components/director/share/links.ts";
import { NO_ROOM } from "../lib/director/events-here.ts";
import { createDirectorStore, keyName } from "../lib/director/store.ts";
import { createDirectorSync } from "../lib/director/sync.ts";
import { everything, fakeServer, memCopyStore, memKeyStore, saveIds } from "./dms1-fakes.ts";

const NOW = new Date(2026, 11, 23, 20, 30);
const form = (over: Partial<CreateFields> = {}): CreateFields => ({ ...createDefaults(NOW), ...over });

function phone(opts: { limit?: number } = {}) {
  const fake = fakeServer();
  const copies = memCopyStore(opts);
  const keys = memKeyStore();
  const store = createDirectorStore({ copies, keys });
  const newSaveId = saveIds();
  const sync = createDirectorSync({ store, server: fake.server, newSaveId });
  const keysMade: string[] = [];
  const deps = {
    store,
    sync,
    rng: secureRandom,
    newKey: () => {
      const k = newKey();
      keysMade.push(k);
      return k;
    },
    newSaveId,
  };
  return { fake, copies, keys, store, sync, deps, keysMade };
}

test("the form starts with the web's values and today's date on this phone", () => {
  assert.equal(todayDate(NOW), "2026-12-23");
  assert.equal(todayDate(new Date(2027, 0, 5)), "2027-01-05");
  const read = readCreateForm(createDefaults(NOW));
  assert.deepEqual(read, { ok: true, init: { name: "9-Ball Lives", date: "2026-12-23", startTime: "", entryFee: 30, houseFee: 5, firstPct: 70, tables: 2, depositToHold: false } });
});

test("invalid money is refused with the web's words, never rounded", () => {
  for (const [text, words] of [
    ["12.50", "Whole dollars only, like 20"],
    ["abc", "Enter a whole dollar amount, like 20"],
    [String(MAX_ENTRY + 1), "No more than $10,000"],
    ["-5", "An amount can't be negative"],
    ["", "Enter an amount in dollars"],
  ]) {
    for (const field of ["entryFee", "houseFee"] as const) {
      const read = readCreateForm(form({ [field]: text }));
      assert.equal(read.ok, false, `${field} ${text}`);
      if (read.ok) continue;
      assert.equal(read.errors[field], words, `${field} ${text}`);
      // The same rule the web's create form and settings use, not a copy of it.
      const web = parseWhole(text, { money: true, max: MAX_ENTRY });
      assert.equal(web.ok ? null : web.error, words);
    }
  }
  // What the web takes, the phone takes: "$20", "20.00", "1,000".
  for (const text of ["$20", "20.00", "1,000", "0"]) {
    const read = readCreateForm(form({ entryFee: text }));
    assert.equal(read.ok, true, text);
  }
  const fee = readCreateForm(form({ entryFee: "$1,000.00" }));
  assert.equal(fee.ok && fee.init.entryFee, 1000);
});

test("first place, tables, name and date are checked like the web and the server", () => {
  const reason = (over: Partial<CreateFields>) => {
    const read = readCreateForm(form(over));
    return read.ok ? null : Object.values(read.errors)[0];
  };
  assert.equal(reason({ firstPct: "40" }), "At least 50");
  assert.equal(reason({ firstPct: "101" }), "No more than 100");
  assert.equal(reason({ firstPct: "70.5" }), "Enter a whole number, like 2");
  assert.equal(reason({ tables: "0" }), "At least 1");
  assert.equal(reason({ tables: "2O" }), "Enter a whole number, like 2");
  assert.equal(reason({ tables: "101" }), "No more than 100");
  assert.equal(reason({ name: "   " }), NAME_MISSING);
  assert.equal(reason({ name: "x".repeat(61) }), NAME_TOO_LONG);
  assert.equal(reason({ name: "x".repeat(60) }), null);
  assert.equal(reason({ date: "12/23/2026" }), DATE_SHAPE);
  assert.equal(reason({ date: "2026-02-30" }), NO_SUCH_DATE);
  assert.equal(reason({ date: "2028-02-29" }), null);
  assert.equal(reason({ date: "" }), null, "no date is allowed, as on the web");
  const named = readCreateForm(form({ name: "  Thursday Lives  " }));
  assert.equal(named.ok && named.init.name, "Thursday Lives");
});

test("every bad field gets its reason, and the first one in screen order takes the focus", () => {
  const read = readCreateForm(form({ name: "", tables: "abc", entryFee: "12.50" }));
  assert.equal(read.ok, false);
  if (read.ok) return;
  assert.deepEqual(Object.keys(read.errors).sort(), ["entryFee", "name", "tables"]);
  assert.equal(read.first, "name");
  const later = readCreateForm(form({ tables: "abc", entryFee: "12.50" }));
  assert.equal(!later.ok && later.first, "entryFee");
});

test("create keeps the event on this phone with the key only in the secure store, opens Players, and saves once", async () => {
  const p = phone();
  const result = await createEvent(p.deps, form({ name: "Thursday Lives", entryFee: "20", houseFee: "3", firstPct: "60", tables: "4", depositToHold: true }));
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.match(result.id, /^[a-z0-9]{8}$/);
  assert.equal(result.path, playersPath(result.id));
  assert.equal(result.path, `/director/${result.id}/players`);

  // The key: one, from newKey (36 characters), only under its secure store name.
  assert.equal(p.keysMade.length, 1);
  const key = p.keysMade[0];
  assert.equal(key.length, 36);
  assert.equal(p.keys.map.get(keyName(result.id)), key);
  assert.equal(everything(p.copies).includes(key), false, "the key is not in plain device storage");
  assert.equal(result.path.includes(key), false, "nor in the route");

  // The event: the engine's, with these settings and nothing else (lives only, no game field).
  const copy = await p.store.load<Tournament>(result.id);
  assert.ok(copy);
  const t = copy.t;
  assert.deepEqual(
    { name: t.name, date: t.date, entryFee: t.entryFee, houseFee: t.houseFee, firstPct: t.firstPct, tables: t.tables, depositToHold: t.depositToHold, status: t.status, players: t.players.length },
    { name: "Thursday Lives", date: "2026-12-23", entryFee: 20, houseFee: 3, firstPct: 60, tables: 4, depositToHold: true, status: "setup", players: 0 },
  );
  assert.equal(t.v, 3);
  assert.equal("game" in t, false);
  assert.equal((t as { kind?: string }).kind, undefined, "a lives event, not a team one");
  assert.deepEqual(copy.undo, [], "nothing to undo on a new event");
  assert.deepEqual((await p.store.list()).map((r) => r.id), [result.id]);

  // The first save went on its own: one PUT, base revision 0, with the key as the bearer.
  const after = await p.sync.send(result.id);
  assert.equal(after.status, "saved");
  const saves = p.fake.saves();
  assert.equal(saves.length, 1);
  assert.equal(saves[0].baseRev, 0);
  assert.equal(saves[0].key, key);
  assert.equal(p.fake.writes.length, 1);
  assert.equal(p.fake.rows.get(result.id)?.rev, 1);
  const online = await p.store.load(result.id);
  assert.ok(online && isOnline(online) && !online.unsent);
});

test("two new events never share an id or a key", async () => {
  const p = phone();
  const a = await createEvent(p.deps, form({ name: "One" }));
  const b = await createEvent(p.deps, form({ name: "Two" }));
  assert.ok(a.ok && b.ok);
  if (!a.ok || !b.ok) return;
  assert.notEqual(a.id, b.id);
  assert.notEqual(p.keysMade[0], p.keysMade[1]);
  assert.equal((await p.store.list()).length, 2);
});

test("created offline: Saved offline, the links aren't online yet, then one save when the connection returns", async () => {
  const p = phone();
  p.fake.state.mode = "down";
  const result = await createEvent(p.deps, form());
  assert.ok(result.ok);
  if (!result.ok) return;
  assert.equal((await p.sync.send(result.id)).status, "offline");
  const held = await p.store.load(result.id);
  assert.ok(held && held.unsent && !isOnline(held));
  assert.equal(p.fake.writes.length, 0);

  p.fake.state.mode = "up";
  await p.sync.flushAll();
  assert.equal(p.sync.state(result.id).status, "saved");
  const ids = new Set(p.fake.saves().map((s) => s.saveId));
  assert.equal(ids.size, 1, "every try carried the same Idempotency-Key");
  assert.equal(p.fake.writes.length, 1, "the server stored it once");
  const online = await p.store.load(result.id);
  assert.ok(online && isOnline(online));
});

test("a form with a problem keeps and sends nothing", async () => {
  const p = phone();
  const result = await createEvent(p.deps, form({ entryFee: "12.50" }));
  assert.deepEqual(result, { ok: false, errors: { entryFee: "Whole dollars only, like 20" }, first: "entryFee", message: null });
  assert.deepEqual(await p.store.list(), []);
  assert.equal(p.keys.map.size, 0);
  assert.equal(p.fake.calls.length, 0);
});

test("a phone with no room says so and sends nothing", async () => {
  const p = phone({ limit: 50 });
  const result = await createEvent(p.deps, form());
  assert.deepEqual(result, { ok: false, errors: {}, first: null, message: NO_ROOM });
  assert.equal(p.keys.map.size, 0, "no key is left behind");
  assert.equal(p.fake.calls.length, 0);
});
