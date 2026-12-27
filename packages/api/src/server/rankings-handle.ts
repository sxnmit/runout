// The rankings routes under /api/v1/rankings (Team C; decision record 0033).
// Framework-free, like handle.ts and venue-handle.ts. The rating rule is in
// packages/domain/src/rating.ts; the SQL in packages/db/src/rankings-store.ts.
//
// Who may do what:
//   - anyone: leaderboards and a public player's profile;
//   - a signed-in player (the token's subject's player records in the
//     accounts area's account_players; an account may hold several): hide or
//     show themself (every linked record), see their own profile while
//     hidden, appeal a match one of their records played within 14 days,
//     and read their own appeals with each one's outcome and note;
//   - a venue's owner or manager: correct or void a match played there, read
//     and decide its appeals;
//   - a venue's staff holding an event's director key: send the finished
//     event's results to the rankings at that venue.
// Steps for a change, in order: route (404), switched on (503 use-legacy),
// sign-in (401), the caller's request limit (429), body (400/413/415), the
// match or appeal (404), the caller's role (403), the rule (422).
// The request log holds the method, the route pattern, the status, the time
// and the request id: never a token, a user, a player, a match or a body.

import { randomUUID } from "node:crypto";
import { parseDirectorKey, sameKey } from "@runout/domain/access";
import { directorCopy } from "@runout/domain/load";
import {
  APPEAL_REFUSALS,
  CORRECTION_REFUSALS,
  EVENT_REFUSALS,
  HIDDEN_NAME,
  APPEAL_WINDOW_MS,
  appealRefusal,
  applyCorrection,
  cleanReason,
  correctionRefusal,
  decisionRefusal,
  eventResults,
  isGameType,
  leaderboard,
  profileStats,
  ratingsFor,
  reasonOk,
  type Correction,
  type GameType,
  type RatedMatch,
} from "@runout/domain/rating";
import { StoreUnavailable, type RankingsPlayer, type RankingsStore, type RankingsTx, type RatedMatchRow } from "@runout/db/server";
import { ERROR_STATUS, Uuid, type ApiError, type ErrorCode } from "../contract.ts";
import {
  AppealBody,
  CorrectionBody,
  DecisionBody,
  PrivacyBody,
  ResultsBody,
  type AppealReply,
  type LeaderboardReply,
  type MyAppealReply,
  type PlayerMatchReply,
  type PlayerRef,
  type ProfileReply,
  type RatedMatchReply,
} from "../rankings-contract.ts";
import { codeOf, isJson, issues, readLimited, refuse, Refused, reply, type Failure } from "./http.ts";
import { callerOf, check, overLimit, staffLimits, unsignedStaffLimits, userOf, type LimitsConfig } from "./limits.ts";
import { presentedHashWith } from "./device-keys.ts";
import { AuthUnavailable, bearerToken, verifyStaffToken, type StaffAuthConfig } from "./staff-token.ts";

export type RankingsRequestLog = { method: string; route: string; status: number; ms: number; requestId: string };
export type RankingsErrorReport = { requestId: string; route: string; kind: "unavailable" | "internal"; code: string };

export type RankingsDeps = {
  /** Null without RUNOUT_DATABASE_URL: every route answers use-legacy. */
  store: RankingsStore | null;
  limits: LimitsConfig | null;
  auth: StaffAuthConfig | null;
  now?: () => number;
  log?: (line: RankingsRequestLog) => void;
  report?: (error: RankingsErrorReport) => void;
  requestId?: () => string;
};

type RouteName =
  | "GET /api/v1/rankings/leaderboard"
  | "GET /api/v1/rankings/players/:playerId"
  | "PATCH /api/v1/rankings/me"
  | "POST /api/v1/rankings/matches/:matchId/corrections"
  | "POST /api/v1/rankings/matches/:matchId/appeals"
  | "GET /api/v1/rankings/appeals"
  | "GET /api/v1/rankings/me/appeals"
  | "POST /api/v1/rankings/appeals/:appealId/decision"
  | "POST /api/v1/rankings/events/:eventId/results";

type Matched = { name: RouteName; id?: string };

function route(method: string, path: string): Matched | null {
  const p = path.replace(/^\/api\/v1\/rankings/, "");
  if (p === path) return null;
  let m: RegExpExecArray | null;
  if (p === "/leaderboard") return method === "GET" ? { name: "GET /api/v1/rankings/leaderboard" } : null;
  if (p === "/me") return method === "PATCH" ? { name: "PATCH /api/v1/rankings/me" } : null;
  if (p === "/me/appeals") return method === "GET" ? { name: "GET /api/v1/rankings/me/appeals" } : null;
  if (p === "/appeals") return method === "GET" ? { name: "GET /api/v1/rankings/appeals" } : null;
  if ((m = /^\/players\/([^/]+)$/.exec(p))) return method === "GET" ? { name: "GET /api/v1/rankings/players/:playerId", id: m[1] } : null;
  if ((m = /^\/matches\/([^/]+)\/corrections$/.exec(p))) return method === "POST" ? { name: "POST /api/v1/rankings/matches/:matchId/corrections", id: m[1] } : null;
  if ((m = /^\/matches\/([^/]+)\/appeals$/.exec(p))) return method === "POST" ? { name: "POST /api/v1/rankings/matches/:matchId/appeals", id: m[1] } : null;
  if ((m = /^\/appeals\/([^/]+)\/decision$/.exec(p))) return method === "POST" ? { name: "POST /api/v1/rankings/appeals/:appealId/decision", id: m[1] } : null;
  if ((m = /^\/events\/([^/]+)\/results$/.exec(p))) return method === "POST" ? { name: "POST /api/v1/rankings/events/:eventId/results", id: m[1] } : null;
  return null;
}

const MESSAGES: Partial<Record<ErrorCode, string>> = {
  "not-signed-in": "Sign in again to do this.",
  forbidden: "You don't have the right to do that here.",
  "not-found": "There is no such address in the Runout API.",
  "too-large": "That request is too big. Nothing was changed.",
  "unsupported-media-type": "A change has to be sent as JSON. Nothing was changed.",
  "use-legacy": "Rankings aren't switched on here yet.",
  unavailable: "Could not reach the database. Nothing was changed. Try again in a moment.",
  internal: "Something went wrong on the server. Nothing was changed.",
};

const MAX_BODY = 4_096;
/** How long a leaderboard may be cached by a browser or Vercel's edge, in seconds. */
const BOARD_MAX_AGE = 15;

type Schema<T> = { safeParse(x: unknown): { success: true; data: T } | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } } };

async function body<T>(request: Request, schema: Schema<T>, shape: string): Promise<T> {
  if (!isJson(request.headers.get("content-type"))) refuse({ code: "unsupported-media-type" });
  const text = await readLimited(request, MAX_BODY);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    refuse({ code: "invalid", message: "The request is not valid JSON. Nothing was changed.", fields: [{ path: "", message: "not JSON" }] });
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) refuse({ code: "invalid", message: shape, fields: issues(parsed.error) });
  return parsed.data;
}

const idOf = (raw: string | undefined) => {
  const parsed = Uuid.safeParse(raw);
  return parsed.success ? parsed.data.toLowerCase() : null;
};

const notFound = (field: string, message: string): never => refuse({ code: "not-found", message, fields: [{ path: field, message }] });
const forbidden = (message?: string): never => refuse({ code: "forbidden", message });
const refused = (message: string): never => refuse({ code: "refused", message });

const asRated = (m: RatedMatchRow): RatedMatch => ({ ...m, gameType: isGameType(m.gameType) ? m.gameType : "other" });

/** Every match, with seeds, as the rule takes them. */
async function everything(tx: RankingsTx) {
  const [rows, seeds] = await Promise.all([tx.matches(), tx.seeds()]);
  return { matches: rows.map(asRated), seeds };
}

const MANAGERS = new Set(["owner", "manager"]);

async function requireManager(tx: RankingsTx, venueId: string, userId: string) {
  const role = await tx.venueRole(venueId, userId);
  if (!role || !MANAGERS.has(role)) forbidden("Only the venue's owner or a manager can do that.");
}

async function matchReply(tx: RankingsTx, m: RatedMatchRow): Promise<RatedMatchReply> {
  const names = new Map((await tx.players([m.a, m.b])).map((p) => [p.id, p.name]));
  return {
    id: m.id,
    playedAt: m.playedAt,
    venueId: m.venueId,
    gameType: isGameType(m.gameType) ? m.gameType : "other",
    a: { id: m.a, name: names.get(m.a) ?? "" },
    b: { id: m.b, name: names.get(m.b) ?? "" },
    winner: m.winner,
    voided: m.voided,
    corrected: m.corrected,
  };
}

/** The two players' ratings after the matches as they now stand. */
function ratingsOf(matches: RatedMatch[], seeds: Record<string, number>, ids: string[]): Record<string, number> {
  const { players } = ratingsFor(matches, {}, seeds);
  return Object.fromEntries(ids.map((id) => [id, Math.round(players[id]?.rating ?? seeds[id] ?? 500)]));
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

async function readLeaderboard(store: RankingsStore, url: URL): Promise<LeaderboardReply> {
  const q = url.searchParams;
  const fields: { path: string; message: string }[] = [];
  const rawType = q.get("gameType");
  const gameType: GameType | null = rawType === null || rawType === "" ? null : isGameType(rawType) ? rawType : null;
  if (rawType && !gameType) fields.push({ path: "gameType", message: "one of 8-ball, 9-ball, 10-ball, straight-pool, one-pocket, banks, other" });
  const rawVenue = q.get("venueId");
  const venueId = rawVenue === null || rawVenue === "" ? null : idOf(rawVenue);
  if (rawVenue && !venueId) fields.push({ path: "venueId", message: "a venue id" });
  const rawLimit = q.get("limit");
  const limit = rawLimit === null || rawLimit === "" ? 100 : /^\d{1,3}$/.test(rawLimit) ? Number(rawLimit) : NaN;
  if (!(limit >= 1 && limit <= 200)) fields.push({ path: "limit", message: "a whole number from 1 to 200" });
  const includeProvisional = q.get("includeProvisional") === "true";
  if (fields.length) refuse({ code: "invalid", message: "That leaderboard filter isn't one Runout knows.", fields });

  return store.run(async (tx) => {
    let venueName: string | null = null;
    if (venueId) {
      venueName = await tx.venueName(venueId);
      if (venueName === null) notFound("venueId", "There is no such venue.");
    }
    const { matches, seeds } = await everything(tx);
    // Opt-in: everyone in the matches who hasn't chosen to be listed is hidden.
    const shown = await tx.shown();
    const hidden = new Set<string>();
    for (const m of matches) for (const id of [m.a, m.b]) if (!shown.has(id)) hidden.add(id);
    const board = leaderboard(matches, { venueId, gameType, hidden, includeProvisional, limit, seeds });
    const names = new Map((await tx.players(board.map((r) => r.playerId))).map((p) => [p.id, p.name]));
    return { rows: board.map((r) => ({ ...r, name: names.get(r.playerId) ?? "" })), scope: { venueId, gameType }, venueName };
  });
}

/**
 * A player as this viewer may see them. Rankings are opt-in: unless the player
 * chose public rankings or is one of the viewer's own records, they are Hidden
 * player with no id. The profile's history and the player's own appeals both
 * use this, so the two can't drift apart.
 */
function playerRefFor(p: RankingsPlayer | undefined, viewers: ReadonlySet<string>): PlayerRef {
  return p && (p.public || viewers.has(p.id)) ? { id: p.id, name: p.name } : { id: null, name: HIDDEN_NAME };
}

async function readProfile(store: RankingsStore, rawId: string | undefined, viewer: string | null): Promise<ProfileReply> {
  const asked = idOf(rawId);
  if (!asked) return notFound("playerId", "There is no such player.");
  return store.run(async (tx) => {
    // An old link to a record an admin merged away opens the kept record (decision 0051), under the same rules.
    const playerId = (await tx.keptPlayer(asked)) ?? asked;
    const [me] = await tx.players([playerId]);
    const viewers = new Set(viewer === null ? [] : await tx.playersOfAccount(viewer));
    const mine = !!me && viewers.has(me.id);
    if (!me || (!me.public && !mine)) notFound("playerId", "There is no such player.");
    const { matches, seeds } = await everything(tx);
    const own = matches.filter((m) => !m.voided && (m.a === playerId || m.b === playerId));
    if (own.length === 0 && !mine) notFound("playerId", "There is no such player.");
    const stats = profileStats(matches, playerId, { seeds });
    const byId = new Map(matches.map((m) => [m.id, m]));
    const opponents = new Map((await tx.players([...new Set(stats.history.map((h) => h.opponent))])).map((p) => [p.id, p]));
    const history = stats.history.map((h) => {
      const o = opponents.get(h.opponent);
      const m = byId.get(h.matchId);
      return {
        matchId: h.matchId,
        at: h.at,
        opponent: playerRefFor(o, viewers),
        won: h.won,
        before: h.before,
        after: h.after,
        corrected: h.corrected,
        gameType: m?.gameType ?? "other",
        // The 14 days run from when the server recorded it (see appealRefusal).
        appealUntil: m ? Math.max(m.playedAt, m.recordedAt ?? 0) + APPEAL_WINDOW_MS : h.at + APPEAL_WINDOW_MS,
      };
    });
    const { played, won, lost, winRate, bestRating, streak, recent, byGameType } = stats;
    return {
      player: { id: me.id, name: me.name },
      public: me.public,
      mine,
      rating: stats.rating,
      provisional: stats.provisional,
      games: stats.games,
      stats: { played, won, lost, winRate, bestRating, streak, recent, byGameType },
      history,
    };
  });
}

// ---------------------------------------------------------------------------
// Changes
// ---------------------------------------------------------------------------

async function setPrivacy(store: RankingsStore, userId: string, isPublic: boolean, now: number) {
  return store.run(async (tx) => {
    // One account is one person: the choice covers every linked record. The
    // reply keeps its shape and names the first-linked record.
    const playerIds = await tx.playersOfAccount(userId);
    if (playerIds.length === 0) return notFound("me", "No player is linked to this account yet.");
    for (const id of playerIds) await tx.setPublic(id, isPublic, new Date(now));
    return { playerId: playerIds[0], public: isPublic };
  });
}

async function correct(store: RankingsStore, rawId: string | undefined, userId: string, input: { kind: "change-winner"; winner: string; reason: string } | { kind: "void"; reason: string }) {
  const matchId = idOf(rawId);
  if (!matchId) return notFound("matchId", "There is no such match.");
  return store.run(async (tx) => {
    const row = await tx.match(matchId, true);
    if (!row) return notFound("matchId", "There is no such match.");
    await requireManager(tx, row.venueId, userId);
    const reason = cleanReason(input.reason);
    const c: Correction = input.kind === "void" ? { kind: "void", matchId, reason } : { kind: "change-winner", matchId, winner: input.winner.toLowerCase(), reason };
    const { matches, seeds } = await everything(tx);
    const why = correctionRefusal(matches, c);
    if (why) refused(CORRECTION_REFUSALS[why]);
    const next = applyCorrection(matches, c).find((m) => m.id === matchId)!;
    await tx.correct(
      matchId,
      { winner: next.winner, scoreA: next.scoreA, scoreB: next.scoreB, voided: next.voided === true },
      { kind: c.kind, oldWinner: row.winner, newWinner: c.kind === "void" ? null : next.winner, reason, madeBy: userId, appealId: null },
    );
    const after = applyCorrection(matches, c);
    const saved = (await tx.match(matchId))!;
    return { match: await matchReply(tx, saved), ratings: ratingsOf(after, seeds, [row.a, row.b]) };
  });
}

async function appeal(store: RankingsStore, rawId: string | undefined, userId: string, reason: string, now: number): Promise<{ appeal: AppealReply }> {
  const matchId = idOf(rawId);
  if (!matchId) return notFound("matchId", "There is no such match.");
  return store.run(async (tx) => {
    const row = await tx.match(matchId, true);
    if (!row) return notFound("matchId", "There is no such match.");
    // The account appeals as whichever of its records played this match.
    const playerId = (await tx.playersOfAccount(userId)).find((id) => id === row.a || id === row.b);
    if (!playerId) forbidden(APPEAL_REFUSALS.notInMatch);
    const why = appealRefusal(asRated(row), await tx.appealsOn(matchId), playerId!, reason, now);
    if (why === "notInMatch") forbidden(APPEAL_REFUSALS.notInMatch);
    if (why) refused(APPEAL_REFUSALS[why]);
    const made = await tx.addAppeal({ matchId, playerId: playerId!, reason: cleanReason(reason), at: new Date(now) });
    const [p] = await tx.players([playerId!]);
    return { appeal: { id: made.id, matchId, status: made.status, reason: made.reason, openedAt: made.openedAt, player: { id: p.id, name: p.name } } };
  });
}

async function listAppeals(store: RankingsStore, url: URL, userId: string): Promise<{ appeals: AppealReply[] }> {
  const venueId = idOf(url.searchParams.get("venueId") ?? undefined);
  if (!venueId) refuse({ code: "invalid", message: "Name the venue whose appeals to list.", fields: [{ path: "venueId", message: "a venue id" }] });
  return store.run(async (tx) => {
    await requireManager(tx, venueId!, userId);
    const open = await tx.openAppeals(venueId!);
    const names = new Map((await tx.players([...new Set(open.map((a) => a.playerId))])).map((p) => [p.id, p.name]));
    const out: AppealReply[] = [];
    for (const a of open) {
      const m = await tx.match(a.matchId);
      out.push({
        id: a.id,
        matchId: a.matchId,
        status: a.status,
        reason: a.reason,
        openedAt: a.openedAt,
        player: { id: a.playerId, name: names.get(a.playerId) ?? "" },
        ...(m ? { match: await matchReply(tx, m) } : {}),
      });
    }
    return { appeals: out };
  });
}

/**
 * The signed-in player's own appeals, open or decided, newest first, with the
 * director's note on a decided one. Read-only. An opponent who stays off public
 * rankings shows as Hidden player, as on the profile. The deciding account is
 * never named.
 */
async function myAppeals(store: RankingsStore, userId: string): Promise<{ appeals: MyAppealReply[] }> {
  return store.run(async (tx) => {
    const mine = await tx.playersOfAccount(userId);
    const viewers = new Set(mine);
    const rows = await tx.appealsBy(mine);
    const out: MyAppealReply[] = [];
    for (const a of rows) {
      const m = await tx.match(a.matchId);
      let match: PlayerMatchReply | undefined;
      if (m) {
        // Built field by field: no player id leaves unless playerRefFor allows it
        // (the winner goes as a side, not an id).
        const people = new Map((await tx.players([m.a, m.b])).map((p) => [p.id, p]));
        match = {
          id: m.id,
          playedAt: m.playedAt,
          venueId: m.venueId,
          gameType: isGameType(m.gameType) ? m.gameType : "other",
          a: playerRefFor(people.get(m.a), viewers),
          b: playerRefFor(people.get(m.b), viewers),
          winnerSide: m.winner === m.a ? "a" : "b",
          voided: m.voided,
          corrected: m.corrected,
        };
      }
      const [p] = await tx.players([a.playerId]);
      out.push({
        id: a.id,
        matchId: a.matchId,
        status: a.status,
        reason: a.reason,
        openedAt: a.openedAt,
        player: { id: a.playerId, name: p?.name ?? "" },
        ...(a.decidedAt === undefined ? {} : { decidedAt: a.decidedAt }),
        ...(a.note === undefined ? {} : { note: a.note }),
        ...(match ? { match } : {}),
      });
    }
    return { appeals: out };
  });
}

async function decide(
  store: RankingsStore,
  rawId: string | undefined,
  userId: string,
  input: { decision: "upheld" | "rejected"; winner?: string; note: string },
  now: number,
): Promise<{ appeal: AppealReply }> {
  const appealId = idOf(rawId);
  if (!appealId) return notFound("appealId", "There is no such appeal.");
  if (!reasonOk(input.note)) refuse({ code: "invalid", message: "Add a short note saying why.", fields: [{ path: "note", message: "3 to 500 characters" }] });
  return store.run(async (tx) => {
    const found = await tx.appeal(appealId, true);
    if (!found) return notFound("appealId", "There is no such appeal.");
    const row = await tx.match(found.matchId, true);
    if (!row) return notFound("appealId", "There is no such appeal.");
    await requireManager(tx, row.venueId, userId);
    if (decisionRefusal(found)) refused(APPEAL_REFUSALS.alreadyDecided);
    const note = cleanReason(input.note);
    if (input.decision === "upheld") {
      const { matches } = await everything(tx);
      const winner = input.winner?.toLowerCase();
      const c: Correction = winner ? { kind: "change-winner", matchId: row.id, winner, reason: note } : { kind: "void", matchId: row.id, reason: note };
      const why = correctionRefusal(matches, c);
      // Upholding an appeal for the winner already recorded changes nothing on the match.
      if (why && why !== "sameWinner") refused(CORRECTION_REFUSALS[why]);
      if (!why) {
        const next = applyCorrection(matches, c).find((m) => m.id === row.id)!;
        await tx.correct(
          row.id,
          { winner: next.winner, scoreA: next.scoreA, scoreB: next.scoreB, voided: next.voided === true },
          { kind: c.kind, oldWinner: row.winner, newWinner: c.kind === "void" ? null : next.winner, reason: note, madeBy: userId, appealId },
        );
      }
    }
    const done = await tx.decideAppeal(appealId, { status: input.decision, by: userId, note, at: new Date(now) });
    const [p] = await tx.players([done.playerId]);
    return {
      appeal: {
        id: done.id,
        matchId: done.matchId,
        status: done.status,
        reason: done.reason,
        openedAt: done.openedAt,
        player: { id: done.playerId, name: p?.name ?? "" },
        ...(done.decidedAt === undefined ? {} : { decidedAt: done.decidedAt }),
        ...(done.note === undefined ? {} : { note: done.note }),
      },
    };
  });
}

async function sendResults(store: RankingsStore, rawId: string | undefined, userId: string, input: { directorKey: string; venueId: string; gameType: GameType }, now: number) {
  const eventId = /^[a-z0-9]{6,16}$/.test(rawId ?? "") ? rawId! : null;
  if (!eventId) return notFound("eventId", "There is no such event.");
  const key = parseDirectorKey(`Bearer ${input.directorKey}`);
  if (!key) refuse({ code: "invalid", message: "That isn't a director key.", fields: [{ path: "directorKey", message: "16 to 200 characters" }] });
  const venueId = input.venueId.toLowerCase();
  return store.run(async (tx) => {
    const role = await tx.venueRole(venueId, userId);
    if (!role) forbidden("Only the venue's staff can send results to its rankings.");
    // A device key (0232) stands for this event's own key.
    const presented = await presentedHashWith(tx.deviceKeyHash?.bind(tx), key!, eventId);
    const stored = await tx.loadEvent(eventId, (h) => sameKey(h, presented));
    if (stored === null || stored === "refused") return forbidden("That director key isn't this event's.");
    const copy = directorCopy(eventId, stored);
    if (!copy.ok) return refused("This event can't be read, so its results can't be sent.");
    const found = eventResults(copy.event as unknown as Parameters<typeof eventResults>[0]);
    if (!found.ok) return refused(EVENT_REFUSALS[found.refusal]);
    // The first send fixes the event's venue; a resend can't move it.
    const sentTo = await tx.eventVenue(eventId);
    if (sentTo && sentTo !== venueId) refused("This event's results were already sent to another venue's rankings.");
    const players = await tx.eventPlayers(eventId);
    const writes = [];
    let skipped = 0;
    for (const r of found.results) {
      const a = players.get(r.a);
      const b = players.get(r.b);
      const winner = r.winner === r.a ? a : b;
      if (!a || !b || !winner || a === b) {
        skipped++;
        continue;
      }
      // A director's copy can't date a match after the send.
      writes.push({ eventMatchId: r.eventMatchId, a, b, winner, playedAt: Math.min(r.playedAt, now) });
    }
    if (writes.length === 0) refused(EVENT_REFUSALS.noMatches);
    const { recorded } = await tx.putEventMatches(eventId, venueId, input.gameType, writes, now);
    return { recorded, skipped };
  });
}

// ---------------------------------------------------------------------------
// The entry point
// ---------------------------------------------------------------------------

export async function handleRankings(request: Request, deps: RankingsDeps): Promise<Response> {
  const started = Date.now();
  const requestId = deps.requestId?.() ?? `req_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");
  const found = route(request.method, path);
  const routeName = found?.name ?? `${request.method} unknown`;

  let status: number;
  let data: unknown;
  let retryAfter: number | undefined;
  let cache = "no-store";
  try {
    if (!found) refuse({ code: "not-found" });
    if (!deps.store || !deps.limits || !deps.auth) refuse({ code: "use-legacy" });
    const { store, limits, auth } = deps;
    const now = (deps.now ?? Date.now)();
    const token = bearerToken(request.headers.get("authorization"));
    const caller = token ? await verifyStaffToken(auth, token, now) : null;

    if (found.name === "GET /api/v1/rankings/leaderboard") {
      data = await readLeaderboard(store, url);
      cache = `public, max-age=${BOARD_MAX_AGE}`;
    } else if (found.name === "GET /api/v1/rankings/players/:playerId") {
      // A sign-in only lets a hidden player see themself; a bad one reads as signed out.
      data = await readProfile(store, found.id, caller?.userId ?? null);
    } else {
      if (!caller) {
        const unsigned = unsignedStaffLimits(callerOf(request.headers, limits.secret), now);
        const tooMany = overLimit(unsigned, (await store.limit(check(now, unsigned, []))).counts, now);
        if (tooMany) refuse({ code: "rate-limited", message: tooMany.message, retryAfter: tooMany.retryAfter });
        refuse({ code: "not-signed-in" });
      }
      const { userId } = caller;
      const counted = staffLimits(userOf(userId, limits.secret), now);
      const over = overLimit(counted, (await store.limit(check(now, counted, []))).counts, now);
      if (over) refuse({ code: "rate-limited", message: over.message, retryAfter: over.retryAfter });

      switch (found.name) {
        case "PATCH /api/v1/rankings/me": {
          const { public: isPublic } = await body(request, PrivacyBody, "Send { public: true } or { public: false }, nothing else.");
          data = await setPrivacy(store, userId, isPublic, now);
          break;
        }
        case "POST /api/v1/rankings/matches/:matchId/corrections": {
          const input = await body(request, CorrectionBody, "A correction is a new winner or a void, with a reason.");
          if (!reasonOk(input.reason)) refuse({ code: "invalid", message: CORRECTION_REFUSALS.noReason, fields: [{ path: "reason", message: "3 to 500 characters" }] });
          data = await correct(store, found.id, userId, input);
          break;
        }
        case "POST /api/v1/rankings/matches/:matchId/appeals": {
          const { reason } = await body(request, AppealBody, "An appeal needs a reason, nothing else.");
          if (!reasonOk(reason)) refuse({ code: "invalid", message: APPEAL_REFUSALS.noReason, fields: [{ path: "reason", message: "3 to 500 characters" }] });
          data = await appeal(store, found.id, userId, reason, now);
          break;
        }
        case "GET /api/v1/rankings/appeals":
          data = await listAppeals(store, url, userId);
          break;
        case "GET /api/v1/rankings/me/appeals":
          data = await myAppeals(store, userId);
          break;
        case "POST /api/v1/rankings/appeals/:appealId/decision": {
          const input = await body(request, DecisionBody, "A decision is upheld or rejected, with a note, and a winner when the result changes.");
          data = await decide(store, found.id, userId, input, now);
          break;
        }
        case "POST /api/v1/rankings/events/:eventId/results": {
          const input = await body(request, ResultsBody, "Send the event's director key, the venue and the game type.");
          data = await sendResults(store, found.id, userId, input, now);
          break;
        }
      }
    }
    status = 200;
  } catch (e) {
    let failure: Failure;
    if (e instanceof Refused) failure = e.failure;
    else {
      const unavailable = e instanceof StoreUnavailable || e instanceof AuthUnavailable || codeOf(e) === "40P01";
      failure = { code: unavailable ? "unavailable" : "internal" };
      deps.report?.({ requestId, route: routeName, kind: unavailable ? "unavailable" : "internal", code: codeOf(e) });
    }
    status = ERROR_STATUS[failure.code];
    retryAfter = failure.retryAfter;
    const error: ApiError = { code: failure.code, message: failure.message ?? MESSAGES[failure.code] ?? "That was refused.", requestId, fields: failure.fields ?? [] };
    deps.log?.({ method: request.method, route: routeName, status, ms: Date.now() - started, requestId });
    return reply(status, { error }, requestId, "no-store", retryAfter);
  }
  deps.log?.({ method: request.method, route: routeName, status, ms: Date.now() - started, requestId });
  return reply(status, { data }, requestId, cache);
}
