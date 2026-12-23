// Stand-ins for the DMS1 tests (tests/dms1-*.test.ts). Not a test file itself.
// The fake server decides saves with the real rule (decideSave in @runout/domain/save), so
// replays, stale saves and reused save ids answer as the route does.

import { addPlayer, createTournament, type Tournament } from "@runout/domain/engine";
import { newKey } from "@runout/domain/random";
import { decideSave } from "@runout/domain/save";
import type { ServerLoad, ServerRev, ServerSave } from "@runout/api/client";
import type { KeyStore } from "../lib/session-store.ts";
import type { CopyStore } from "../lib/director/store.ts";
import type { DirectorServer } from "../lib/director/server.ts";

/** The server's words for a wrong key (packages/api/src/server/save-event.ts WRONG_KEY). */
export const WRONG_KEY = "That is not the director key for this event.";

export function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** A lives event with these players, made the way the web makes one. */
export function lives(name: string, players: string[] = [], seed = 11): Tournament {
  const rng = seeded(seed);
  let t = createTournament({ name, tables: 2 }, rng);
  for (const p of players) t = addPlayer(t, { name: p, rating: 500 }, rng);
  return t;
}

export const directorKey = () => newKey();

/** Like expo-secure-store: refuses names with characters it doesn't allow. */
export function memKeyStore(): KeyStore & { map: Map<string, string> } {
  const map = new Map<string, string>();
  const check = (name: string) => {
    if (!/^[A-Za-z0-9._-]+$/.test(name)) throw new Error(`Invalid key provided to SecureStore: ${name}`);
  };
  return {
    map,
    async getItemAsync(name) {
      check(name);
      return map.get(name) ?? null;
    },
    async setItemAsync(name, value) {
      check(name);
      map.set(name, value);
    },
    async deleteItemAsync(name) {
      check(name);
      map.delete(name);
    },
  };
}

/** Plain device storage. With `limit`, a value longer than that is refused, as a full disk would. */
export function memCopyStore(opts: { limit?: number } = {}): CopyStore & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    async getItem(name) {
      return map.get(name) ?? null;
    },
    async setItem(name, value) {
      if (opts.limit !== undefined && value.length > opts.limit) throw new Error("No space left on device");
      map.set(name, value);
    },
    async removeItem(name) {
      map.delete(name);
    },
  };
}

type Row = { key: string; event: Record<string, unknown> | null; rev: number; lastSaveId: string | null; lastBody: string | null; deleted: boolean };
export type Call = { kind: "save" | "load" | "rev"; id: string; key?: string; saveId?: string; baseRev?: number; answer?: string };

/**
 * The director routes. `mode`: "up" answers; "down" answers nothing (offline, nothing reaches
 * the server). `loseNextReplies` > 0: the next saves are stored but answer { status: "error" },
 * as a reply lost on venue wifi. `refuseNext`: the next save answers this refusal, nothing stored.
 */
export function fakeServer() {
  const rows = new Map<string, Row>();
  const calls: Call[] = [];
  const writes: { id: string; saveId: string | null; rev: number }[] = [];
  let inFlight = 0;
  const state = {
    mode: "up" as "up" | "down",
    loseNextReplies: 0,
    refuseNext: null as null | { code: string; message: string },
    maxInFlight: 0,
  };

  const write = (id: string, row: Row, event: Record<string, unknown>, saveId: string | null, body: string, rev: number) => {
    rows.set(id, { ...row, event, rev, lastSaveId: saveId, lastBody: body });
    writes.push({ id, saveId, rev });
  };

  const server: DirectorServer = {
    async save(r): Promise<ServerSave> {
      inFlight++;
      state.maxInFlight = Math.max(state.maxInFlight, inFlight);
      try {
        // Let other calls start, so two saves at once would show as two in flight.
        await new Promise((done) => setImmediate(done));
        const call: Call = { kind: "save", id: r.id, key: r.key, saveId: r.saveId, baseRev: r.baseRev };
        calls.push(call);
        const answer = (a: ServerSave): ServerSave => {
          call.answer = a.status;
          return a;
        };
        if (state.mode === "down") return answer({ status: "error" });
        if (state.refuseNext) {
          const refusal = state.refuseNext;
          state.refuseNext = null;
          return answer({ status: "refused", ...refusal });
        }
        const row = rows.get(r.id) ?? null;
        if (row?.deleted) return answer({ status: "deleted" });
        const body = JSON.stringify({ event: r.event, baseRev: r.baseRev });
        const decision = decideSave(row && { keyHash: row.key, rev: row.rev, lastSaveId: row.lastSaveId, lastSaveHash: row.lastBody }, {
          keyHash: r.key,
          baseRev: r.baseRev,
          saveId: r.saveId,
          bodyHash: body,
        });
        let reply: ServerSave;
        switch (decision.kind) {
          case "create":
          case "update":
            write(r.id, row ?? { key: r.key, event: null, rev: 0, lastSaveId: null, lastBody: null, deleted: false }, JSON.parse(JSON.stringify(r.event)), r.saveId, body, decision.rev);
            reply = { status: "saved", rev: decision.rev };
            break;
          case "replay":
            reply = { status: "saved", rev: decision.rev };
            break;
          case "stale":
            reply = { status: "stale", rev: decision.rev };
            break;
          case "save-id-reused":
            reply = { status: "refused", code: "save-id-reused", message: "This change was already sent once with different contents. Nothing was saved. Your next change will save again." };
            break;
          case "wrong-key":
            reply = { status: "refused", code: "wrong-key", message: WRONG_KEY };
            break;
        }
        if (state.loseNextReplies > 0) {
          state.loseNextReplies--;
          return answer({ status: "error" });
        }
        return answer(reply);
      } finally {
        inFlight--;
      }
    },
    async load(r): Promise<ServerLoad> {
      calls.push({ kind: "load", id: r.id, key: r.key });
      if (state.mode === "down") return { status: "error" };
      const row = rows.get(r.id);
      if (!row || row.key !== r.key || row.deleted) return { status: "refused", code: "wrong-key", message: WRONG_KEY };
      return { status: "loaded", event: row.event ? JSON.parse(JSON.stringify(row.event)) : null, rev: row.rev };
    },
    async rev(id): Promise<ServerRev> {
      calls.push({ kind: "rev", id });
      if (state.mode === "down") return { status: "error" };
      return { status: "rev", rev: rows.get(id)?.rev ?? null };
    },
  };

  return {
    server,
    state,
    calls,
    writes,
    rows,
    saves: () => calls.filter((c) => c.kind === "save"),
    /** An event the server already holds, as the web made it. */
    seed(event: { id: string }, key: string, rev = 1) {
      rows.set(event.id, { key, event: JSON.parse(JSON.stringify(event)), rev, lastSaveId: null, lastBody: null, deleted: false });
    },
    /** Another device (the laptop) saves a newer copy. */
    laptopSaves(event: { id: string }) {
      const row = rows.get(event.id);
      if (!row) throw new Error("no such event");
      rows.set(event.id, { ...row, event: JSON.parse(JSON.stringify(event)), rev: row.rev + 1, lastSaveId: `laptop-${row.rev + 1}`, lastBody: "laptop" });
      writes.push({ id: event.id, saveId: `laptop-${row.rev + 1}`, rev: row.rev + 1 });
    },
    delete(id: string) {
      const row = rows.get(id);
      if (row) rows.set(id, { ...row, deleted: true });
    },
  };
}

let ids = 0;
/** Save ids like crypto.randomUUID's, in order, so tests can name them. */
export const saveIds = () => () => `00000000-0000-4000-8000-${String(++ids).padStart(12, "0")}`;

/** Runs `fn` with console's methods recorded, and answers everything they were given, as one string. */
export async function consoleOutput(fn: () => Promise<unknown>): Promise<string> {
  const said: unknown[] = [];
  const names = ["log", "info", "warn", "error", "debug", "trace"] as const;
  const kept = names.map((n) => console[n]);
  for (const n of names) console[n] = (...args: unknown[]) => void said.push(...args);
  try {
    await fn();
  } finally {
    names.forEach((n, i) => (console[n] = kept[i]));
  }
  return said.map((x) => (typeof x === "string" ? x : x instanceof Error ? `${x.message} ${x.stack}` : JSON.stringify(x))).join("\n");
}

/** Every value in both stores, to search for a key. */
export const everything = (...stores: { map: Map<string, string> }[]) => stores.flatMap((s) => [...s.map.entries()].flat()).join("\n");
