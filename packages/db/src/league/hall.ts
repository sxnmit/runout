// A league's hall (league.leagues.venue_id), through 0228's functions:
// runout_server can't read hall pages, their owners or venue staff, and can't
// update venue_id itself, so the rules (who owns or staffs which place, who may
// clear) are checked in the database. Every parameter is cast in the SQL,
// because the deployed connection sends parameters as text.

import type { LeagueTx } from "./store.ts";

/**
 * A place a league can be at. kind "hall": a hall page (public.venue_profiles);
 * "venue": a venue account (venue.venues) with no hall page yet. listed: it
 * shows in "Leagues near you" (a hall page that isn't hidden).
 */
export type HallChoice = { id: string; kind: "hall" | "venue"; name: string; city: string | null; listed: boolean };

/** A league's hall as its operator sees it. missing: the id points at no place any more. */
export type LeagueHall = { id: string; kind: "hall" | "venue" | null; name: string | null; city: string | null; listed: boolean; missing: boolean };

export type HallSetStatus = "set" | "no-league" | "archived" | "not-yours" | "no-venue";
export type HallClearStatus = "cleared" | "no-league" | "not-yours";

const json = <T>(x: unknown): T => (typeof x === "string" ? JSON.parse(x) : x) as T;
const text = (x: unknown) => (x === null || x === undefined ? null : String(x));

function hallOf(raw: Record<string, unknown> | null | undefined): LeagueHall | null {
  if (!raw) return null;
  const kind = raw.kind === "hall" || raw.kind === "venue" ? raw.kind : null;
  return { id: String(raw.id), kind, name: text(raw.name), city: text(raw.city), listed: raw.listed === true, missing: raw.missing === true };
}

async function one(tx: LeagueTx, sql: string, params: unknown[]): Promise<Record<string, unknown>> {
  const { rows } = await tx.sql.query<{ r: unknown }>(sql, params);
  return json<Record<string, unknown>>(rows[0]?.r) ?? {};
}

/** The places the signed-in user owns or staffs, by name: what the hall picker lists. */
export async function hallChoices(tx: LeagueTx, userId: string): Promise<HallChoice[]> {
  const { rows } = await tx.sql.query<{ r: unknown }>("select public.server_league_hall_choices($1::uuid) as r", [userId]);
  return (json<Record<string, unknown>[]>(rows[0]?.r) ?? []).map((c) => ({
    id: String(c.id),
    kind: c.kind === "venue" ? "venue" : "hall",
    name: String(c.name),
    city: text(c.city),
    listed: c.listed === true,
  }));
}

/** The league's hall, or null; undefined when there is no such league. */
export async function leagueHall(tx: LeagueTx, leagueId: string): Promise<LeagueHall | null | undefined> {
  const r = await one(tx, "select public.server_league_hall($1::uuid) as r", [leagueId]);
  if (r.status !== "ok") return undefined;
  return hallOf(r.hall as Record<string, unknown> | null);
}

/** Sets the league's hall for userId (the operator key was checked by the caller). */
export async function setLeagueHall(tx: LeagueTx, userId: string, leagueId: string, venueId: string): Promise<{ status: HallSetStatus; hall: LeagueHall | null }> {
  const r = await one(tx, "select public.server_league_hall_set($1::uuid, $2::uuid, $3::uuid) as r", [userId, leagueId, venueId]);
  return { status: r.status as HallSetStatus, hall: hallOf(r.hall as Record<string, unknown> | undefined) };
}

/**
 * Clears the league's hall. operator: the caller checked the operator key
 * (userId is then the signed-in user, or null). Otherwise userId must own the
 * hall or be an admin.
 */
export async function clearLeagueHall(tx: LeagueTx, userId: string | null, leagueId: string, operator: boolean): Promise<HallClearStatus> {
  const r = await one(tx, "select public.server_league_hall_clear($1::uuid, $2::uuid, $3::boolean) as r", [userId, leagueId, operator]);
  return r.status as HallClearStatus;
}

/**
 * A league that names a hall, as the hall's owner sees it: public fields only
 * (no key, contact field or operator). through "venue": the league points at
 * the venue account linked to the hall page, not at the page itself.
 */
export type HallLeague = { id: string; name: string; archived: boolean; through: "hall" | "venue" };

/** The most leagues one hall's list shows. */
export const MAX_HALL_LEAGUES = 100;

/**
 * The leagues whose hall is this hall page, or the venue account linked to it,
 * by name: what its owner may take off it (0228's clear lets a hall page's
 * owner clear both). "not-yours": no such hall page, or userId isn't one of
 * its owners; the same answer for both, so a hidden page's id gives nothing
 * away. The owner check reads 0190's server_venue_profile_get (runout_server
 * can't read hall pages or their owners itself); the leagues are runout_server's
 * own select on league.leagues.
 */
export async function leaguesAtHall(tx: LeagueTx, userId: string, hallId: string): Promise<{ status: "ok"; leagues: HallLeague[] } | { status: "not-yours" }> {
  const page = await one(tx, "select public.server_venue_profile_get($1::uuid, now()) as r", [hallId]);
  const owners = (json<unknown[]>(page.owners) ?? []).map(String);
  if (!owners.includes(userId)) return { status: "not-yours" };
  const account = text(page.venueId);
  const { rows } = await tx.sql.query<{ id: string; name: string; archived: boolean; through: string }>(
    `select l.id::text as id, l.name, l.archived_at is not null as archived,
            case when l.venue_id = $1::uuid then 'hall' else 'venue' end as through
       from league.leagues l
      where l.venue_id = $1::uuid or ($2::uuid is not null and l.venue_id = $2::uuid)
      order by lower(l.name), l.id
      limit $3::integer`,
    [hallId, account, MAX_HALL_LEAGUES],
  );
  return {
    status: "ok",
    leagues: rows.map((r) => ({ id: String(r.id), name: String(r.name), archived: r.archived === true || String(r.archived) === "true", through: r.through === "venue" ? "venue" : "hall" })),
  };
}
