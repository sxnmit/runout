// The Me tab's Your venues row: shown only to a signed-in person with a venue account, a hall
// page, or a venue invite waiting on this phone (lib/hall-tools/hub.ts showsHallTools). Reads
// the hub's two lists when Me comes into view, and only once the account is finished; signed
// out, nothing is read and nothing shows.
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import type { AccountState } from "../account.ts";
import { deviceStore } from "../device-store.ts";
import { createHub, HUB_START, showsHallTools, type HubState } from "./hub.ts";
import { waitingInvite } from "./invite.ts";
import { hallDeps } from "./use-hall.ts";

export type HallEntry = { show: boolean; invited: boolean };

export function useHallEntry(account: AccountState): HallEntry {
  const [hub, setHub] = useState<HubState>(HUB_START);
  const [act] = useState(() => createHub(hallDeps(), setHub));
  const [invited, setInvited] = useState(false);
  const who = account.kind === "ready" ? account.account.userId : null;

  // A new person (or nobody): the last person's answer goes first.
  useEffect(() => {
    if (who === null) act.clear();
    else void act.reset();
  }, [act, who]);

  useFocusEffect(
    useCallback(() => {
      let live = true;
      void waitingInvite(deviceStore(), Date.now()).then((t) => {
        if (live) setInvited(t !== null);
      });
      if (who !== null) void act.load(true);
      return () => {
        live = false;
      };
    }, [act, who]),
  );

  return { show: who !== null && showsHallTools(hub.load, invited), invited: invited && who !== null };
}
