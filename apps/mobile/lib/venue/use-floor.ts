// POS2 (tests/pos2-contract.md): one venue's floor for a screen. The app's own `api`, one
// app-wide memory of the last floor read per venue (never on the device), a poller that
// reads every 5 s while the app is in front (react-native's AppState), and the floor's
// actions over that poller. Signing out forgets every venue's floor.

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { api } from "../api.ts";
import { authClient } from "../auth.ts";
import { createFloorActions, type ActionState, type FloorActions } from "./actions.ts";
import { createFloorClient, type FloorClient } from "./client.ts";
import { createFloorMemory, createFloorPoller, type FloorPoller, type FloorSnapshot } from "./poller.ts";

/** The app's calls to the floor routes. */
export const floorClient: FloorClient = createFloorClient(api);

/** The last floor read per venue, for this run of the app only. */
export const floorMemory = createFloorMemory();

// Tab names are customers' names: a sign-out (or a session that ends) forgets every floor.
authClient()?.auth.onAuthStateChange((_event, session) => {
  if (!session) floorMemory.clear();
});

/** Whether this phone writes times in 12 hours ("9:42 PM") or 24 ("21:42"). */
export function phoneUses12Hours(): boolean {
  try {
    return new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12 ?? true;
  } catch {
    // An engine without the option: 12 hours, as Canada's English apps write it.
    return true;
  }
}

type Floor = { poller: FloorPoller; actions: FloorActions; subscribe: (listener: () => void) => () => void };

function makeFloor(venueId: string): Floor {
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((l) => l());
  const poller = createFloorPoller({
    venueId,
    read: (signal) => floorClient.floor(venueId, signal),
    appState: AppState,
    memory: floorMemory,
    onChange: emit,
  });
  const actions = createFloorActions({ client: floorClient, venueId, floor: poller, onChange: emit });
  return {
    poller,
    actions,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/** The phone's clock, moved on once a second so clocks on screen tick between reads. */
export function useNowMs(everyMs = 1000): number {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), everyMs);
    return () => clearInterval(id);
  }, [everyMs]);
  return nowMs;
}

export type UseFloor = { snapshot: FloorSnapshot; action: ActionState; actions: FloorActions; refresh: () => Promise<void> };

export function useFloor(venueId: string): UseFloor {
  const floor = useMemo(() => makeFloor(venueId), [venueId]);
  useEffect(() => {
    floor.poller.start();
    return () => floor.poller.stop();
  }, [floor]);
  const snapshot = useSyncExternalStore(floor.subscribe, floor.poller.snapshot);
  const action = useSyncExternalStore(floor.subscribe, floor.actions.state);
  return { snapshot, action, actions: floor.actions, refresh: floor.poller.refresh };
}
