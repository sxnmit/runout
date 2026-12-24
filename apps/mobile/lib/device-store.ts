// The phone's secure store (keychain on iOS, keystore on Android) as a KeyStore, for
// lib/signup-codes.ts. expo-secure-store has no web version, so the web build keeps the
// same values in the browser's storage, as the web app does.
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import type { KeyStore } from "./session-store.ts";

const webStore: KeyStore = {
  async getItemAsync(key) {
    return globalThis.localStorage?.getItem(key) ?? null;
  },
  async setItemAsync(key, value) {
    globalThis.localStorage?.setItem(key, value);
  },
  async deleteItemAsync(key) {
    globalThis.localStorage?.removeItem(key);
  },
};

const nativeStore: KeyStore = {
  getItemAsync: (key) => SecureStore.getItemAsync(key),
  setItemAsync: (key, value) => SecureStore.setItemAsync(key, value),
  deleteItemAsync: (key) => SecureStore.deleteItemAsync(key),
};

/** The same object every call, so lib/signup-codes.ts queues every change to it in one line. */
export const deviceStore = (): KeyStore => (Platform.OS === "web" ? webStore : nativeStore);
