// Where the phone keeps the sign-in session: the device's keychain (iOS) or keystore
// (Android) through expo-secure-store, never plain app storage, since the session's refresh
// token signs the person in. Secure store values should stay under about 2 KB and a
// Supabase session can be larger, so a value is kept in numbered parts with a count.
// Pure (the store is passed in) so tests run it with a stand-in.

/** The slice of expo-secure-store this uses. */
export interface KeyStore {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
}

/** Characters per part, well under secure store's 2048-byte guidance for multi-byte text too. */
export const PART = 600;

/** Secure store keys allow only letters, digits, ".", "-" and "_" ("runout:auth" has a colon). */
export const storeKey = (key: string) => key.replace(/[^A-Za-z0-9._-]/g, "_");

/** A storage for supabase-js's auth option: getItem, setItem, removeItem. */
export function chunkedStorage(store: KeyStore) {
  const count = async (key: string) => {
    const n = Number(await store.getItemAsync(`${storeKey(key)}.n`));
    return Number.isInteger(n) && n > 0 ? n : 0;
  };
  const removeItem = async (key: string) => {
    const k = storeKey(key);
    const n = await count(key);
    // The count goes first, so a stop half way leaves no readable half session.
    await store.deleteItemAsync(`${k}.n`);
    for (let i = 0; i < n; i++) await store.deleteItemAsync(`${k}.${i}`);
  };
  return {
    async getItem(key: string): Promise<string | null> {
      const k = storeKey(key);
      const n = await count(key);
      if (!n) return null;
      const parts: string[] = [];
      for (let i = 0; i < n; i++) {
        const part = await store.getItemAsync(`${k}.${i}`);
        // A missing part means the value is broken: treat it as signed out rather than guess.
        if (part === null) return null;
        parts.push(part);
      }
      return parts.join("");
    },
    async setItem(key: string, value: string): Promise<void> {
      await removeItem(key);
      const k = storeKey(key);
      const n = Math.max(1, Math.ceil(value.length / PART));
      for (let i = 0; i < n; i++) await store.setItemAsync(`${k}.${i}`, value.slice(i * PART, (i + 1) * PART));
      // The count last: until it is written, the new value is not there to read.
      await store.setItemAsync(`${k}.n`, String(n));
    },
    removeItem,
  };
}
