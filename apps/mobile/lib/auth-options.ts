// STUB (PH7 test-first): the Supabase Auth client options, kept pure so Node tests load them.
// tests/ph7-contract.md describes it; the Builder replaces the body.
import type { KeyStore } from "./session-store.ts";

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

const notBuilt = (): never => {
  throw new Error("PH7 not built yet: lib/auth-options.ts");
};

export function authOptions(platform: string, store: KeyStore): AuthOptions {
  void platform;
  void store;
  return notBuilt();
}
