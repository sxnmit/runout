// Drills and practice (issue #293): what each practice route does, between
// the HTTP layer (practice-handle.ts) and the store. The caller's id comes
// from their verified sign-in token, never from the request, and every store
// call is scoped to it: someone else's drill or session answers "not found",
// the same as one that never existed.

import { randomBytes } from "node:crypto";
import {
  LIMITS,
  checkDrill,
  checkSession,
  copyName,
  library,
  parseDrillId,
  progress as progressOf,
  type DrillFields,
  type LibraryDrill,
} from "@runout/domain/drills";
import type { DrillRow, PracticeStore, PracticeWriter, SessionRow } from "@runout/db/server";
import type {
  DrillBody,
  DrillReply,
  ForgetReply,
  LibraryReply,
  PracticeExportReply,
  ProgressReply,
  SessionBody,
  SessionReply,
  SessionsReply,
  ShareBody,
  ShareReply,
  SharedDrillReply,
} from "../practice-contract.ts";
import type { ErrorCode } from "../contract.ts";

export type PracticeOutcome<T> = { ok: true; reply: T } | { ok: false; code: ErrorCode; message: string; field?: string };

/** Sessions a list answers at most, newest first. */
export const SESSIONS_LISTED = 100;

const NO_DRILL = "There is no such drill in your library.";
const NO_SESSION = "There is no such practice session.";
const NO_SHARED = "This link doesn't open a drill. It may have been turned off or replaced.";

const notFound = (message: string, field: string): PracticeOutcome<never> => ({ ok: false, code: "not-found", message, field });
const invalid = (r: { field: string; message: string }): PracticeOutcome<never> => ({ ok: false, code: "invalid", message: r.message, field: r.field });

/** A new share token: 24 random bytes, 32 URL-safe characters. */
export const newShareToken = () => randomBytes(24).toString("base64url");

/** The player's own drill as the library shows it. */
export function libraryDrill(row: DrillRow): LibraryDrill {
  return {
    id: `custom:${row.id}`,
    kind: "custom",
    name: row.name,
    setup: row.setup,
    goal: row.goal,
    skill: row.skill as DrillFields["skill"],
    level: row.level as DrillFields["level"],
    scoreKind: row.scoreKind,
    outOf: row.outOf,
    shared: row.shareToken !== null,
    updatedAt: row.updatedAt.toISOString(),
  };
}

const sessionReply = (s: SessionRow): SessionReply => ({ id: s.id, practisedOn: s.practisedOn, notes: s.notes, updatedAt: s.updatedAt.toISOString(), scores: s.scores });

/** The id of a player's own drill from a library id ("custom:<uuid>"), or null. */
const ownId = (id: string | null) => {
  const ref = parseDrillId(id);
  return ref?.kind === "custom" ? ref.id : null;
};

export async function listLibrary(store: PracticeStore, userId: string): Promise<PracticeOutcome<LibraryReply>> {
  return { ok: true, reply: { drills: library((await store.listDrills(userId)).map(libraryDrill)), limit: LIMITS.drills } };
}

const TOO_MANY_DRILLS = `Your library holds up to ${LIMITS.drills} of your own drills. Delete one to make room.`;

export async function createDrill(store: PracticeStore, userId: string, body: DrillBody): Promise<PracticeOutcome<DrillReply>> {
  const checked = checkDrill(body);
  if (!checked.ok) return invalid(checked);
  return store.withOwner(userId, async (w) => {
    if ((await w.countDrills()) >= LIMITS.drills) return { ok: false, code: "refused", message: TOO_MANY_DRILLS };
    return { ok: true, reply: libraryDrill(await w.addDrill(checked.value)) };
  });
}

export async function editDrill(store: PracticeStore, userId: string, drillId: string | null, body: DrillBody): Promise<PracticeOutcome<DrillReply>> {
  const id = ownId(drillId);
  if (!id) return notFound(NO_DRILL, "drillId");
  const checked = checkDrill(body);
  if (!checked.ok) return invalid(checked);
  const row = await store.withOwner(userId, (w) => w.updateDrill(id, checked.value));
  return row ? { ok: true, reply: libraryDrill(row) } : notFound(NO_DRILL, "drillId");
}

/** Deletes one of the player's own drills. Its past scores stay in their sessions, under the drill's name. */
export async function deleteDrill(store: PracticeStore, userId: string, drillId: string | null): Promise<PracticeOutcome<null>> {
  const id = ownId(drillId);
  if (!id) return notFound(NO_DRILL, "drillId");
  return (await store.withOwner(userId, (w) => w.deleteDrill(id))) ? { ok: true, reply: null } : notFound(NO_DRILL, "drillId");
}

export async function shareDrill(store: PracticeStore, userId: string, drillId: string | null, body: ShareBody, makeToken = newShareToken): Promise<PracticeOutcome<ShareReply>> {
  const id = ownId(drillId);
  if (!id) return notFound(NO_DRILL, "drillId");
  return store.withOwner(userId, async (w) => {
    const drill = await w.drill(id);
    if (!drill) return notFound(NO_DRILL, "drillId");
    const token = !body.shared ? null : drill.shareToken && !body.newLink ? drill.shareToken : makeToken();
    const row = token === drill.shareToken ? drill : await w.setShare(id, token);
    return { ok: true, reply: { token: row?.shareToken ?? null } };
  });
}

const sharedFields = (row: DrillRow): SharedDrillReply => {
  const d = libraryDrill(row);
  return { name: d.name, setup: d.setup, goal: d.goal, skill: d.skill, level: d.level, scoreKind: d.scoreKind, outOf: d.outOf };
};

/** A shared drill as anyone with the link sees it: no sign-in, nothing about its owner. */
export async function readShared(store: PracticeStore, token: string | null): Promise<PracticeOutcome<SharedDrillReply>> {
  const row = token ? await store.readShared(token) : null;
  return row ? { ok: true, reply: sharedFields(row) } : notFound(NO_SHARED, "token");
}

/** Saves a copy of a shared drill in the caller's library. The copy is theirs; it doesn't change when the original does. */
export async function copyShared(store: PracticeStore, userId: string, token: string | null): Promise<PracticeOutcome<DrillReply>> {
  const row = token ? await store.readShared(token) : null;
  if (!row) return notFound(NO_SHARED, "token");
  const fields = sharedFields(row);
  return store.withOwner(userId, async (w) => {
    if ((await w.countDrills()) >= LIMITS.drills) return { ok: false, code: "refused", message: TOO_MANY_DRILLS };
    return { ok: true, reply: libraryDrill(await w.addDrill({ ...fields, name: copyName(fields.name, await w.drillNames()) })) };
  });
}

export async function listSessions(store: PracticeStore, userId: string): Promise<PracticeOutcome<SessionsReply>> {
  return { ok: true, reply: { sessions: (await store.listSessions(userId, SESSIONS_LISTED)).map(sessionReply) } };
}

export async function getSession(store: PracticeStore, userId: string, sessionId: string | null): Promise<PracticeOutcome<SessionReply>> {
  const row = sessionId ? await store.session(userId, sessionId) : null;
  return row ? { ok: true, reply: sessionReply(row) } : notFound(NO_SESSION, "sessionId");
}

/** The player's library as checkSession reads it, with only the own drills this session names read from the database. */
async function lookupFor(w: PracticeWriter, body: SessionBody): Promise<(id: string) => LibraryDrill | null> {
  const own = new Map<string, LibraryDrill>();
  for (const id of new Set(body.scores.map((s) => ownId(s.drillId)).filter((x): x is string => x !== null))) {
    const row = await w.drill(id);
    if (row) own.set(`custom:${id}`, libraryDrill(row));
  }
  const builtIn = new Map(library([]).map((d) => [d.id, d]));
  return (id) => {
    const ref = parseDrillId(id);
    if (!ref) return null;
    return ref.kind === "builtin" ? (builtIn.get(id) ?? null) : (own.get(`custom:${ref.id}`) ?? null);
  };
}

const TOO_MANY_SESSIONS = `Runout keeps up to ${LIMITS.sessions} practice sessions. Delete old ones to log more.`;

/** `today` is the server's day (UTC, YYYY-MM-DD); a session may be dated up to a day after it, for time zones ahead of UTC. */
export async function createSession(store: PracticeStore, userId: string, body: SessionBody, today: string): Promise<PracticeOutcome<SessionReply>> {
  return store.withOwner(userId, async (w) => {
    const checked = checkSession(body, await lookupFor(w, body), today);
    if (!checked.ok) return invalid(checked);
    if ((await w.countSessions()) >= LIMITS.sessions) return { ok: false, code: "refused", message: TOO_MANY_SESSIONS };
    return { ok: true, reply: sessionReply(await w.addSession(checked.value)) };
  });
}

/** Replaces a session's day, notes and scores. Scores for a drill deleted since can't be resent; the player removes them or logs another drill. */
export async function editSession(store: PracticeStore, userId: string, sessionId: string | null, body: SessionBody, today: string): Promise<PracticeOutcome<SessionReply>> {
  if (!sessionId) return notFound(NO_SESSION, "sessionId");
  return store.withOwner(userId, async (w) => {
    if (!(await w.hasSession(sessionId))) return notFound(NO_SESSION, "sessionId");
    const checked = checkSession(body, await lookupFor(w, body), today);
    if (!checked.ok) return invalid(checked);
    const row = await w.replaceSession(sessionId, checked.value);
    return row ? { ok: true, reply: sessionReply(row) } : notFound(NO_SESSION, "sessionId");
  });
}

export async function deleteSession(store: PracticeStore, userId: string, sessionId: string | null): Promise<PracticeOutcome<null>> {
  if (!sessionId) return notFound(NO_SESSION, "sessionId");
  return (await store.withOwner(userId, (w) => w.deleteSession(sessionId))) ? { ok: true, reply: null } : notFound(NO_SESSION, "sessionId");
}

export async function practiceProgress(store: PracticeStore, userId: string): Promise<PracticeOutcome<ProgressReply>> {
  return { ok: true, reply: { drills: progressOf(await store.scores(userId)) } };
}

/** Every practice row of the player, for their own copy (the account's data export reads this too). */
export async function exportPractice(store: PracticeStore, userId: string, now: number): Promise<PracticeOutcome<PracticeExportReply>> {
  const drills = (await store.listDrills(userId)).map((row) => ({ ...libraryDrill(row), shareToken: row.shareToken, createdAt: row.createdAt.toISOString() }));
  const sessions = (await store.listSessions(userId, LIMITS.sessions)).map(sessionReply);
  return { ok: true, reply: { exportedAt: new Date(now).toISOString(), drills, sessions } };
}

/** Deletes every practice row of the player: drills, share links, sessions and scores. */
export async function forgetPractice(store: PracticeStore, userId: string): Promise<PracticeOutcome<ForgetReply>> {
  return { ok: true, reply: await store.withOwner(userId, (w) => w.forget()) };
}
