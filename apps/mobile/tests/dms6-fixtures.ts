// Fixtures for the DMS6 tests (tests/dms6-*.test.ts). Not a test file itself.
// Events come from tests/dms5-fixtures.ts (the engine the web uses, seeded). Saves go through
// DMS1's real store, sync and event controller against tests/dms1-fakes.ts's fake server. The
// delete goes to a fake delete_event that answers the way 0010_event_lifecycle.sql's function
// does through supabase-js ({ error: { message, code } } or { error: null }).

import type { ServerSignupList } from "@runout/api/client";
import type { SaveState } from "@runout/domain/director/save-state";
import type { Registration } from "@runout/domain/signup";
import type { DeleteRpc } from "../lib/director/delete.ts";
import type { ExportFile, FileSharer } from "../components/director/export/export-view.ts";
import type { fakeServer } from "./dms1-fakes.ts";

/**
 * delete_event as the phone reaches it. `mode`: "up" answers as the database (wrong key, no such
 * event, or deletes the fake server's row); "down" throws as a fetch with no connection does;
 * "no-code" answers an error with no code (supabase-js's request that never got an answer);
 * "not-set-up" answers PGRST202; "busy" answers 40P01 for the next `busy` calls; "refused"
 * answers another database error.
 */
export function fakeDelete(fake: ReturnType<typeof fakeServer>) {
  const calls: { fn: string; args: { p_id: string; p_key: string } }[] = [];
  const state = { mode: "up" as "up" | "down" | "no-code" | "not-set-up" | "busy" | "refused", busy: 0 };
  const rpc: DeleteRpc = async (fn, args) => {
    calls.push({ fn, args: { ...args } });
    if (state.mode === "down") throw new TypeError("Network request failed");
    if (state.mode === "no-code") return { error: { message: "TypeError: Failed to fetch" } };
    if (state.mode === "not-set-up") return { error: { message: "Could not find the function public.delete_event(p_id, p_key) in the schema cache", code: "PGRST202" } };
    if (state.mode === "refused") return { error: { message: "permission denied for table tournaments", code: "42501" } };
    if (state.mode === "busy" && state.busy > 0) {
      state.busy--;
      return { error: { message: "deadlock detected", code: "40P01" } };
    }
    const row = fake.rows.get(args.p_id);
    if (!row || row.deleted) return { error: { message: "no such event", code: "P0001" } };
    if (row.key !== args.p_key) return { error: { message: "wrong key", code: "P0001" } };
    fake.delete(args.p_id);
    return { error: null };
  };
  return { rpc, calls, state };
}

/** A wait that returns at once and counts what it was asked for. */
export function noWait() {
  const asked: number[] = [];
  return { asked, wait: async (ms: number) => void asked.push(ms) };
}

/** A sync whose state reads "saving" for the first `saving` reads, then "saved". */
export function savingFor(saving: number) {
  let reads = 0;
  return {
    reads: () => reads,
    state(id: string): SaveState {
      void id;
      reads++;
      return reads <= saving ? { status: "saving", message: null } : { status: "saved", message: null };
    },
  };
}

/** The share sheet: records what it was handed and answers `answer`. */
export function fakeSharer(answer: "shared" | "dismissed" | "failed" = "shared") {
  const files: ExportFile[] = [];
  const texts: string[] = [];
  const sharer: FileSharer = {
    async shareFile(file) {
      files.push(file);
      return answer;
    },
    async shareText(text) {
      texts.push(text);
      return answer;
    },
  };
  return { sharer, files, texts };
}

/** A sign-up as the director's list has it, with the phone and email players typed. */
export function registration(id: string, name: string, extra: Partial<Registration> = {}): Registration {
  return {
    id,
    playerId: `player-${id}`,
    name,
    phone: "905-555-0142",
    email: `${name.toLowerCase()}@example.com`,
    fargoId: null,
    fargoRating: null,
    skill: null,
    status: "confirmed",
    at: 1_766_000_000_000,
    ...extra,
  };
}

/** The director's sign-up list read: answers `answer` and records each request. */
export function fakeSignups(answer: ServerSignupList) {
  const asked: { id: string; key: string }[] = [];
  return {
    asked,
    read: async (request: { id: string; key: string }): Promise<ServerSignupList> => {
      asked.push({ ...request });
      return answer;
    },
  };
}

/** A list answer for `registrations`. */
export const listOf = (registrations: Registration[]): ServerSignupList => ({ status: "list", list: { open: true, cap: null, registrations } });
