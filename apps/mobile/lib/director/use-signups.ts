// The hook the Sign-ups tab uses (contract: apps/mobile/tests/dms3-contract.md): createSignupsController
// on createSignupServer (the app's server origin) with the open event's key, createPoller every
// SIGNUPS_POLL_MS while the tab is open and the app is in the foreground (AppState), and signupsView
// built on the view already on screen so rows keep their place. The list lives in this hook's
// memory only.

import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import type { Tournament } from "@runout/domain/engine";
import type { Typed } from "@runout/domain/money";
import type { RegistrationStatus, SignupDetails } from "@runout/domain/signup";
import { apiBaseFromEnv } from "../api.ts";
import { createSignupServer } from "./signup-server.ts";
import {
  SIGNUPS_POLL_MS,
  createPoller,
  createSignupsController,
  signupsView,
  type ChangeResult,
  type SignupsController,
  type SignupsState,
  type SignupsView,
} from "./signups.ts";

export type Signups = {
  state: SignupsState;
  /** Null until the list has loaded (and after the key is refused). */
  view: SignupsView | null;
  toggle: (shownOpen: boolean, typed: Typed | null) => Promise<ChangeResult>;
  setSpots: (spots: number) => Promise<ChangeResult>;
  move: (registrationId: string, status: RegistrationStatus) => Promise<ChangeResult>;
  edit: (registrationId: string, details: SignupDetails) => Promise<ChangeResult & { phoneOnAnotherRecord?: boolean }>;
};

const EMPTY: SignupsState = { list: null, problem: null, notDirector: false, moving: false };
const NO_KEY: ChangeResult = { ok: false, reason: "loading", message: "Sign-ups are still loading. Try again in a moment." };

export function useSignups(id: string, key: string | null, t: Tournament | null): Signups {
  // One controller per event and key. A new key (the director link opened again) starts fresh.
  const controller: SignupsController | null = useMemo(
    () => (key ? createSignupsController({ id, key, server: createSignupServer({ origin: apiBaseFromEnv() }) }) : null),
    [id, key],
  );
  const subscribe = useCallback((listener: () => void) => (controller ? controller.subscribe(listener) : () => undefined), [controller]);
  const state = useSyncExternalStore(subscribe, () => controller?.state() ?? EMPTY);

  // Reads while the tab is open and the app is in the foreground; none in the background.
  useEffect(() => {
    if (!controller) return;
    const poller = createPoller({ every: SIGNUPS_POLL_MS, run: () => controller.refresh() });
    if (AppState.currentState !== "background" && AppState.currentState !== "inactive") poller.start();
    const app = AppState.addEventListener("change", (next) => (next === "active" ? poller.start() : poller.stop()));
    return () => {
      app.remove();
      poller.stop();
    };
  }, [controller]);

  // Each view is built on the one on screen, so unchanged rows are the same objects and keep their
  // place; an unchanged list answers the view on screen itself, which keeps this snapshot stable.
  const shown = useRef<SignupsView | null>(null);
  const view = useSyncExternalStore(
    subscribe,
    useCallback(() => {
      const list = controller?.state().list ?? null;
      const next = t && list ? signupsView(t, list, shown.current) : null;
      shown.current = next;
      return next;
    }, [controller, t]),
  );

  return {
    state,
    view,
    toggle: (shownOpen, typed) => (controller ? controller.toggle(shownOpen, typed) : Promise.resolve(NO_KEY)),
    setSpots: (spots) => (controller ? controller.setSpots(spots) : Promise.resolve(NO_KEY)),
    move: (registrationId, status) => (controller ? controller.move(registrationId, status) : Promise.resolve(NO_KEY)),
    edit: (registrationId, details) => (controller ? controller.edit(registrationId, details) : Promise.resolve(NO_KEY)),
  };
}
