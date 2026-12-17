// A Db backed by a local PGlite database built from the real migrations, used
// as the app's public role (anon), so the actions run with no more access than
// the web app has. For tests only: it needs @electric-sql/pglite and @runout/db,
// which are dev dependencies, so nothing outside a test may import it.

import type { PGlite } from "@electric-sql/pglite";
import { freshDatabase, membershipsSeedSql, pgliteMembershipsStore, pgliteRankingsStore, type MembershipsSeed } from "@runout/db/local";
import type { MembershipsStore, RankingsStore } from "@runout/db/server";
import type { Db, DbReply } from "./index.ts";

/** Postgres wants JSON text for jsonb arguments. */
const param = (v: unknown) => (v !== null && typeof v === "object" ? JSON.stringify(v) : v);

async function reply(run: () => Promise<unknown>): Promise<DbReply> {
  try {
    return { data: await run(), error: null };
  } catch (e) {
    const { message, code } = e as { message: string; code?: string };
    return { data: null, error: { message, code } };
  }
}

export function asDb(pg: PGlite): Db {
  return {
    rpc: (fn, args) =>
      reply(async () => {
        const names = Object.keys(args);
        const named = names.map((name, i) => `${name} => $${i + 1}`).join(", ");
        const { rows } = await pg.query<{ r: unknown }>(`select public.${fn}(${named}) as r`, names.map((n) => param(args[n])));
        return rows[0].r;
      }),
    publicEvent: (id) =>
      reply(async () => (await pg.query("select state, rev from public.tournaments where id = $1", [id])).rows[0] ?? null),
  };
}

/** A fresh local database, signed in as the public role, and a Db over it. */
export async function localDb(): Promise<{ db: Db; pg: PGlite }> {
  const pg = await freshDatabase();
  await pg.exec("set role anon");
  return { db: asDb(pg), pg };
}

/**
 * The memberships routes' store over a fresh local database built from the
 * real migrations, with these made-up accounts, venues and venue staff, run as
 * the server's role (so row security and every SQL statement run as deployed).
 */
export async function membershipsTestStore(seed: MembershipsSeed): Promise<MembershipsStore> {
  const pg = await freshDatabase();
  await pg.exec(membershipsSeedSql(seed));
  return pgliteMembershipsStore(pg);
}

// ---------------------------------------------------------------------------
// Rankings (Team C): a RankingsStore over PGlite with players, venues, staff
// and rated matches written in as the database owner, then used as the
// server's role, so the routes run with the access the deployed server has.
// ---------------------------------------------------------------------------

export type RankingsSeed = {
  /**
   * public: true chose to be listed, false chose not to; left out = never chose, so hidden (opt-in).
   * accountId: the account this player record is linked to in account_players (the one link).
   */
  players: { id: string; name: string; accountId?: string | null; public?: boolean }[];
  venues: { id: string; name: string; staff: { userId: string; role: "owner" | "manager" | "staff" }[] }[];
  matches: {
    id: string;
    playedAt: number;
    venueId: string | null;
    gameType: string;
    a: string;
    b: string;
    winner: string;
    scoreA?: number;
    scoreB?: number;
    voided?: boolean;
    corrected?: boolean;
  }[];
};

export async function rankingsTestPg(seed: RankingsSeed): Promise<PGlite> {
  const pg = await freshDatabase();
  const users = new Set<string>();
  for (const p of seed.players) if (p.accountId) users.add(p.accountId);
  for (const v of seed.venues) for (const s of v.staff) users.add(s.userId);
  for (const id of users) await pg.query("insert into auth.users (id) values ($1::uuid) on conflict do nothing", [id]);
  for (const v of seed.venues) {
    await pg.query("insert into venue.venues (id, name, timezone) values ($1::uuid, $2, 'America/Toronto')", [v.id, v.name]);
    for (const s of v.staff) await pg.query("insert into venue.staff (venue_id, user_id, role) values ($1::uuid, $2::uuid, $3)", [v.id, s.userId, s.role]);
  }
  for (const [i, p] of seed.players.entries()) {
    const digits = `1416555${String(i).padStart(4, "0")}`;
    await pg.query("insert into public.players (id, name, phone, phone_key) values ($1::uuid, $2, $3, $4)", [p.id, p.name, `+${digits}`, digits]);
    if (p.accountId) {
      await pg.query("insert into public.accounts (user_id, display_name) values ($1::uuid, $2) on conflict do nothing", [p.accountId, p.name]);
      await pg.query("insert into public.account_players (user_id, player_id) values ($1::uuid, $2::uuid)", [p.accountId, p.id]);
    }
    // Leaving public out means the player never chose: hidden (opt-in).
    if (p.public !== undefined) await pg.query("insert into public.rating_privacy (player_id, public) values ($1::uuid, $2)", [p.id, p.public]);
  }
  for (const m of seed.matches) {
    await pg.query(
      `insert into public.rated_matches (id, played_at, venue_id, game_type, player_a, player_b, winner, score_a, score_b, voided, corrected, recorded_at)
       values ($1::uuid, to_timestamp($2::double precision / 1000), $3::uuid, $4, $5::uuid, $6::uuid, $7::uuid, $8, $9, $10, $11, to_timestamp($2::double precision / 1000))`,
      [m.id, m.playedAt, m.venueId, m.gameType, m.a, m.b, m.winner, m.scoreA ?? null, m.scoreB ?? null, m.voided === true, m.corrected === true],
    );
  }
  return pg;
}

export async function rankingsTestStore(seed: RankingsSeed): Promise<RankingsStore> {
  return pgliteRankingsStore(await rankingsTestPg(seed));
}
