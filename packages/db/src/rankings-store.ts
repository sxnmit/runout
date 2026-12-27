// The database side of the rankings routes (0140_rankings.sql): plain SQL, no
// rules. The rules are in packages/domain/src/rating.ts; the use cases in
// packages/api/src/server/rankings.ts. Written over the same small Connection
// as store.ts, so it runs on the pooled Postgres connection in production and
// on PGlite in tests.

import { StoreUnavailable, storeOver, unavailableCode, type Connection, type LimitCheck, type LimitState, type LoadedEvent, type Sql } from "./store.ts";

/** A rated match as the rule reads it. Times in milliseconds since 1970. */
export type RatedMatchRow = {
  id: string;
  playedAt: number;
  venueId: string;
  gameType: string;
  a: string;
  b: string;
  winner: string;
  scoreA?: number;
  scoreB?: number;
  voided: boolean;
  corrected: boolean;
  /** When the server recorded it, in milliseconds since 1970. */
  recordedAt: number;
};

export type RankingsPlayer = { id: string; name: string; public: boolean };

export type AppealRow = {
  id: string;
  matchId: string;
  playerId: string;
  reason: string;
  openedAt: number;
  status: "open" | "upheld" | "rejected";
  decidedAt?: number;
  decidedBy?: string;
  note?: string;
};

export type CorrectionRecord = { kind: "change-winner" | "void"; oldWinner: string; newWinner: string | null; reason: string; madeBy: string | null; appealId: string | null };

/** A match from an event, with database player ids. */
export type EventMatchWrite = { eventMatchId: string; a: string; b: string; winner: string; playedAt: number };

/** Everything the rankings use cases read and write, inside one transaction. */
export interface RankingsTx {
  /** Every rated match, voided ones included, in played order. */
  matches(): Promise<RatedMatchRow[]>;
  /** One match, locked for update when `lock`. */
  match(id: string, lock?: boolean): Promise<RatedMatchRow | null>;
  /** Names, account links and leaderboard choice of these players. */
  players(ids: string[]): Promise<RankingsPlayer[]>;
  /** Players who chose to be on public leaderboards (opt-in: everyone else is hidden). */
  shown(): Promise<Set<string>>;
  /** Each player's latest Fargo rating typed on a sign-up, as a starting point. */
  seeds(): Promise<Record<string, number>>;
  /** A venue's name, or null when there is no such venue. */
  venueName(venueId: string): Promise<string | null>;
  /** The user's role at the venue, or null. */
  venueRole(venueId: string, userId: string): Promise<string | null>;
  /**
   * The player records linked to this account in account_players (0100), the
   * one account-to-player link, oldest link first; empty without an account
   * or links. players.account_id (0140's old hook) is not read.
   */
  playersOfAccount(userId: string): Promise<string[]>;
  /** The record a player id stands for now: the kept record for one merged away (0245), the id itself otherwise; null when there is no such record. */
  keptPlayer(id: string): Promise<string | null>;
  setPublic(playerId: string, isPublic: boolean, at: Date): Promise<void>;
  /** Changes a match and keeps the record of why. */
  correct(matchId: string, change: { winner: string; scoreA?: number; scoreB?: number; voided: boolean }, record: CorrectionRecord): Promise<void>;
  /** Every appeal on this match. */
  appealsOn(matchId: string): Promise<AppealRow[]>;
  addAppeal(appeal: { matchId: string; playerId: string; reason: string; at: Date }): Promise<AppealRow>;
  appeal(id: string, lock?: boolean): Promise<AppealRow | null>;
  decideAppeal(id: string, decision: { status: "upheld" | "rejected"; by: string; note: string; at: Date }): Promise<AppealRow>;
  /** Open appeals on matches at this venue, oldest first. */
  openAppeals(venueId: string): Promise<AppealRow[]>;
  /** Every appeal these player records filed, open or decided, newest first. */
  appealsBy(playerIds: string[]): Promise<AppealRow[]>;
  /** The event's private copy if `mayRead` accepts its key hash; "refused" or null (no such event) otherwise. */
  loadEvent(id: string, mayRead: (keyHash: string | null) => boolean): Promise<LoadedEvent | "refused" | null>;
  /** The stored key hash a device key's hash stands for at this event (0232), or null. Optional so stand-in stores need not carry it. */
  deviceKeyHash?(hash: string, eventId: string): Promise<string | null>;
  /** The event's players: its JSON player id to the database player, from the event's registrations. */
  eventPlayers(eventId: string): Promise<Map<string, string>>;
  /** The venue the event's results were first sent to, or null if never sent. */
  eventVenue(eventId: string): Promise<string | null>;
  /**
   * Replaces the event's rated matches with these, all at this venue and game
   * type. A corrected match keeps its players, winner, time and game type; a
   * corrected or appealed match is never deleted.
   */
  putEventMatches(eventId: string, venueId: string, gameType: string, matches: EventMatchWrite[], recordedAt: number): Promise<{ recorded: number }>;
}

export interface RankingsStore {
  /** The request limits, as on the other routes. */
  limit(check: LimitCheck): Promise<LimitState>;
  /** One transaction. */
  run<T>(fn: (tx: RankingsTx) => Promise<T>): Promise<T>;
}

const LIMITS =
  "select set_config('statement_timeout', '3s', true), set_config('lock_timeout', '2s', true), set_config('idle_in_transaction_session_timeout', '10s', true)";

const MATCH_COLUMNS = `m.id::text as id, extract(epoch from m.played_at) * 1000 as played_at, m.venue_id::text as venue_id, m.game_type,
  m.player_a::text as a, m.player_b::text as b, m.winner::text as winner, m.score_a, m.score_b, m.voided, m.corrected,
  extract(epoch from m.recorded_at) * 1000 as recorded_at`;

type MatchSqlRow = {
  id: string;
  played_at: number | string;
  venue_id: string;
  game_type: string;
  a: string;
  b: string;
  winner: string;
  score_a: number | null;
  score_b: number | null;
  voided: boolean;
  corrected: boolean;
  recorded_at: number | string;
};

const matchOf = (r: MatchSqlRow): RatedMatchRow => ({
  id: r.id,
  playedAt: Math.round(Number(r.played_at)),
  recordedAt: Math.round(Number(r.recorded_at)),
  venueId: r.venue_id,
  gameType: r.game_type,
  a: r.a,
  b: r.b,
  winner: r.winner,
  ...(r.score_a === null || r.score_b === null ? {} : { scoreA: Number(r.score_a), scoreB: Number(r.score_b) }),
  voided: r.voided,
  corrected: r.corrected,
});

const APPEAL_COLUMNS = `a.id::text as id, a.match_id::text as match_id, a.player_id::text as player_id, a.reason,
  extract(epoch from a.opened_at) * 1000 as opened_at, a.status, extract(epoch from a.decided_at) * 1000 as decided_at,
  a.decided_by::text as decided_by, a.note`;

type AppealSqlRow = {
  id: string;
  match_id: string;
  player_id: string;
  reason: string;
  opened_at: number | string;
  status: AppealRow["status"];
  decided_at: number | string | null;
  decided_by: string | null;
  note: string | null;
};

const appealOf = (r: AppealSqlRow): AppealRow => ({
  id: r.id,
  matchId: r.match_id,
  playerId: r.player_id,
  reason: r.reason,
  openedAt: Math.round(Number(r.opened_at)),
  status: r.status,
  ...(r.decided_at === null ? {} : { decidedAt: Math.round(Number(r.decided_at)) }),
  ...(r.decided_by === null ? {} : { decidedBy: r.decided_by }),
  ...(r.note === null ? {} : { note: r.note }),
});

function rankingsTx(sql: Sql): RankingsTx {
  return {
    async matches() {
      const { rows } = await sql.query<MatchSqlRow>(`select ${MATCH_COLUMNS} from public.rated_matches m order by m.played_at, m.id`);
      return rows.map(matchOf);
    },
    async match(id, lock = false) {
      const { rows } = await sql.query<MatchSqlRow>(`select ${MATCH_COLUMNS} from public.rated_matches m where m.id = $1::uuid${lock ? " for update" : ""}`, [id]);
      return rows[0] ? matchOf(rows[0]) : null;
    },
    async players(ids) {
      if (ids.length === 0) return [];
      const { rows } = await sql.query<{ id: string; name: string; public: boolean | null }>(
        `select p.id::text as id, p.name, r.public
           from public.players p left join public.rating_privacy r on r.player_id = p.id
          where p.id in (select jsonb_array_elements_text($1::jsonb)::uuid)`,
        [ids],
      );
      // Opt-in: only a row saying true lists a player; no row is hidden.
      return rows.map((r) => ({ id: r.id, name: r.name, public: r.public === true }));
    },
    async shown() {
      const { rows } = await sql.query<{ id: string }>("select player_id::text as id from public.rating_privacy where public");
      return new Set(rows.map((r) => r.id));
    },
    async seeds() {
      // A player's seed is fixed at their first rated match: the rating on
      // their registration for the earliest event that was sent to the
      // rankings (or none). A later sign-up can't move it.
      const { rows } = await sql.query<{ id: string; fargo: number | null }>(
        `select id, fargo from (
           select distinct on (r.player_id) r.player_id::text as id, r.fargo_rating as fargo
             from public.registrations r
             join (select event_id, min(played_at) as first from public.rated_matches where event_id is not null group by event_id) e
               on e.event_id = r.event_id
            order by r.player_id, e.first, r.created_at
         ) s where fargo between 100 and 1000`,
      );
      return Object.fromEntries(rows.map((r) => [r.id, Number(r.fargo)]));
    },
    async venueName(venueId) {
      const { rows } = await sql.query<{ name: string | null }>("select public.server_rankings_venue($1::uuid) as name", [venueId]);
      return rows[0]?.name ?? null;
    },
    async venueRole(venueId, userId) {
      const { rows } = await sql.query<{ role: string | null }>("select public.server_venue_role($1::uuid, $2::uuid) as role", [venueId, userId]);
      return rows[0]?.role ?? null;
    },
    async keptPlayer(id) {
      const { rows } = await sql.query<{ id: string }>("select coalesce(p.merged_into, p.id)::text as id from public.players p where p.id = $1::uuid", [id]);
      return rows[0]?.id ?? null;
    },
    async playersOfAccount(userId) {
      // runout_server can't read account_players; accounts' own
      // server_account_get (security definer, granted to runout_server) lists
      // the links in linked_at order, so rankings adds no grant.
      const { rows } = await sql.query<{ id: string }>(
        `select x.p ->> 'playerId' as id
           from jsonb_array_elements(coalesce(public.server_account_get($1::uuid) -> 'players', '[]'::jsonb)) with ordinality as x(p, i)
          order by x.i`,
        [userId],
      );
      return rows.map((r) => r.id);
    },
    async setPublic(playerId, isPublic, at) {
      await sql.query(
        `insert into public.rating_privacy (player_id, public, updated_at) values ($1::uuid, $2::boolean, $3::timestamptz)
         on conflict (player_id) do update set public = excluded.public, updated_at = excluded.updated_at`,
        [playerId, isPublic, at],
      );
    },
    async correct(matchId, change, record) {
      await sql.query(
        `update public.rated_matches set winner = $2::uuid, score_a = $3::int, score_b = $4::int, voided = $5::boolean, corrected = true where id = $1::uuid`,
        [matchId, change.winner, change.scoreA ?? null, change.scoreB ?? null, change.voided],
      );
      await sql.query(
        `insert into public.rating_corrections (match_id, kind, old_winner, new_winner, reason, made_by, appeal_id)
         values ($1::uuid, $2::text, $3::uuid, $4::uuid, $5::text, $6::uuid, $7::uuid)`,
        [matchId, record.kind, record.oldWinner, record.newWinner, record.reason, record.madeBy, record.appealId],
      );
    },
    async appealsOn(matchId) {
      const { rows } = await sql.query<AppealSqlRow>(`select ${APPEAL_COLUMNS} from public.rating_appeals a where a.match_id = $1::uuid`, [matchId]);
      return rows.map(appealOf);
    },
    async addAppeal({ matchId, playerId, reason, at }) {
      const { rows } = await sql.query<AppealSqlRow>(
        `insert into public.rating_appeals as a (match_id, player_id, reason, opened_at) values ($1::uuid, $2::uuid, $3::text, $4::timestamptz)
         returning ${APPEAL_COLUMNS}`,
        [matchId, playerId, reason, at],
      );
      return appealOf(rows[0]);
    },
    async appeal(id, lock = false) {
      const { rows } = await sql.query<AppealSqlRow>(`select ${APPEAL_COLUMNS} from public.rating_appeals a where a.id = $1::uuid${lock ? " for update" : ""}`, [id]);
      return rows[0] ? appealOf(rows[0]) : null;
    },
    async decideAppeal(id, { status, by, note, at }) {
      const { rows } = await sql.query<AppealSqlRow>(
        `update public.rating_appeals as a set status = $2::text, decided_by = $3::uuid, note = $4::text, decided_at = $5::timestamptz where a.id = $1::uuid
         returning ${APPEAL_COLUMNS}`,
        [id, status, by, note, at],
      );
      return appealOf(rows[0]);
    },
    async openAppeals(venueId) {
      const { rows } = await sql.query<AppealSqlRow>(
        `select ${APPEAL_COLUMNS} from public.rating_appeals a join public.rated_matches m on m.id = a.match_id
          where a.status = 'open' and m.venue_id = $1::uuid order by a.opened_at, a.id`,
        [venueId],
      );
      return rows.map(appealOf);
    },
    async appealsBy(playerIds) {
      if (playerIds.length === 0) return [];
      // A list goes as JSON, not as a Postgres array (see players above).
      const { rows } = await sql.query<AppealSqlRow>(
        `select ${APPEAL_COLUMNS} from public.rating_appeals a
          where a.player_id in (select jsonb_array_elements_text($1::jsonb)::uuid) order by a.opened_at desc, a.id`,
        [playerIds],
      );
      return rows.map(appealOf);
    },
    async deviceKeyHash(hash, eventId) {
      const { rows } = await sql.query<{ r: string | null }>("select public.server_access_resolve($1::text, $2::text, null::uuid) as r", [hash, eventId]);
      return typeof rows[0]?.r === "string" ? rows[0].r : null;
    },
    async loadEvent(id, mayRead) {
      const keyed = await sql.query<{ key_hash: string | null }>("select key_hash from public.tournament_keys where id = $1::text", [id]);
      if (keyed.rows.length === 0) return null;
      if (!mayRead(keyed.rows[0].key_hash ?? null)) return "refused";
      // The event's row is locked so two sends of one event take turns.
      const { rows } = await sql.query<{ private: unknown; state: unknown; rev: number }>(
        `select k.private, t.state, t.rev from public.tournaments t join public.tournament_keys k on k.id = t.id where t.id = $1::text for update of t`,
        [id],
      );
      const row = rows[0];
      return row ? { priv: row.private ?? null, pub: row.state ?? null, rev: Number(row.rev) } : null;
    },
    async eventPlayers(eventId) {
      const { rows } = await sql.query<{ entry_id: string; player_id: string }>(
        "select entry_id, player_id::text as player_id from public.registrations where event_id = $1::text and entry_id is not null",
        [eventId],
      );
      return new Map(rows.map((r) => [r.entry_id, r.player_id]));
    },
    async eventVenue(eventId) {
      const { rows } = await sql.query<{ venue_id: string }>(
        "select venue_id::text as venue_id from public.rated_matches where event_id = $1::text limit 1",
        [eventId],
      );
      return rows[0]?.venue_id ?? null;
    },
    async putEventMatches(eventId, venueId, gameType, matches, recordedAt) {
      const keep = matches.map((m) => m.eventMatchId);
      // A match a venue corrected or a player appealed is never deleted by a
      // resend, so its history stays.
      await sql.query(
        `delete from public.rated_matches m
          where m.event_id = $1::text and m.event_match_id not in (select jsonb_array_elements_text($2::jsonb))
            and not m.corrected and not exists (select 1 from public.rating_appeals a where a.match_id = m.id)`,
        [eventId, keep],
      );
      for (const m of matches) {
        await sql.query(
          `insert into public.rated_matches (event_id, event_match_id, venue_id, game_type, player_a, player_b, winner, played_at, recorded_at)
           values ($1::text, $2::text, $3::uuid, $4::text, $5::uuid, $6::uuid, $7::uuid, to_timestamp($8::double precision / 1000), to_timestamp($9::double precision / 1000))
           on conflict (event_id, event_match_id) do update
             set game_type = case when rated_matches.corrected then rated_matches.game_type else excluded.game_type end,
                 played_at = case when rated_matches.corrected then rated_matches.played_at else excluded.played_at end,
                 player_a = case when rated_matches.corrected then rated_matches.player_a else excluded.player_a end,
                 player_b = case when rated_matches.corrected then rated_matches.player_b else excluded.player_b end,
                 winner = case when rated_matches.corrected then rated_matches.winner else excluded.winner end`,
          [eventId, m.eventMatchId, venueId, gameType, m.a, m.b, m.winner, m.playedAt, recordedAt],
        );
      }
      return { recorded: matches.length };
    },
  };
}

function rethrow(e: unknown): never {
  if (e instanceof StoreUnavailable) throw e;
  const code = unavailableCode(e);
  if (code !== null) throw new StoreUnavailable(code);
  throw e;
}

export function rankingsStoreOver(connection: Connection): RankingsStore {
  const base = storeOver(connection);
  return {
    limit: (check) => base.limit(check),
    async run(fn) {
      try {
        return await connection.transaction(async (sql) => {
          await sql.query(LIMITS);
          return fn(rankingsTx(sql));
        });
      } catch (e) {
        rethrow(e);
      }
    },
  };
}
