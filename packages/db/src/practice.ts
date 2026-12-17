// The database side of drills and practice (issue #293, migration 0160):
// plain SQL statements over the store's Sql interface, no rules. Every
// statement names the owner, so one player's call can never read or change
// another player's rows, whatever id it sends. The rules are in
// packages/domain/src/drills.ts; the routes in packages/api decide.

import type { Connection, Sql } from "./store.ts";

export type ScoreKindRow = "count" | "points" | "time";

/** A player's own drill as stored. */
export type DrillRow = {
  id: string;
  name: string;
  setup: string;
  goal: string;
  skill: string;
  level: string;
  scoreKind: ScoreKindRow;
  outOf: number | null;
  /** The share link's token while the drill is shared, otherwise null. */
  shareToken: string | null;
  createdAt: Date;
  updatedAt: Date;
};

/** The fields a drill write sets. */
export type DrillWrite = Pick<DrillRow, "name" | "setup" | "goal" | "skill" | "level" | "scoreKind" | "outOf">;

/** One score as stored. The drill is "builtin:<slug>", "custom:<uuid>", or "deleted" when the player's own drill was deleted since. */
export type ScoreRow = { drillId: string; drillName: string; scoreKind: ScoreKindRow; outOf: number | null; value: number; source: "manual" | "camera" };

export type SessionRow = { id: string; practisedOn: string; notes: string; createdAt: Date; updatedAt: Date; scores: ScoreRow[] };

/** What a session write sets: the scores replace the session's scores, in order. */
export type SessionWrite = { practisedOn: string; notes: string; scores: ScoreRow[] };

/** A score with its session, for progress. */
export type LoggedScoreRow = ScoreRow & { sessionId: string; practisedOn: string; at: string };

/** The writes allowed while one player's practice is locked. */
export interface PracticeWriter {
  countDrills(): Promise<number>;
  drill(id: string): Promise<DrillRow | null>;
  drillNames(): Promise<string[]>;
  addDrill(write: DrillWrite): Promise<DrillRow>;
  /** Null when the player has no such drill. */
  updateDrill(id: string, write: DrillWrite): Promise<DrillRow | null>;
  /** False when the player has no such drill. Its scores stay, with drill_id null. */
  deleteDrill(id: string): Promise<boolean>;
  /** Sets or clears the share token. Null when the player has no such drill. */
  setShare(id: string, token: string | null): Promise<DrillRow | null>;
  countSessions(): Promise<number>;
  /** True when the player has a session with this id. */
  hasSession(id: string): Promise<boolean>;
  addSession(write: SessionWrite): Promise<SessionRow>;
  /** Null when the player has no such session. */
  replaceSession(id: string, write: SessionWrite): Promise<SessionRow | null>;
  deleteSession(id: string): Promise<boolean>;
  /** Deletes every practice row of the player. Answers how many drills and sessions went. */
  forget(): Promise<{ drills: number; sessions: number }>;
}

export interface PracticeStore {
  /** The player's own drills, by name. */
  listDrills(ownerId: string): Promise<DrillRow[]>;
  /** A shared drill by its link's token, or null when no drill is shared with that token. */
  readShared(token: string): Promise<DrillRow | null>;
  /** The player's sessions, newest day first, at most `limit`. */
  listSessions(ownerId: string, limit: number): Promise<SessionRow[]>;
  session(ownerId: string, id: string): Promise<SessionRow | null>;
  /** Every score the player logged, with its session's day, for progress. */
  scores(ownerId: string): Promise<LoggedScoreRow[]>;
  /**
   * Runs `fn` in one transaction holding the player's practice lock (a
   * transaction-level advisory lock on their id), so two writes by one player
   * take turns: a count checked against a limit still holds when the write
   * lands. Players never wait on each other.
   */
  withOwner<T>(ownerId: string, fn: (write: PracticeWriter) => Promise<T>): Promise<T>;
}

type Guarded = <T>(connection: Connection, fn: (sql: Sql) => Promise<T>) => Promise<T>;

const DRILL_COLUMNS = "id, name, setup, goal, skill, level, score_kind, out_of, share_token, created_at, updated_at";

type DrillDb = {
  id: string;
  name: string;
  setup: string;
  goal: string;
  skill: string;
  level: string;
  score_kind: ScoreKindRow;
  out_of: number | null;
  share_token: string | null;
  created_at: Date | string;
  updated_at: Date | string;
};

const drillOf = (r: DrillDb): DrillRow => ({
  id: r.id,
  name: r.name,
  setup: r.setup,
  goal: r.goal,
  skill: r.skill,
  level: r.level,
  scoreKind: r.score_kind,
  outOf: r.out_of === null ? null : Number(r.out_of),
  shareToken: r.share_token,
  createdAt: new Date(r.created_at),
  updatedAt: new Date(r.updated_at),
});

type ScoreDb = {
  session_id: string;
  drill_id: string | null;
  builtin_slug: string | null;
  drill_name: string;
  score_kind: ScoreKindRow;
  out_of: number | null;
  value: string | number;
  source: "manual" | "camera";
  practised_on: string;
  created_at: Date | string;
};

const scoreOf = (r: ScoreDb): ScoreRow => ({
  drillId: r.builtin_slug !== null ? `builtin:${r.builtin_slug}` : r.drill_id !== null ? `custom:${r.drill_id}` : "deleted",
  drillName: r.drill_name,
  scoreKind: r.score_kind,
  outOf: r.out_of === null ? null : Number(r.out_of),
  value: Number(r.value),
  source: r.source,
});

const SCORE_COLUMNS = "s.session_id, s.drill_id, s.builtin_slug, s.drill_name, s.score_kind, s.out_of, s.value, s.source, x.practised_on::text as practised_on, s.created_at";

const LOCK_OWNER = "select pg_advisory_xact_lock(hashtextextended('practice:' || $1::text, 0))";
const LIST_DRILLS = `select ${DRILL_COLUMNS} from practice.drills where owner_id = $1::uuid order by name, created_at`;
const READ_DRILL = `select ${DRILL_COLUMNS} from practice.drills where owner_id = $1::uuid and id = $2::uuid`;
const READ_SHARED = `select ${DRILL_COLUMNS} from practice.drills where share_token = $1::text`;
const COUNT_DRILLS = "select count(*)::int as n from practice.drills where owner_id = $1::uuid";
const DRILL_NAMES = "select name from practice.drills where owner_id = $1::uuid";
const ADD_DRILL = `
  insert into practice.drills (owner_id, name, setup, goal, skill, level, score_kind, out_of)
  values ($1::uuid, $2::text, $3::text, $4::text, $5::text, $6::text, $7::text, $8::int)
  returning ${DRILL_COLUMNS}`;
const UPDATE_DRILL = `
  update practice.drills set name = $3::text, setup = $4::text, goal = $5::text, skill = $6::text, level = $7::text,
    score_kind = $8::text, out_of = $9::int, updated_at = now()
  where owner_id = $1::uuid and id = $2::uuid
  returning ${DRILL_COLUMNS}`;
const DELETE_DRILL = "delete from practice.drills where owner_id = $1::uuid and id = $2::uuid";
const SET_SHARE = `update practice.drills set share_token = $3::text where owner_id = $1::uuid and id = $2::uuid returning ${DRILL_COLUMNS}`;

const SESSION_COLUMNS = "id, practised_on::text as practised_on, notes, created_at, updated_at";
const LIST_SESSIONS = `select ${SESSION_COLUMNS} from practice.sessions where owner_id = $1::uuid order by practised_on desc, created_at desc limit $2::int`;
const READ_SESSION = `select ${SESSION_COLUMNS} from practice.sessions where owner_id = $1::uuid and id = $2::uuid`;
const SESSION_SCORES = `
  select ${SCORE_COLUMNS} from practice.scores s join practice.sessions x on x.id = s.session_id
  where s.owner_id = $1::uuid and s.session_id in (select jsonb_array_elements_text($2::jsonb)::uuid)
  order by s.session_id, s.position`;
const ALL_SCORES = `
  select ${SCORE_COLUMNS} from practice.scores s join practice.sessions x on x.id = s.session_id
  where s.owner_id = $1::uuid
  order by x.practised_on, s.created_at, s.position`;
const COUNT_SESSIONS = "select count(*)::int as n from practice.sessions where owner_id = $1::uuid";
const ADD_SESSION = `insert into practice.sessions (owner_id, practised_on, notes) values ($1::uuid, $2::date, $3::text) returning ${SESSION_COLUMNS}`;
const UPDATE_SESSION = `
  update practice.sessions set practised_on = $3::date, notes = $4::text, updated_at = now()
  where owner_id = $1::uuid and id = $2::uuid
  returning ${SESSION_COLUMNS}`;
const CLEAR_SCORES = "delete from practice.scores where owner_id = $1::uuid and session_id = $2::uuid";
// The drill_id of an own drill is taken only if the drill is still the player's,
// so a score can never point at someone else's drill; otherwise it is kept as deleted.
const ADD_SCORE = `
  insert into practice.scores (session_id, owner_id, position, drill_id, builtin_slug, drill_name, score_kind, out_of, value, source)
  values ($1::uuid, $2::uuid, $3::int,
    (select id from practice.drills where owner_id = $2::uuid and id = $4::uuid),
    $5::text, $6::text, $7::text, $8::int, $9::numeric, $10::text)`;
const DELETE_SESSION = "delete from practice.sessions where owner_id = $1::uuid and id = $2::uuid";
const FORGET_DRILLS = "delete from practice.drills where owner_id = $1::uuid";
const FORGET_SESSIONS = "delete from practice.sessions where owner_id = $1::uuid";

type SessionDb = { id: string; practised_on: string; notes: string; created_at: Date | string; updated_at: Date | string };

async function withScores(sql: Sql, ownerId: string, sessions: SessionDb[]): Promise<SessionRow[]> {
  if (sessions.length === 0) return [];
  const { rows } = await sql.query<ScoreDb>(SESSION_SCORES, [ownerId, sessions.map((s) => s.id)]);
  return sessions.map((s) => ({
    id: s.id,
    practisedOn: s.practised_on,
    notes: s.notes,
    createdAt: new Date(s.created_at),
    updatedAt: new Date(s.updated_at),
    scores: rows.filter((r) => r.session_id === s.id).map(scoreOf),
  }));
}

async function writeScores(sql: Sql, ownerId: string, sessionId: string, scores: ScoreRow[]): Promise<void> {
  for (const [position, score] of scores.entries()) {
    const custom = score.drillId.startsWith("custom:") ? score.drillId.slice(7) : null;
    const slug = score.drillId.startsWith("builtin:") ? score.drillId.slice(8) : null;
    await sql.query(ADD_SCORE, [sessionId, ownerId, position, custom, slug, score.drillName, score.scoreKind, score.outOf, score.value, score.source]);
  }
}

/** The practice store over a connection; `guarded` runs each transaction with the store's time limits. */
export function practiceStoreOver(connection: Connection, guarded: Guarded): PracticeStore {
  const tx = <T>(fn: (sql: Sql) => Promise<T>) => guarded(connection, fn);
  return {
    listDrills: (ownerId) => tx(async (sql) => (await sql.query<DrillDb>(LIST_DRILLS, [ownerId])).rows.map(drillOf)),
    readShared: (token) =>
      tx(async (sql) => {
        const row = (await sql.query<DrillDb>(READ_SHARED, [token])).rows[0];
        return row ? drillOf(row) : null;
      }),
    listSessions: (ownerId, limit) => tx(async (sql) => withScores(sql, ownerId, (await sql.query<SessionDb>(LIST_SESSIONS, [ownerId, limit])).rows)),
    session: (ownerId, id) =>
      tx(async (sql) => (await withScores(sql, ownerId, (await sql.query<SessionDb>(READ_SESSION, [ownerId, id])).rows))[0] ?? null),
    scores: (ownerId) =>
      tx(async (sql) =>
        (await sql.query<ScoreDb>(ALL_SCORES, [ownerId])).rows.map((r) => ({ ...scoreOf(r), sessionId: r.session_id, practisedOn: r.practised_on, at: new Date(r.created_at).toISOString() })),
      ),
    withOwner: (ownerId, fn) =>
      tx(async (sql) => {
        await sql.query(LOCK_OWNER, [ownerId]);
        const one = async (text: string, params: unknown[]) => (await sql.query<DrillDb>(text, params)).rows[0] ?? null;
        const drill = async (text: string, params: unknown[]) => {
          const row = await one(text, params);
          return row ? drillOf(row) : null;
        };
        const drillParams = (w: DrillWrite) => [w.name, w.setup, w.goal, w.skill, w.level, w.scoreKind, w.outOf];
        return fn({
          countDrills: async () => (await sql.query<{ n: number }>(COUNT_DRILLS, [ownerId])).rows[0].n,
          drill: (id) => drill(READ_DRILL, [ownerId, id]),
          drillNames: async () => (await sql.query<{ name: string }>(DRILL_NAMES, [ownerId])).rows.map((r) => r.name),
          addDrill: async (w) => (await drill(ADD_DRILL, [ownerId, ...drillParams(w)])) as DrillRow,
          updateDrill: (id, w) => drill(UPDATE_DRILL, [ownerId, id, ...drillParams(w)]),
          deleteDrill: async (id) => (await sql.query(DELETE_DRILL, [ownerId, id])).count > 0,
          setShare: (id, token) => drill(SET_SHARE, [ownerId, id, token]),
          countSessions: async () => (await sql.query<{ n: number }>(COUNT_SESSIONS, [ownerId])).rows[0].n,
          hasSession: async (id) => (await sql.query(READ_SESSION, [ownerId, id])).rows.length > 0,
          addSession: async (w) => {
            const row = (await sql.query<SessionDb>(ADD_SESSION, [ownerId, w.practisedOn, w.notes])).rows[0];
            await writeScores(sql, ownerId, row.id, w.scores);
            return (await withScores(sql, ownerId, [row]))[0];
          },
          replaceSession: async (id, w) => {
            const row = (await sql.query<SessionDb>(UPDATE_SESSION, [ownerId, id, w.practisedOn, w.notes])).rows[0];
            if (!row) return null;
            await sql.query(CLEAR_SCORES, [ownerId, id]);
            await writeScores(sql, ownerId, id, w.scores);
            return (await withScores(sql, ownerId, [row]))[0];
          },
          deleteSession: async (id) => (await sql.query(DELETE_SESSION, [ownerId, id])).count > 0,
          forget: async () => {
            const sessions = (await sql.query(FORGET_SESSIONS, [ownerId])).count;
            const drills = (await sql.query(FORGET_DRILLS, [ownerId])).count;
            return { drills, sessions };
          },
        });
      }),
  };
}
