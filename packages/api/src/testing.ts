// A Db backed by a local PGlite database built from the real migrations, used
// as the app's public role (anon), so the actions run with no more access than
// the web app has. For tests only: it needs @electric-sql/pglite and @runout/db,
// which are dev dependencies, so nothing outside a test may import it.

import type { PGlite } from "@electric-sql/pglite";
import { freshDatabase, membershipsSeedSql, pgliteMembershipsStore, type MembershipsSeed } from "@runout/db/local";
import type { MembershipsStore } from "@runout/db/server";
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
