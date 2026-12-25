// A league's hall on the operator screens (new league, manage): the places the
// signed-in operator owns or works at, the league's hall now, and the calls
// that set and clear it. Kept out of React so node tests run it. The server
// decides who may pick what (0228); this only reads and sends.
//
//   GET  /api/v1/leagues/me/halls        sign-in: the picker's list
//   GET  /api/v1/leagues/:id/hall        operator key: the hall now
//   POST /api/v1/leagues/:id/hall        operator key + sign-in: { venueId }; key alone: { venueId: null }

import { leagueCall, leaguePath, type LeagueResult } from "./api.ts";

/** A place the operator can pick (packages/db/src/league/hall.ts HallChoice). */
export type HallChoice = { id: string; kind: "hall" | "venue"; name: string; city: string | null; listed: boolean };
/** The league's hall now (packages/db/src/league/hall.ts LeagueHall). */
export type LeagueHall = { id: string; kind: "hall" | "venue" | null; name: string | null; city: string | null; listed: boolean; missing: boolean };

/** The one call the hall screens make; tests pass a stand-in. */
export type HallCall = <T>(method: "GET" | "POST" | "DELETE", path: string, opts: { key?: string | null; signIn?: string | null; body?: unknown }) => Promise<LeagueResult<T>>;

export const HALLS_PATH = "/me/halls";
export const hallPath = (leagueId: string) => `${leaguePath(leagueId)}/hall`;

/** What the picker shows once it has read. choices null: not signed in, or the list couldn't be read (problem says why). */
export type HallState = { current: LeagueHall | null; choices: HallChoice[] | null; problem: string | null };

/**
 * Reads the hall now (with the key) and, when someone is signed in, the
 * places they can pick. A failed read of either leaves the rest standing.
 */
export async function readHall(call: HallCall, leagueId: string, key: string, signIn: string | null): Promise<HallState> {
  const [now, mine] = await Promise.all([
    call<{ hall: LeagueHall | null }>("GET", hallPath(leagueId), { key }),
    signIn ? call<{ halls: HallChoice[] }>("GET", HALLS_PATH, { signIn }) : Promise.resolve(null),
  ]);
  const problem = !now.ok ? now.error.message : mine && !mine.ok ? (mine.error.code === "not-signed-in" ? SIGNED_OUT : mine.error.message) : null;
  return { current: now.ok ? now.data.hall : null, choices: mine && mine.ok ? mine.data.halls : null, problem };
}

export const SIGNED_OUT = "Your sign-in has run out. Sign in again to pick a hall.";

/** Sets the league's hall to one of the picker's places. */
export const pickHall = (call: HallCall, leagueId: string, key: string, signIn: string, venueId: string) =>
  call<{ hall: LeagueHall | null }>("POST", hallPath(leagueId), { key, signIn, body: { venueId } });

/** Takes the league off its hall (the key is enough). */
export const clearHall = (call: HallCall, leagueId: string, key: string) => call<{ hall: LeagueHall | null }>("POST", hallPath(leagueId), { key, body: { venueId: null } });

/** Whether "Use this hall" can be pressed: a place is picked, it isn't the hall now, and nothing is being sent. */
export function canSave(busy: boolean, picked: string | null, current: LeagueHall | null): boolean {
  return !busy && picked !== null && picked !== current?.id;
}

/** The picker's Sign in link: sign-in comes back to the league's manage page, not /account. */
export const signInHref = (leagueId: string) => `/account/sign-in?next=/leagues/${leagueId}/manage`;

/**
 * What the signed-out picker offers. keyShownOnce: the operator key is on this
 * screen only (the new-league screen, when the device couldn't keep it), and
 * signing in leaves the page, so the key would be lost: the operator says they
 * copied it before the Sign in link shows.
 */
export function signInStep(keyShownOnce: boolean, keyCopied: boolean): "copy-key-first" | "sign-in" {
  return keyShownOnce && !keyCopied ? "copy-key-first" : "sign-in";
}

/** The real call, for the screens. */
export const hallCall: HallCall = (method, path, opts) => leagueCall(method, path, opts);

/** Which choice the picker starts on: the hall now, when it's one of the choices. */
export function startChoice(current: LeagueHall | null, choices: HallChoice[] | null): string | null {
  if (!current || !choices) return null;
  return choices.some((c) => c.id === current.id) ? current.id : null;
}

/** The place's name and city, as one line. */
export function placeLine(p: { name: string | null; city: string | null }): string {
  const name = p.name ?? "A hall that's no longer on Runout";
  return p.city ? `${name}, ${p.city}` : name;
}

/** The short tag beside a place: whether players find the league there. */
export function placeTag(p: { kind: "hall" | "venue" | null; listed: boolean; missing?: boolean }): { text: string; tone: "ok" | "warn" } {
  if (p.missing) return { text: "Gone from Runout", tone: "warn" };
  if (p.listed) return { text: "In Leagues near you", tone: "ok" };
  if (p.kind === "venue") return { text: "No public hall page", tone: "warn" };
  return { text: "Hall page hidden", tone: "warn" };
}

/** One sentence under the hall now: what it means for players, and what to do when they can't find it. */
export function hallNote(current: LeagueHall | null): string {
  if (!current) return "No hall yet. A league without a hall doesn't show in Leagues near you.";
  if (current.missing) return "This hall is no longer on Runout, so players can't find the league by it. Pick another hall or clear it.";
  if (current.listed) return "Players near this hall find the league in Leagues near you.";
  if (current.kind === "venue") return "This venue has no public hall page yet, so the league doesn't show in Leagues near you. List the hall in the venue finder to fix that.";
  return "This hall's page is hidden, so the league doesn't show in Leagues near you until the page is listed again.";
}
