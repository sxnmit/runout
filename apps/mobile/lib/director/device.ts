// The app's one DirectorStore and DirectorSync. Director keys go in the device's secure store
// (expo-secure-store through lib/device-store.ts; the web build keeps them in the browser's
// storage, as the web app does). Event copies go in files on the phone (expo-file-system) and
// in localStorage on web. This is the only director file that names a storage: the rest take
// the store from here (tests/dms1-secrets.test.ts checks).

import { Directory, File, Paths } from "expo-file-system";
import { Platform } from "react-native";
import type { SignupsReader } from "../../components/director/export/export-view.ts";
import { apiBaseFromEnv } from "../api.ts";
import { authClient } from "../auth.ts";
import { deviceStore } from "../device-store.ts";
import type { DeleteRpc } from "./delete.ts";
import { createDirectorServer, type DirectorServer } from "./server.ts";
import { createSignupServer } from "./signup-server.ts";
import { createDirectorStore, type CopyStore, type DirectorStore } from "./store.ts";
import { createDirectorSync, type DirectorSync } from "./sync.ts";

const webCopies: CopyStore = {
  async getItem(name) {
    return globalThis.localStorage?.getItem(name) ?? null;
  },
  async setItem(name, value) {
    // Throws QuotaExceededError when full, which the store turns into a smaller copy or false.
    globalThis.localStorage?.setItem(name, value);
  },
  async removeItem(name) {
    globalThis.localStorage?.removeItem(name);
  },
};

/** One file per entry in the app's own documents folder, which the system does not clear. */
function fileCopies(): CopyStore {
  const folder = new Directory(Paths.document, "runout-director");
  const fileFor = (name: string) => new File(folder, `${name}.json`);
  return {
    async getItem(name) {
      const file = fileFor(name);
      return file.exists ? file.text() : null;
    },
    async setItem(name, value) {
      if (!folder.exists) folder.create({ intermediates: true, idempotent: true });
      // Written beside the real file and moved over it, so a kill half way never leaves half a copy.
      const next = new File(folder, `${name}.json.next`);
      await next.write(value);
      next.move(fileFor(name), { overwrite: true });
    },
    async removeItem(name) {
      const file = fileFor(name);
      if (file.exists) file.delete();
    },
  };
}

/** A save id: an Idempotency-Key, unique but not a secret. */
export function newSaveId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  const bytes = new Uint8Array(16);
  if (c && typeof c.getRandomValues === "function") c.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

type Director = { store: DirectorStore; sync: DirectorSync; server: DirectorServer };
let made: Director | null = null;
let copies: CopyStore | null = null;

/** The phone's copy store, for small notes kept beside an event (DMS5's Still playing time). Never a key. */
export function copyStore(): CopyStore {
  if (!copies) copies = Platform.OS === "web" ? webCopies : fileCopies();
  return copies;
}

/** The same store, sync and server for every screen, so one save at a time holds across tabs. */
export function director(): Director {
  if (!made) {
    const store = createDirectorStore({ copies: copyStore(), keys: deviceStore() });
    const server = createDirectorServer({ origin: apiBaseFromEnv() });
    made = { store, server, sync: createDirectorSync({ store, server, newSaveId }) };
  }
  return made;
}

/**
 * delete_event for DMS6's Delete the event (lib/director/delete.ts), through the app's database
 * client (lib/auth.ts). Null when this build has no database address. This is the only place the
 * delete meets a client; the key goes only into p_key.
 */
export function deleteRpc(): DeleteRpc | null {
  const client = authClient();
  if (!client) return null;
  return async (fn, args, signal) => {
    // signal: delete.ts's time limit stops a stalled request (supabase-js's abortSignal).
    const { error } = await client.rpc(fn, args).abortSignal(signal);
    return { error: error ? { message: error.message, code: error.code } : null };
  };
}

/**
 * The director's sign-up list (GET /api/v1/events/:id/signups, key in the Authorization header),
 * for DMS6's Fargo IDs. It goes through DMS3's lib/director/signup-server.ts, the one file that
 * reads that list from the server (tests/dms3-privacy.test.ts checks).
 */
export const readSignups: SignupsReader = (request) => createSignupServer({ origin: apiBaseFromEnv() }).list(request);
