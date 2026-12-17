// How long each match has been on its table, as one director's device saw it (#255).
// A nudge for the director to go and look, nothing more: it never stops, scores
// or changes a match. Nothing here goes into the event or its public copy. The
// times are this device's own clock, so a second device's clock being off by a
// few minutes doesn't matter: each device only compares its own readings.

import { matchesOnTables, type Match, type PublicTournament } from "./engine.ts";

/** Where a match is and since when this device has seen it there. */
export type Seen = {
  table: number;
  /** When this device first saw the match on this table, in milliseconds since 1970. */
  since: number;
  /** True when this device was watching the event as the match went on, so `since` is when it started. */
  exact: boolean;
};

/** What one device has seen of an event's tables. Kept on the device, one per event. */
export type TableWatch = {
  v: 1;
  /** The last time this device looked. */
  checkedAt: number;
  /** The last time it looked at a copy it trusts to be current (see `watchTables`). Null if never. */
  trustedAt: number | null;
  /**
   * When this device looked after a gap (a phone woken, a screen brought back), until it hears from the
   * database after that. While set, no look renews trust. Missing or null when it isn't waiting.
   */
  wokeAt?: number | null;
  /** Matches on a table now, by match id. */
  on: Record<string, Seen>;
  /** Matches that came off their table lately (a result was entered), kept so an undo gets the time back. */
  left: Record<string, Seen & { leftAt: number }>;
};

/** A look this long after the last trusted one still counts as having watched the event in between. */
export const WATCH_GAP_MS = 2 * 60_000;
/** How long a match that came off its table keeps its time, in case the result is undone. */
export const UNDO_KEEP_MS = 15 * 60_000;
/** A device clock set back by more than this restarts the times it can no longer trust. */
const CLOCK_SLACK_MS = 60_000;

/** The default limit for a lives rack, in minutes (#255). */
export const LONG_MATCH_DEFAULT_MIN = 20;
export const LONG_MATCH_MIN_MIN = 5;
export const LONG_MATCH_MAX_MIN = 240;

type Tables = Pick<PublicTournament, "status" | "matches" | "round">;

/**
 * The next record after looking at the event at `now`. A match newly on a table
 * starts at `now`, and is exact only if this device last looked at a trusted
 * copy within WATCH_GAP_MS. A copy is trusted unless it may be behind the
 * database (the app is still checking it after opening): an old copy on a
 * device opened after a while would otherwise pass its matches off as just
 * started. A look more than WATCH_GAP_MS after the last look (a phone woken
 * from sleep or brought back to the front) is made with the copy the device
 * held while away, and the app may be fetching a newer one without saying so.
 * So from that look on, no look renews trust, however many there are, until
 * the device hears from the database after it: `heardAt` is when the app last
 * asked the database and got an answer (a newer copy, or word that its copy is
 * current), null if it hasn't. Until then the matches a copy brings are "about".
 * A match that came off its table is cleared, and gets its time back
 * if it returns to the same table within UNDO_KEEP_MS. Only a running event
 * has matches on tables.
 */
export function watchTables(before: TableWatch | null, t: Tables, now: number, trusted: boolean, heardAt: number | null): TableWatch {
  // A clock set back past every reading so far: start over rather than show times that ran backwards.
  const prior = before && before.checkedAt <= now + CLOCK_SLACK_MS ? before : null;
  const watched = prior?.trustedAt != null && now - prior.trustedAt <= WATCH_GAP_MS;
  const onTables: Match[] = t.status === "running" ? matchesOnTables(t) : [];
  const on: TableWatch["on"] = {};
  const left: TableWatch["left"] = {};
  for (const [id, seen] of Object.entries(prior?.left ?? {})) {
    if (now - seen.leftAt <= UNDO_KEEP_MS) left[id] = seen;
  }
  for (const m of onTables) {
    const table = m.table as number;
    const was = prior?.on[m.id];
    const back = left[m.id];
    if (was && was.table === table) on[m.id] = was;
    else if (back && back.table === table) on[m.id] = { table, since: back.since, exact: back.exact };
    else on[m.id] = { table, since: now, exact: watched };
    delete left[m.id];
  }
  for (const [id, seen] of Object.entries(prior?.on ?? {})) {
    if (!on[id]) left[id] = { ...seen, leftAt: now };
  }
  // After a gap the copy in hand is the one the device held while away: no copy vouches for the next
  // until the database has answered a question asked since the gap.
  const gap = prior != null && now - prior.checkedAt > WATCH_GAP_MS;
  const wokeAt = gap ? now : (prior?.wokeAt ?? null);
  const caughtUp = wokeAt === null || (heardAt !== null && heardAt >= wokeAt);
  return {
    v: 1,
    checkedAt: now,
    trustedAt: trusted && caughtUp ? now : (prior?.trustedAt ?? null),
    wokeAt: caughtUp ? null : wokeAt,
    on,
    left,
  };
}

/** A record read back from storage, or null if it isn't one (an older app, a hand edit, a broken write). */
export function readWatch(raw: unknown): TableWatch | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Partial<TableWatch>;
  const isTime = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
  if (r.v !== 1 || !isTime(r.checkedAt) || !(r.trustedAt === null || isTime(r.trustedAt))) return null;
  if (!(r.wokeAt === undefined || r.wokeAt === null || isTime(r.wokeAt))) return null;
  const seenOk = (s: unknown) => {
    const x = s as Partial<Seen> | null;
    return !!x && typeof x === "object" && isTime(x.table) && isTime(x.since) && typeof x.exact === "boolean";
  };
  const mapOk = (m: unknown, extra?: (s: Record<string, unknown>) => boolean) =>
    !!m && typeof m === "object" && Object.values(m).every((s) => seenOk(s) && (!extra || extra(s as Record<string, unknown>)));
  if (!mapOk(r.on) || !mapOk(r.left, (s) => isTime(s.leftAt))) return null;
  return r as TableWatch;
}

/** The limit in minutes, or a plain-words reason it can't be used. */
export function checkLongMatchLimit(minutes: number): { ok: true; minutes: number } | { ok: false; error: string } {
  if (!Number.isInteger(minutes) || minutes < LONG_MATCH_MIN_MIN || minutes > LONG_MATCH_MAX_MIN) {
    return { ok: false, error: `Pick between ${LONG_MATCH_MIN_MIN} and ${LONG_MATCH_MAX_MIN} minutes.` };
  }
  return { ok: true, minutes };
}

/** One table's clock at `now`: whole minutes on the table, whether that's past the limit, and whether it's exact. */
export type TableClock = { table: number; minutes: number; long: boolean; exact: boolean };

export function tableClock(seen: Seen, now: number, limitMin: number): TableClock {
  const minutes = Math.max(0, Math.floor((now - seen.since) / 60_000));
  return { table: seen.table, minutes, long: minutes >= limitMin, exact: seen.exact };
}

/** "12 min", "1 h", "1 h 5 min". */
export function durationText(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/**
 * What a table card says: "12 min", or "About 12 min" when this device didn't
 * see the match go on. Past the limit, "On for 24 min", so the words carry the
 * warning as well as the colour.
 */
export function clockText(c: TableClock): string {
  if (c.long) return `On for ${c.exact ? "" : "about "}${durationText(c.minutes)}`;
  if (c.minutes < 1) return c.exact ? "Under 1 min" : "Seen just now";
  return `${c.exact ? "" : "About "}${durationText(c.minutes)}`;
}

/** "Ann, Bo and Cy" style for table numbers: "2", "2 and 5", "2, 3 and 5". */
const tableList = (n: number[]) => (n.length < 2 ? String(n[0] ?? "") : `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`);

/** The line at the top of the Round tab, or null when nothing is running long. */
export function longSummary(clocks: TableClock[]): string | null {
  const long = clocks.filter((c) => c.long).map((c) => c.table).sort((a, b) => a - b);
  if (long.length === 0) return null;
  return long.length === 1 ? `1 match running long: table ${long[0]}` : `${long.length} matches running long: tables ${tableList(long)}`;
}
