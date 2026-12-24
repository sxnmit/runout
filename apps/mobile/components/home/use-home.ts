// Home's state on the phone: what the device keeps (sign-up codes, recent events, the city)
// and each card's server load. Everything is read when Home comes into view, never in the
// background, and a reply that lands after Home left (or after a newer load) is dropped.
import { useFocusEffect } from "expo-router";
import { useCallback, useMemo, useRef, useState } from "react";
import { deviceStore } from "@/lib/device-store";
import { createRecentEvents, type RecentEvent } from "@/lib/recent-events";
import { createSignupCodes, type SignupCode } from "@/lib/signup-codes";
import type { CardOutcome } from "./load.ts";
import { lastCity } from "../finder/last-city.ts";
import { cleanCity, createHomePlace } from "./place.ts";

const same = <T,>(before: T[], after: T[]): T[] => (JSON.stringify(before) === JSON.stringify(after) ? before : after);

/** The phone's own stores, made once. */
export function useStores() {
  return useMemo(() => {
    const store = deviceStore();
    return { store, codes: createSignupCodes(store), recent: createRecentEvents(store), place: createHomePlace(store) };
  }, []);
}

export type Local = { loaded: boolean; codes: SignupCode[]; recent: RecentEvent[]; city: string | null; failed: boolean };

/**
 * The sign-up codes, recent events and city, read again each time Home comes into view. The
 * city is the one typed on Home, else the last one searched on the Events tab or hall finder.
 */
export function useLocal() {
  const stores = useStores();
  const [state, setState] = useState<Local>({ loaded: false, codes: [], recent: [], city: null, failed: false });
  const live = useRef(true);

  const reload = useCallback(async () => {
    try {
      const [codes, recent, homeCity, searched] = await Promise.all([stores.codes.list(), stores.recent.list(), stores.place.city(), lastCity(stores.store)]);
      const city = homeCity ?? cleanCity(searched);
      // Unchanged lists keep their old arrays, so a card keyed on them doesn't load twice.
      if (live.current) setState((s) => ({ loaded: true, codes: same(s.codes, codes), recent: same(s.recent, recent), city, failed: false }));
    } catch {
      // A store the phone won't read (a locked keychain): Home still draws, with nothing saved.
      if (live.current) setState((s) => ({ ...s, loaded: true, failed: true }));
    }
  }, [stores]);

  useFocusEffect(
    useCallback(() => {
      live.current = true;
      void reload();
      return () => {
        live.current = false;
      };
    }, [reload]),
  );

  const clearRecent = useCallback(async () => {
    await stores.recent.clear();
    await reload();
  }, [stores, reload]);

  const setCity = useCallback(
    async (raw: string) => {
      const city = await stores.place.setCity(raw);
      await reload();
      return city;
    },
    [stores, reload],
  );

  return { ...state, reload, clearRecent, setCity };
}

export type CardLoad<T> = { status: "idle" } | { status: "loading" } | { status: "ready"; data: T } | { status: "error"; message: string };

/**
 * One card's server load. `key` names what it loads (null: nothing to load yet); a new key
 * loads again, and so does coming back to Home. `load` must be made with useCallback. The last good data stays on screen while a
 * reload runs, so the card doesn't flash.
 */
export function useCardLoad<T>(key: string | null, load: (signal: AbortSignal) => Promise<CardOutcome<T>>) {
  const [state, setState] = useState<{ key: string | null; load: CardLoad<T> }>({ key: null, load: { status: "idle" } });
  const latest = useRef(0);

  const run = useCallback(async (forKey: string | null, signal: AbortSignal) => {
    const n = ++latest.current;
    if (forKey === null) {
      setState({ key: null, load: { status: "idle" } });
      return;
    }
    setState((s) => (s.key === forKey && s.load.status === "ready" ? s : { key: forKey, load: { status: "loading" } }));
    let outcome: CardOutcome<T>;
    try {
      outcome = await load(signal);
    } catch {
      outcome = { ok: false, message: "Something went wrong. Try again in a moment." };
    }
    if (n !== latest.current || signal.aborted) return;
    setState({ key: forKey, load: outcome.ok ? { status: "ready", data: outcome.data } : { status: "error", message: outcome.message || "Something went wrong." } });
  }, [load]);

  const stop = useRef<AbortController | null>(null);
  const start = useCallback(() => {
    stop.current?.abort();
    const c = new AbortController();
    stop.current = c;
    void run(key, c.signal);
  }, [key, run]);

  useFocusEffect(
    useCallback(() => {
      start();
      return () => {
        stop.current?.abort();
        // A load cut short by leaving must not leave the card stuck on loading.
        latest.current++;
      };
    }, [start]),
  );

  // A key that changed since the last load shows loading until its own answer comes.
  const shown: CardLoad<T> = state.key === key ? state.load : key === null ? { status: "idle" } : { status: "loading" };
  return { load: shown, retry: start };
}
