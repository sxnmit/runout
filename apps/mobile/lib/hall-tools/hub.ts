// Me > Your venues: the venue accounts the signed-in person works at (their role at each),
// and the hall pages they own. Two reads, both the web's own:
//   GET /api/v1/venues                  venue accounts and roles (apps/events/components/venue-staff.tsx)
//   GET /api/v1/venue-profiles/mine     hall pages they own (apps/events/components/venues.tsx)
// The Me tab shows its Your venues row only to someone either read lists something for, or
// who has a venue invite waiting on this phone: nobody else sees hall tools at all.

import type { MyVenuesReply as AccountsReply } from "@runout/api/contract";
import type { MyVenuesReply as HallsReply } from "@runout/api/venue-finder-contract";
import { ROLE_LABELS, type VenueRole } from "@runout/domain/venue-access";
import type { ApiCall } from "../api.ts";
import { failedLoad, HALL_PATHS, HALL_ROUTES, OFF_WORDS, type HallDeps, type Load } from "./common.ts";

export type AccountRow = { venueId: string; name: string; role: VenueRole; roleLabel: string; href: string; membershipsHref: string };
export type HallRow = { id: string; name: string; city: string; hidden: boolean; status: string; href: string };

export type Hub = {
  accounts: AccountRow[];
  halls: HallRow[];
  /** A part that didn't load while the other did: its message. */
  accountsProblem: string | null;
  hallsProblem: string | null;
};

export type HubState = { load: Load<Hub>; refreshing: boolean };

export const HUB_START: HubState = { load: { kind: "loading" }, refreshing: false };

const byName = <T extends { name: string }>(a: T, b: T) => a.name.localeCompare(b.name);

export function accountRows(reply: AccountsReply | null | undefined): AccountRow[] {
  const list = Array.isArray(reply?.venues) ? reply.venues : [];
  return list
    .map((v) => ({
      venueId: v.venueId,
      name: v.name,
      role: v.role,
      roleLabel: ROLE_LABELS[v.role] ?? v.role,
      href: HALL_ROUTES.venue(v.venueId),
      membershipsHref: HALL_ROUTES.memberships(v.venueId),
    }))
    .sort(byName);
}

export function hallRows(reply: HallsReply | null | undefined): HallRow[] {
  const list = Array.isArray(reply?.venues) ? reply.venues : [];
  return list
    .map((v) => ({ id: v.id, name: v.name, city: v.city, hidden: v.hidden, status: v.hidden ? "Hidden from the finder" : "Listed", href: HALL_ROUTES.hall(v.id) }))
    .sort(byName);
}

/**
 * The hub's read from its two replies. Signed out on either is signed out; both failing is
 * the first one's failure; one failing shows the other with a line for the missing part.
 */
export function hubFrom(accounts: ApiCall<AccountsReply>, halls: ApiCall<HallsReply>, before: Load<Hub>): Load<Hub> {
  if (!accounts.ok && accounts.code === "not-signed-in") return { kind: "signed-out" };
  if (!halls.ok && halls.code === "not-signed-in") return { kind: "signed-out" };
  if (!accounts.ok && !halls.ok) return failedLoad(accounts, before);
  const keep = before.kind === "ready" ? before.data : null;
  return {
    kind: "ready",
    stale: null,
    data: {
      accounts: accounts.ok ? accountRows(accounts.data) : (keep?.accounts ?? []),
      halls: halls.ok ? hallRows(halls.data) : (keep?.halls ?? []),
      accountsProblem: accounts.ok ? null : accounts.message,
      hallsProblem: halls.ok ? null : halls.message,
    },
  };
}

/** Whether the Me tab offers Your venues: only to someone with a venue, a hall page, or an invite waiting here. */
export const showsHallTools = (load: Load<Hub>, inviteWaiting: boolean): boolean =>
  inviteWaiting || (load.kind === "ready" && (load.data.accounts.length > 0 || load.data.halls.length > 0));

export function createHub(deps: HallDeps, emit: (s: HubState) => void, first: HubState = HUB_START) {
  let state: HubState = deps.signInOn ? first : { ...first, load: { kind: "off", message: OFF_WORDS } };
  let reading = false;
  let gen = 0;
  const set = (patch: Partial<HubState>) => {
    state = { ...state, ...patch };
    emit(state);
  };

  async function load(pull = false): Promise<void> {
    if (!deps.signInOn) return emit(state);
    if (reading) return;
    reading = true;
    const g = gen;
    if (pull) set({ refreshing: true });
    else if (state.load.kind !== "ready") set({ load: { kind: "loading" } });
    const [accounts, halls] = await Promise.all([
      deps.api.get<AccountsReply>(HALL_PATHS.accounts, { auth: "required" }),
      deps.api.get<HallsReply>(HALL_PATHS.halls, { auth: "required" }),
    ]);
    if (g !== gen) return;
    reading = false;
    set({ load: hubFrom(accounts, halls, state.load), refreshing: false });
  }

  /** Someone signed in or out: drop the last person's venues before reading again. */
  async function reset(): Promise<void> {
    if (!deps.signInOn) return;
    gen += 1;
    reading = false;
    set({ load: { kind: "loading" }, refreshing: false });
    await load();
  }

  /** Signed out (or the account isn't finished): nothing of the last person's stays on screen. */
  function clear() {
    gen += 1;
    reading = false;
    set({ load: deps.signInOn ? { kind: "signed-out" } : { kind: "off", message: OFF_WORDS }, refreshing: false });
  }

  return { load, reset, clear, state: () => state };
}

export type HubController = ReturnType<typeof createHub>;
