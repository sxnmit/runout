// The Supabase Auth client options for the phone app, kept pure (no expo or react-native
// import) so Node tests build the real supabase-js client with them. lib/auth.ts passes
// Platform.OS and expo-secure-store in.
import { chunkedStorage, type KeyStore } from "./session-store.ts";

/** The same name as the web app's session (apps/events/lib/auth.ts). */
export const AUTH_STORAGE_KEY = "runout:auth";

export type AuthStorage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
};

export type AuthOptions = {
  storage: AuthStorage | undefined;
  storageKey: string;
  persistSession: true;
  autoRefreshToken: true;
  detectSessionInUrl: boolean;
  flowType: "implicit";
};

/**
 * platform is Platform.OS. On a phone the session lives in the secure store, in parts
 * (lib/session-store.ts), and email links are opened by the app itself (openAuthLink in
 * lib/account-auth.ts). The web build keeps the browser's own storage and reads a link's
 * session from its address, as the web app does. "implicit" (supabase-js's default) means a
 * reset link carries its own session, so it works in the app and in any browser.
 */
export function authOptions(platform: string, store: KeyStore): AuthOptions {
  const web = platform === "web";
  return {
    storage: web ? undefined : chunkedStorage(store),
    storageKey: AUTH_STORAGE_KEY,
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: web,
    flowType: "implicit",
  };
}
