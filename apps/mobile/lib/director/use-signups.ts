// DMS3 stub (apps/mobile/tests/dms3-contract.md, "lib/director/use-signups.ts"). The hook the
// Sign-ups tab uses: createSignupsController on createSignupServer (the app's server origin)
// with the open event's key, createPoller every SIGNUPS_POLL_MS while the tab is open and the
// app is in the foreground (AppState), and signupsView built on the view already on screen so
// rows keep their place. The list lives in this hook's memory only.

import type { Tournament } from "@runout/domain/engine";
import type { Typed } from "@runout/domain/money";
import type { RegistrationStatus } from "@runout/domain/signup";
import type { ChangeResult, SignupsState, SignupsView } from "./signups.ts";

export type Signups = {
  state: SignupsState;
  /** Null until the list has loaded (and after the key is refused). */
  view: SignupsView | null;
  toggle: (shownOpen: boolean, typed: Typed | null) => Promise<ChangeResult>;
  setSpots: (spots: number) => Promise<ChangeResult>;
  move: (registrationId: string, status: RegistrationStatus) => Promise<ChangeResult>;
};

export function useSignups(id: string, key: string | null, t: Tournament | null): Signups {
  throw new Error(`DMS3: useSignups is not built yet (${id}, ${key === null ? "no key" : "key"}, ${t ? "event" : "no event"})`);
}
