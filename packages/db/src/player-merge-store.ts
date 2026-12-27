// Merging duplicate player records (migration 0245, decision 0051): one short
// transaction per call through 0245's server_admin_player_* functions, as
// runout_server. The functions check the actor is an admin again (42501) as a
// bug guard behind the server's own check (packages/api/src/server/player-merge.ts);
// here that answers "not-admin". No rule lives here.

import type { Row, Sql } from "./store.ts";

/** Runs `fn` in one guarded transaction (the store's limits; outages become StoreUnavailable). */
export type Run = <T>(fn: (sql: Sql) => Promise<T>) => Promise<T>;

export type PlayerKind = "signed-up" | "typed-in";
export type PlayerEventRow = { eventId: string; name: string; date: string };

/** A player record as an admin's lists show it: never a phone, an email, a Fargo ID or a rating. */
export type PlayerCardRow = {
  id: string;
  name: string;
  kind: PlayerKind;
  createdAt: string;
  signups: number;
  linked: boolean;
  lastEvent: PlayerEventRow | null;
};

/** One record in a merge preview: its newest events and counts of everything a merge moves. */
export type PlayerDetailRow = PlayerCardRow & {
  events: (PlayerEventRow & { how: "signup" | "director"; status: string })[];
  matches: number;
  ratedMatches: number;
  leagueTeams: number;
  appeals: number;
  claimCodes: number;
  account: { userId: string; displayName: string } | null;
  publicRankings: boolean;
};

export type MergeClashRow =
  | { kind: "same-event"; eventId: string; name: string; date: string }
  | { kind: "played-each-other"; count: number }
  | { kind: "two-accounts" }
  | { kind: "same-season"; league: string; season: string };

export type MergeMovesRow = {
  signups: number;
  matches: number;
  ratedMatches: number;
  leagueTeams: number;
  appeals: number;
  accountLink: "moves" | "same-account" | "none" | "clash";
  claimCodesCancelled: number;
  publicAfter: boolean;
  keptLeavesEvent: boolean;
};

export type MergePlanRow =
  | { status: "ok"; keep: PlayerDetailRow; drop: PlayerDetailRow; moves: MergeMovesRow; clashes: MergeClashRow[]; token: string }
  | { status: "not-found" | "same" }
  | { status: "merged-away"; mergedInto: string };

export type MergeMovedRow = Omit<MergeMovesRow, "publicAfter" | "keptLeavesEvent">;

export type MergeResultRow =
  | { status: "merged"; keepId: string; dropId: string; moved: MergeMovedRow }
  | { status: "already"; keepId: string; dropId: string }
  | { status: "changed" | "not-found" | "same" }
  | { status: "clash"; clashes: MergeClashRow[] }
  | { status: "merged-away"; mergedInto: string };

export type DuplicateGroupRow = { reason: "same-account" | "same-email" | "same-name"; records: PlayerCardRow[] };

export interface PlayerMergeStore {
  /** Likely duplicates (records on one account, sharing an email, or with the same name). */
  duplicates(actor: string): Promise<DuplicateGroupRow[] | "not-admin">;
  /** Records by part of a name, or one by its id (a merged-away id answers its kept record). */
  search(actor: string, query: string): Promise<PlayerCardRow[] | "not-admin">;
  /** What merging these two would do; nothing changes. */
  preview(actor: string, a: string, b: string): Promise<MergePlanRow | "not-admin">;
  /** The merge, only with the preview's token for the same picture. */
  merge(actor: string, a: string, b: string, token: string): Promise<MergeResultRow | "not-admin">;
}

const NOT_ADMIN = "42501";
const codeOf = (e: unknown) => {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : "";
};
const str = (x: unknown) => (x instanceof Date ? x.toISOString() : String(x));
/** A jsonb value as an object: postgres.js parses jsonb, PGlite too; a string is parsed once. */
const json = <T>(x: unknown): T => (typeof x === "string" ? JSON.parse(x) : x) as T;

const one = async <T>(sql: Sql, text: string, params: unknown[]): Promise<T> => {
  const { rows } = await sql.query<Row & { r: unknown }>(text, params);
  return json<T>(rows[0]?.r);
};

function eventOf(raw: unknown): PlayerEventRow | null {
  if (!raw || typeof raw !== "object") return null;
  const e = raw as Record<string, unknown>;
  return { eventId: String(e.eventId), name: String(e.name ?? ""), date: String(e.date ?? "") };
}

export function cardOf(raw: unknown): PlayerCardRow {
  const c = raw as Record<string, unknown>;
  return {
    id: String(c.id),
    name: String(c.name),
    kind: c.kind === "signed-up" ? "signed-up" : "typed-in",
    createdAt: str(c.createdAt),
    signups: Number(c.signups),
    linked: c.linked === true,
    lastEvent: eventOf(c.lastEvent),
  };
}

function detailOf(raw: unknown): PlayerDetailRow {
  const c = raw as Record<string, unknown>;
  const account = c.account as Record<string, unknown> | null;
  return {
    ...cardOf(raw),
    events: ((c.events as Record<string, unknown>[]) ?? []).map((e) => ({
      ...eventOf(e)!,
      how: e.how === "signup" ? "signup" : "director",
      status: String(e.status),
    })),
    matches: Number(c.matches),
    ratedMatches: Number(c.ratedMatches),
    leagueTeams: Number(c.leagueTeams),
    appeals: Number(c.appeals),
    claimCodes: Number(c.claimCodes),
    account: account ? { userId: String(account.userId), displayName: String(account.displayName) } : null,
    publicRankings: c.publicRankings === true,
  };
}

const clashesOf = (raw: unknown): MergeClashRow[] => ((raw as MergeClashRow[]) ?? []).map((c) => ({ ...c }));

async function admin<T>(fn: () => Promise<T>): Promise<T | "not-admin"> {
  try {
    return await fn();
  } catch (e) {
    if (codeOf(e) === NOT_ADMIN) return "not-admin";
    throw e;
  }
}

export function playerMergeStore(run: Run): PlayerMergeStore {
  return {
    duplicates: (actor) =>
      admin(() =>
        run(async (sql) => {
          const r = await one<{ groups: { reason: DuplicateGroupRow["reason"]; records: unknown[] }[] }>(sql, "select public.server_admin_player_duplicates($1::uuid) as r", [actor]);
          return r.groups.map((g) => ({ reason: g.reason, records: g.records.map(cardOf) }));
        }),
      ),
    search: (actor, query) =>
      admin(() => run(async (sql) => (await one<unknown[]>(sql, "select public.server_admin_player_search($1::uuid, $2::text) as r", [actor, query])).map(cardOf))),
    preview: (actor, a, b) =>
      admin(() =>
        run(async (sql) => {
          const r = await one<Record<string, unknown>>(sql, "select public.server_admin_player_merge_preview($1::uuid, $2::uuid, $3::uuid) as r", [actor, a, b]);
          if (r.status === "ok") {
            return {
              status: "ok",
              keep: detailOf(r.keep),
              drop: detailOf(r.drop),
              moves: r.moves as MergeMovesRow,
              clashes: clashesOf(r.clashes),
              token: String(r.token),
            };
          }
          if (r.status === "merged-away") return { status: "merged-away", mergedInto: String(r.mergedInto) };
          return { status: r.status === "same" ? "same" : "not-found" };
        }),
      ),
    merge: (actor, a, b, token) =>
      admin(() =>
        run(async (sql) => {
          const r = await one<Record<string, unknown>>(sql, "select public.server_admin_player_merge($1::uuid, $2::uuid, $3::uuid, $4::text) as r", [actor, a, b, token]);
          switch (r.status) {
            case "merged":
              return { status: "merged", keepId: String(r.keepId), dropId: String(r.dropId), moved: r.moved as MergeMovedRow };
            case "already":
              return { status: "already", keepId: String(r.keepId), dropId: String(r.dropId) };
            case "merged-away":
              return { status: "merged-away", mergedInto: String(r.mergedInto) };
            case "clash":
              return { status: "clash", clashes: clashesOf(r.clashes) };
            case "changed":
            case "same":
              return { status: r.status };
            default:
              return { status: "not-found" };
          }
        }),
      ),
  };
}
