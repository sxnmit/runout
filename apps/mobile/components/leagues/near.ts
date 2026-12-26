// "Leagues near me" on the phone (app/leagues/near.tsx), as the web's /leagues has it
// (apps/events/lib/leagues/near.ts): leagues with a season taking teams or in play, nearest
// first, from GET /api/v1/leagues/near. The search is the finder's (a city, or near the
// phone's location within a distance, read only on a tap). The phone rounds a location to
// about a kilometre before it is sent, as its hall finder does (the web sends about 10 m).
// Public fields only: league, hall and season names, never a phone, email or code.
// tests/leagues-near.test.ts checks these words against the web's.

import { DEFAULT_RADIUS_KM, formatDistance } from "@runout/domain/venue-finder";
import type { Search } from "../finder/data.ts";
import { roundCoordinate } from "../finder/format.ts";
import { registerTeamPath } from "./season-register.ts";
import { dayLabel } from "./view.ts";

export { DEFAULT_RADIUS_KM };

/** Leagues per page, as on the web. */
export const NEAR_PAGE = 10;

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

/** One open or running season of a found league (packages/db/src/league/near.ts FoundSeason). */
export type FoundSeason = {
  id: string;
  name: string;
  gameType: string;
  status: "open" | "running";
  startsOn: string;
  weekday: number;
  rosterMin: number;
  rosterMax: number;
  teams: number;
};
/** A found league: public fields only (packages/db/src/league/near.ts FoundLeague). */
export type FoundLeague = {
  id: string;
  name: string;
  distanceKm: number | null;
  hall: { id: string; name: string; addressLine: string; city: string; region: string; country: string };
  seasons: FoundSeason[];
};
type Page = { limit: number; offset: number; nextOffset: number | null; results: FoundLeague[] };
export type LeaguesNearReply = ({ mode: "near"; latitude: number; longitude: number; radiusKm: number } & Page) | ({ mode: "city"; city: string } & Page);

/** The /api/v1 path of one page of a search. */
export function nearPath(search: Search, offset = 0, limit = NEAR_PAGE): string {
  const q = new URLSearchParams();
  if (search.kind === "city") q.set("city", search.city.trim());
  else {
    q.set("latitude", String(roundCoordinate(search.latitude)));
    q.set("longitude", String(roundCoordinate(search.longitude)));
    q.set("radiusKm", String(search.radiusKm));
  }
  q.set("limit", String(limit));
  if (offset > 0) q.set("offset", String(offset));
  return `/leagues/near?${q.toString()}`;
}

/** "4.2 km" from the searched point; null for a city search. */
export const distanceText = (league: Pick<FoundLeague, "distanceKm">): string | null => (league.distanceKm === null ? null : formatDistance(league.distanceKm));

/** "123 Queen St W, Toronto": the hall's public address, under its name. */
export const hallAddress = (league: Pick<FoundLeague, "hall">): string =>
  [league.hall.addressLine, league.hall.city].map((x) => x.trim()).filter(Boolean).join(", ");

/** "Starts Tue, Jan 12" for a season taking teams; "Started Tue, Jan 12" once it is in play. */
export const seasonStart = (s: Pick<FoundSeason, "status" | "startsOn">): string => `${s.status === "open" ? "Starts" : "Started"} ${dayLabel(s.startsOn)}`;

/** "Tuesday nights · 8-ball": when and what the season plays. */
export function seasonWhen(s: Pick<FoundSeason, "gameType" | "weekday">): string {
  const day = WEEKDAYS[s.weekday] ? `${WEEKDAYS[s.weekday]} nights` : null;
  return [day, s.gameType].filter(Boolean).join(" · ");
}

/** "4 teams so far · 2 to 4 players a team" while it takes teams; "6 teams" once in play. */
export function seasonTeams(s: Pick<FoundSeason, "status" | "teams" | "rosterMin" | "rosterMax">): string {
  const teams = s.teams === 0 ? "No teams yet" : s.teams === 1 ? "1 team" : `${s.teams} teams`;
  if (s.status !== "open") return teams;
  const roster = s.rosterMin === s.rosterMax ? `${s.rosterMin} players a team` : `${s.rosterMin} to ${s.rosterMax} players a team`;
  return [s.teams > 0 ? `${teams} so far` : teams, roster].join(" · ");
}

/** The tag on a season: open seasons take teams, running ones are in play. */
export const seasonTag = (s: Pick<FoundSeason, "status">) => (s.status === "open" ? "Taking teams" : "In play");

/** The next step on a season: an open one opens the register screen with it filled; one in play its standings. */
export function seasonNext(leagueId: string, s: Pick<FoundSeason, "id" | "status">): { label: string; path: string; primary: boolean } {
  return s.status === "open"
    ? { label: "Register a team", path: registerTeamPath(leagueId, s.id), primary: true }
    : { label: "See standings", path: `/leagues/${encodeURIComponent(leagueId)}/${encodeURIComponent(s.id)}`, primary: false };
}

/** The line under the heading once a search has answered. */
export function nearStatus(reply: LeaguesNearReply, shown: number): string {
  const where = reply.mode === "near" ? `within ${reply.radiusKm} km` : `in ${reply.city}`;
  if (shown === 0) return `No leagues ${where} with a season taking teams or in play.`;
  return `${shown === 1 ? "1 league" : `${shown} leagues`} ${where}${reply.nextOffset !== null ? ", more below" : ""}.`;
}

/** Joins a further page onto what is shown, dropping any league already there. */
export function addPage(shown: readonly FoundLeague[], next: readonly FoundLeague[]): FoundLeague[] {
  const seen = new Set(shown.map((l) => l.id));
  return [...shown, ...next.filter((l) => !seen.has(l.id))];
}
