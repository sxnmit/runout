// My leagues on the web (docs/specs/leagues.md L9, issue 320): the same list
// the phone's My leagues screen shows (apps/mobile/components/leagues/view.ts
// myLeaguesView), built from GET /api/v1/leagues/me and the teams this browser
// holds codes for, plus each current team's next match from the season's
// public schedule (GET .../seasons/:id/schedule), as the phone's Home card does.
// Kept out of React so node tests can run it.

import { STATUS_WORDS, dayLabel } from "./view.ts";
import type { LeagueResult } from "./api.ts";
import type { SavedTeam } from "./saved.ts";
import type { Fixture, MyLeaguesReply, ScheduleView } from "./types.ts";

/** Seasons that are over: their teams go under Past. */
const OVER = new Set(["done", "cancelled"]);

/** At most this many season schedules are read for next matches, as on the phone's Home card. */
export const SEASONS_MAX = 3;

const enc = encodeURIComponent;

/** The web team page of a team. */
export const teamHref = (leagueId: string, seasonId: string, teamId: string) => `/leagues/team/${enc(leagueId)}/${enc(seasonId)}/${enc(teamId)}`;
export const leagueHref = (leagueId: string) => `/leagues/${enc(leagueId)}`;

export type NextMatch = { playDate: string; week: number; opponent: string | null; home: boolean };

export type MyTeamItem = {
  key: string;
  teamId: string;
  teamName: string;
  leagueId: string;
  leagueName: string;
  seasonId: string;
  seasonName: string;
  divisionName: string;
  /** "Captain", "Player", "Left the team", or "Captain on this device". */
  roleWord: string;
  /** The season's status in words, or "" when not known (a team known only from this device). */
  statusWord: string;
  withdrawn: boolean;
  teamHref: string;
  /** The league page, or null when this device doesn't know the league (codes only). */
  leagueHref: string | null;
};

export type MyTeams = { current: MyTeamItem[]; past: MyTeamItem[]; onDevice: MyTeamItem[] };

/**
 * The account's teams, split into this season and past, and the teams this
 * device holds a code for that the account doesn't list yet. A roster row
 * that has left, or a season that is over, goes under Past.
 */
export function myTeams(reply: MyLeaguesReply | null, saved: readonly SavedTeam[]): MyTeams {
  const held = new Map(saved.map((s) => [s.teamId, s]));
  const current: MyTeamItem[] = [];
  const past: MyTeamItem[] = [];
  const listed = new Set<string>();
  const seen = new Set<string>();
  for (const r of reply?.rows ?? []) {
    listed.add(r.team.id);
    if (seen.has(r.rosterId)) continue;
    seen.add(r.rosterId);
    const now = r.leftAt === null && !OVER.has(r.season.status);
    const captainHere = now && !!held.get(r.team.id)?.captainCode;
    const item: MyTeamItem = {
      key: r.rosterId,
      teamId: r.team.id,
      teamName: r.team.name,
      leagueId: r.league.id,
      leagueName: r.league.name,
      seasonId: r.season.id,
      seasonName: r.season.name,
      divisionName: r.division.name,
      roleWord: r.leftAt ? "Left the team" : captainHere ? "Captain on this device" : r.role === "captain" ? "Captain" : "Player",
      statusWord: STATUS_WORDS[r.season.status as keyof typeof STATUS_WORDS] ?? r.season.status,
      withdrawn: r.team.withdrawn,
      teamHref: teamHref(r.league.id, r.season.id, r.team.id),
      leagueHref: leagueHref(r.league.id),
    };
    (now ? current : past).push(item);
  }
  const onDevice = saved
    .filter((s) => !listed.has(s.teamId))
    .map(
      (s): MyTeamItem => ({
        key: `device:${s.teamId}`,
        teamId: s.teamId,
        teamName: s.name,
        leagueId: s.leagueId,
        leagueName: "",
        seasonId: s.seasonId,
        seasonName: "",
        divisionName: "",
        roleWord: s.captainCode ? "Captain on this device" : "Player",
        statusWord: "",
        withdrawn: false,
        teamHref: teamHref(s.leagueId, s.seasonId, s.teamId),
        leagueHref: leagueHref(s.leagueId),
      }),
    );
  return { current, past, onDevice };
}

/** The seasons whose schedules to read for next matches: one per season of a current team, at most SEASONS_MAX. */
export function seasonsToRead(current: readonly MyTeamItem[]): { leagueId: string; seasonId: string }[] {
  const out: { leagueId: string; seasonId: string }[] = [];
  for (const t of current) {
    if (out.some((s) => s.seasonId === t.seasonId)) continue;
    out.push({ leagueId: t.leagueId, seasonId: t.seasonId });
  }
  return out.slice(0, SEASONS_MAX);
}

/** A team's next scheduled match from today (a calendar day, YYYY-MM-DD), or null when none is left. */
export function nextMatch(fixtures: readonly Fixture[], teamId: string, today: string): NextMatch | null {
  const next = fixtures
    .filter((f) => f.status === "scheduled" && !f.result && f.playDate >= today && (f.home.id === teamId || f.away?.id === teamId))
    .sort((a, b) => a.playDate.localeCompare(b.playDate) || a.week - b.week)[0];
  if (!next) return null;
  const home = next.home.id === teamId;
  return { playDate: next.playDate, week: next.week, opponent: home ? (next.away?.name ?? null) : next.home.name, home };
}

/**
 * Each current team's next match, from the schedules read (keyed by season id).
 * A team only ever takes a match from its own season's schedule, so a player in
 * two leagues never sees the other league's opponent or date. A team whose
 * schedule read failed (or wasn't read) gets no entry, so the screen shows
 * nothing rather than "no match"; a team with no match left gets null.
 */
export function nextMatches(
  current: readonly MyTeamItem[],
  schedules: ReadonlyMap<string, LeagueResult<ScheduleView>>,
  today: string,
): Map<string, NextMatch | null> {
  const out = new Map<string, NextMatch | null>();
  for (const t of current) {
    const read = schedules.get(t.seasonId);
    if (!read || !read.ok || !Array.isArray(read.data?.fixtures)) continue;
    // The reply names its season; one that answers for another season is not this team's schedule.
    if (read.data.season && read.data.season.id !== t.seasonId) continue;
    out.set(t.key, nextMatch(read.data.fixtures, t.teamId, today));
  }
  return out;
}

/**
 * Reads the schedules seasonsToRead picks (one call each, side by side) and
 * returns nextMatches for the current teams. `read` is the schedule call, passed
 * in so tests use a fake; a read that throws counts as a failed read.
 */
export async function readNextMatches(
  current: readonly MyTeamItem[],
  read: (leagueId: string, seasonId: string) => Promise<LeagueResult<ScheduleView>>,
  today: string,
): Promise<Map<string, NextMatch | null>> {
  const schedules = new Map<string, LeagueResult<ScheduleView>>();
  await Promise.all(
    seasonsToRead(current).map(async (s) => {
      try {
        schedules.set(s.seasonId, await read(s.leagueId, s.seasonId));
      } catch {
        // Left out: the teams of this season show no next match.
      }
    }),
  );
  return nextMatches(current, schedules, today);
}

/** What My leagues says around its lists, from where the account read stands. */
export type SignedState = { kind: "loading" } | { kind: "off" } | { kind: "signed-out" } | { kind: "read"; result: LeagueResult<MyLeaguesReply> };

export type MyLeaguesNotes = {
  /** "Loading your teams…" while the account is being read. */
  loading: boolean;
  /** The sign-in card (signed out). */
  signIn: boolean;
  /** The failed-read banner's text, or null. */
  failed: string | null;
  /** The empty line, or null. Never shown next to the failed-read banner, which would contradict it. */
  empty: string | null;
  /** The title over teams known only from this browser's codes. */
  onDeviceTitle: string;
};

export function myLeaguesNotes(signed: SignedState, leaguesRun: number, teams: MyTeams): MyLeaguesNotes {
  const read = signed.kind === "read" ? signed.result : null;
  const nothing = leaguesRun + teams.current.length + teams.past.length + teams.onDevice.length === 0;
  const settled = signed.kind !== "loading" && (read === null || read.ok);
  return {
    loading: signed.kind === "loading",
    signIn: signed.kind === "signed-out",
    failed: read && !read.ok ? `Couldn't load your account's teams. ${read.error.message}` : null,
    empty:
      nothing && settled
        ? read
          ? "No league teams on your account yet. Ask your captain for the team's join link."
          : "No leagues yet. Start one, or open your captain's join link."
        : null,
    onDeviceTitle: read ? "On this device, not on your account yet" : "Your teams on this device",
  };
}

/** "Tue, Jan 12 · vs Bankers, home", "Tue, Jan 12 · at Aces", or "Tue, Jan 12 · bye week". */
export function nextLine(next: NextMatch): string {
  const day = dayLabel(next.playDate);
  if (next.opponent === null) return `${day} · bye week`;
  return next.home ? `${day} · vs ${next.opponent}, home` : `${day} · at ${next.opponent}`;
}
