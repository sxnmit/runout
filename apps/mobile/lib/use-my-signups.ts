// Me > My sign-ups' state on the phone: lib/my-signups-flow.ts with the device's secure store
// and the build's database address. Checks run when the screen comes into view and on pull to
// refresh, never in the background.
import { useFocusEffect } from "expo-router";
import { useCallback, useMemo, useRef, useState } from "react";
import { deviceStore } from "./device-store.ts";
import { createMySignupsFlow } from "./my-signups-flow.ts";
import type { Row } from "./my-signups.ts";
import type { CancelOutcome } from "./my-signups-remote.ts";
import { createSeenStore } from "./my-signups-seen.ts";
import { configFromEnv } from "./public-event.ts";
import { createSignupCodes } from "./signup-codes.ts";

export type MySignupsState = {
  rows: Row[];
  /** False until the saved rows are read the first time. */
  loaded: boolean;
  /** Rows being checked now. */
  checking: ReadonlySet<string>;
  /** Rows whose last check got no answer: they show the last known status. */
  failed: ReadonlySet<string>;
  /** Pull to refresh is running. */
  refreshing: boolean;
  /** False when this build can't reach Runout at all. */
  online: boolean;
};

const NONE: ReadonlySet<string> = new Set();

export function useMySignups() {
  const flow = useMemo(() => {
    const store = deviceStore();
    return createMySignupsFlow({ codes: createSignupCodes(store), seen: createSeenStore(store), config: configFromEnv() });
  }, []);
  const online = configFromEnv() !== null;
  const [state, setState] = useState<MySignupsState>({ rows: [], loaded: false, checking: NONE, failed: NONE, refreshing: false, online });
  const live = useRef(true);

  const reload = useCallback(async () => {
    const rows = await flow.load();
    if (live.current) setState((s) => ({ ...s, rows, loaded: true }));
    return rows;
  }, [flow]);

  const checkAll = useCallback(
    async (rows: Row[]) => {
      const ids = new Set(rows.map((r) => r.eventId));
      setState((s) => ({ ...s, checking: ids }));
      const failed = await flow.checkAll(rows);
      const fresh = await flow.load();
      if (live.current) setState((s) => ({ ...s, rows: fresh, checking: NONE, failed }));
    },
    [flow],
  );

  // Opening the screen (or coming back to it): show what is saved, then check each row once.
  useFocusEffect(
    useCallback(() => {
      live.current = true;
      void reload().then(checkAll);
      return () => {
        live.current = false;
      };
    }, [reload, checkAll]),
  );

  const refresh = useCallback(async () => {
    setState((s) => ({ ...s, refreshing: true }));
    try {
      await checkAll(await reload());
    } finally {
      if (live.current) setState((s) => ({ ...s, refreshing: false }));
    }
  }, [reload, checkAll]);

  const cancel = useCallback(
    async (row: Row): Promise<CancelOutcome> => {
      const outcome = await flow.cancel(row);
      await reload();
      return outcome;
    },
    [flow, reload],
  );

  const clear = useCallback(
    async (row: Row) => {
      await flow.clear(row);
      await reload();
    },
    [flow, reload],
  );

  return { ...state, refresh, cancel, clear };
}
