// "Leagues near you" on /leagues: the search sent to GET /api/v1/leagues/near
// and the words each league row shows. Kept out of React so node tests run it.
// The server checks the search (the venue finder's limits); this only builds
// it. The browser's location is rounded to about 10 m before it is sent, as
// the venue finder does.

import { DEFAULT_RADIUS_KM, formatDistance } from "@runout/domain/venue-finder";
import { WEEKDAYS, dayLabel } from "./view.ts";

export { DEFAULT_RADIUS_KM };

/** The distances the section offers; the server allows 1 to 250 km. */
export const NEAR_RADII = [10, 25, 50, 100, 250] as const;
/** Leagues per page. */
export const NEAR_PAGE = 10;

export type NearSearch = { latitude: number; longitude: number; radiusKm: number } | { city: string };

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

const round = (n: number) => Number(n.toFixed(4));

/** The path under /api/v1/leagues for one page of a search. */
export function nearPath(search: NearSearch, offset = 0, limit = NEAR_PAGE): string {
  const q = new URLSearchParams();
  if ("city" in search) q.set("city", search.city.trim());
  else {
    q.set("latitude", String(round(search.latitude)));
    q.set("longitude", String(round(search.longitude)));
    q.set("radiusKm", String(search.radiusKm));
  }
  q.set("limit", String(limit));
  if (offset > 0) q.set("offset", String(offset));
  return `/near?${q.toString()}`;
}

/** "4.2 km" from the searched point; null for a city search. */
export const distanceText = (league: Pick<FoundLeague, "distanceKm">): string | null => (league.distanceKm === null ? null : formatDistance(league.distanceKm));

/** "Shy Lounge, 123 Queen St W, Toronto": the hall's public name and address. */
export const hallText = (league: Pick<FoundLeague, "hall">): string =>
  [league.hall.name, league.hall.addressLine, league.hall.city].map((x) => x.trim()).filter(Boolean).join(", ");

/** "123 Queen St W, Toronto": the hall's public address, under its name on a card. */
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

/**
 * The next step on a season: an open one goes to its page with the captain's
 * team form open (league-page.tsx reads ?season= and ?team=new); one in play
 * goes to its standings.
 */
export function seasonNext(leagueId: string, s: Pick<FoundSeason, "id" | "status">): { label: string; href: string; primary: boolean } {
  const base = `/leagues/${encodeURIComponent(leagueId)}?season=${encodeURIComponent(s.id)}`;
  return s.status === "open" ? { label: "Register a team", href: `${base}&team=new`, primary: true } : { label: "See standings", href: base, primary: false };
}

/** The tag on a season: open seasons take teams, running ones are in play. */
export const seasonTag = (s: Pick<FoundSeason, "status">) => (s.status === "open" ? "Taking teams" : "In play");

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
